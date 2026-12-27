/** A piece of what a program printed, in one look. */
export interface Print {
  text: string;
  colour?: Colour;
  isBold?: boolean;
  isFaint?: boolean;
}
const colours = ['black', 'red', 'green', 'yellow', 'blue', 'violet', 'cyan', 'white'] as const;
type Colour = (typeof colours)[number];

// Every escape: the ones with a letter at their end, titles and links of a terminal, and the short ones.
const escape = /\x1b(?:\[([\d;:?<=>]*)[ -/]*([@-~])|[\]PX^_][\s\S]*?(?:\x07|\x1b\\|$)|[ -/]*[0-~])/g;

/** Colours and weight as a terminal shows them; everything else a program says to a terminal is left out. */
export function printed(raw: string): Print[] {
  // A line that is written over again and again, as a progress bar, is its last state.
  const text = raw.replaceAll('\r\n', '\n').replaceAll(/[^\n]*\r(?=[^\n])/g, '').replaceAll('\r', '');
  const prints: Print[] = [];
  let look: Omit<Print, 'text'> = {};
  let from = 0;
  const put = (piece: string) => {
    const clean = piece.replaceAll(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
    if (clean) prints.push({ text: clean, ...look });
  };
  for (const found of text.matchAll(escape)) {
    put(text.slice(from, found.index));
    from = found.index + found[0].length;
    if (found[2] === 'm') look = lookAfter(look, found[1]!);
  }
  put(text.slice(from));
  return prints;
}

function lookAfter(before: Omit<Print, 'text'>, codes: string): Omit<Print, 'text'> {
  let look = { ...before };
  const list = codes.split(/[;:]/).map(Number);
  for (let at = 0; at < list.length; at++) {
    const code = list[at]!;
    if (code === 0) look = {};
    else if (code === 1) look.isBold = true;
    else if (code === 2) look.isFaint = true;
    else if (code === 22) look = { ...(look.colour && { colour: look.colour }) };
    else if (code === 39) delete look.colour;
    else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) look.colour = colours[code % 10]!;
    else if (code === 38 || code === 48) {
      const of256 = list[at + 1] === 5 ? list[at + 2]! : null;
      if (code === 38) {
        if (of256 !== null && of256 < 16) look.colour = colours[of256 % 8]!;
        else delete look.colour;
      }
      at += of256 === null ? 4 : 2;
    }
  }
  return look;
}

export const plain = (raw: string): string => printed(raw).map(({ text }) => text).join('');

const trouble = /\b(?:\w*error|\w*exception|failed|failure|fatal|panic|cannot|can't|not found|denied|refused|no such|undefined reference|unexpected)\b|^\s*(?:✗|✘|✖|×)/i;
const noTrouble = /\b(?:0|no) (?:errors?|failed|failures?)\b/i;

/** The line that says why a command failed: the first that speaks of trouble, else the last there is. */
export function whyFailed(raw: string): string | null {
  const lines = plain(raw).split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.find((line) => trouble.test(line) && !noTrouble.test(line)) ?? lines.at(-1) ?? null;
}
