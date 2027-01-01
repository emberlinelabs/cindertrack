import type { Asked } from '../../protocol/stats.ts';
import { workedIn } from '../../protocol/worked.ts';
import { askedIn } from '../goals/book.ts';
import { beginningOf } from '../permissions/beginning.ts';
import { nameOf } from '../permissions/shell.ts';
import { plain } from '../plain.ts';
import type { Store } from '../store/open.ts';

type Kind = Asked['most'][number]['kind'];
interface One {
  chatId: string;
  projectId: string;
  adapter: string;
  kind: Kind;
  /** The command, or the name of a tool nobody knows. Never an answer, and shown only as `named` makes it. */
  text: string;
  from: number;
  /** Null: it still waits. */
  to: number | null;
}

const mostListed = 30;
/** So many goals say what is usual. */
const fewest = 5;

/** What of a command may stand on a page: how it begins, where a rule could be offered for that, and else the program alone. A value may be a password. */
export function named(command: string): { what: string; rule: boolean } {
  const beginning = beginningOf(command);
  if (beginning) return { what: beginning.join(' '), rule: true };
  const words = command.trim().split(/\s+/);
  const first = words.findIndex((word) => !/^\w+=/.test(word));
  const program = nameOf(words[first]);
  const values = words.slice(0, first < 0 ? words.length : first).map((word) => `${word.slice(0, word.indexOf('='))}=…`);
  return { what: [...values, /^[\w.@+-]{1,40}$/.test(program) ? program : '', '…'].filter(Boolean).join(' '), rule: false };
}

/** What has cost the person attention in this time: what asked, how often, and how long agents waited for them. */
export function askedOf(store: Store, { from, to, projectId }: { from: number; to: number; projectId: string | null }): Asked {
  const isOf = (its: string) => projectId === null || its === projectId;
  const goals = store.goals.list().filter((goal) => isOf(goal.projectId));
  const landed = goals.filter(({ id, state, endedAt }) => state === 'done' && !store.settings.get(id, 'asIs') && endedAt !== null && endedAt >= from && endedAt < to);
  const oldest = Math.min(from, ...landed.map(({ createdAt }) => createdAt));

  const all: One[] = [
    ...store.stats.asks(oldest, to).filter((one) => isOf(one.projectId)),
    // What a goal has asked stands with the goal, for its question itself goes with the answer.
    ...goals.flatMap((goal) => askedIn(store, goal.id).filter(({ at }) => at >= oldest && at < to).map(({ at, until, command }): One => ({
      chatId: goal.leadChatId, projectId: goal.projectId, adapter: store.chats.get(goal.leadChatId)!.adapter, kind: command === undefined ? 'question' : 'run', text: command ?? '', from: at, to: until,
    }))),
  ];
  const shown = all.filter((one) => one.from >= from);

  // shortcut: a sleep is known only of a turn that was not over; what a goal asked after its turn counts the night too, until sleeps are kept by themselves.
  const sleeps = store.stats.sleeps(from);
  const waited = shown.reduce((sum, one) => sum + (one.to === null ? 0 : workedIn(one.from, one.to, sleeps)), 0);

  const groups = Map.groupBy(shown.map((one) => ({ ...one, ...(one.kind === 'run' ? named(one.text) : { what: one.kind === 'other' ? plain(one.text, 60) : '', rule: false }) })), ({ projectId: its, adapter, kind, what }) => JSON.stringify([its, adapter, kind, what]));
  const most = [...groups.values()]
    .map((some) => ({ what: some[0]!.what, kind: some[0]!.kind, adapter: some[0]!.adapter, projectId: some[0]!.projectId, count: some.length, last: Math.max(...some.map((one) => one.from)), rule: some[0]!.rule }))
    .sort((a, b) => b.count - a.count || b.last - a.last).slice(0, mostListed);

  return { count: shown.length, waited, perGoal: landed.length < fewest ? null : questionsOf(store, landed, all) / landed.length, most };
}

function questionsOf(store: Store, landed: { id: string; createdAt: number; endedAt: number | null }[], all: One[]): number {
  const byChat = Map.groupBy(all, ({ chatId }) => chatId);
  return landed.reduce((sum, goal) => {
    const chats = new Set(store.goalChats.ofGoal(goal.id).map(({ chatId }) => chatId));
    return sum + [...chats].flatMap((chatId) => byChat.get(chatId) ?? []).filter((one) => one.from >= goal.createdAt && one.from <= goal.endedAt!).length;
  }, 0);
}
