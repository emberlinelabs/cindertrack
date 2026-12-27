import type { GoalLine, GoalState } from '../../protocol/goals.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { asksPerson } from '../crew/state.ts';

const order: GoalState[][] = [['needs-you'], ['ready', 'landing'], ['working']];
const groupOf = (state: GoalState) => order.findIndex((states) => states.includes(state));

/** The open goals of a chat as one goes through them: yours first, then those to review, then those at work; in each the one that waits longest. */
export const goalsInOrder = (goals: GoalLine[], chatId: string): GoalLine[] =>
  goals.filter((goal) => goal.leadChatId === chatId && groupOf(goal.state) >= 0).sort((a, b) => groupOf(a.state) - groupOf(b.state) || a.changedAt - b.changedAt);

/** The one after it or before it, in a circle. A goal that is over begins at the first. */
export function goalBeside(goals: GoalLine[], goalId: string | null, step: 1 | -1): GoalLine | undefined {
  const at = goals.findIndex(({ id }) => id === goalId);
  return at < 0 ? goals.at(step === 1 ? 0 : -1) : goals.at((at + step) % goals.length);
}

/** Where somebody goes on who is done with this chat: to who waits longest for them, else to the answer that came first and nobody has seen. */
export function nextWaiting(chats: ChatLine[], goals: GoalLine[], chatId: string): { chatId: string } | { goalId: string } | null {
  const others = chats.filter(({ id }) => id !== chatId);
  const asks = longestWaiting(others, goals.filter(({ leadChatId }) => leadChatId !== chatId));
  if (asks) return asks;
  const [unseen] = others.filter((chat) => chat.unread && chat.archivedAt === null && !chat.helper && chat.state === 'resting').sort((a, b) => a.changedAt - b.changedAt);
  return unseen ? { chatId: unseen.id } : null;
}

/** Where a person has waited to be asked the longest: a chat whose agent asks, or a goal. */
export function longestWaiting(chats: ChatLine[], goals: GoalLine[]): { chatId: string } | { goalId: string } | null {
  return waitsOf(chats, goals)[0]?.to ?? null;
}

/** The other chats that wait for the person, by themselves or with a goal, the longest first. The helpers of `chatId` are not among them: it shows what they ask itself. */
export function othersWaiting(chats: ChatLine[], goals: GoalLine[], chatId: string): ChatLine[] {
  const ids = waitsOf(chats, goals).map(({ to }) => ('chatId' in to ? to.chatId : goals.find(({ id }) => id === to.goalId)!.leadChatId));
  return [...new Set(ids)].flatMap((id) => chats.find((chat) => chat.id === id && id !== chatId && chat.parentChatId !== chatId) ?? []);
}

function waitsOf(chats: ChatLine[], goals: GoalLine[]): { at: number; to: { chatId: string } | { goalId: string } }[] {
  const waits = [
    ...chats.filter((chat) => asksPerson(chat) && chat.archivedAt === null).map(({ id, since, changedAt }) => ({ at: since ?? changedAt, to: { chatId: id } })),
    ...goals.filter(({ state }) => state === 'needs-you').map(({ id, changedAt }) => ({ at: changedAt, to: { goalId: id } })),
  ];
  return waits.sort((a, b) => a.at - b.at);
}
