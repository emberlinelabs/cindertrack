import { networkInterfaces } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';

import { payerOf } from '../../protocol/accounts.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import type { Begins, RoundRun, Schedule, ScheduleChange, ScheduleWishSchema } from '../../protocol/rounds.ts';
import type { Topic } from '../../protocol/wire.ts';
import { plans } from '../goals/budget.ts';
import { readMeter } from '../plan.ts';
import { Refusal } from '../refusal.ts';
import type { NewRun, RunRow, ScheduleRow } from '../store/rounds.ts';
import type { Word } from '../push/bell.ts';
import { checkBegins, day, dayOf, minute, nextTimes, passed } from './clock.ts';
import { askGithub, exampleOf, faultOf, newKey, textOfCall, type Call } from './events.ts';
import { runsOn, type RunsPorts } from './runs.ts';
import { tagOf, wordsIn, type Say } from '../words/words.ts';

export interface RoundsPorts extends RunsPorts {
  news(...topics: Topic[]): void;
  /** Up to and without a slash, for the address of a call. */
  address: string;
  /** For tests. */
  github?: typeof askGithub;
  isOnline?(): boolean;
  /** The disk has hardly room left. */
  isTight?(): boolean;
  /** Whose plan a new chat with this agent uses up there, where there are several accounts (`accounts.ts`). */
  payer?(adapter: string, projectId: string): string;
}

type Wish = z.output<typeof ScheduleWishSchema>;
export type Rounds = ReturnType<typeof createRounds>;

const mostAtOnce = 3;
/** The clock on the wall is looked at so often, so that a computer that slept is not late. */
const often = 30_000;
/** Many that are due after waking begin one after the other. */
const between = 1000;
/** So long after waking somebody waits for a network; an agent may do without one. */
const forNetwork = 2 * minute;
const github = { every: 2 * minute, most: 30 * minute };
const mostFailures = 3;
const mostUnchanged = 2;
const mostMarks = 1000;

const isOnlineNow = () => Object.values(networkInterfaces()).some((all) => all?.some(({ internal, address }) => !internal && !address.startsWith('fe80')));
const none = () => new Refusal(404, 'not-found', 'There is no such schedule.');
/** Those that had something begun, or tried to. */
const tried = new Set<RunRow['how']>(['done', 'quiet', 'waits', 'capped', 'stopped', 'failed']);

/** Work that begins by itself: at a time, on a call, on something at GitHub or by hand. Nothing runs that no person has switched on. */
export function createRounds(ports: RoundsPorts) {
  const { store, goals, clock, language, news, address, github: ask = askGithub, isOnline = isOnlineNow } = ports;
  const { schedules, scheduleRuns } = store;
  const { now } = clock;
  const runs = runsOn(ports, isOver);
  const say: Say = (...given) => wordsIn(language())(...given);

  let isClosed = false;
  let hasBegun = false;
  let isLooking = false;
  /** What there was to tell before there was a way to the person. */
  const untold: Word[] = [];
  let ring: (word: Word) => void = (word) => void untold.push(word);
  let callOff = () => {};
  let lastBegan = -Infinity;
  let offlineSince: number | null = null;
  let asked = { at: -Infinity, every: github.every };
  let asking: Promise<void> | null = null;

  /** Runs whose chat asks something: whoever looks at the schedules sees it at once, as in the list of chats. */
  let waiting = '';
  const deaf = store.onChange(({ chats: changed }) => {
    if (changed.length === 0 || isClosed) return;
    const ids = scheduleRuns.open().filter(({ state, chatId }) => state === 'running' && store.chats.get(chatId!)?.state === 'asking').map(({ id }) => id).join();
    if (ids !== waiting) news('rounds');
    waiting = ids;
  });

  function get(id: string): ScheduleRow {
    const it = schedules.get(id);
    if (!it) throw none();
    return it;
  }
  const tell = (it: ScheduleRow, body: string, chatId: string | null = null) => ring({ tag: `round-${it.id}`, title: it.name, body, chatId });
  const addRun = (run: Omit<NewRun, 'id'>) => scheduleRuns.add({ id: newId(), ...run });

  // ---- What time brings

  function look(): void {
    // What a look itself brings to its end does not begin another one in the middle.
    if (isClosed || !hasBegun || isLooking) return;
    isLooking = true;
    try {
      for (const it of schedules.due(now())) store.inOne(() => take(it.id));
      runs.tend();
      launchNext();
      lookAtGithub();
    } catch (error) {
      console.error('What is due could not be looked at:', error);
    }
    isLooking = false;
    arm();
  }

  function arm(): void {
    callOff();
    const open = scheduleRuns.open();
    const isAnyOn = schedules.list().some(({ isOn }) => isOn);
    if (isClosed || (!isAnyOn && open.length === 0)) return void (callOff = () => {});
    const at = now();
    const times = [at + often, schedules.nextAt() ?? Infinity, open.some(({ state }) => state === 'due') && !ports.isTight?.() ? Math.max(at, lastBegan) + between : Infinity];
    callOff = clock.at(Math.min(...times), look);
  }

  /** Taking a time and going on to the next is one step, also between two cores. */
  function take(id: string): void {
    const at = now();
    const it = schedules.get(id);
    if (!it?.isOn || it.nextAt === null || it.nextAt > at) return;
    const { begins } = it;
    const isOnce = begins.kind !== 'clock';
    const { last, next } = isOnce ? { last: it.nextAt, next: null } : passed(begins.cron, it.zone, it.nextAt, at);
    schedules.change(id, { nextAt: next, ...(isOnce && { isOn: false }) });
    news('rounds');
    const run = { scheduleId: id, why: 'time' as const, dueAt: last };
    const over = { ...run, state: 'over' as const, endedAt: at };
    if (at - last > lateness(it)) {
      addRun({ ...over, how: 'missed' });
      if (isOnce) tell(it, say('round.onceMissed'));
    } else if (!isOnce && scheduleRuns.open().some(({ scheduleId }) => scheduleId === id)) addRun({ ...over, how: 'busy' });
    else addRun({ ...run, state: 'due' });
  }

  const lateness = ({ lateMinutes, begins }: ScheduleRow) => (lateMinutes === null ? (begins.kind === 'once' ? 1 : 7) * day : lateMinutes * minute);

  /** One at a time, in the order they came, and never two of one schedule. */
  function launchNext(): void {
    const open = scheduleRuns.open();
    const under = open.filter(({ state }) => state !== 'due');
    const atWork = new Set(under.map(({ scheduleId }) => scheduleId));
    if (under.length >= mostAtOnce || now() - lastBegan < between) return;
    for (const run of open) {
      if (run.state !== 'due' || atWork.has(run.scheduleId)) continue;
      const it = get(run.scheduleId);
      if (hasToPass(run, it) || !mayBegin(run, it)) continue;
      lastBegan = now();
      runs.launch(run, it);
      return news('rounds');
    }
  }

  /** Its goal is not free for another round: this time is let go, and says so. */
  function hasToPass(run: RunRow, it: ScheduleRow): boolean {
    if (it.opens.kind !== 'goal') return false;
    const goal = store.goals.get(it.opens.goalId);
    if (!goal || goal.state === 'dropped') {
      runs.pass(run, 'failed', say('round.paused.no-goal'));
      pause(it, 'no-goal');
      return true;
    }
    if (goal.state === 'done') return false;
    const before = scheduleRuns.ofSchedule(it.id).find(({ goalRound }) => goalRound === goal.round);
    // A round that broke off left it open; nobody else works on it.
    if (goal.state === 'working' && before && (before.how === 'failed' || before.how === 'stopped')) return false;
    runs.pass(run, goal.state === 'working' ? 'busy' : 'asks', null);
    return true;
  }

  /** There is room, the network is there, and the plan has something left; else it waits for that as long as it may be late. */
  function mayBegin(run: RunRow, it: ScheduleRow): boolean {
    // A person who runs it by hand knows what they do.
    if (run.why !== 'hand' && ports.isTight?.()) return false;
    const at = now();
    if (isOnline()) offlineSince = null;
    else offlineSince ??= at;
    if (offlineSince !== null && at - offlineSince < forNetwork) return false;
    const old = runs.goesOnIn(it);
    const payer = old ? payerOf(old.adapter, old.options.account) : (ports.payer?.(it.adapter, it.projectId) ?? it.adapter);
    const ends = store.planReadings.newest(payer).filter(({ id, blocked, resetsAt }) => blocked && (resetsAt ?? 0) > at && readMeter(id).only === null).map(({ resetsAt }) => resetsAt!);
    if (ends.length === 0) return true;
    const until = Math.max(...ends);
    if (until - run.dueAt > lateness(it)) runs.pass(run, 'limit', say('round.limitUntil', { time: new Date(until).toLocaleString(tagOf(language()), { timeZone: it.zone, dateStyle: 'short', timeStyle: 'short' }) }));
    return false;
  }

  // ---- GitHub

  function lookAtGithub(): void {
    const all = schedules.list().filter(({ isOn, begins }) => isOn && begins.kind === 'github');
    if (asking || all.length === 0 || now() - asked.at < asked.every) return;
    asked = { ...asked, at: now() };
    asking = Promise.all(all.map((it) => lookFor(it).catch((error) => (console.error(`GitHub could not be asked for the schedule ${it.id}:`, error), false))))
      .then((answers) => {
        asked.every = answers.includes(true) ? github.every : Math.min(asked.every * 2, github.most);
      })
      .finally(() => {
        asking = null;
        look();
      });
  }

  /** Whether GitHub answered. */
  async function lookFor(it: ScheduleRow): Promise<boolean> {
    if (it.begins.kind !== 'github') return true;
    const folder = store.projects.list().find(({ id }) => id === it.projectId)!.path;
    const answer = await ask(folder, it.begins.what);
    if (isClosed) return true;
    return store.inOne(() => {
      const is = schedules.get(it.id);
      // Switched off, or on anew, while GitHub was asked: what comes back begins nothing.
      if (!is?.isOn || is.countsFrom !== it.countsFrom || !isDeepStrictEqual(is.begins, it.begins)) return true;
      const at = now();
      if ('trouble' in answer) {
        if (is.trouble === null) addRun({ scheduleId: it.id, why: 'github', dueAt: at, state: 'over', how: 'no-hub', note: answer.trouble.slice(0, 2000), endedAt: at });
        schedules.change(it.id, { trouble: answer.trouble.slice(0, 2000) });
        news('rounds');
        return false;
      }
      const here = answer.found.map(({ mark }) => mark);
      for (const { mark, text } of answer.found) {
        // The first look only learns what was so before it was switched on.
        if (is.marks && !is.marks.includes(mark)) addRun({ scheduleId: it.id, why: 'github', dueAt: at, state: 'due', event: text });
      }
      // A red commit is known for good; a review that is asked for once more is a new one.
      const marks = it.begins.kind === 'github' && it.begins.what === 'checks' ? [...new Set([...(is.marks ?? []), ...here])].slice(-mostMarks) : here;
      schedules.change(it.id, { marks, trouble: null });
      if (is.trouble !== null) news('rounds');
      return true;
    });
  }

  // ---- What became of a run

  function isOver(run: RunRow): void {
    news('rounds');
    const it = schedules.get(run.scheduleId);
    if (!it) return;
    const why = it.isOn && tried.has(run.how) ? reasonToPause(it, run) : null;
    if (why) pause(it, why);
    if (why) tell(it, say(`round.paused.${why}`), run.chatId);
    else if (run.how === 'capped' && run.goalId === null) tell(it, say('round.capped'), run.chatId);
    else if (it.quiet && (run.how === 'done' || run.how === 'stopped')) tell(it, say('round.hasNews'), run.chatId);
    look();
  }

  function reasonToPause(it: ScheduleRow, run: RunRow): Exclude<NonNullable<Schedule['paused']>['why'], 'person' | 'no-goal'> | null {
    const lately = scheduleRuns.ofSchedule(it.id).filter(({ how, dueAt, beganAt }) => tried.has(how) && (beganAt ?? dueAt) >= it.countsFrom);
    const areLast = (count: number, fits: (one: RunRow) => boolean) => lately.length >= count && lately.slice(0, count).every(fits);
    if (areLast(mostFailures, ({ how }) => how === 'failed')) return 'failed';
    if (areLast(mostUnchanged, ({ changed }) => changed === false)) return 'no-change';
    const { until } = it;
    if (until.kind === 'rounds' && lately.filter(({ beganAt }) => beganAt !== null).length >= until.count) return 'rounds-over';
    if (until.kind === 'measure' && run.goalId && store.proofs.ofGoal(run.goalId).findLast(({ kind, round }) => kind === 'measure' && round === run.goalRound)?.ok) return 'reached';
    return null;
  }

  function pause(it: ScheduleRow, why: NonNullable<Schedule['paused']>['why']): void {
    store.inOne(() => {
      const at = now();
      schedules.change(it.id, { isOn: false, nextAt: null, paused: { why, at }, changedAt: at });
      // "Run now" was a person's word and holds.
      for (const run of scheduleRuns.open()) if (run.scheduleId === it.id && run.state === 'due' && run.why !== 'hand') scheduleRuns.change(run.id, { state: 'over', how: 'paused', endedAt: at });
    });
    news('rounds');
  }

  // ---- What a person does

  async function check(it: Pick<ScheduleRow, 'projectId' | 'prompt' | 'adapter' | 'options' | 'opens' | 'until'>, before: ScheduleRow | null): Promise<void> {
    const isSame = (name: 'projectId' | 'adapter' | 'options') => before !== null && isDeepStrictEqual(before[name], it[name]);
    if (!isSame('projectId') && !store.shown.projects(store.projects.list()).some(({ id }) => id === it.projectId)) throw new Refusal(404, 'no-project', 'There is no such project.');
    if (!isSame('adapter') || !isSame('options')) {
      const { permissions } = await ports.startFor(it.adapter, it.projectId);
      if (it.options && !permissions.includes(it.options.permission)) throw new Refusal(400, 'cannot', 'This agent has nothing for the chosen permission.');
    }
    if (it.opens.kind === 'goal') {
      const goal = store.goals.get(it.opens.goalId);
      if (goal?.projectId !== it.projectId) throw new Refusal(404, 'no-goal', 'There is no such goal in this project.');
    } else {
      if (!it.prompt.trim()) throw new Refusal(400, 'empty', 'There is nothing in this prompt.');
      if (it.until.kind === 'measure') throw new Refusal(400, 'no-goal', 'Only the rounds of a goal can end with a measure.');
    }
  }

  /** What has to be so for one that is switched on now. */
  function switchedOn({ begins, zone }: Pick<ScheduleRow, 'begins' | 'zone'>): Partial<ScheduleRow> {
    const at = now();
    const [nextAt = null] = nextTimes(begins, zone, at, 1);
    if (begins.kind === 'once' && nextAt === null) throw new Refusal(409, 'passed', 'This time has passed.');
    // GitHub is asked at once, or what happens in the next minutes would count as old.
    if (begins.kind === 'github') asked = { at: -Infinity, every: github.every };
    return { isOn: true, nextAt, paused: null, countsFrom: at, marks: null, trouble: null };
  }

  async function make({ isOn, ...wish }: Wish, proposal: Schedule['proposal'] = null): Promise<string> {
    checkBegins(wish.begins, wish.zone);
    await check(wish, null);
    const [id, at] = [newId(), now()];
    schedules.add({
      ...wish, id, proposal, isOn: false, paused: null, nextAt: null, countsFrom: at, secret: wish.begins.kind === 'call' ? newKey() : null, marks: null, trouble: null, refusals: {}, total: { runs: 0, share: null, tokens: 0 }, createdAt: at, changedAt: at,
      ...(isOn && switchedOn(wish)),
    });
    news('rounds');
    look();
    return id;
  }

  async function change(id: string, part: ScheduleChange): Promise<void> {
    const before = get(id);
    const wish = { ...before, ...part };
    if (part.begins || part.zone) checkBegins(wish.begins, wish.zone);
    await check(wish, before);
    store.inOne(() => {
      // As it is by now: its time may have come while the agent was asked.
      const is = get(id);
      const next = { ...is, ...part };
      const isAnew = !isDeepStrictEqual([is.begins, is.zone], [next.begins, next.zone]);
      const secret = next.begins.kind === 'call' ? (is.secret ?? newKey()) : null;
      schedules.change(id, { ...part, secret, changedAt: now(), ...(isAnew && { marks: null, trouble: null }), ...(isAnew && is.isOn && switchedOn(next)) });
    });
    news('rounds');
    look();
  }

  function setOn(id: string, isOn: boolean): void {
    const it = get(id);
    if (it.proposal && !it.proposal.change && isOn) throw new Refusal(409, 'proposed', 'An agent proposed this. Agree to it first.');
    if (it.isOn === isOn) return;
    if (!isOn) return pause(it, 'person');
    schedules.change(id, { ...switchedOn(it), changedAt: now() });
    news('rounds');
    look();
  }

  function runNow(id: string): void {
    const it = get(id);
    if (isClosed) throw new Refusal(503, 'closing', 'CinderTrack is closing. Try again when it is back.');
    if (it.proposal && !it.proposal.change) throw new Refusal(409, 'proposed', 'An agent proposed this. Agree to it first.');
    if (scheduleRuns.open().some(({ scheduleId }) => scheduleId === id)) throw new Refusal(409, 'busy', 'The last run is still at work.');
    addRun({ scheduleId: id, why: 'hand', dueAt: now(), state: 'due' });
    news('rounds');
    look();
  }

  /** A person says yes or no to what an agent wants. `at`: which proposal they read, for an agent may put another in its place meanwhile. */
  async function decide(id: string, agreed: boolean, at?: number): Promise<void> {
    const { proposal } = get(id);
    if (!proposal) throw new Refusal(409, 'no-proposal', 'Nobody proposes anything here.');
    if (at !== undefined && at !== proposal.at) throw new Refusal(409, 'replaced', 'The agent has changed its proposal. Read it again.');
    if (!agreed && !proposal.change) return remove(id);
    if (agreed && proposal.change) await change(id, proposal.change);
    schedules.change(id, { proposal: null });
    if (agreed && !proposal.change) setOn(id, true);
    news('rounds');
  }

  function remove(id: string): void {
    schedules.remove(get(id).id);
    news('rounds');
  }

  // ---- Calls

  function refuseCall(it: ScheduleRow, why: Schedule['refusedCalls'][number]['why']): never {
    const at = now();
    const today = dayOf(at, 'UTC');
    const lately = Object.fromEntries(Object.entries(it.refusals).filter(([date]) => date > dayOf(at - 7 * day, 'UTC')));
    schedules.change(it.id, { refusals: { ...lately, [today]: { ...lately[today], [why]: (lately[today]?.[why] ?? 0) + 1 } } });
    news('rounds');
    if (why === 'paused') throw new Refusal(409, 'paused', 'This schedule is switched off.');
    if (why === 'time') throw new Refusal(401, 'too-old', 'The time of this call is more than 5 minutes from now.');
    throw new Refusal(401, 'wrong-key', 'The signature does not fit.');
  }

  function call(id: string, given: Call): 'taken' | 'known' {
    const it = schedules.get(id);
    // Whoever calls learns no more of one that is not called than of one that is not there.
    if (!it?.secret) throw none();
    const fault = faultOf(given, it.secret, now());
    if (fault) refuseCall(it, fault);
    const state = store.inOne(() => {
      if (scheduleRuns.hasCall(id, given.number)) return 'known';
      if (!get(id).isOn) return 'paused';
      addRun({ scheduleId: id, why: 'call', dueAt: now(), state: 'due', event: textOfCall(given) || null, callNumber: given.number });
      return 'taken';
    });
    if (state === 'paused') return refuseCall(it, 'paused');
    if (state === 'taken') {
      news('rounds');
      look();
    }
    return state;
  }

  // ---- What is shown

  function lineOfRun(run: RunRow): RoundRun {
    const { scheduleId, event, callNumber, place, messageId, wasUnread, usedShare, usedTokens, ...shown } = run;
    const isRunning = run.state === 'running';
    const used = isRunning ? goals.spentBy(scheduleRuns.family(run.chatId!), run.beganAt!) : { share: usedShare, tokens: usedTokens };
    const isPassed = run.state === 'over' && !['done', 'quiet', 'waits', 'stopped'].includes(run.how!);
    return {
      ...shown, used,
      isAsking: isRunning && store.chats.get(run.chatId!)!.state === 'asking',
      // Without what it brought an event cannot be done again: whoever sent it sends it once more.
      again: isPassed && (run.why === 'time' || run.why === 'hand'),
    };
  }

  function line(it: ScheduleRow): Schedule {
    const { nextAt, countsFrom, secret, marks, refusals, total, ...shown } = it;
    const all = scheduleRuns.ofSchedule(it.id);
    const { runs: count, share, tokens } = total;
    const open = all.find(({ state }) => state !== 'over' && state !== 'due') ?? all.find(({ state }) => state === 'due');
    const last = all.find(({ state }) => state === 'over');
    const running = open ? lineOfRun(open) : null;
    const calls: Record<string, number> = {};
    for (const [date, whys] of Object.entries(refusals)) if (date > dayOf(now() - 7 * day, 'UTC')) for (const [why, times] of Object.entries(whys)) calls[why] = (calls[why] ?? 0) + times;
    return {
      ...shown,
      isOver: it.begins.kind === 'once' && !it.isOn && nextTimes(it.begins, it.zone, now(), 1).length === 0,
      next: nextAt === null ? [] : [nextAt, ...nextTimes(it.begins, it.zone, nextAt, 2)],
      running,
      last: last ? lineOfRun(last) : null,
      runs: count,
      used: { share: share === null && !plans[it.adapter] ? null : (share ?? 0) + (running?.used.share ?? 0), tokens: tokens + (running?.used.tokens ?? 0) },
      refusedCalls: Object.entries(calls).map(([why, times]) => ({ why: why as Schedule['refusedCalls'][number]['why'], count: times })),
    };
  }

  function keyOf(id: string) {
    const { secret } = get(id);
    if (!secret) throw new Refusal(409, 'not-called', 'This schedule is not called from outside.');
    const own = `${address}/api/rounds/${id}/call`;
    return { address: own, key: secret, example: exampleOf(own) };
  }

  return {
    /** Takes up what the last core left, once its chats are there again. */
    begin(): void {
      if (isClosed) return;
      hasBegun = true;
      runs.begin();
      look();
    },
    lines: (projectId: string | null = null): Schedule[] => schedules.list().filter((it) => projectId === null || it.projectId === projectId).map(line),
    line: (id: string): Schedule => line(get(id)),
    runs: (id: string): RoundRun[] => scheduleRuns.ofSchedule(get(id).id).map(lineOfRun),
    times(begins: Begins, zone: string): number[] {
      checkBegins(begins, zone);
      const next = nextTimes(begins, zone, now(), 3);
      if (begins.kind === 'once' && next.length === 0) throw new Refusal(409, 'passed', 'This time has passed.');
      return next;
    },
    make: (wish: Wish) => make(wish),
    change, setOn, runNow, remove, decide, call, keyOf,
    newKeyOf(id: string) {
      keyOf(id);
      schedules.change(id, { secret: newKey(), changedAt: now() });
      return keyOf(id);
    },
    /** What an agent wants; nothing of it holds before a person has agreed. */
    async propose(chatId: string, wish: Omit<Wish, 'isOn'>): Promise<Schedule> {
      const id = await make({ ...wish, isOn: false }, { chatId, at: now(), change: null });
      tell(get(id), say('round.proposes'), chatId);
      return line(get(id));
    },
    async proposeChange(chatId: string, id: string, part: ScheduleChange): Promise<Schedule> {
      const it = get(id);
      if (it.proposal && !it.proposal.change) throw new Refusal(409, 'proposed', 'The person has not agreed to this schedule yet.');
      const wish = { ...it, ...part };
      checkBegins(wish.begins, wish.zone);
      await check(wish, it);
      schedules.change(id, { proposal: { chatId, at: now(), change: part } });
      news('rounds');
      tell(it, say('round.proposes'), chatId);
      return line(get(id));
    },
    heard: (chatId: string, event: AgentEvent): void => runs.heard(chatId, event),
    /** The way to the person: rings on their devices, and whether they have a chat before them. */
    toPerson(way: { ring(word: Word): void; sees(chatId: string): boolean }): void {
      ring = way.ring;
      untold.splice(0).forEach(ring);
      runs.onSight(way.sees);
    },
    async close(): Promise<void> {
      isClosed = true;
      deaf();
      callOff();
      await Promise.all([runs.close(), asking]);
    },
  };
}
