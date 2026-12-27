import type { ChatLine } from '../../../protocol/wire.ts';
import { asksPerson, isAtWork } from '../../crew/state.ts';
import { workingSince } from '../../list/order.ts';

export interface Living { id: string; asks: boolean }
/** How a home page burns: somebody waits for the person, somebody works, or nobody does. */
export type Heat = 'asks' | 'works' | 'rests';

/** The chats the list calls at work or waiting for the person, longest first. One that waits only for what it left in the background is among them: its turns come and go, and its ember would burn out and begin elsewhere each time. */
export const livingOf = (chats: readonly ChatLine[]): Living[] =>
  chats
    .filter((chat) => asksPerson(chat) || (isAtWork(chat) && chat.helper?.state !== 'waiting'))
    .toSorted((a, b) => workingSince(a) - workingSince(b))
    .map((chat) => ({ id: chat.id, asks: asksPerson(chat) }));

export const heatOf = (living: readonly Living[]): Heat => (living.some(({ asks }) => asks) ? 'asks' : living.length > 0 ? 'works' : 'rests');

/** What every drawing is given. */
export interface GroundProps { living: readonly Living[]; heat: Heat; /** It is the first one since the page was loaded, and may open before one's eyes. */ opens: boolean }
