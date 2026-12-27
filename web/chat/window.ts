/** Where each row begins, and at the end of the list where all of them end. */
export function startsOf(heights: number[]): Float64Array {
  const starts = new Float64Array(heights.length + 1);
  for (let index = 0; index < heights.length; index++) starts[index + 1] = starts[index]! + heights[index]!;
  return starts;
}

/** The row at this height: the last one that begins at or above it. */
export function rowAt(starts: Float64Array, place: number): number {
  let [low, high] = [0, Math.max(0, starts.length - 2)];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle]! <= place) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The rows to draw, `to` not among them: those in view and a little more, so that a quick hand does not meet an empty page. */
export function windowOf(starts: Float64Array, top: number, view: number, more = 280): { from: number; to: number } {
  const count = starts.length - 1;
  if (count === 0) return { from: 0, to: 0 };
  return { from: rowAt(starts, top - more), to: Math.min(count, rowAt(starts, top + view + more) + 1) };
}

/** The rows of one turn, `end` not among them. `head` is the one that stays at the top while the others are read, -1 when there is none. */
export interface Span {
  id: string;
  start: number;
  end: number;
  head: number;
}
export interface Section {
  span: Span;
  /** The head has to be drawn although it is out of view: that is why it can stay at the top. */
  hasFarHead: boolean;
  /** The room of the rows of this turn that are not drawn, before `from` and from `to` on. */
  before: number;
  from: number;
  to: number;
  after: number;
}

/** The turns that are in view with the room each needs, and the room over the first and under the last. */
export function sectionsOf(drawn: { from: number; to: number; starts: Float64Array }, spans: Span[]): { top: number; sections: Section[]; bottom: number } {
  const { starts, from, to } = drawn;
  const between = (a: number, b: number) => starts[b]! - starts[a]!;
  const sections = spans.flatMap((span): Section[] => {
    if (span.end <= from || span.start >= to) return [];
    const [first, last] = [Math.max(span.start, from), Math.min(span.end, to)];
    const hasFarHead = span.head >= 0 && span.head < first;
    return [{ span, hasFarHead, before: hasFarHead ? between(span.head + 1, first) : 0, from: first, to: last, after: between(last, span.end) }];
  });
  const [first, last] = [sections[0], sections.at(-1)];
  const begins = first ? (first.hasFarHead ? first.span.head : first.from) : from;
  const ends = Math.max(last?.span.end ?? 0, to);
  return { top: starts[Math.min(from, begins)]!, sections, bottom: between(ends, starts.length - 1) };
}
