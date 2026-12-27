/** What differs between two texts, as `DiffView` reads it. */

const around = 3;
/** Pairs of equal lines that are looked at: beyond that the changed middle is told as one block. */
const mostPairs = 400_000;

type Step = ' ' | '-' | '+';
/** A line that stands in both, and the one above it in a row of such lines. */
interface Stay { a: number; b: number; above: Stay | undefined }

/** The longest row of lines that stand in both in the same order, the last one first; null: too many to look through. */
function staysOf(before: string[], after: string[]): Stay | undefined | null {
  // The last place first: so a line of `before` never follows itself in a row.
  const places = Map.groupBy(after.map((_, index) => after.length - 1 - index), (b) => after[b]!);
  let pairs = 0;
  // Of all rows of one length, the one that ends highest up in `after`: it leaves the most room below.
  const rows: Stay[] = [];
  for (const [a, line] of before.entries()) {
    const found = places.get(line) ?? [];
    pairs += found.length;
    if (pairs > mostPairs) return null;
    for (const b of found) {
      let [low, high] = [0, rows.length];
      while (low < high) {
        const middle = (low + high) >> 1;
        if (rows[middle]!.b < b) low = middle + 1;
        else high = middle;
      }
      rows[low] = { a, b, above: rows[low - 1] };
    }
  }
  return rows.at(-1);
}

/** The shortest way from one list of lines to the other: which stay, which go, which come. */
function stepsOf(before: string[], after: string[]): [Step, string][] {
  const stays: Stay[] = [];
  for (let stay = staysOf(before, after); stay; stay = stay.above) stays.push(stay);
  let [a, b] = [0, 0];
  const changedUntil = (bottom: number, end: number): [Step, string][] => [...before.slice(a, bottom).map((line): [Step, string] => ['-', line]), ...after.slice(b, end).map((line): [Step, string] => ['+', line])];
  const steps = stays.reverse().flatMap((stay) => {
    const above = changedUntil(stay.a, stay.b);
    [a, b] = [stay.a + 1, stay.b + 1];
    return [...above, [' ', before[stay.a]!] as [Step, string]];
  });
  return steps.concat(changedUntil(before.length, after.length));
}

const linesOf = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));

/** Empty when they are the same but for the end of the last line. */
export function differenceOf(before: string, after: string): string {
  const [old, next] = [linesOf(before), linesOf(after)];
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let end = 0;
  while (end < Math.min(old.length, next.length) - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
  const same = (lines: string[]) => lines.map((line): [Step, string] => [' ', line]);
  const steps = [...same(old.slice(0, start)), ...stepsOf(old.slice(start, old.length - end), next.slice(start, next.length - end)), ...same(old.slice(old.length - end))];

  // What is close to a change is shown with it.
  const isNear = new Uint8Array(steps.length);
  steps.forEach(([step], at) => {
    if (step !== ' ') isNear.fill(1, Math.max(0, at - around), at + around + 1);
  });
  const written: string[] = [];
  let [a, b] = [1, 1];
  steps.forEach(([step, line], at) => {
    if (isNear[at] && !isNear[at - 1]) written.push(`@@ -${a} +${b} @@`);
    if (isNear[at]) written.push(step + line);
    if (step !== '+') a++;
    if (step !== '-') b++;
  });
  return written.join('\n');
}
