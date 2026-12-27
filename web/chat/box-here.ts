/** The field one writes in: with two chats side by side that of the one that has the focus. */
export const boxHere = (): HTMLElement | null => document.querySelector<HTMLElement>('.talk[data-focus] .composer textarea') ?? document.querySelector<HTMLElement>('.composer textarea');
