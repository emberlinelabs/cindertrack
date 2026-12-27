import type { Clock } from '../chats/clock.ts';
import type { GoalRow } from '../store/goals.ts';
import type { Store } from '../store/open.ts';
import type { Goals } from './goals.ts';

interface LeftPorts {
  store: Store;
  goals: Pick<Goals, 'stoppedShort'>;
  clock: Clock;
  /** Its agent has a screen of its own, where the person speaks with it. */
  isHeld(chatId: string): boolean;
  /** An end is believed only once nothing has moved for so long: what ran in the background, or a helper's news, may set the agent going once more. */
  moment?: number;
}

/** For goals that would say they are at work while nobody works for them. All it goes by stands in the store, so that a new core sees the same. */
export function leftOn({ store, goals, clock, isHeld, moment = 1500 }: LeftPorts) {
  /** When something last moved for each goal that is looked at. */
  const moved = new Map<string, number>();
  const timers = new Map<string, () => void>();
  let isClosed = false;

  /** Something is asked there that an agent waits for. What it went on without is answered some time or never. */
  const isWaitedFor = (chatId: string) => store.asks.listOpen().some((one) => one.chatId === chatId && !(one.ask.kind === 'question' && (one.ask.beginsAt ?? Infinity) <= clock.now()));

  /** How its agent stopped short; null: somebody works for it or will by itself, or it has not begun. */
  function stopped({ id, leadChatId, createdAt, roundAt, state }: GoalRow): 'done' | 'stopped' | 'failed' | null {
    const lead = store.chats.get(leadChatId)!;
    if (state !== 'working' || lead.archivedAt !== null || isHeld(leadChatId)) return null;
    const turn = store.turns(roundAt ?? createdAt, [leadChatId]).at(-1);
    if (!turn || turn.to === null) return null;
    const family = store.chats.family(store.goalChats.ofGoal(id).map(({ chatId }) => chatId));
    const isMoving = store.chats.lines(family).some((chat) => chat.state === 'working' || (chat.state === 'asking' && isWaitedFor(chat.id)) || chat.background.length > 0 || chat.queue.length > 0 || store.outbox.awaitsTurn(chat.id) || store.chats.get(chat.id)!.goesOnAt !== null);
    // Those that wait for their place, and news of those that have ended.
    if (isMoving || store.helpers.ofParent(leadChatId).some((helper) => helper.state !== 'ended') || store.helpers.untold(leadChatId).length > 0) return null;
    // None that stands: the person took all of them back.
    const how = store.scheduleRuns.lastTurn(leadChatId)?.how ?? 'stopped';
    return how === 'done' || how === 'stopped' ? how : 'failed';
  }

  function watch(goalId: string): void {
    moved.set(goalId, clock.now());
    if (!timers.has(goalId)) wait(goalId);
  }
  const wait = (goalId: string) => void timers.set(goalId, clock.at(moved.get(goalId)! + moment, () => look(goalId)));

  function look(goalId: string): void {
    timers.delete(goalId);
    if (isClosed) return;
    if (clock.now() < moved.get(goalId)! + moment) return wait(goalId);
    moved.delete(goalId);
    try {
      const goal = store.goals.get(goalId);
      const how = goal && stopped(goal);
      if (!how) return;
      // The end of a scheduled round is looked at there, and may ask the same.
      if (store.scheduleRuns.open().some((run) => run.goalId === goalId)) return watch(goalId);
      goals.stoppedShort(goalId, how, { mayRemind: true, isStill: () => !isClosed && stopped(store.goals.get(goalId)!) !== null }).catch(failed(goalId));
    } catch (error) {
      failed(goalId)(error);
    }
  }
  const failed = (goalId: string) => (error: unknown) => {
    if (isClosed) return;
    console.error(`Whether anybody works on goal ${goalId} could not be looked at. It is tried again in a minute:`, error);
    moved.set(goalId, clock.now() + 60_000);
    if (!timers.has(goalId)) wait(goalId);
  };

  const deaf = store.onChange(({ chats, goals: changed }) => {
    if (isClosed) return;
    for (const chatId of chats) for (const { id, state } of store.goals.openOf(store.chats.lineage(chatId))) if (state === 'working') watch(id);
    for (const id of changed) if (store.goals.get(id)?.state === 'working') watch(id);
  });

  return {
    /** Once the chats an earlier core left are taken up. */
    begin(): void {
      for (const { id, state } of store.goals.list()) if (state === 'working') watch(id);
    },
    close(): void {
      isClosed = true;
      deaf();
      for (const callOff of timers.values()) callOff();
    },
  };
}
