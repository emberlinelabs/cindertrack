/** What opens in the place of the menu, beside the same button. */
export type MenuPage = 'name' | 'sleep' | 'commands' | 'delete' | 'away' | 'folder' | 'move' | 'folders' | 'issue' | 'fold';

/** How to open a page of the menu that stands over an open chat. */
export const pagesOf = new Map<string, (page: MenuPage) => void>();
export const openPage = (chatId: string, page: MenuPage): void => pagesOf.get(chatId)?.(page);
