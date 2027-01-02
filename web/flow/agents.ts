import type { Flow, FlowAct, FlowAsk } from '../../protocol/stats.ts';
import { ownTool } from '../chat/own-tools.ts';
import { helpersTold } from '../crew/told-as.ts';
import { joined, lengthOf, without, type Axis, type Span } from './axis.ts';

export type FlowTurn = Flow['turns'][number];
export type FlowChat = Flow['chats'][number];

/** What a person asked for once and all that came of it: also the turns its agent woke for by itself, such as when a helper was done. */
export interface Part {
  /** Null: the whole chat, or the whole goal. */
  id: string | null;
  asked: FlowTurn | null;
  from: number;
  to: number;
}

/** Nobody asked for it anew: the agent woke, or was told how its helpers fared. */
const goesOn = ({ asked, byApp }: FlowTurn) => asked === null || (byApp === true && helpersTold({ from: 'app', text: asked }).length > 0);

/** Those of the chat it is about, the newest first. */
export function partsOf({ turns, chats }: Pick<Flow, 'turns' | 'chats'>): Part[] {
  const mine = turns.filter(({ chatId }) => chatId === chats[0]?.chatId);
  const begins = mine.filter((turn, at) => at === 0 || !goesOn(turn));
  // The first one has also what stands before it, such as a helper that was begun by hand.
  return begins.map((turn, at): Part => ({ id: turn.id, asked: turn, from: at === 0 ? -Infinity : turn.from, to: begins[at + 1]?.from ?? Infinity })).reverse();
}
export const all: Part = { id: null, asked: null, from: -Infinity, to: Infinity };

export interface Agent {
  /** The id of its chat; of a helper an agent has in itself, which has no chat, that of its act behind it. */
  key: string;
  chat: FlowChat;
  /** That act. */
  act: FlowAct | null;
  parent: Agent | null;
  depth: number;
  turns: FlowTurn[];
  acts: FlowAct[];
  asks: FlowAsk[];
  /** When it waited for an answer, or the computer slept. */
  pauses: Span[];
  /** When it was at work, without the time it waited for an answer or the computer slept. */
  worked: Span[];
  from: number;
  /** Null: it is still at work. */
  to: number | null;
  /** Somebody it called is: it is not through, though its turn is over. */
  awaits: boolean;
}

/** Everyone who had a part in this, each helper under whoever called it, in the order they came. `live`: acts whose work goes on behind them. */
export function agentsOf(flow: Pick<Flow, 'chats' | 'turns' | 'acts' | 'asks'>, part: Part, now: number, live: ReadonlySet<string>): Agent[] {
  const isIn = ({ from, to = 0 }: { from: number; to?: number | null }) => (from >= part.from && from < part.to) || (to === null && part.to === Infinity);
  const found = new Map<string, Agent>();
  const make = (key: string, chat: FlowChat, act: FlowAct | null): Agent => ({ key, chat, act, parent: null, depth: 0, turns: [], acts: [], asks: [], pauses: [], worked: [], from: act?.from ?? Infinity, to: 0, awaits: false });
  for (const chat of flow.chats) found.set(chat.chatId, make(chat.chatId, chat, null));
  const inside = (chatId: string, actId: string) => `${chatId}/${actId}`;
  const acts = flow.acts.filter(isIn);
  for (const act of acts) if (act.kind === 'helper' && found.has(act.chatId)) found.set(inside(act.chatId, act.id), make(inside(act.chatId, act.id), found.get(act.chatId)!.chat, act));

  for (const turn of flow.turns) if (isIn(turn)) found.get(turn.chatId)?.turns.push(turn);
  for (const act of acts) (found.get(inside(act.chatId, act.parent ?? '')) ?? found.get(act.chatId))?.acts.push(act);
  for (const ask of flow.asks) if (isIn(ask)) found.get(ask.chatId)?.asks.push(ask);

  const agents = [...found.values()].filter(({ chat, act, turns }) => act !== null || turns.length > 0 || (chat.parentChatId !== null && isIn({ from: chat.from })));
  const there = new Map(agents.map((one) => [one.key, one]));
  for (const one of agents) {
    const { chat, act, turns } = one;
    // One without a chat waits when the chat it is in does.
    const its = act ? there.get(chat.chatId) : one;
    one.pauses = its ? [...its.asks.map(({ from, to }) => ({ from, to: to ?? now })), ...its.turns.flatMap(({ slept }) => slept ?? [])] : [];
    one.parent = there.get(act ? inside(chat.chatId, act.parent ?? '') : (chat.parentChatId ?? '')) ?? (act ? there.get(chat.chatId) : null) ?? null;
    if (act) {
      const isLive = act.state === 'running' || live.has(act.id) || one.acts.some(({ state }) => state === 'running');
      one.to = isLive ? null : Math.max(act.to ?? act.from, ...one.acts.map((its) => its.to ?? its.from));
      one.worked = without([{ from: act.from, to: one.to ?? now }], one.pauses);
    } else {
      one.from = Math.min(chat.parentChatId !== null && isIn({ from: chat.from }) ? chat.from : Infinity, ...turns.map(({ from }) => from));
      one.to = turns.some(({ to }) => to === null) ? null : Math.max(one.from, ...turns.map(({ to }) => to!));
      one.worked = without(turns.map(({ from, to }) => ({ from, to: to ?? now })), one.pauses);
    }
  }
  for (const one of agents) if (one.to === null) for (let up = one.parent; up; up = up.parent) up.awaits = true;

  // Each under its own, and those that came first above.
  const below = Map.groupBy(agents.sort((a, b) => a.from - b.from), ({ parent }) => parent);
  const inOrder = (parent: Agent | null, depth: number): Agent[] => (below.get(parent) ?? []).flatMap((one) => [Object.assign(one, { depth }), ...inOrder(one, depth + 1)]);
  const order = new Map(flow.chats.map(({ chatId }, at) => [chatId, at]));
  below.get(null)?.sort((a, b) => order.get(a.chat.chatId)! - order.get(b.chat.chatId)!);
  return inOrder(null, 0);
}

export const timeOf = ({ worked }: Agent): number => lengthOf(worked);
/** Of all of them together: what several did at once is one time. */
export const timeOfAll = (agents: Agent[]): number => lengthOf(joined(agents.flatMap(({ worked }) => worked)));

interface Cost { tokens: number; share: number | null; /** What a key paid; null: not known. */ price: number | null; byKey: boolean }
export function costOf(turns: FlowTurn[]): Cost {
  const paid = turns.filter(({ byKey }) => byKey);
  const shares = turns.flatMap(({ share }) => (share === null ? [] : [share]));
  return {
    tokens: turns.reduce((sum, { tokens }) => sum + tokens, 0), share: shares.length === 0 ? null : shares.reduce((sum, one) => sum + one),
    price: paid.reduce<number | null>((sum, { price }) => (sum === null || price === null ? null : sum + price), 0), byKey: paid.length > 0,
  };
}

export type Kind = 'work' | 'now' | 'waits' | 'failed';
export interface Stretch { kind: Kind; from: number; to: number }
/** Into this many parts a lane is cut: more could not be seen, and ten thousand acts cost no more to draw than ten. */
export const cuts = 300;

/** It only waits for those it has called. */
export const isWaiting = ({ kind, text }: FlowAct) => kind === 'helper' || (kind === 'other' && /_wait$/.test(ownTool('other', text) ?? ''));

/** When it did something itself: not while it only waited for those it had called. */
export function activeOf({ worked, acts, act, to }: Agent): Span[] {
  if (act) return worked;
  const end = to ?? worked.at(-1)?.to ?? 0;
  const spansOf = (some: FlowAct[]) => some.map((one) => ({ from: one.from, to: one.to ?? end }));
  return without(worked, without(spansOf(acts.filter(isWaiting)), spansOf(acts.filter((one) => !isWaiting(one)))));
}
/** What stands in the lane of one agent, in parts of `cuts`. */
export function laneOf({ worked, acts, asks, act, to }: Agent, axis: Axis, now: number): Stretch[] {
  const lanes = { work: new Uint8Array(cuts), waits: new Uint8Array(cuts), failed: new Uint8Array(cuts) };
  const fill = (lane: keyof typeof lanes, { from, to: until }: { from: number; to: number | null }, value = 1) => {
    if ((until ?? now) < axis.from || from > axis.to) return;
    const first = Math.min(cuts - 1, Math.floor(axis.place(from) * cuts));
    lanes[lane].fill(value, first, Math.max(first + 1, Math.ceil(axis.place(until ?? now) * cuts)));
  };
  for (const span of worked) fill('work', span);
  // While it only waits for others it does nothing itself, though its turn goes on.
  const turned = lanes.work.slice();
  if (!act) {
    for (const one of acts) if (isWaiting(one)) fill('work', one, 0);
    for (const one of acts) if (!isWaiting(one)) fill('work', one);
    // An act may go over a night.
    for (let n = 0; n < cuts; n++) if (!turned[n]) lanes.work[n] = 0;
  }
  for (const ask of asks) if (ask.by !== 'app' && ask.by !== 'agent') { fill('waits', ask); fill('work', ask, 0); }
  for (const one of acts) if (one.state === 'failed') fill('failed', { from: one.to ?? one.from, to: one.to ?? one.from });
  const found = (Object.keys(lanes) as (keyof typeof lanes)[]).flatMap((kind) => {
    const some: Stretch[] = [];
    for (let n = 0; n < cuts; n++) {
      if (!lanes[kind][n]) continue;
      if (n > 0 && lanes[kind][n - 1]) some.at(-1)!.to = n + 1;
      else some.push({ kind, from: n, to: n + 1 });
    }
    return some;
  });
  const last = found.findLast(({ kind }) => kind === 'work');
  if (to === null && last && last.to >= cuts - 1) last.kind = 'now';
  return found;
}

/** Those of a long list that are drawn at first: whoever is at work or waits, with whoever called them, and then the first ones. */
export function shownFirst(agents: Agent[], most: number, also: string | null): Agent[] {
  if (agents.length <= most + 1) return agents;
  const wanted = new Set<Agent>();
  const want = (one: Agent | null) => { for (let its = one; its; its = its.parent) wanted.add(its); };
  want(agents.find(({ key }) => key === also) ?? null);
  for (const one of agents) if (one.to === null || one.asks.some(({ to }) => to === null)) want(one);
  for (const one of agents) if (wanted.size < most) want(one);
  return agents.filter((one) => wanted.has(one));
}
