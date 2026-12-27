/** Chats the person marked as unread while they stood on the screen: to have them there does not make them seen. */
const left = new Set<string>();
export const leaveUnseen = (chatId: string): void => void left.add(chatId);
export const isLeftUnseen = (chatId: string): boolean => left.has(chatId);
/** It was left: the next time it is opened it is seen as ever. */
export const unseenLeft = (chatId: string): void => void left.delete(chatId);
