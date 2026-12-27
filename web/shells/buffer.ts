// What was printed, read as text: lines that were broken to fit, what is found in them and the files they name.

/** `letters`: one string for each cell, '' behind a letter that takes two. */
interface Row {
  isWrapped: boolean;
  letters: string[];
}
export interface Rows {
  cols: number;
  count: number;
  row(n: number): Row | undefined;
}

export interface Line {
  /** The row it begins on, and how many it takes. */
  first: number;
  rows: number;
  text: string;
  /** For each sign of the text, the cell it stands in, counted on over the rows. */
  cells: number[];
}
/** A place on the screen; it may go on over the edge of its row. */
export interface Spot {
  row: number;
  col: number;
  cells: number;
}

/** The whole line a row belongs to. */
export function lineAround({ cols, row }: Rows, at: number): Line | null {
  let first = at;
  while (first > 0 && row(first)?.isWrapped) first--;
  let text = '';
  const cells: number[] = [];
  let rows = 0;
  for (let one = row(first); one && (rows === 0 || one.isWrapped); one = row(first + rows)) {
    for (const [col, letter] of one.letters.entries()) {
      for (let n = 0; n < letter.length; n++) cells.push(rows * cols + col);
      text += letter;
    }
    rows++;
  }
  return rows > 0 ? { first, rows, text: text.trimEnd(), cells } : null;
}

/** Where the signs `from` to `to` of a line stand. */
export function spotOf({ first, cells }: Line, cols: number, from: number, to: number): Spot {
  const begin = cells[from]!;
  // A letter of two cells ends where the next one begins; the last one of a line has none after it.
  const end = cells[to] ?? cells[to - 1]! + 1;
  return { row: first + Math.floor(begin / cols), col: begin % cols, cells: Math.max(1, end - begin) };
}

/** Everywhere this text stands, from the top. A capital in it counts, small letters stand for both. */
export function findIn(rows: Rows, wanted: string, most = 1000): Spot[] {
  if (wanted === '') return [];
  const anyCase = wanted === wanted.toLowerCase();
  const found: Spot[] = [];
  for (let at = 0; at < rows.count && found.length < most; ) {
    const line = lineAround(rows, at);
    if (!line) break;
    at = line.first + line.rows;
    const lower = line.text.toLowerCase();
    // Some letters get longer when they are made small; then only the same case is found.
    const text = anyCase && lower.length === line.text.length ? lower : line.text;
    for (let from = text.indexOf(wanted); from >= 0 && found.length < most; from = text.indexOf(wanted, from + wanted.length)) {
      found.push(spotOf(line, rows.cols, from, from + wanted.length));
    }
  }
  return found;
}

const address = /\b[a-z][a-z\d+.-]*:\/\/\S+/gi;
/** Folders, a name with an ending, and perhaps a line and a column. Whether there is such a file is for the core to say. */
const path = /(?<![\p{L}\p{M}\d_/.-])(?:\.{0,2}\/)?(?:[\p{L}\p{M}\d_@.+~-]+\/)*[\p{L}\p{M}\d_@+~-][\p{L}\p{M}\d_@.+~-]*\.[a-z][a-z\d]{0,9}(?::\d+(?::\d+)?)?(?![\p{L}\d_/])/giu;

/** Without what ends the sentence around it. */
export const addressesIn = (text: string): { from: number; to: number }[] =>
  [...text.matchAll(address)].map(({ index, 0: found }) => ({ from: index, to: index + found.replace(/[)\]}>"'`.,;:!?]+$/, '').length }));

export function pathsIn(text: string): { from: number; to: number }[] {
  const addresses = addressesIn(text);
  return [...text.matchAll(path)]
    .map(({ index, 0: found }) => ({ from: index, to: index + found.length }))
    .filter(({ from, to }) => !addresses.some((one) => from < one.to && to > one.from) && !/^(?:e\.g|i\.e)$/i.test(text.slice(from, to)));
}
