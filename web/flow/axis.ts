export interface Span { from: number; to: number }
/** A time in which nobody worked, drawn shorter than it was; `at` and `until` are its places. */
export interface Break extends Span { at: number; until: number }
export interface Axis extends Span {
  breaks: Break[];
  /** From 0 to 1. */
  place(time: number): number;
  timeAt(place: number): number;
}

const minute = 60_000;
/** A night takes this much of the width, and all that is drawn shorter together no more than that. */
const most = { one: 0.06, all: 0.3 };

/** In their order, and what touches is one. */
export function joined(spans: Span[]): Span[] {
  const found: Span[] = [];
  for (const { from, to } of spans.filter((one) => one.to > one.from).sort((a, b) => a.from - b.from)) {
    const last = found.at(-1);
    if (last && from <= last.to) last.to = Math.max(last.to, to);
    else found.push({ from, to });
  }
  return found;
}

/** `spans` without the times of `holes`; both in any order. */
export function without(spans: Span[], holes: Span[]): Span[] {
  const cuts = joined(holes);
  return joined(spans).flatMap(({ from, to }) => {
    const left: Span[] = [];
    let start = from;
    for (const cut of cuts) {
      if (cut.to <= start || cut.from >= to) continue;
      if (cut.from > start) left.push({ from: start, to: cut.from });
      start = Math.max(start, cut.to);
    }
    if (start < to) left.push({ from: start, to });
    return left;
  });
}

export const lengthOf = (spans: Span[]): number => spans.reduce((sum, { from, to }) => sum + to - from, 0);

/**
 * One axis for all lanes. Where nobody worked for longer than ten minutes and than a quarter of all that was worked, the axis is broken: a turn with
 * a night in it, or a chat over three weeks, would else be a few dots at its ends.
 */
export function axisOf({ from, to }: Span, busy: Span[]): Axis {
  const whole = { from, to: Math.max(to, from + 1) };
  const idle = without([whole], busy);
  const long = Math.max(10 * minute, lengthOf(joined(busy)) / 4);
  const gaps = idle.filter((one) => one.to - one.from > long);
  const each = Math.min(most.one, most.all / Math.max(1, gaps.length));
  const scale = (1 - each * gaps.length) / Math.max(1, lengthOf([whole]) - lengthOf(gaps));

  const breaks: Break[] = [];
  let [at, time] = [0, whole.from];
  for (const gap of gaps) {
    at += (gap.from - time) * scale;
    breaks.push({ ...gap, at, until: at + each });
    at += each;
    time = gap.to;
  }
  // What lies between two known places lies on a line between them.
  const known = [[whole.from, 0], ...breaks.flatMap((one) => [[one.from, one.at], [one.to, one.until]]), [whole.to, 1]] as [time: number, place: number][];
  const between = (value: number, of: 0 | 1) => {
    const its = Math.max(1, known.findIndex((one) => one[of] >= value));
    const [low, high] = [known[its - 1]!, known[its]!];
    const [start, end] = [low[of], high[of]];
    const [first, last] = [low[1 - of]!, high[1 - of]!];
    return end === start ? last : first + ((value - start) / (end - start)) * (last - first);
  };
  return { ...whole, breaks, place: (time) => between(Math.min(whole.to, Math.max(whole.from, time)), 0), timeAt: (place) => between(Math.min(1, Math.max(0, place)), 1) };
}

export interface Tick { at: number; time: number; /** So long nothing was done. */ gone?: number; edge?: 'start' | 'end' }
/** What stands over the lanes: both ends, then the breaks, then what still has room between them. `room`: how much of the width a text takes. */
export function ticksOf(axis: Axis, room: number): Tick[] {
  const ticks: Tick[] = [{ at: 0, time: axis.from, edge: 'start' }, { at: 1, time: axis.to, edge: 'end' }];
  const taken: [from: number, to: number][] = [[0, room], [1 - room, 1]];
  const put = (tick: Tick) => {
    const mine: [number, number] = [tick.at - room / 2, tick.at + room / 2];
    if (taken.some(([from, to]) => mine[0] < to && mine[1] > from)) return;
    taken.push(mine);
    ticks.push(tick);
  };
  for (const { from, to, at, until } of axis.breaks.toSorted((a, b) => b.to - b.from - (a.to - a.from))) put({ at: (at + until) / 2, time: from, gone: to - from });
  for (const at of [1 / 3, 2 / 3, 1 / 2]) if (!axis.breaks.some((one) => at > one.at && at < one.until) && !(at === 1 / 2 && ticks.length > 3)) put({ at, time: axis.timeAt(at) });
  return ticks.sort((a, b) => a.at - b.at);
}
