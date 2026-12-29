import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { share } from '../../words/words.ts';

interface PlotProps {
  /** What it shows, and that in one sentence for whoever cannot see it. */
  name: string;
  /** The highest value of the scale, and how many equal steps lead there. */
  top?: { share: number; steps: number };
  /** Into how many equal parts the time is cut, by lines and by the words below; and how many of what can be read stand in each. */
  columns: number;
  each?: number;
  /** How many can be read: those that have begun. */
  count: number;
  /** Which one is read, null: none. */
  at: number | null;
  /** `part`: how far along the time a pointer is on the curves themselves, from 0 to 1; left out elsewhere and for keys. */
  onAt: (at: number | null, part?: number) => void;
  say: (at: number) => string;
  /** More that stands on the same time: the bars, and words under each column. */
  under?: ReactNode;
  children: ReactNode;
}

/** So far under the scale a curve is still met: at nothing it lies on the edge itself. */
const reach = 8;

/** A drawing over a time from left to right, in a square of 100 by 100. A pointer, a finger or the arrow keys read it; what is read is said by whoever shows it. */
export function Plot({ name, top, columns, each = 1, count, at, onAt, say, under, children }: PlotProps) {
  const last = Math.max(0, count - 1);
  const width = 100 / (columns * each);
  const drawn = useRef<SVGSVGElement>(null);
  const point = (event: PointerEvent<HTMLElement>) => {
    const { left, width: wide } = event.currentTarget.getBoundingClientRect();
    const across = (event.clientX - left) / wide;
    const part = Math.min(1, Math.max(0, document.dir === 'rtl' ? 1 - across : across));
    onAt(Math.min(last, Math.floor(part * columns * each)), event.clientY < drawn.current!.getBoundingClientRect().bottom + reach ? part : undefined);
  };
  const press = (event: KeyboardEvent) => {
    const ahead = document.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const from = at ?? last;
    const to = ({ [ahead]: from + 1, [ahead === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft']: from - 1, PageUp: from + 24, PageDown: from - 24, Home: 0, End: last } as Record<string, number>)[event.key];
    if (to === undefined) return void (event.key === 'Escape' && at !== null && (event.stopPropagation(), onAt(null)));
    event.preventDefault();
    onAt(Math.min(last, Math.max(0, to)));
  };
  return (
    <div className="plan-plot">
      {top && <div aria-hidden="true">{Array.from({ length: top.steps + 1 }, (_, step) => <span key={step}>{share((top.share * (top.steps - step)) / top.steps)}</span>)}</div>}
      <div>
        {/* behind all of it, from the top of the curves to the foot of the bars */}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {at !== null && <rect className="here" x={at * width} width={width} height="100" />}
          {Array.from({ length: columns + 1 }, (_, column) => <line key={column} x1={(column * 100) / columns} x2={(column * 100) / columns} y1="0" y2="100" />)}
        </svg>
        <svg ref={drawn} className="drawn" data-flat={top ? undefined : ''} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {top && Array.from({ length: top.steps + 1 }, (_, step) => <line key={step} x1="0" x2="100" y1={(step * 100) / top.steps} y2={(step * 100) / top.steps} />)}
          {children}
        </svg>
        {under}
        {count > 0 && (
          <div
            className="reads" role="slider" tabIndex={0} aria-label={name} aria-valuemin={1} aria-valuemax={count} aria-valuenow={(at ?? last) + 1} aria-valuetext={say(at ?? last)}
            onPointerMove={point} onPointerDown={point} onPointerLeave={(event) => event.pointerType === 'mouse' && onAt(null)}
            onFocus={(event) => event.currentTarget.matches(':focus-visible') && at === null && onAt(last)} onBlur={() => onAt(null)} onKeyDown={press}
          />
        )}
      </div>
    </div>
  );
}

const hour = 3_600_000;
type Points = { at: number; share: number }[];

const x = (at: number, from: number, to: number) => (Math.min(1, Math.max(0, (at - from) / (to - from))) * 100).toFixed(2);
const y = (part: number, top: number) => (100 - (Math.min(top, part) / top) * 100).toFixed(2);

/** The meter began at nothing, which is only drawn where the first word came soon after. */
const isDrawnFrom = (first: Points[number], from: number) => first.at - from <= 12 * hour;
/** Each reading holds until the next. */
export function stepsOf(points: Points, from: number, to: number, top = 1): string {
  const [first] = points;
  if (!first) return '';
  const begins = isDrawnFrom(first, from) ? 'M0 100' : `M${x(first.at, from, to)} ${y(first.share, top)}`;
  return begins + points.map(({ at, share: part }) => `H${x(at, from, to)}V${y(part, top)}`).join('');
}
/** The last word as a dot: a line of no length with round ends, so that it stays round however the drawing is stretched. */
export function endOf(points: Points, from: number, to: number, top = 1): string {
  const last = points.at(-1);
  return last ? `M${x(last.at, from, to)} ${y(last.share, top)}h0.01` : '';
}
/** Where that line stands at a time: at the reading that holds then. Where none is drawn it is the nearest word. */
export function pointAt(points: Points, at: number, from: number): Points[number] | undefined {
  const [first] = points;
  if (first && at < first.at && isDrawnFrom(first, from)) return { at, share: 0 };
  const held = points.findLast((one) => one.at <= at) ?? first;
  return held && { at: Math.min(Math.max(at, held.at), points.at(-1)!.at), share: held.share };
}

/** The next round number that holds it, so that a scale has numbers one can read. */
export const roundUp = (most: number): number => [0.01, 0.02, 0.04, 0.1, 0.2, 0.3, 0.5].find((step) => most <= step) ?? 1;
