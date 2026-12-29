import type { ChatLine } from '../../protocol/wire.ts';
import type { Place } from '../frame/place.ts';

/** Before the act that called a subagent without a chat, in the path of its page. The ids of acts are the agents' own; those of chats are ours and never begin so. */
const byAct = 'act:';
/** The act that called it; null: it has a chat, and the path is its id. */
export const actIn = (path: string | undefined): string | null => (path?.startsWith(byAct) ? path.slice(byAct.length) : null);
export const pathOfAct = (helperId: string): string => byAct + helperId;

/** One without a chat, beside the chat it works for. */
export const ownBeside = (chatId: string, helperId: string, itemId?: string): Place => ({ view: 'agent', chatId, path: pathOfAct(helperId), ...(itemId && { itemId }) });

/** Where a chat opens: that of a subagent beside the chat it works for, any other in the middle. */
export const placeOfChat = ({ id, parentChatId }: Pick<ChatLine, 'id' | 'parentChatId'>, itemId?: string): Place => ({
  ...(parentChatId === null ? { view: 'chat', chatId: id } : { view: 'agent', chatId: parentChatId, path: id }), ...(itemId && { itemId }),
});

/** The same subagent in the place of the talk, with what its own chat has in the panel. */
export function inTheMiddle({ chatId, path, itemId }: { chatId: string; path?: string | undefined; itemId?: string | undefined }): Place {
  const act = actIn(path);
  return { ...(act === null ? { view: 'chat', chatId: path ?? chatId } : { view: 'helper', chatId, helperId: act }), ...(itemId && { itemId }) };
}
