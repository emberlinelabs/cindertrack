import type { ChatLine } from '../../protocol/wire.ts';
import type { MarkState } from '../parts/mark.tsx';
import { t } from '../words/words.ts';

type Asking = Pick<ChatLine, 'state' | 'helper'>;

/** A question of a helper is for the agent it works for, as long as that has not passed it on. */
export const asksParent = ({ state, helper }: Asking): boolean => state === 'asking' && helper?.state === 'running' && helper.asks !== 'person';
/** Nobody but the person can answer now. */
export const asksPerson = (chat: Asking): boolean => chat.state === 'asking' && !asksParent(chat);
/** Its course as a helper is not over; one that waits for its turn is counted, for whoever began it waits for it too. */
export const isUnderWay = ({ helper }: Pick<ChatLine, 'helper'>): boolean => helper !== undefined && helper.state !== 'ended';
export const isAtWork = (chat: ChatLine): boolean => chat.state === 'working' || chat.isBeginning === true || asksParent(chat) || chat.background.length > 0 || isUnderWay(chat);

/** It was stopped and nothing of it works, so it can be told to go on. */
export const canGoOn = (chat: ChatLine): boolean => chat.helper?.how === 'stopped' && chat.archivedAt === null && !isAtWork(chat);

/** Since when it is at what it does now. */
export const atItSince = (chat: ChatLine): number => (chat.state === 'resting' ? chat.helper?.beganAt : chat.since) ?? chat.changedAt;

/** How it stands as a helper, by its shape. */
export function markOf(chat: ChatLine): MarkState {
  const { helper } = chat;
  if (asksPerson(chat)) return 'asks';
  if (helper?.state === 'waiting') return 'queued';
  if (isAtWork(chat)) return 'working';
  if (helper?.how === 'failed' || helper?.how === 'lost' || chat.state === 'lost') return 'failed';
  return helper?.how === 'stopped' ? 'unchecked' : 'done';
}

/** The same in a word or two. What it does right now is for whoever has room for it. */
export function stateOf(chat: ChatLine): string {
  const { helper } = chat;
  if (asksPerson(chat)) return t('crew.asksYou');
  if (asksParent(chat)) return t('crew.asksParent');
  if (helper?.state === 'waiting') return t('crew.waits', { place: helper.place ?? 1 });
  if (isAtWork(chat)) return t('crew.works');
  return t(`crew.how.${helper?.how ?? (chat.state === 'lost' ? 'lost' : 'done')}`);
}

/** By goal, the helper that waits longest for the person: such a goal needs them, whatever its own state says. */
export function askersByGoal(chats: ChatLine[]): Map<string, ChatLine> {
  const askers = new Map<string, ChatLine>();
  for (const chat of chats) {
    const { goalId } = chat.helper ?? {};
    if (!goalId || chat.archivedAt !== null || !asksPerson(chat)) continue;
    const known = askers.get(goalId);
    if (!known || (chat.since ?? 0) < (known.since ?? 0)) askers.set(goalId, chat);
  }
  return askers;
}
