// The numbers of `last.json` as docs/details.md shows them. `npm run measure` writes them there, so nobody does it by hand.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const page = path.join(import.meta.dirname, '../../docs/details.md');
export interface Last { at: string; computer: string; numbers: Record<string, number> }

/** The rows of the table, in their order. */
const shown = [['list-again', 'ms'], ['long-chat', 'ms'], ['word', 'ms'], ['memory-core', 'MB'], ['memory-runner', 'MB'], ['rest-processor', '%']] as const;

/** The text with these numbers in its table, which begins below `<!-- measured -->`. */
export function withNumbers(text: string, { at, computer, numbers }: Last): string {
  const figure = new Intl.NumberFormat('en', { maximumFractionDigits: 1, useGrouping: false });
  const values = [...shown.map(([name, unit]) => `${figure.format(unit === '%' ? numbers[name]! : Math.round(numbers[name]!))} ${unit}`), `${at}, ${computer}`];
  const [before, table] = text.split('<!-- measured -->\n');
  if (table === undefined) throw new Error('This page has no place for the numbers');
  // Above them stand its head and the line below that.
  let row = -3;
  const line = (its: string) => {
    if (!its.startsWith('|')) return its;
    const value = values[++row];
    return value === undefined ? its : its.replace(/\|[^|]*\|$/, `| ${value} |`);
  };
  return `${before}<!-- measured -->\n${table.split('\n').map(line).join('\n')}`;
}

export function writeNumbers(last: Last): void {
  writeFileSync(page, withNumbers(readFileSync(page, 'utf8'), last));
}
