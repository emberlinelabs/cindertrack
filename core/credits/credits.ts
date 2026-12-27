import type { Adapter } from '../../adapters/contract.ts';
import { CreditsWishSchema, HowSchema, type Credits, type CreditsWish } from '../../protocol/credits.ts';
import type { AgentEvent, Answer } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { order } from '../../protocol/orders.ts';
import type { Topic } from '../../protocol/wire.ts';
import { z } from 'zod';
import type { Payer } from '../chats/chats.ts';
import { takeAnswer } from '../chats/own-ask.ts';
import type { Queue } from '../chats/queue.ts';
import { refuse } from '../chats/refuse.ts';
import type { Said } from '../../protocol/said.ts';
import { costOf } from '../stats/prices.ts';
import type { Chat } from '../store/chats.ts';
import type { CreditRun } from '../store/credits.ts';
import type { Store } from '../store/open.ts';
import { tagOf, wordsIn, type Say } from '../words/words.ts';
import { keysOfCredits } from './keys.ts';
import { stepOf, wallOn, type Purse } from './wall.ts';

/** While the person has not said how much: enough for a day's work, and not much to lose. */
const firstBound = 10;
/** From this part of the bound on they are told once. */
const nearly = 0.8;
/** So many of the last turns say what one of this chat costs. */
const looksBack = 10;

const KeptSchema = z.object({
  how: HowSchema.default('ask'),
  given: z.number().nullable().default(null),
  endsOn: z.string().nullable().default(null),
  bound: z.number().nullable().default(null),
  /** What was paid before does not count: that was of credits that are gone. */
  since: z.number().default(0),
  isTold: z.boolean().default(false),
  trouble: z.enum(['refused', 'empty']).nullable().default(null),
});
type Kept = z.infer<typeof KeptSchema>;
type Ending = Extract<AgentEvent, { type: 'turn-over' }>;

export interface CreditsPorts {
  store: Store;
  home: string;
  adapterOf(agent: string): Promise<Adapter>;
  environment(of: { agent: string }): NodeJS.ProcessEnv;
  language(): string;
  now(): number;
  news(...topics: Topic[]): void;
  chats(): { queue: Queue; say(chatId: string, level: 'info' | 'warning', what: (say: Say, said: Said) => string): void; care(chatId: string): void };
}

const askPrefix = 'app:credits:';
export const isAboutCredits = (askId: string): boolean => askId.startsWith(askPrefix);

/**
 * Chats that go on by key when the plan is used up. What an agent's provider offers stands with the agent (`Adapter.credits`), how the person
 * wants it in a row of the settings, the money in `wall.ts`, the key in a file of its own.
 */
export function createCredits({ store, home, adapterOf, environment, language, now, news, chats }: CreditsPorts) {
  const { credits: rows, settings } = store;
  const wall = wallOn({ store, now });
  const keys = keysOfCredits(home);
  /** Of the agents that were asked for so far. A chat that goes by key has had its agent loaded. */
  const offers = new Map<string, NonNullable<Adapter['credits']> | null>();
  /** Chats that wait until others have ended their turn. */
  const waiting = new Set<string>();

  const rowOf = (agent: string) => `credits:${agent}`;
  const keptOf = (agent: string): Kept => KeptSchema.safeParse(settings.get('all', rowOf(agent)) ?? {}).data ?? KeptSchema.parse({ how: 'never' });
  const keep = (agent: string, part: Partial<Kept>) => settings.set('all', rowOf(agent), { ...keptOf(agent), ...part });
  const offerOf = async (agent: string) => {
    if (!offers.has(agent)) offers.set(agent, await adapterOf(agent).then((adapter) => adapter.credits ?? null, (error: Error & { code?: string }) => (error.code === 'no-agent' ? refuse('no-agent', error.message) : Promise.reject(error))));
    return offers.get(agent)!;
  };

  /** At the beginning of the day, which is what is sure. */
  const endOf = (endsOn: string) => new Date(`${endsOn}T00:00`).getTime();
  const isOver = ({ endsOn }: Kept) => endsOn !== null && now() >= endOf(endsOn);
  const purseOf = (agent: string, kept = keptOf(agent)): Purse | null => {
    const key = keys.get(agent);
    return key === null ? null : { keyMark: keys.markOf(key), since: kept.since, most: Math.min(kept.bound ?? firstBound, kept.given ?? Infinity) };
  };
  /** What a chat may go on with now; null: with nothing. */
  function open(agent: string): { purse: Purse; kept: Kept; sizes: NonNullable<Adapter['credits']> } | null {
    const kept = keptOf(agent);
    const [purse, sizes] = [purseOf(agent, kept), offers.get(agent)];
    return purse && sizes && kept.how !== 'never' && kept.trouble === null && !isOver(kept) ? { purse, kept, sizes } : null;
  }

  const money = (value: number) => new Intl.NumberFormat(tagOf(language()), { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', trailingZeroDisplay: 'stripIfInteger' }).format(value);
  const timeOf = (at: number) => new Date(at).toLocaleString(tagOf(language()), { hour: '2-digit', minute: '2-digit', ...(at - now() > 20 * 3_600_000 && { weekday: 'long' }) });
  const say = (chatId: string, level: 'info' | 'warning', what: (say: Say, said: Said) => string) => chats().say(chatId, level, what);
  const changed = () => news('credits');
  const inTotal = (agent: string, purse: Purse) => ({ spent: money(wall.stand(agent, purse).spent), most: money(purse.most) });

  /** When the plan is there again; null: nobody knows. */
  const planBack = ({ limits }: Chat): number | null => {
    const at = Math.max(...(limits ?? []).filter(({ blocked }) => blocked).map(({ resetsAt }) => resetsAt ?? Infinity));
    return Number.isFinite(at) ? at : null;
  };

  function closeQuestions(agent: string, chatId?: string): void {
    for (const { chatId: its, askId } of rows.asked(agent, chatId)) store.asks.close(its, askId, now());
  }
  /** Back to the plan. `isHeld`: what is written there waits until that begins anew. */
  function off(chatId: string, isHeld: boolean): void {
    waiting.delete(chatId);
    if (!rows.off(chatId)) return;
    if (isHeld) chats().queue.waitForPlan(chatId, now());
    changed();
  }

  function turnOn(chat: Chat): void {
    rows.on(chat.id, planBack(chat));
    chats().queue.carryOn(chat.id, order('otherPay'));
    changed();
  }

  /** The most of what is left does not reach for another step, and nobody will give any back. */
  function sayFull(chatId: string, agent: string, purse: Purse, least: number): void {
    const { spent, most } = inTotal(agent, purse);
    say(chatId, 'warning', (say) => say('credits.full', { spent, most, step: money(least) }));
  }

  // ---- The plan is used up

  function atLimit(chat: Chat): void {
    const { id, adapter } = chat;
    const now = open(adapter);
    if (!now) return;
    const { purse, kept, sizes } = now;
    const { free, running } = wall.stand(adapter, purse);
    const least = stepOf(sizes, chat.context?.used ?? null, [chat.model ?? chat.options.model]) * 1.1;
    if (free < least && running.length === 0) return sayFull(id, adapter, purse, least);
    // What a chat has others do is part of what was said yes to there.
    const isAgreed = store.chats.lineage(id).some((one) => one !== id && rows.onOf(one) !== null);
    if (kept.how === 'self' || isAgreed) {
      if (store.outbox.isStopped(id)) return;
      const { spent, most } = inTotal(adapter, purse);
      say(id, 'info', (say) => say('credits.goesOn', { spent, most }));
      return turnOn(chat);
    }
    if (chat.parentChatId === null) ask(chat, purse);
  }

  function ask(chat: Chat, purse: Purse): void {
    const { id, adapter, context, background } = chat;
    const say = wordsIn(language());
    const until = planBack(chat);
    const model = chat.model ?? chat.options.model ?? '';
    const turns = store.stats.turnsOf([id]).filter(({ to, used }) => to !== null && used.output > 0).slice(-looksBack);
    const costs = turns.flatMap(({ used, model: its }) => costOf(used, its ?? model) ?? []);
    const again = context && costOf({ input: 0, cacheRead: 0, cacheWritten: context.used, output: 0 }, model);
    const text = [
      until === null ? say('credits.ask') : say('credits.askUntil', { time: timeOf(until) }),
      again && say('credits.readsAgain', { price: money(again) }),
      costs.length > 0 && say('credits.eachTurn', { price: money(costs.reduce((sum, one) => sum + one, 0) / costs.length) }),
      say('credits.spent', inTotal(adapter, purse)),
      background.length > 0 && say('credits.endsBackground'),
    ].filter(Boolean).join(' ');
    const options = [{ id: 'yes', label: say('credits.yes') }, ...(context && offers.get(adapter) ? [{ id: 'fold', label: say('credits.fold') }] : []), { id: 'no', label: say('credits.no') }];
    store.asks.put(id, `${askPrefix}${newId()}`, { kind: 'question', from: 'app', questions: [{ id: 'go', text, options, many: false, free: false }] }, now());
  }

  function answer(chatId: string, askId: string, given: Answer, by: string): void {
    const picked = given.kind === 'replies' ? (given.replies.go?.options ?? []) : null;
    if (!picked || picked.some((one) => !['yes', 'fold', 'no'].includes(one))) refuse('wrong-answer', 'This is no answer to that question.');
    store.inOne(() => {
      if (!takeAnswer(store, chatId, askId, given, by, now())) return;
      const chat = store.chats.get(chatId)!;
      if (picked[0] !== 'yes' && picked[0] !== 'fold') return;
      if (!open(chat.adapter)) refuse('cannot', 'This chat cannot go on by key now. The settings of the agent say why.');
      // Their yes ends a Stop of theirs too.
      chats().queue.goOn(chatId);
      if (picked[0] === 'fold') store.outbox.command(chatId, { type: 'fold' }, now());
      turnOn(chat);
    });
  }

  // ---- What a run costs

  /** Its turn ends once the act that runs is over; what comes next begins with what is free then. */
  function endIfFull(run: CreditRun): void {
    if (run.capped || !wall.isFull(run) || !store.chats.get(run.chatId)?.turnId) return;
    rows.change(run.id, { capped: true });
    chats().queue.pause(run.chatId);
  }

  function count(run: CreditRun, event: Extract<AgentEvent, { type: 'used' }>): void {
    const { adapter, chatId } = run;
    endIfFull(wall.count(run, event, offers.get(adapter)!, store.chats.get(chatId)!.context?.used ?? null));
    const [kept, purse] = [keptOf(adapter), purseOf(adapter)];
    changed();
    if (!purse || kept.isTold || wall.stand(adapter, purse).spent < nearly * purse.most) return;
    keep(adapter, { isTold: true });
    say(chatId, 'warning', (say) => say('credits.nearly', inTotal(adapter, purse)));
  }

  function turnOver(run: CreditRun, { how, error }: Ending): void {
    const { chatId, adapter } = run;
    const on = rows.onOf(chatId);
    // The key was taken back meanwhile.
    if (!on) return how === 'done' ? undefined : chats().queue.waitForPlan(chatId, now());
    const trouble = ({ authentication_failed: 'refused', billing_error: 'empty' } as const)[error?.code ?? ''];
    if (trouble) return fail(adapter, chatId, trouble);
    if (error?.code === 'limit') return off(chatId, true);
    if (how !== 'done' && (error?.code === 'budget_exhausted' || run.capped) && !store.outbox.isStopped(chatId)) {
      return chats().queue.carryOn(chatId, order('nextPart'));
    }
    if (on.until === null) off(chatId, false);
  }

  function fail(agent: string, chatId: string, trouble: NonNullable<Kept['trouble']>): void {
    keep(agent, { trouble });
    say(chatId, 'warning', (say) => say(`credits.${trouble}`));
    for (const one of rows.allOn(agent)) if (one === chatId || !rows.of(one)) off(one, true);
    changed();
  }

  // ---- What the person sets

  async function stand(agent: string): Promise<Credits | null> {
    const offer = await offerOf(agent);
    if (!offer) return null;
    const kept = keptOf(agent);
    const [key, purse] = [keys.get(agent), purseOf(agent, kept)];
    const { spent, held } = purse ? wall.stand(agent, purse) : { spent: 0, held: 0 };
    return {
      agent, how: kept.how, key: key && key.slice(-4), given: kept.given, endsOn: kept.endsOn, isOver: isOver(kept), spent, held, trouble: kept.trouble, pages: offer.pages,
      bound: { most: Math.min(kept.bound ?? firstBound, kept.given ?? Infinity), isOwn: kept.bound !== null },
      chats: rows.allOn(agent).map((id) => ({ id, waits: waiting.has(id) })),
    };
  }

  function change({ agent, again, ...wish }: CreditsWish): void {
    const kept = keptOf(agent);
    const next: Kept = { ...kept, ...wish, ...(again && { trouble: null }) };
    if (next.how === 'self' && next.bound === null) refuse('cannot', 'A chat goes on by itself only together with a bound in dollars that you have set.');
    if (next.bound !== null && next.given !== null && next.bound > next.given) refuse('cannot', 'The bound cannot be more than the credits you were given.');
    store.inOne(() => {
      // Credits do not outlive their day: those that came after it are counted from nothing. From that day and not from now, for a day that was only mistyped gives nothing back.
      if (isOver(kept) && !isOver(next)) Object.assign(next, { since: Math.max(kept.since, endOf(kept.endsOn!)), trouble: null, isTold: false });
      if (next.bound !== kept.bound || next.given !== kept.given) next.isTold = false;
      settings.set('all', rowOf(agent), next);
      const purse = purseOf(agent, next);
      if (purse) for (const run of wall.shrink(agent, purse)) endIfFull(run);
      if (next.how === 'never') leave(agent);
    });
    freeAgain();
    changed();
  }

  /** No chat of this agent goes by key any more; turns that run so end after their step. */
  function leave(agent: string): void {
    closeQuestions(agent);
    for (const chatId of rows.allOn(agent)) {
      const run = rows.of(chatId);
      off(chatId, !run);
      if (run && store.chats.get(chatId)!.turnId) chats().queue.pause(chatId);
    }
  }

  function freeAgain(): void {
    const all = [...waiting];
    waiting.clear();
    for (const chatId of all) chats().care(chatId);
  }

  const payer: Payer = {
    isRunning: (chatId) => rows.of(chatId) !== null,
    isOn(chatId) {
      const on = rows.onOf(chatId);
      return on !== null && (on.until === null || now() < on.until);
    },
    pay(chatId) {
      const on = rows.onOf(chatId);
      if (!on) return null;
      const chat = store.chats.get(chatId)!;
      if (on.until !== null && now() >= on.until) {
        off(chatId, false);
        say(chatId, 'info', (say) => say('credits.planBack'));
        return null;
      }
      const all = open(chat.adapter);
      if (!all) {
        off(chatId, true);
        return 'wait';
      }
      const taken = wall.take(chat, all.sizes, all.purse);
      if ('budget' in taken) {
        if (waiting.delete(chatId)) changed();
        return { budget: taken.budget, keyFile: keys.fileOf(chat.adapter) };
      }
      if ('wait' in taken) {
        waiting.add(chatId);
        changed();
        return 'wait';
      }
      off(chatId, true);
      sayFull(chatId, chat.adapter, all.purse, taken.least);
      return 'wait';
    },
    over(chatId, isRead) {
      const run = rows.of(chatId);
      if (!run) return;
      wall.end(run, isRead);
      changed();
      // After this step is written down.
      queueMicrotask(freeAgain);
    },
    hide: (value) => keys.hide(value, [...offers.keys()]),
  };

  return {
    payer,
    stand,
    async change(wish: CreditsWish): Promise<Credits | null> {
      if (!(await offerOf(wish.agent))) refuse('cannot', 'The provider of this agent has no credits that a key could pay with.');
      change(CreditsWishSchema.parse(wish));
      return stand(wish.agent);
    },
    async putKey(agent: string, key: string): Promise<Credits | null> {
      const offer = (await offerOf(agent)) ?? refuse('cannot', 'The provider of this agent has no credits that a key could pay with.');
      // The text of the error is of ours and has nothing of the key in it.
      await offer.check(key, environment({ agent })).catch((error: Error) => refuse('cannot', error.message));
      if (keys.get(agent) !== null && keys.get(agent) !== key) leave(agent);
      keys.put(agent, key);
      keep(agent, { trouble: null, isTold: false });
      changed();
      return stand(agent);
    },
    async takeKey(agent: string): Promise<Credits | null> {
      store.inOne(() => leave(agent));
      keys.remove(agent);
      changed();
      return stand(agent);
    },
    answer,
    /** To be called with every event of a chat, within the step that brings it into the rows. */
    heard(chatId: string, event: AgentEvent): void {
      if (!['used', 'turn-began', 'turn-over'].includes(event.type)) return;
      const run = rows.of(chatId);
      if (event.type === 'used') return void (run && count(run, event));
      const chat = store.chats.get(chatId)!;
      if (event.type === 'turn-began') {
        if (run) wall.asked(run);
        return closeQuestions(chat.adapter, chatId);
      }
      if (event.type !== 'turn-over') return;
      if (run) turnOver(run, event);
      else if (event.how === 'failed' && event.error?.code === 'limit') atLimit(chat);
    },
    /** Before the runners are taken up: what they tell has to be counted. */
    async load(): Promise<void> {
      for (const agent of new Set([...keys.agents(), ...rows.running().map(({ adapter }) => adapter)])) await offerOf(agent).catch((error) => console.error(`What ${agent} offers by key is not known:`, error));
    },
    /** After that: what is left open of a core that ended before its runner had been told anything. */
    settle(): void {
      store.inOne(() => {
        for (const run of rows.running()) if (store.chats.get(run.chatId)?.runOver !== false) wall.end(run, true);
      });
    },
  };
}
export type CreditsDesk = ReturnType<typeof createCredits>;
