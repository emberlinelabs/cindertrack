/** The rows of a text of cells. Only where each begins is kept: a cell is cut out when it is seen. */
export interface Rows {
  count: number;
  cells(at: number): string[];
}

const quote = 34;
const newLine = 10;
const carriage = 13;

/** Does not hold up the page: after each `step` letters something else may have its turn. Rejects when `gone` says to stop. */
export async function rowsOf(text: string, separator: string, step = 4_000_000, gone?: AbortSignal): Promise<Rows> {
  const first = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const mark = separator.charCodeAt(0);
  let starts: number[] = [];
  /** False: a quote never ends, and would take all that follows into one cell. */
  const look = async (hasQuotes: boolean): Promise<boolean> => {
    starts = first < text.length ? [first] : [];
    let isIn = false;
    let isFirst = true;
    let pause = step;
    for (let at = first; at < text.length; at++) {
      if (at >= pause) {
        pause = at + step;
        await new Promise((go) => setTimeout(go));
        gone?.throwIfAborted();
      }
      const letter = text.charCodeAt(at);
      if (isIn) {
        if (letter !== quote) continue;
        if (text.charCodeAt(at + 1) === quote) at++;
        else isIn = false;
      } else if (letter === quote && isFirst && hasQuotes) {
        isIn = true;
        isFirst = false;
      } else if (letter === newLine) {
        if (at + 1 < text.length) starts.push(at + 1);
        isFirst = true;
      } else isFirst = letter === mark;
    }
    return !isIn;
  };
  const isWhole = await look(true);
  if (!isWhole) await look(false);

  return {
    count: starts.length,
    cells(at) {
      const from = starts[at]!;
      let to = starts[at + 1] ?? text.length;
      if (to > from && text.charCodeAt(to - 1) === newLine) to--;
      if (to > from && text.charCodeAt(to - 1) === carriage) to--;
      const row = text.slice(from, to);
      return isWhole && row.includes('"') ? quoted(row, separator) : row.split(separator);
    },
  };
}

function quoted(row: string, separator: string): string[] {
  const cells: string[] = [];
  for (let from = 0; from <= row.length; ) {
    let close = from;
    if (row[from] === '"') {
      close++;
      while (close < row.length && (row[close] !== '"' || row[close + 1] === '"')) close += row[close] === '"' ? 2 : 1;
    }
    const next = row.indexOf(separator, close);
    const to = next < 0 ? row.length : next;
    // What stands behind the closing quote belongs to the cell too.
    cells.push(row[from] === '"' ? row.slice(from + 1, close).replaceAll('""', '"') + row.slice(close + 1, to) : row.slice(from, to));
    from = to + 1;
  }
  return cells;
}

/** What parts the cells: a tab in a TSV, else what stands most often in the first line outside of quotes. */
export function separatorOf(text: string, path: string): string {
  if (/\.tsv$/i.test(path)) return '\t';
  const line = text.slice(0, 20_000).split('\n', 1)[0]!.replaceAll(/"[^"]*"/g, '');
  const counted = [',', ';', '\t'].map((one) => [one, line.split(one).length] as const);
  return counted.reduce((best, one) => (one[1] > best[1] ? one : best))[0];
}
