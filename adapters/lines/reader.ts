import { stripVTControlCharacters } from 'node:util';

/** Nobody means to say so much in one line. It is let go, so that the memory of this process is not the program's to fill. */
const longest = 64 * 1024 * 1024;

/** Puts pieces of output together to whole lines. U+2028 does not end one, so no `readline`. */
export function lineReader(line: (text: string) => void, tooLong: () => void) {
  let pieces: string[] = [];
  let length = 0;
  const finish = () => {
    if (length > longest) tooLong();
    else {
      // A window shows what stands behind the last return: a bar that grows is one line.
      const text = stripVTControlCharacters(pieces.join('')).replace(/\r$/, '');
      line(text.slice(text.lastIndexOf('\r') + 1));
    }
    pieces = [];
    length = 0;
  };
  return {
    push(text: string): void {
      const [first = '', ...others] = text.split('\n');
      const add = (piece: string) => {
        length += piece.length;
        if (length <= longest) pieces.push(piece);
        else pieces = [];
      };
      add(first);
      for (const next of others) {
        finish();
        add(next);
      }
    },
    /** What stands behind the last end of a line. */
    rest: (): string => pieces.slice(-64).join('').slice(-4_096),
    end(): void {
      if (length > 0) finish();
    },
  };
}

export type Piece = { json: object } | { text: string };

/** The objects in a line, and what stands around them: some programs write two in one line, or a word before the first. */
export function piecesOf(line: string): Piece[] {
  const whole = parsed(line);
  if (whole) return [{ json: whole }];
  const pieces: Piece[] = [];
  const text = (from: number, to: number) => {
    const words = line.slice(from, to).trim();
    if (words) pieces.push({ text: words });
  };
  let told = 0;
  for (let at = line.indexOf('{'); at >= 0; ) {
    const end = endOf(line, at);
    const json = end < 0 ? null : parsed(line.slice(at, end));
    if (json) {
      text(told, at);
      pieces.push({ json });
      told = end;
    }
    // Without an end there is none for the brackets within it either.
    if (end < 0) break;
    at = line.indexOf('{', end);
  }
  text(told, line.length);
  return pieces;
}

/** Behind the bracket that closes the one at `from`; -1: there is none. */
function endOf(line: string, from: number): number {
  let depth = 0;
  let isText = false;
  for (let at = from; at < line.length; at += 1) {
    const letter = line[at];
    if (isText) {
      if (letter === '\\') at += 1;
      else if (letter === '"') isText = false;
    } else if (letter === '"') isText = true;
    else if (letter === '{') depth += 1;
    else if (letter === '}' && (depth -= 1) === 0) return at + 1;
  }
  return -1;
}

function parsed(text: string): object | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
