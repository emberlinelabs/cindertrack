import type { Mark } from '../../protocol/files.ts';

/** A text in pieces, so that what was found can be drawn in its own way. */
export function piecesOf(text: string, marks: Mark[]): { text: string; found: boolean }[] {
  const pieces = [];
  let at = 0;
  for (const [from, to] of marks) {
    pieces.push({ text: text.slice(at, from), found: false }, { text: text.slice(from, to), found: true });
    at = to;
  }
  pieces.push({ text: text.slice(at), found: false });
  return pieces.filter((piece) => piece.text !== '');
}

/** Which hit is marked, and opened by Enter, when a new list comes: the one the person went to, else the best. -1: there is none. */
export function markedIn(hits: { path: string }[], chosen: string | null): number {
  const at = hits.findIndex((hit) => hit.path === chosen);
  return at >= 0 ? at : Math.min(0, hits.length - 1);
}

/** Whether this Enter only ends a word of an input method. WebKit sends it after the composing is over, with this code alone to tell. */
export const confirmsWord = ({ isComposing, keyCode }: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>) => isComposing || keyCode === 229;
/** Whether this key sends what stands in a field of several lines. Under a thumb Enter is a line, and the button sends. */
export const sendsWords = (event: KeyboardEvent) => event.key === 'Enter' && !event.shiftKey && !confirmsWord(event) && !matchMedia('(pointer: coarse)').matches;
