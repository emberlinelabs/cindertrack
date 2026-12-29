import { isHandAtPanel } from '../frame/in-focus.ts';

const boxes = '.composer textarea';
const covered = '.app:is([data-panel="drawer"], [data-panel="wide"])';
/** The field one writes in: that of a subagent in the panel while the hand is there or the talk is covered, else that of the talk, and of two chats side by side that of the one that has the focus. */
export const boxHere = (): HTMLElement | null =>
  document.querySelector<HTMLElement>(`${isHandAtPanel() ? '' : covered} .panel:not([hidden]) ${boxes}`)
  ?? document.querySelector<HTMLElement>(`.talk[data-focus] ${boxes}`) ?? [...document.querySelectorAll<HTMLElement>(boxes)].find((box) => !box.closest('.panel')) ?? null;
