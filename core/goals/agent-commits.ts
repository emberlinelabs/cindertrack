import { order } from '../../protocol/orders.ts';
import type { Action } from '../../protocol/wire.ts';
import { changes, commitOf, contains } from '../git/look.ts';
import type { Stuck } from '../git/stuck.ts';
import type { Store } from '../store/open.ts';
import type { GoalNow } from './book.ts';
import type { Goals } from './goals.ts';
import type { Sight } from './sight.ts';
import { Refused } from './states.ts';
import { branchOf, filesIn, topOf } from './tree.ts';

export type Press = Pick<Extract<Action, { type: 'goal-land' }>, 'seen' | 'also' | 'bring' | 'commitMessage' | 'commits'>;

/** What was pressed, until it lands or is called off. */
interface Pressed {
  press: Press;
  round: number;
  /** The message that asks for the commit. */
  orderId: string;
  /** What was checked out: its branch, null for none, and its commit. */
  branch: string | null;
  head: string;
  /** What the files were, by their names. */
  ids: Record<string, string>;
}
/** What the agent is to commit, and what stood there before. */
export interface Asked extends Pick<Pressed, 'branch' | 'head'> {
  sight: Sight;
  open: string[];
}
/** The setting of a goal whose agent is to commit first. */
const toCommit = 'toCommit';
/** One that was sent back meanwhile and is ready again was not pressed in this round. */
export const commitsFirst = (store: Store, { id, round }: { id: string; round: number }): boolean => (store.settings.get(id, toCommit) as Pressed | null)?.round === round;

/** So many files an order names; the agent finds the others by itself. */
const mostNamed = 60;

export interface AgentCommitsPorts {
  store: Store;
  goals: Pick<Goals, 'get' | 'see' | 'mayGoOn'>;
  isBusy(chatId: string): boolean;
  /** The app's own words to an agent. Gives back the id of the message. */
  send(chatId: string, text: string): string;
  /** Takes a message back that has not gone out yet. */
  unsend(chatId: string, messageId: string): void;
  nameOf(adapter: string): Promise<string>;
  /** It has not landed, and why. */
  notLanded(goal: GoalNow, why: Stuck & { kind: 'committer' } | string): void;
  /** The way of every press, now that all of it is committed. Called off meanwhile (`isStill`), nothing is written. */
  land(goalId: string, press: Press, isStill: () => boolean): Promise<void>;
}

/** The files a landing would have to commit: all of a worktree that is the goal's, else those of the goal alone. */
export async function openOf(goal: Pick<GoalNow, 'branch'>, top: string, files: string[]): Promise<string[]> {
  const open = [...new Set((await changes(top)).map(({ path }) => path))];
  return goal.branch === null ? open.filter((file) => files.includes(file)) : open;
}

/** Where the person wants the agent to commit its work itself: it is asked to, and what it did is looked at before anything is merged. */
export function agentCommitsOn({ store, goals, isBusy, send, unsend, nameOf, notLanded, land }: AgentCommitsPorts) {
  const pressedOf = (goalId: string) => store.settings.get(goalId, toCommit) as Pressed | null;
  const forget = (goalId: string) => store.settings.set(goalId, toCommit, null);
  const idsOf = ({ own, apart }: Sight, also: string[]) => Object.fromEntries([...own, ...apart.filter(({ path }) => also.includes(path))].map(({ path, id }) => [path, id]));
  /** Whoever looks at the goal is told, though it stays ready. */
  const stir = (goalId: string) => store.goals.change(goalId, { state: goals.get(goalId).state });

  /** The order waits behind something else, or more was said to the agent: the end of that comes too. What Stop holds, or is for later, is not waited for. */
  function hasMore(chatId: string, orderId: string): boolean {
    if (isBusy(chatId)) return true;
    const { queue, queueHeld } = store.chats.lines().find(({ id }) => id === chatId)!;
    return queue.some(({ id, later }) => id === orderId || (!queueHeld && !later));
  }

  async function lookAt(goalId: string): Promise<void> {
    const pressed = pressedOf(goalId);
    const goal = store.goals.get(goalId) as GoalNow | null;
    if (!pressed) return;
    if (!goal || goal.round !== pressed.round || (goal.state !== 'ready' && goal.state !== 'working')) return forget(goalId);
    const chatId = goal.leadChatId;
    if (hasMore(chatId, pressed.orderId)) return;
    const isStill = () => pressedOf(goalId)?.orderId === pressed.orderId && !hasMore(chatId, pressed.orderId);
    const why = await whyNot(goal, pressed);
    if (!isStill()) return;
    if (why === null) return land(goalId, pressed.press, isStill).catch((error) => {
      if (!(error instanceof Refused)) throw error;
      if (isStill()) store.inOne(() => { forget(goalId); notLanded(goal, error.text); });
    });
    store.inOne(() => {
      forget(goalId);
      if (goals.get(goalId).endedAt !== null) return;
      if ('kind' in why) notLanded(goals.get(goalId), why);
      else if (why.changed.length > 0) mend(goalId, why.changed);
      stir(goalId);
    });
  }

  /** What was changed on the way has to be shown anew. Whoever has pressed Stop is asked first. */
  function mend(goalId: string, files: string[]): void {
    try {
      goals.mayGoOn(goals.get(goalId).leadChatId);
    } catch {
      return;
    }
    send(goals.get(goalId).leadChatId, order('unproven', { files: files.join(', ') }));
  }

  /** Null: all of it is committed, as it was shown. */
  async function whyNot(goal: GoalNow, { press, branch, head, ids }: Pressed): Promise<(Stuck & { kind: 'committer' }) | { changed: string[] } | null> {
    const agent = await nameOf(store.chats.get(goal.leadChatId)!.adapter);
    const says = (why: 'not' | 'open' | 'stray', files: string[] = []) => ({ kind: 'committer' as const, why, agent, files });
    const sight = (await goals.see(goal.id))!;
    const isDone = store.api.lastTurn(goal.leadChatId)?.body.how === 'done';
    const also = (press.also ?? []).map(({ path }) => path);
    const now = idsOf(sight, also);
    const names = [...new Set([...Object.keys(ids), ...Object.keys(now)])];
    // The goal went back to work by that already, and has said so in its chat.
    if (goals.get(goal.id).state !== 'ready') return { changed: isDone ? names.filter((name) => ids[name] !== now[name]) : [] };
    const top = await topOf(goal.folder);
    const tip = top && (await commitOf(top, 'HEAD'));
    if (!isDone || !top || !tip || (await branchOf(top)) !== branch) return says('not');
    const open = await openOf(goal, top, [...names, ...sight.written]);
    if (open.length > 0) return says(tip === head ? 'not' : 'open', open);
    // In a worktree of its own it may have put its own commits together anew; in the person's checkout theirs lie below.
    if (!(await contains(top, tip, goal.branch === null ? head : (goal.base ?? head)))) return says('not');
    // By what was pressed: a file of theirs that it has committed may count as the goal's by now.
    const stray = (await filesIn(top, head, tip)).map(({ path }) => path).filter((path) => !(path in ids) && !sight.written.includes(path));
    return stray.length > 0 ? says('stray', stray) : null;
  }

  return {
    isOn(goalId: string): boolean {
      const goal = goals.get(goalId);
      return goal.state === 'ready' && commitsFirst(store, goal);
    },
    /** Asks the agent for the commit. To be called in one with the last look at what was pressed. */
    begin(goalId: string, press: Press, { sight, open, branch, head }: Asked): void {
      const { leadChatId, round } = goals.get(goalId);
      const files = open.length > mostNamed ? `${open.slice(0, mostNamed).join(', ')}, and ${open.length - mostNamed} more of this goal` : open.join(', ');
      store.inOne(() => {
        const orderId = send(leadChatId, order('commit', { files }));
        store.settings.set(goalId, toCommit, { press, round, orderId, branch, head, ids: idsOf(sight, (press.also ?? []).map(({ path }) => path)) } satisfies Pressed);
        store.settings.set(goalId, 'stuck', null);
        stir(goalId);
      });
    },
    /** A turn of this chat is over. */
    async turnOver(chatId: string): Promise<void> {
      for (const { scope } of store.settings.ofName(toCommit)) if (store.goals.get(scope)?.leadChatId === chatId) await lookAt(scope);
    },
    /** For a core that has just begun: the last one may have ended between the commit and the landing. */
    async resume(): Promise<void> {
      for (const { scope } of store.settings.ofName(toCommit)) await lookAt(scope);
    },
    forget,
    /** The person says no. What is committed stays so. */
    callOff(goalId: string): void {
      const pressed = pressedOf(goalId);
      if (!pressed) return;
      store.inOne(() => {
        forget(goalId);
        stir(goalId);
      });
      unsend(goals.get(goalId).leadChatId, pressed.orderId);
    },
  };
}
