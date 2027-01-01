import type { Action, ActionType } from '../../protocol/wire.ts';
import { noLine, Refused } from './connection.ts';
import { here } from './here.ts';

/**
 * What becomes of an act when the line goes before the core has answered. `waits`: it is sent again over the next line, however much later that is,
 * and is also taken while there is none. `again`: the same, but it is not begun without a line. `now`: it is given up and the person is told, for nobody knows whether it arrived, and an hour later it would hit something else. The core
 * keeps its own watch, because words may lie in a dead line and still come out at its end: so each of these names what it was meant for.
 */
const lateness: Record<ActionType, 'waits' | 'again' | 'now'> = {
  // What a person wrote is wanted whenever it comes, and its id makes it one message however often it is sent.
  'chat-begin': 'waits', send: 'waits', steer: 'waits',
  // Where a chat stands in the lists: the last word of the person holds, and nothing is stopped, sent or lost by it.
  name: 'waits', pin: 'waits', sleep: 'waits', archive: 'waits', 'fold-early': 'waits', issue: 'waits', mute: 'waits',

  // For the turn that runs (`since`), the thing in the background, the question that is open.
  stop: 'now', 'stop-background': 'now', answer: 'now', 'rule-undo': 'now',
  // For the chat as it stands (`seen`). A model, a mode or a fold for the next message would come after messages that were sent without it.
  'go-back': 'now', 'files-back': 'now', 'back-undo': 'now', change: 'now', 'change-agent': 'now', fold: 'now', fresh: 'now', clear: 'now', move: 'now', folders: 'now', branch: 'now', 'take-over': 'now', delete: 'now',
  // It names its message, and the words are in nobody's hands until the answer comes: only that puts them back into the box.
  'queue-take-back': 'again',
  // For a message in the queue; "send on" for what Stop holds at this moment, and a later Stop must not be undone by it.
  'queue-change': 'now', 'queue-move': 'now', 'queue-go-on': 'now', 'queue-later': 'now', 'queue-join': 'now', 'queue-split': 'now',
  // For the limit that holds the chat now.
  'go-on-after-limit': 'now',
  // The terminal of a chat that runs now.
  terminal: 'now',
  // For the goal as it stands.
  workflow: 'now',
  // Said again by the page itself, as long as it is so.
  'queue-hold': 'now',
  // For the round, the question or the changes that stood there.
  'goal-answer': 'now', 'goal-send-back': 'now', 'goal-check': 'now', 'goal-land': 'now', 'goal-home': 'now', 'goal-drop': 'now', 'goal-end': 'now',
  'goals-land': 'now', 'goal-not-yet': 'now', 'goal-take-back': 'now', 'goal-wait': 'now', 'goal-decide-anew': 'now',
  // Seen stays seen.
  'goal-seen': 'waits',
  // For the surface as it was seen. What is typed there is told anew by the page itself (`surfaces.ts`).
  'surface-tell': 'now', 'surface-fill': 'now', 'surface-run': 'now', 'surface-agree': 'now', 'surface-pin': 'now', 'surface-close': 'now', 'surface-back': 'now', 'surface-save': 'now',
  'surface-open': 'now',
  // Both are told anew by the page as they are then: an old draft must not cover a newer one, nor an old look news nobody has seen.
  draft: 'now', seen: 'now', unseen: 'waits',
};
export const isSentAgain = ({ type }: Action): boolean => lateness[type] !== 'now';

/** With what the person has before them, wherever they press. */
function asSeen(action: Action): Action {
  const { store } = here();
  switch (action.type) {
    case 'stop': {
      const since = store.chat(action.chatId)?.since ?? null;
      return since === null ? action : { ...action, since };
    }
    case 'go-back':
      return { ...action, seen: store.chat(action.chatId)?.changedAt };
    case 'goal-drop':
      return { ...action, round: store.goal(action.goalId)?.round };
    default:
      return action;
  }
}

/** Settles when the core has answered; rejects with `Refused`. Without a line it rejects at once with the code `away` or `signed-out`, except for what `waits`. */
export async function act(action: Action): Promise<void> {
  const { store, connection } = here();
  const { is } = store.line();
  if (is === 'signed-out' || (is === 'away' && lateness[action.type] !== 'waits')) throw new Refused({ ...noLine, code: is });
  const answer = connection.do(asSeen(action));
  store.begins(action);
  await answer;
}

/** Takes a message out of this browser that no line has carried yet. False: the core may have it, and only the core can give it back. */
export function takeUnsent(chatId: string, messageId: string): boolean {
  const { store, connection } = here();
  if (!connection.takeUnsent(messageId)) return false;
  store.dropWaiting(chatId, messageId);
  return true;
}

/** Takes a refused message away. To send it again, `act` with the same message is enough. */
export function dropWaiting(chatId: string, messageId: string): void {
  const { store, connection } = here();
  connection.drop(messageId);
  store.dropWaiting(chatId, messageId);
}
