import { inBox } from '../frame/keys.ts';
import type { WordKey } from '../words/words.ts';

export type Deed = 'send' | 'queue' | 'steer' | 'now' | 'stop';

/** What the sheet of keys says of the message box, by what a person has chosen to send with. A test presses each of them. */
export const boxKeys = (sendWith: 'enter' | 'mod-enter'): { key: string; does: WordKey }[] => [
  { key: sendWith === 'enter' ? 'Enter' : '⌘Enter', does: 'keys.does.send' },
  { key: sendWith === 'enter' ? '⇧Enter' : 'Enter', does: 'keys.does.newLine' },
  { key: sendWith === 'enter' ? 'Enter' : '⌘Enter', does: 'keys.does.steer' },
  { key: sendWith === 'enter' ? '⌘Enter' : '⇧⌘Enter', does: 'keys.does.now' },
  { key: 'Escape', does: 'keys.does.stop' },
];
/** The key of `now`, as a button writes it. */
export const nowKey = (sendWith: 'enter' | 'mod-enter'): string => (sendWith === 'enter' ? '⌘⏎' : '⇧⌘⏎');
/** Those that do not send, stop or break the line; the box hears them by itself. */
export const moreBoxKeys: { key: string; does: WordKey }[] = [{ key: '⌥Enter', does: 'keys.does.sendNext' }, ...Object.entries(inBox).map(([key, does]) => ({ key, does }))];

export interface Pressed {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  repeat: boolean;
  isComposing: boolean;
  keyCode: number;
  timeStamp: number;
}

/** Safari ends the word first and tells of the Enter that did it just afterwards. */
const justAfter = 50;

/** The key belongs to the input method: it takes a word, as with Japanese or Vietnamese Telex. */
export const isOfInputMethod = (event: Pressed, composedAt: number | null): boolean =>
  event.isComposing || event.keyCode === 229 || (event.key === 'Enter' && composedAt !== null && Math.abs(event.timeStamp - composedAt) < justAfter);

/** Sends, and leads on to who waits next. */
export const isSendNext = (event: Pressed, composedAt: number | null): boolean => event.key === 'Enter' && event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.repeat && !isOfInputMethod(event, composedAt);

/** What a key does in the message box; null: what it does everywhere. */
export function deedOf(event: Pressed, now: { isWorking: boolean; canSteer: boolean; canNow: boolean; isTouch: boolean; composedAt: number | null; sendWith?: 'enter' | 'mod-enter' }): Deed | null {
  if (isOfInputMethod(event, now.composedAt) || event.altKey) return null;
  const withMod = event.metaKey || event.ctrlKey;
  if (event.key === 'Escape') return now.isWorking && !event.repeat && !withMod && !event.shiftKey ? 'stop' : null;
  if (event.key !== 'Enter') return null;
  // Under a thumb Enter is a line, and the button sends. So it is for who has chosen that only ⌘ and Enter send; ⇧ then goes into the turn.
  const needsMod = now.sendWith === 'mod-enter';
  if ((now.isTouch || needsMod) && !withMod) return null;
  if (event.shiftKey && !needsMod) return null;
  if (!now.isWorking) return event.shiftKey ? null : 'send';
  if (!now.canSteer) return 'queue';
  return now.canNow && (needsMod ? event.shiftKey : withMod) ? 'now' : 'steer';
}
