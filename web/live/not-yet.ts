/** A chat that is not there yet has this in the place of its id: its draft, the tools of its project and what one puts from them into the box go by it. The core never hears it. */
export const idOfNew = (projectId: string): string => `new:${projectId}`;
/** The project of a chat that is not there yet; null for any other. */
export const projectOfNew = (chatId: string): string | null => (chatId.startsWith('new:') ? chatId.slice(4) : null);
/** What the core is told: nothing of a chat that it does not have. */
export const chatThere = (chatId: string | undefined): string | undefined => (chatId === undefined || projectOfNew(chatId) !== null ? undefined : chatId);
