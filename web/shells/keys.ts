// What keys and pastes send to a program, by the modes it has set. The real keyboard and the row of keys on a phone both go through here.

export interface Key {
  /** As `KeyboardEvent.key` names it. */
  key: string;
  /** As `KeyboardEvent.code` names it, for keyboards of other alphabets. */
  code?: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  /** Cmd on a Mac. */
  meta: boolean;
  /** Alt is there to write another letter: AltGr, or Option on the keyboard of a Mac. */
  composes?: boolean;
}

export interface KeyModes {
  /** The program asked for the other form of the arrows (DECCKM). */
  cursorKeys: boolean;
  isMac: boolean;
}

const arrows: Record<string, string> = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D', Home: 'H', End: 'F' };
const firstFunctionKeys: Record<string, string> = { F1: 'P', F2: 'Q', F3: 'R', F4: 'S' };
const numbered: Record<string, number> = {
  Insert: 2, Delete: 3, PageUp: 5, PageDown: 6,
  F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24,
};
/** Signs beside the letters that make a control character with Ctrl; the digits are for keyboards on which the signs are hard to reach. */
const controls: Record<string, string> = {
  ' ': '\0', '@': '\0', '2': '\0', '[': '\x1b', '3': '\x1b', '\\': '\x1c', '4': '\x1c', ']': '\x1d', '5': '\x1d',
  '^': '\x1e', '6': '\x1e', _: '\x1f', '/': '\x1f', '7': '\x1f', '?': '\x7f', '8': '\x7f',
};

/** Null: not for the program. The page, the browser or the keyboard's own writing does something with it. */
export function keySends(pressed: Key, modes: KeyModes): string | null {
  const { key, ctrl, alt, shift, meta } = pressed;
  if (meta) return null;
  const escaped = (text: string) => (alt ? `\x1b${text}` : text);
  const holds = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0);

  if (key in arrows) {
    if (alt && !ctrl && !shift && modes.isMac && key === 'ArrowLeft') return '\x1bb';
    if (alt && !ctrl && !shift && modes.isMac && key === 'ArrowRight') return '\x1bf';
    if (holds > 1) return `\x1b[1;${holds}${arrows[key]}`;
    return `\x1b${modes.cursorKeys ? 'O' : '['}${arrows[key]}`;
  }
  if (key in firstFunctionKeys) return holds > 1 ? `\x1b[1;${holds}${firstFunctionKeys[key]}` : `\x1bO${firstFunctionKeys[key]}`;
  if (key in numbered) {
    if (shift && ['Insert', 'PageUp', 'PageDown'].includes(key)) return null;
    return `\x1b[${numbered[key]}${holds > 1 ? `;${holds}` : ''}~`;
  }
  switch (key) {
    case 'Enter':
      return shift || alt ? '\x1b\r' : '\r';
    case 'Tab':
      return shift ? '\x1b[Z' : '\t';
    case 'Backspace':
      return escaped(ctrl ? '\b' : '\x7f');
    case 'Escape':
      return escaped('\x1b');
  }

  // Names of keys are longer than one sign.
  if ([...key].length !== 1 || pressed.composes) return null;
  if (!ctrl) return escaped(key);
  if (shift && /^[a-z]$/i.test(key)) return null;
  const letter = /^[a-z]$/i.test(key) ? key : pressed.code?.match(/^Key([A-Z])$/)?.[1];
  const control = letter ? String.fromCharCode(letter.toUpperCase().charCodeAt(0) & 0x1f) : controls[key];
  return control === undefined ? null : escaped(control);
}

/**
 * What Ctrl, Alt or Shift of the row is down for. Each tap goes one on and the third lets go: no hurry, nothing to hold, the same for a thumb, a
 * switch and a screen reader.
 */
export type DownFor = 'none' | 'next' | 'all';
export const tapped = { none: 'next', next: 'all', all: 'none' } as const satisfies Record<DownFor, DownFor>;
/** Once a key has gone with it. */
export const afterKey = (its: DownFor): DownFor => (its === 'all' ? 'all' : 'none');

const longPaste = 50_000;

/**
 * A paste as a terminal sends it, and why a person should see it first: `lines`: each line would run by itself; `long`; `hidden`: it holds
 * characters that cannot be seen.
 */
export function pasteOf(text: string, { bracketed }: { bracketed: boolean }): { sends: string; ask: 'lines' | 'long' | 'hidden' | null } {
  const lines = text.replace(/\r\n|\n/g, '\r');
  const hides = /[\p{Cc}\p{Bidi_Control}]/u.test(lines.replace(/[\r\t]/g, ''));
  const ask = hides ? 'hidden' : !bracketed && lines.includes('\r') ? 'lines' : text.length > longPaste ? 'long' : null;
  // Inside the marks nothing may begin a sequence: it could be the closing mark, and what follows would be typed.
  return { sends: bracketed ? `\x1b[200~${lines.replace(/[\x1b\x9b]/g, '')}\x1b[201~` : lines, ask };
}
