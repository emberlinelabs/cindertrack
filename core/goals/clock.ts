import type { Way } from '../../protocol/goals.ts';
import type { Book, Ports, Question } from './book.ts';
import { Refused } from './states.ts';

/** When a morning begins, by the clock of this computer. */
const morning = 7;

/** When an agent goes on by itself that has asked at this moment; null: it waits for ever. */
export function goesOnFrom(asked: number, after: Way['goOnAfter']): number | null {
  if (after === null) return null;
  if (after !== 'morning') return asked + after * 60_000;
  const next = new Date(asked);
  next.setHours(morning, 0, 0, 0);
  if (next.getTime() <= asked) next.setDate(next.getDate() + 1);
  return next.getTime();
}

/**
 * Lets the agent of a goal go on with what it recommends when nobody answers. The moment stands in the question itself, so that a core that begins
 * anew holds it; only a question of an agent that said that another answer later costs little has one.
 */
export function clockOn(ports: Ports, book: Book, goOn: (goalId: string, question: Question & { recommends: string }) => void) {
  const { store, settings, now, at = () => () => {}, noteSleep = () => {} } = ports;
  const alarms = new Map<string, () => void>();

  const asks = () => store.goals.list().filter(({ state }) => state === 'needs-you').map(({ id }) => id);

  function hold(goalId: string): void {
    const { question } = book.get(goalId);
    if (question?.goesOnAt === undefined) return;
    const { goesOnAt: _, ...waits } = question;
    store.goals.change(goalId, { question: waits });
  }

  /** To be called when a goal has asked, or its moment is another one. */
  function look(goalId: string): void {
    alarms.get(goalId)?.();
    alarms.delete(goalId);
    const { question } = book.get(goalId);
    if (question?.goesOnAt === undefined) return;
    const { id, goesOnAt } = question;
    alarms.set(goalId, at(goesOnAt, () => {
      alarms.delete(goalId);
      try {
        ring(goalId, id);
      } catch (error) {
        console.error(`Goal ${goalId} could not go on without an answer. It is tried again in a minute:`, error);
        alarms.set(goalId, at(now() + 60_000, () => look(goalId)));
      }
    }));
  }

  function ring(goalId: string, questionId: string): void {
    // It may be that the computer has only just woken: then nobody could answer, and the moment moves on.
    noteSleep();
    const goal = book.get(goalId);
    const { question } = goal;
    if (question?.id !== questionId || question.goesOnAt === undefined) return;
    if (question.goesOnAt > now()) return look(goalId);
    // Switched off since, or put away: then it waits as any other.
    if (question.recommends === undefined || settings.of(goal.projectId).goOnAfter === null || store.chats.get(goal.leadChatId)!.archivedAt !== null) return hold(goalId);
    try {
      goOn(goalId, { ...question, recommends: question.recommends });
    } catch (error) {
      // The person has stopped messages in its chat.
      if (error instanceof Refused) return hold(goalId);
      throw error;
    }
  }

  return {
    look,
    hold,
    /** The computer slept until this moment. Nobody could answer meanwhile, so what fell into it begins to count now. */
    slept(until: number): void {
      for (const goalId of asks()) {
        const { projectId, question } = book.get(goalId);
        if (question?.goesOnAt === undefined || question.goesOnAt > until) continue;
        const goesOnAt = goesOnFrom(until, settings.of(projectId).goOnAfter);
        if (goesOnAt === null) hold(goalId);
        else store.goals.change(goalId, { question: { ...question, goesOnAt } });
        look(goalId);
      }
    },
    begin: (): void => asks().forEach(look),
    close(): void {
      for (const callOff of alarms.values()) callOff();
    },
  };
}
