import type { z } from 'zod';
import type { AgentEvent } from '../../protocol/events.ts';
import type { Asked, ByEffort, Course, Efforts, EffortsWishSchema, Stats, StatsWish, Sum, Tools } from '../../protocol/stats.ts';
import { workedIn } from '../../protocol/worked.ts';
import { plans, shareOf, type Used } from '../goals/budget.ts';
import { Refusal } from '../refusal.ts';
import { checkZone, day, dayOf, momentOf } from '../rounds/clock.ts';
import type { ReadSoFar } from '../../protocol/outside.ts';
import type { Store } from '../store/open.ts';
import type { Added, Span } from '../store/stats.ts';
import { askedOf } from './asked.ts';
import { rootOf } from './board.ts';
import { metersOf } from './meters.ts';
import { paceOf } from './pace.ts';
import { spentPeriodOf, type SpentPeriod } from './plan-history.ts';
import { costOf } from './prices.ts';
import { noonOf, scaleOn, tells, zoneOf } from './scale.ts';

const mostListed = 100;
/** So many days of acts are read at once. */
const toolDays = 14;
/** So many turns say what is usual. */
const fewest = 10;
/** Null when it is not known of one of them. */
function middleOf(values: (number | null)[]): number | null {
  if (values.includes(null)) return null;
  const inOrder = (values as number[]).toSorted((a, b) => a - b);
  return (inOrder[(inOrder.length - 1) >> 1]! + inOrder[inOrder.length >> 1]!) / 2;
}
const none = { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };
export const tokensIn = ({ input, cacheRead, cacheWritten, output }: Used): number => input + cacheRead + cacheWritten + output;
/** Of nothing and nothing it is nothing, not zero. */
const plus = (one: number | null, other: number | null) => (one === null ? other : one + (other ?? 0));

const bare = (text: string) => text.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll(/đ/gi, 'd').toLowerCase();

/** One sum out of parts that each have one agent and one model, because these decide what a token weighs and costs. */
export function sumOf(parts: Added[], scaleOf: (part: Added) => number): Sum {
  const sum: Sum = { turns: 0, time: 0, ...none, share: null, price: null, unpriced: 0, byKey: null, warm: 0, cold: 0, lost: { tokens: 0, share: null, price: null } };
  for (const part of parts) {
    for (const name of ['turns', 'time', 'input', 'cacheRead', 'cacheWritten', 'output', 'warm', 'cold'] as const) sum[name] += part[name];
    // What a key pays for takes nothing from the plan.
    const plan = part.byKey ? null : (plans[part.adapter] ?? null);
    const price = costOf(part, part.model);
    if (part.byKey) {
      const { turns, tokens, price: before } = sum.byKey ?? { turns: 0, tokens: 0, price: 0 };
      sum.byKey = { turns: turns + part.turns, tokens: tokens + tokensIn(part), price: before === null || price === null ? null : before + price };
    }
    const shareOfPart = (used: Used) => { const share = shareOf(used, part.model, plan); return share === null ? null : share * scaleOf(part); };
    sum.share = plus(sum.share, shareOfPart(part));
    sum.price = plus(sum.price, price);
    if (price === null) sum.unpriced += tokensIn(part);
    // Written once more, where it would only have been read.
    const more = (reckon: (used: Used) => number | null) => {
      const [written, read] = [reckon({ ...none, cacheWritten: part.lost }), reckon({ ...none, cacheRead: part.lost })];
      return written === null || read === null ? null : written - read;
    };
    sum.lost.tokens += part.lost;
    sum.lost.share = plus(sum.lost.share, more(shareOfPart));
    sum.lost.price = plus(sum.lost.price, more((used) => costOf(used, part.model)));
  }
  return sum;
}

const inGroups = (parts: Added[], keyOf: (part: Added) => string, scaleOf: (part: Added) => number): [string, Sum][] =>
  [...Map.groupBy(parts, keyOf)].map(([key, some]) => [key, sumOf(some, scaleOf)]);
const byUse = ([, a]: [string, Sum], [, b]: [string, Sum]) => (b.share ?? 0) - (a.share ?? 0) || tokensIn(b) - tokensIn(a);

export type StatsDesk = ReturnType<typeof createStats>;

/** What was used, by day. Turns are added up as they end, in the same step that brings their end into the rows. */
export function createStats({ store, now, older }: { store: Store; now(): number; older?(): ReadSoFar }) {
  const { stats, settings } = store;
  const zone = () => zoneOf(store);
  const scale = scaleOn({ store, now });
  /** By the week of its own day; `key` begins with that. */
  function onItsDay(its: string) {
    const known = new Map<string, number>();
    return ({ key, adapter }: Added) => {
      const one = `${key.slice(0, 10)} ${adapter}`;
      return known.get(one) ?? known.set(one, scale(adapter, noonOf(key.slice(0, 10), its))).get(one)!;
    };
  }
  /** Where the days are not told apart: what those of this agent come to on the whole. */
  function onTheWholeOf(byDay: Added[], its: string) {
    const [scaled, reckoned] = [onItsDay(its), () => 1].map((scaleOf) => new Map(inGroups(byDay, ({ adapter }) => adapter, scaleOf).map(([adapter, { share }]) => [adapter, share])));
    return ({ adapter }: { adapter: string }) => (reckoned!.get(adapter) ? scaled!.get(adapter)! / reckoned!.get(adapter)! : 1);
  }

  /** The period of a meter that was asked for, turn by turn, each with all it can be sorted by; null: days were asked for. */
  function periodOf({ adapter = '', meter, begins, project }: StatsWish) {
    if (meter === undefined || begins === undefined) return null;
    const period = spentPeriodOf(store, adapter, meter, begins, now());
    if (!period) throw new Refusal(404, 'not-found', 'There is no such period.');
    const its = zone();
    const ofGoals = stats.chatsOfGoals();
    const pauses = new Map<string, ReturnType<Store['pauses']>>();
    const pausesOf = (chatId: string) => pauses.get(chatId) ?? pauses.set(chatId, store.pauses(chatId)).get(chatId)!;
    const none = { warm: 0, cold: 0, lost: 0, adapter };
    const parts = [
      ...period.turns.map((turn) => ({
        ...turn, ...none, turns: 1, on: dayOf(turn.to, its), time: workedIn(turn.from, turn.to, pausesOf(turn.chatId)), goalId: ofGoals.has(turn.chatId) ? stats.goalOf(turn.chatId, turn.from, turn.to) : '',
      })),
      ...period.outside.map((one) => ({ ...one, ...none, byKey: false, effort: null, goalId: '' })),
    ].filter(({ projectId }) => project === undefined || projectId === project);
    const by = (keyOf: (part: (typeof parts)[number]) => string): Added[] => parts.map((part) => ({ ...part, key: keyOf(part) }));
    return { ...period, parts, by, scale: scaleIn(period, adapter) };
  }
  /** As much smaller as the provider's word on this very period makes it, so that a table of it comes to no more than the meter shows. */
  function scaleIn({ share, meter, from, turns, outside }: SpentPeriod, adapter: string): () => number {
    const plan = plans[adapter];
    if (plan?.meter !== meter) return () => 1;
    const reckoned = [...turns.filter(({ byKey }) => !byKey), ...outside].reduce((sum, one) => sum + shareOf(one, one.model, plan)!, 0);
    // Below, whole percents say too little: as in the week before, and no more than one percent over it.
    const [worth, most] = share >= tells ? [1, share] : [scale(adapter, from), share + 0.01];
    const its = reckoned * worth > most ? most / reckoned : worth;
    return () => its;
  }

  function addUp(chatId: string): void {
    const chat = store.chats.get(chatId)!;
    let before = stats.counted(chatId);
    const turns = stats.endedTurns(chatId, before?.seq ?? 0);
    if (turns.length === 0) return;
    const pauses = store.pauses(chatId);
    const its = zone();
    for (const { seq, from, to, model, adapter, used, byKey } of turns) {
      // How a chat stood after its last turn is only known of one that was seen to end.
      const context = before?.context ?? null;
      const isWarm = before?.warmUntil != null && from < before.warmUntil && model === before.model;
      const hadCache = context !== null && context > 0 && before?.warmUntil != null;
      stats.add({
        day: dayOf(to, its), chatId, model, adapter, byKey, ...used, goalId: stats.goalOf(chatId, from, to), time: workedIn(from, to, pauses),
        warm: Number(hadCache && isWarm), cold: Number(hadCache && !isWarm), lost: hadCache && !isWarm ? Math.min(context, used.cacheWritten) : 0,
      });
      before = { seq, model, context: null, warmUntil: null };
    }
    stats.setCounted(chatId, { ...before!, context: chat.context?.used ?? null, warmUntil: chat.warmUntil });
  }

  function noteLanded(): void {
    for (const one of stats.unnoted()) stats.note({ ...one, day: dayOf(one.at, zone()) });
  }
  const deaf = store.onChange(({ goals }) => {
    if (goals.some((id) => store.goals.get(id)?.state === 'done')) noteLanded();
  });

  // What was there before days were counted, or landed while a core went away.
  store.inOne(() => {
    for (const chatId of stats.uncounted()) addUp(chatId);
    noteLanded();
  });

  return {
    /** To be called in the step that brought the rows of a chat from its agent's file. */
    count: addUp,
    /** To be called with every event of a chat, after it is in the rows. */
    heard(chatId: string, event: AgentEvent): void {
      if (event.type === 'turn-over') addUp(chatId);
    },
    setZone(next: string): void {
      checkZone(next);
      settings.set('all', 'days-zone', next);
    },
    zone,
    scale,
    efforts({ adapter, models }: z.infer<typeof EffortsWishSchema>): Efforts {
      const plan = plans[adapter] ?? null;
      const turns = stats.byEffort(adapter, models, now() - 90 * day).filter(({ used }) => tokensIn(used) > 0);
      const efforts = [...Map.groupBy(turns, ({ effort }) => effort)].filter(([, some]) => some.length >= fewest).map(([effort, some]) => ({
        effort, turns: some.length,
        tokens: middleOf(some.map(({ used }) => tokensIn(used)))!,
        share: middleOf(some.map(({ used, model }) => { const share = shareOf(used, model, plan); return share === null ? null : share * scale(adapter, now()); })),
        price: middleOf(some.map(({ used, model }) => costOf(used, model))),
      }));
      return { efforts };
    },
    byEffort(wish: StatsWish): ByEffort {
      const { from, to, project, adapter } = wish;
      const its = zone();
      const period = periodOf(wish);
      const last = to ?? dayOf(now(), its);
      const [begins, ends] = [from ? momentOf(`${from}T00:00`, its) : now() - 30 * day, momentOf(`${last}T23:59`, its) + 60_000];
      const onTheWhole = period?.scale ?? onTheWholeOf(stats.byDay({ from: dayOf(begins, its), to: last, projectId: project ?? null, adapter }), its);
      const groups = Map.groupBy(period ? period.by(() => '').map((part, at) => ({ ...part, effort: period.parts[at]!.effort })) : stats.effortSums(begins, ends, project ?? null, adapter), ({ adapter, effort }) => JSON.stringify([adapter, effort]));
      const sums = [...groups].map(([key, some]): [string, Sum] => [key, sumOf(some, onTheWhole)]).filter(([, sum]) => tokensIn(sum) > 0).sort(byUse);
      return { efforts: sums.map(([key, sum]) => { const [adapter, effort] = JSON.parse(key) as [string, string | null]; return { adapter, effort, ...sum }; }) };
    },
    tools({ from, to, project, adapter }: StatsWish): Tools {
      const its = zone();
      const last = to ?? dayOf(now(), its);
      const back = dayOf(noonOf(last, its) - (toolDays - 1) * day, its);
      const first = from && from > back ? from : back;
      const edges: { day: string; ends: number }[] = [];
      for (let on = first; on <= last; on = dayOf(noonOf(on, its) + day, its)) edges.push({ day: on, ends: momentOf(`${on}T23:59`, its) + 60_000 });
      const found = edges.length === 0 ? [] : stats.tools(momentOf(`${first}T00:00`, its), edges.at(-1)!.ends, project ?? null, adapter ?? null);
      const kinds = [...Map.groupBy(found, ({ kind }) => kind)].map(([kind, some]) => ({
        kind, count: some.length, failed: some.filter(({ state }) => state === 'failed').length,
        days: [...Map.groupBy(some, ({ at }) => edges.find(({ ends }) => at < ends)!.day)].map(([on, its]) => ({ day: on, count: its.length })).sort((a, b) => a.day.localeCompare(b.day)),
      }));
      return { from: first, to: last, kinds: kinds.sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind)) };
    },
    asked({ from, to, project }: { from?: string; to?: string; project?: string }): Asked {
      const its = zone();
      return askedOf(store, { from: from ? momentOf(`${from}T00:00`, its) : now() - 30 * day, to: momentOf(`${to ?? dayOf(now(), its)}T23:59`, its) + 60_000, projectId: project ?? null });
    },
    of(wish: StatsWish): Stats {
      const { project, adapter, find = '' } = wish;
      const its = zone();
      const period = periodOf(wish);
      const [from, to] = period ? [dayOf(period.from, its), dayOf(period.until - 1, its)] : [wish.from, wish.to];
      const last = to ?? dayOf(now(), its);
      const span = { from: from ?? dayOf(noonOf(last, its) - 29 * day, its), to: last, projectId: project ?? null, adapter };
      const byDay = period ? period.by(({ on, isHelper }) => `${on}${isHelper ? '+' : ''}`) : stats.byDay(span);
      const isHelper = ({ key }: Added) => key.endsWith('+');
      const byItsDay = period?.scale ?? onItsDay(its);
      const agents = inGroups(byDay, ({ adapter }) => adapter, byItsDay);
      const onTheWhole = period?.scale ?? onTheWholeOf(byDay, its);
      const names = new Map(store.projects.list().map(({ id, name }) => [id, name]));
      const agentsOn = new Map([...Map.groupBy(byDay, ({ key }) => key.slice(0, 10))].map(([day, parts]) => [
        day, inGroups(parts, ({ adapter }) => adapter, byItsDay).map(([adapter, sum]) => ({ adapter, tokens: tokensIn(sum), time: sum.time, price: sum.price })).sort((a, b) => b.tokens - a.tokens),
      ]));

      const wanted = bare(find.trim());
      const isWanted = (name: string | undefined) => !wanted || bare(name ?? '').includes(wanted);
      const chatNames = wanted ? stats.titles() : null;
      // What a helper used stands with the chat that called it. Each day has the scale of its own week, as in the numbers of one chat (`board.ts`).
      const parents = stats.parents();
      const byRoot = (its: Span) => Map.groupBy(period ? period.by(({ on, chatId }) => `${on} ${chatId}`) : stats.byChat(its), ({ key }) => rootOf(parents, key.slice(11)));
      const roots = byRoot(span);
      const helpersIn = (id: string, parts: Added[]) => new Set(parts.map(({ key }) => key.slice(11)).filter((one) => one !== id)).size;
      const chatSums = [...roots].filter(([id]) => !chatNames || isWanted(chatNames.get(id))).map(([id, parts]): [string, Sum] => [id, sumOf(parts, byItsDay)]).sort(byUse).slice(0, mostListed);
      const longest = [...roots].map(([id, parts]) => ({ id, time: parts.reduce((sum, { time }) => sum + time, 0) })).reduce<{ id: string; time: number } | null>((most, one) => (one.time > (most?.time ?? 0) ? one : most), null);
      const count = Math.round((noonOf(last > dayOf(now(), its) ? dayOf(now(), its) : last, its) - noonOf(span.from, its)) / day) + 1;
      const dayBefore = (days: number) => dayOf(noonOf(span.from, its) - days * day, its);
      const earlier = { ...span, from: dayBefore(Math.max(1, count)), to: dayBefore(1) };
      const rootsBefore = period ? new Map<string, Added[]>() : byRoot(earlier);
      const sumBefore = sumOf([...rootsBefore.values()].flat(), byItsDay);
      const chats = new Map(store.chats.lines([...chatSums.map(([id]) => id), ...(longest ? [longest.id] : [])]).map((chat) => [chat.id, chat]));
      const goals = new Map(store.goals.list().map((goal) => [goal.id, goal]));
      const goalSums = inGroups(period ? period.by(({ goalId }) => goalId).filter(({ key }) => key !== '') : stats.byGoal(span), ({ key }) => key, onTheWhole).filter(([id]) => isWanted(goals.get(id)?.title)).sort(byUse).slice(0, mostListed);
      const landed = stats.landed(span);
      const sumOfAll = (name: 'commits' | 'files' | 'added' | 'removed') => landed.reduce((sum, one) => sum + one[name], 0);
      const waiting = older?.();
      const [begins, ends] = [momentOf(`${span.from}T00:00`, its), momentOf(`${span.to}T23:59`, its) + 60_000];

      return {
        from: span.from, to: span.to, zone: its,
        total: sumOf(byDay, byItsDay),
        own: sumOf(byDay.filter((part) => !isHelper(part)), byItsDay),
        helpers: sumOf(byDay.filter(isHelper), byItsDay),
        days: inGroups(byDay, ({ key }) => key.slice(0, 10), byItsDay).map(([day, sum]) => ({ day, ...sum, agents: agentsOn.get(day)! })).sort((a, b) => a.day.localeCompare(b.day)),
        projects: inGroups(period ? period.by(({ projectId }) => projectId) : stats.byProject(span), ({ key }) => key, onTheWhole).filter(([id]) => isWanted(names.get(id))).sort(byUse).map(([projectId, sum]) => ({ projectId, name: names.get(projectId)!, ...sum })),
        agents: agents.sort(byUse).map(([adapter, sum]) => ({ adapter, ...sum })),
        models: inGroups(byDay, ({ adapter, model }) => JSON.stringify([adapter, model]), byItsDay).filter(([key]) => isWanted((JSON.parse(key) as string[])[1])).sort(byUse).map(([key, sum]) => {
          const [adapter, model] = JSON.parse(key) as [string, string];
          return { adapter, model, ...sum };
        }),
        chats: chatSums.map(([chatId, sum]) => {
          const { projectId, title, adapter, options, createdAt } = chats.get(chatId)!;
          return { chatId, projectId, title, adapter, ...(options.model !== null && { model: options.model }), at: createdAt, helpers: helpersIn(chatId, roots.get(chatId)!), ...sum };
        }),
        chatCount: roots.size,
        longest: longest && { chatId: longest.id, title: chats.get(longest.id)!.title, time: longest.time },
        before: sumBefore.turns === 0 ? null : { ...sumBefore, days: count, chatCount: rootsBefore.size },
        goals: goalSums.map(([goalId, sum]) => {
          const { projectId, title, state } = goals.get(goalId)!;
          return { goalId, projectId, title, state, ...sum };
        }),
        landed: { rounds: landed.length, commits: sumOfAll('commits'), files: sumOfAll('files'), added: sumOfAll('added'), removed: sumOfAll('removed'), list: landed.slice(0, mostListed) },
        // A meter knows nothing of projects.
        meters: span.projectId !== null ? [] : agents.flatMap(([adapter, { share }]) => (plans[adapter] ? [{ adapter, said: period?.share ?? stats.rose(adapter, plans[adapter].meter, begins, ends), reckoned: share ?? 0 }] : [])),
        pace: paceOf(store, now()),
        ...(waiting && waiting.all > 0 && { older: waiting }),
      };
    },
    course: (): Course => ({ meters: metersOf(store, now()) }),
    close: deaf,
  };
}
