import type { ItemOf } from '../../protocol/items.ts';
import { orderIn } from '../../protocol/orders.ts';
import type { Flow, FlowAsk } from '../../protocol/stats.ts';
import { plans, shareOf, type Turn } from '../goals/budget.ts';
import { plain } from '../plain.ts';
import type { AskRow } from '../store/asks.ts';
import type { Store } from '../store/open.ts';
import { costOf } from './prices.ts';
import type { Scale } from './scale.ts';
import { tokensIn } from './stats.ts';

const mostActs = 10_000;
/** An address may not be longer than about this. */
const mostNext = 6000;
type FlowTurn = Turn & { id: string; how: ItemOf<'turn'>['body']['how']; byKey: boolean; seq: number; slept?: ItemOf<'turn'>['body']['slept'] };
type Meant = (span: { from: number; to: number | null }) => boolean;
type Mine = Pick<Flow['chats'][number], 'chatId' | 'role'>[];

function costs({ adapter, model, used, byKey, from }: FlowTurn, scale: Scale) {
  const share = shareOf(used, model, byKey ? null : (plans[adapter] ?? null));
  return { tokens: tokensIn(used), share: share === null ? null : share * scale(adapter, from), price: costOf(used, model ?? ''), byKey };
}

/** A chat on one line of time: what its agent and those that helped it did, and when they waited for somebody. Null: there is no such chat. */
export function flowOf(store: Store, chatId: string, scale: Scale, after?: string): Flow | null {
  return store.chats.get(chatId) ? flowOver(store, [{ chatId, role: null }], () => true, scale, after) : null;
}

/** The chats that made, read and tried a goal on one line of time, as far as they did so while it was open. Null: there is no such goal. */
export function flowOfGoal(store: Store, goalId: string, scale: Scale, after?: string): Flow | null {
  const goal = store.goals.get(goalId);
  if (!goal) return null;
  // One that came for several rounds is one chat still.
  const roles = new Map(store.goalChats.ofGoal(goalId).map(({ chatId, role }) => [chatId, role]));
  const mine = [...roles].flatMap(([chatId, role]) => (store.chats.get(chatId) ? [{ chatId, role }] : []));
  return flowOver(store, mine, ({ from, to }) => (to === null || to >= goal.createdAt) && (goal.endedAt === null || from <= goal.endedAt), scale, after);
}

function flowOver(store: Store, mine: Mine, isMeant: Meant, scale: Scale, after: string | undefined): Flow {
  const at = Date.now();
  const roles = new Map(mine.map(({ chatId, role }) => [chatId, role]));
  const ids = [...new Set([...roles.keys(), ...mine.flatMap(({ chatId }) => [...store.scheduleRuns.family(chatId)])])];
  const lines = new Map(store.chats.lines(ids).map((line) => [line.id, line]));
  const found = Map.groupBy(store.stats.turnsOf(ids), (turn) => turn.chatId);

  const turns = ids.flatMap((chatId) => {
    const all = found.get(chatId) ?? [];
    const askedIn = askedOf(store.stats.written(chatId), all);
    return all.filter(isMeant).map((turn) => ({ id: turn.id, chatId, asked: null, ...askedIn.get(turn.id), how: turn.how, from: turn.from, to: turn.to, model: turn.model, ...(turn.slept && { slept: turn.slept }), ...costs(turn, scale) }));
  }).sort((a, b) => a.from - b.from);
  const isAtRest = (chatId: string) => (found.get(chatId) ?? []).every(({ to }) => to !== null);
  const chats = ids.flatMap((chatId): Flow['chats'] => {
    const { parentChatId, title, adapter, options, createdAt } = lines.get(chatId)!;
    // A helper that neither began nor worked in the time of the goal has no part in it.
    if (!roles.has(chatId) && !turns.some((turn) => turn.chatId === chatId) && !isMeant({ from: createdAt, to: isAtRest(chatId) ? createdAt : null })) return [];
    const said = isAtRest(chatId) ? store.stats.lastSaid(chatId) : null;
    return [{ chatId, parentChatId, title, adapter, model: turns.findLast((turn) => turn.chatId === chatId)?.model ?? options.model, role: roles.get(chatId) ?? null, from: createdAt, said: said && plain(said, 160) }];
  });

  const stands = store.stats.stands(ids);
  const known = new Map((after ?? '').split(',').filter(Boolean).map((one) => { const [chatId, epoch, seq] = one.split('.'); return [chatId!, { epoch: Number(epoch), seq: Number(seq) }]; }));
  // What was taken back has to go from the page too.
  const whole = known.size === 0 || stands.some(({ chatId, epoch }) => known.has(chatId) && known.get(chatId)!.epoch !== epoch);
  const next = stands.map(({ chatId, epoch, seq }) => `${chatId}.${epoch}.${seq}`).join(',');
  return {
    at, chats, turns, whole, next: next.length > mostNext ? null : next,
    acts: ids.flatMap((chatId) => store.stats.acts(chatId, mostActs, whole ? 0 : known.get(chatId)?.seq)).filter(isMeant).sort((a, b) => a.from - b.from).slice(-mostActs),
    asks: ids.flatMap((chatId) => store.asks.ofChat(chatId)).map(askIn).filter(isMeant).sort((a, b) => a.from - b.from),
  };
}

function askIn({ chatId, askId, ask, answer, by, askedAt, answeredAt }: AskRow): FlowAsk {
  const its = { id: askId, chatId, kind: ask.kind, from: askedAt, to: answeredAt, by: answeredAt === null ? null : by === 'CinderTrack' ? 'app' as const : by?.startsWith('the agent of "') ? 'agent' as const : 'person' as const };
  if (answer?.kind === 'plan') return { ...its, allows: answer.agreed };
  if (answer?.kind === 'choice' && ask.kind === 'permission') {
    const allows = ask.choices.find(({ id }) => id === answer.choiceId)?.allows;
    return allows === undefined ? its : { ...its, allows };
  }
  if (answer?.kind !== 'replies' || ask.kind !== 'question') return its;
  const said = ask.questions.filter(({ secret }) => !secret).flatMap(({ id, options }) => {
    const reply = answer.replies[id];
    return reply ? [...reply.options.map((one) => options.find((option) => option.id === one)?.label), reply.text].filter(Boolean) : [];
  });
  return said.length > 0 ? { ...its, said: plain(said.join(', '), 160) } : its;
}

/** What the page needs to say it in its own words. The news of helpers and the task of one may be long: of the first who is told of, of the other how it begins. */
const headOf = (text: string) => text.match(/^(?:\(You know this already\.\) )?From CinderTrack.*$/gm)?.join('\n') ?? (orderIn(text) ? text : plain(text, 160));

type Written = ReturnType<Store['stats']['written']>;
/** Each message with its turn: the one it was written in, or the next one that came where it belongs to none. */
export function withTurns(written: Written, turns: Pick<FlowTurn, 'id' | 'seq'>[]): { one: Written[number]; id: string | undefined }[] {
  const inOrder = turns.toSorted((a, b) => a.seq - b.seq);
  let next = 0;
  return written.map((one) => {
    while (next < inOrder.length && inOrder[next]!.seq <= one.seq) next++;
    return { one, id: one.turnId ?? inOrder[next]?.id };
  });
}

/** By turn: the first thing written in it, or before it where that belongs to none. */
export function askedOf(written: Written, turns: Pick<FlowTurn, 'id' | 'seq'>[]): Map<string, Pick<Flow['turns'][number], 'asked' | 'byApp'>> {
  const asked = new Map<string, Pick<Flow['turns'][number], 'asked' | 'byApp'>>();
  for (const { one: { text, byApp }, id } of withTurns(written, turns)) {
    const [line = ''] = text.split('\n');
    if (id && !asked.has(id) && line.trim()) asked.set(id, byApp ? { asked: headOf(text), byApp: true } : { asked: plain(line, 160) });
  }
  return asked;
}
