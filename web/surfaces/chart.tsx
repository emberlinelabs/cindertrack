import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChartLine, Table2 } from 'lucide-react';
import { Button } from '../parts/button.tsx';
import { facts, t, withMore } from '../words/words.ts';
import { plotOf, ticksOf, timeTicks, type Plot, type Series } from './series.ts';
import { Table } from './table.tsx';
import { brief, exact, language } from './values.ts';
import './chart.css';

type Form = 'line' | 'bar' | 'area' | 'points';

/** So many series are told apart in one picture; more of them stand each in a picture of its own, on the same scale. */
const mostTogether = 4;
const mostPictures = 12;
const height = 220;
const foot = 24;
const head = 10;

/** Numbers as a picture, and the same numbers as a table one press away. */
export function Chart({ points, as, x, y, label }: { points: unknown; as: Form; x?: string | undefined; y?: string[] | undefined; label: string }) {
  const id = useId();
  const [isTable, setTable] = useState(false);
  const names = y?.join('\n');
  const plot = useMemo(() => plotOf(points, { as, x, y: names?.split('\n') }), [points, as, x, names]);
  const { xs, series, kind, xName } = plot;
  const isEmpty = xs.length === 0 || series.every(({ values }) => values.every((value) => value === null));
  const isApart = series.length > mostTogether;
  const rows = useMemo(() => (isTable ? xs.map((at, index) => [kind === 'number' ? at : wordOf(plot, at), ...series.map(({ values }) => values[index])]) : []), [isTable, plot]);
  const [low, high] = useMemo(() => reach(series, as), [series, as]);
  return (
    <figure className="surface-chart" aria-labelledby={label ? id : undefined} aria-label={label ? undefined : t('surface.chart')}>
      <header>
        {label && <figcaption id={id} dir="auto">{label}</figcaption>}
        {series.length > 1 && !isApart && !isTable && <ul>{series.map(({ name }, index) => <li key={name}><Key form={as} index={index} /><bdi>{name}</bdi></li>)}</ul>}
        {!isEmpty && <Button icon={isTable ? ChartLine : Table2} hint={t(isTable ? 'surface.asChart' : 'surface.asTable')} onPress={() => setTable(!isTable)} />}
      </header>
      {isEmpty ? <p className="surface-none">{t('surface.noPoints')}</p> : isTable ? (
        <Table id={`${id}t`} rows={rows} columns={[{ key: '0', label: xName || (kind === 'number' ? '#' : t('surface.row')) }, ...series.map(({ name }, index) => ({ key: String(index + 1), label: name || t('surface.values') }))]} label="" />
      ) : isApart ? (
        <div className="apart">{series.slice(0, mostPictures).map((one) => <div key={one.name}><p dir="auto">{one.name}</p><Picture plot={{ ...plot, series: [one] }} as={as} low={low} high={high} label={one.name} tall={130} /></div>)}</div>
      ) : isLying(plot, as) ? <Lying plot={plot} /> : <Picture plot={plot} as={as} low={low} high={high} label={label} tall={height} />}
    </figure>
  );
}

/** The lowest and the highest value. What is filled begins at nothing, or its length would lie. */
function reach(series: Series[], as: Form): [number, number] {
  let [low, high] = as === 'bar' || as === 'area' ? [0, 0] : [Infinity, -Infinity];
  for (const { values } of series) for (const value of values) if (value !== null) [low, high] = [Math.min(low, value), Math.max(high, value)];
  return low > high ? [0, 1] : [low, high];
}

const wordOf = ({ kind, xs }: Pick<Plot, 'kind' | 'xs'>, at: number | string): string => {
  if (typeof at === 'string') return at;
  if (kind !== 'time') return exact(at);
  const isDays = xs.every((one) => new Date(one).getHours() === 0 && new Date(one).getMinutes() === 0);
  return new Intl.DateTimeFormat(language(), isDays ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' }).format(at);
};

/** The sign of a series, so that it is known without its colour: round, square, a triangle, a diamond. */
function shape(index: number, x: number, y: number, r: number): string {
  if (index === 1) return `M${x - r} ${y - r}h${2 * r}v${2 * r}h${-2 * r}z`;
  if (index === 2) return `M${x} ${y - 1.2 * r}l${1.2 * r} ${2.1 * r}h${-2.4 * r}z`;
  if (index === 3) return `M${x} ${y - 1.35 * r}l${1.35 * r} ${1.35 * r}l${-1.35 * r} ${1.35 * r}l${-1.35 * r} ${-1.35 * r}z`;
  return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
}
const Key = ({ form, index }: { form: Form; index: number }) => (
  <svg className="key" viewBox="0 0 20 12" data-series={index} aria-hidden>{(form === 'line' || form === 'area') && <path data-line d="M1 6H19" />}<path data-fill d={shape(index, 10, 6, 3.6)} /></svg>
);

/** Bars of named things whose names need room lie under each other, each with its number. */
function isLying({ kind, xs, series }: Plot, as: Form): boolean {
  return as === 'bar' && kind === 'name' && series.length === 1 && xs.length <= 30 && xs.some((name) => String(name).length > 60 / xs.length) && series[0]!.values.every((value) => value === null || value >= 0);
}
function Lying({ plot: { xs, series } }: { plot: Plot }) {
  const { values } = series[0]!;
  const most = Math.max(...values.map((value) => value ?? 0), 0) || 1;
  return (
    <ul className="lying">
      {xs.map((name, index) => (
        <li key={index}><bdi>{name}</bdi><svg aria-hidden data-series={0}>{values[index] ? <rect data-fill x={-4} width={`${(values[index]! / most) * 100}%`} height={10} rx={4} /> : null}</svg><bdi dir="ltr">{values[index] === null ? '–' : exact(values[index]!)}</bdi></li>
      ))}
    </ul>
  );
}

function useWidth() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const it = box.current!;
    const look = () => setWidth(Math.round(it.clientWidth));
    look();
    if (typeof ResizeObserver === 'undefined') return;
    const eye = new ResizeObserver(look);
    eye.observe(it);
    return () => eye.disconnect();
  }, []);
  return [box, width] as const;
}

const round = (value: number) => Math.round(value * 10) / 10;
/** How wide words of the small size are at most; every face we have is narrower. */
const wide = (text: string) => text.length * 7.2;
const cut = (text: string, letters: number) => (text.length > letters ? `${text.slice(0, Math.max(1, letters - 1))}…` : text);

function Picture({ plot, as, low, high, label, tall }: { plot: Plot; as: Form; low: number; high: number; label: string; tall: number }) {
  const { kind, xs, series } = plot;
  const [box, width] = useWidth();
  /** Which place along the axis is read, by the pointer or by the keys. */
  const [read, setRead] = useState<number | null>(null);
  const at = read === null ? null : Math.min(read, xs.length - 1);
  const isBars = as === 'bar';

  const yTicks = ticksOf(low, high, tall < 200 ? 3 : 5);
  const [bottom, top] = [Math.min(low, yTicks[0]!), Math.max(high, yTicks.at(-1)!)];
  const start = Math.max(...yTicks.map((tick) => wide(brief(tick)))) + 10;
  const floor = tall - foot;
  const yOf = (value: number) => round(floor - ((value - bottom) / (top - bottom || 1)) * (floor - head));

  // The last value of each line is said beside its end, where the ends stand far enough from each other.
  const last = xs.length - 1;
  const ends = as === 'line' || as === 'area' ? series.map(({ name, values }) => ({ value: values[last] ?? null, text: series.length === 1 ? exact(values[last] ?? 0) : cut(name, 14) })) : [];
  const heights = ends.map(({ value }) => (value === null ? NaN : yOf(value))).sort((a, b) => a - b);
  const areNamed = width > 340 && ends.length > 0 && ends.every(({ value }) => value !== null) && heights.every((one, index) => index === 0 || one - heights[index - 1]! >= 15);
  const right = areNamed ? Math.max(...ends.map(({ text }) => wide(text))) + 12 : 12;
  const room = Math.max(1, width - start - right);

  const isBand = isBars || kind === 'name';
  const band = room / xs.length;
  const [from, to] = [xs[0] as number, xs[last] as number];
  const [lowX, highX] = useMemo(() => {
    let [least, most] = [Infinity, -Infinity];
    if (!isBand) for (const one of xs as number[]) [least, most] = [Math.min(least, one), Math.max(most, one)];
    return [least, most];
  }, [xs, isBand]);
  const xAt = xs.map((one, index) => round(start + (isBand ? band * (index + 0.5) : highX === lowX ? room / 2 : (((one as number) - lowX) / (highX - lowX)) * room)));

  const xTicks = ((): { x: number; text: string }[] => {
    if (!isBand && kind === 'time') {
      const { at: moments, look } = timeTicks(lowX, highX, Math.max(2, Math.floor(room / 90)));
      const format = new Intl.DateTimeFormat(language(), look);
      return moments.map((one) => ({ x: round(start + ((one - lowX) / (highX - lowX || 1)) * room), text: format.format(one) }));
    }
    if (!isBand) return ticksOf(lowX, highX, Math.max(2, Math.floor(room / 80))).filter((one) => one >= lowX && one <= highX).map((one) => ({ x: round(start + ((one - lowX) / (highX - lowX || 1)) * room), text: exact(one) }));
    const days = kind === 'time' ? new Intl.DateTimeFormat(language(), to - from >= 2 * 86_400_000 ? { day: 'numeric', month: 'short' } : { hour: '2-digit', minute: '2-digit' }) : null;
    const texts = xs.map((one) => cut(days ? days.format(one as number) : wordOf(plot, one), 16));
    const every = Math.max(1, Math.ceil(Math.max(...texts.map(wide)) / band + 0.15));
    return texts.flatMap((text, index) => (index % every === 0 ? [{ x: xAt[index]!, text }] : []));
  })();

  const say = (index: number) => withMore(wordOf(plot, xs[index]!), facts(...series.map(({ name, values }) => `${name ? `${name} ` : ''}${values[index] === null ? '–' : exact(values[index]!)}`)));
  const point = (event: { clientX: number; clientY: number; currentTarget: Element }) => {
    const { left, top: up } = event.currentTarget.getBoundingClientRect();
    const [x, y] = [event.clientX - left, event.clientY - up];
    let best = 0;
    let least = Infinity;
    for (let index = 0; index < xAt.length; index++) {
      const across = Math.abs(xAt[index]! - x);
      const away = as === 'points' ? Math.min(...series.map(({ values }) => (values[index] === null ? Infinity : Math.hypot(across, yOf(values[index]!) - y)))) : across;
      if (away < least) [best, least] = [index, away];
    }
    setRead(best);
  };
  const step = Math.max(1, Math.round(xs.length / 10));
  const moves: Record<string, (now: number) => number> = { ArrowLeft: (now) => now - 1, ArrowDown: (now) => now - 1, ArrowRight: (now) => now + 1, ArrowUp: (now) => now + 1, PageDown: (now) => now - step, PageUp: (now) => now + step, Home: () => 0, End: () => last };

  return (
    <div
      className="picture" ref={box} dir="ltr" tabIndex={0} role="slider" aria-valuemin={1} aria-valuemax={xs.length} aria-valuenow={(at ?? last) + 1} aria-valuetext={say(at ?? last)}
      aria-label={facts(label || t('surface.chart'), t('surface.chartSum', { count: xs.length, from: wordOf(plot, xs[0]!), to: wordOf(plot, xs[last]!) }))} aria-description={t('surface.chartHelp')}
      onPointerMove={point} onPointerDown={point} onPointerLeave={({ pointerType }) => { if (pointerType === 'mouse') setRead(null); }} onBlur={() => setRead(null)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && at !== null) event.stopPropagation(), setRead(null);
        const move = moves[event.key];
        if (!move) return;
        event.preventDefault();
        setRead(Math.min(last, Math.max(0, move(at ?? last))));
      }}
    >
      {width > 0 && (
        <svg width={width} height={tall} viewBox={`0 0 ${width} ${tall}`} aria-hidden>
          {yTicks.map((tick) => <g key={tick}><path data-grid={tick === 0 && isBars ? 'floor' : ''} d={`M${start} ${yOf(tick)}H${width - right}`} /><text x={start - 8} y={yOf(tick)} dy="0.35em" data-ends>{brief(tick)}</text></g>)}
          {xTicks.map(({ x, text }) => <text key={x} x={x} y={tall - 6} data-middle>{text}</text>)}
          {at !== null && !isBars && as !== 'points' && <path data-cross d={`M${xAt[at]} ${head}V${floor}`} />}
          {series.map((one, index) => <Marks key={one.name} index={index} count={series.length} as={as} values={one.values} xAt={xAt} yOf={yOf} zero={yOf(Math.max(bottom, Math.min(0, top)))} band={band} read={at} />)}
          {(as === 'line' || as === 'area') && series.map(({ values }, index) => values[last] !== null && (
            <g key={index} data-series={index}><path data-fill data-ring d={shape(index, xAt[last]!, yOf(values[last]!), 4)} />{areNamed && <text x={xAt[last]! + 9} y={yOf(values[last]!)} dy="0.35em" data-name>{ends[index]!.text}</text>}</g>
          ))}
          {isBars && series.length === 1 && xs.length <= 12 && series[0]!.values.map((value, index) => value !== null && wide(brief(value)) < band && index !== at && <text key={index} x={xAt[index]} y={yOf(value) + (value < 0 ? 13 : -5)} data-middle data-name>{brief(value)}</text>)}
        </svg>
      )}
      {at !== null && width > 0 && (
        <div className="reading" data-back={xAt[at]! > width / 2 || undefined} style={{ '--x': `${xAt[at]}px` } as object} aria-hidden>
          <small>{wordOf(plot, xs[at]!)}</small>
          {series.map(({ name, values }, index) => <p key={name}>{series.length > 1 && <Key form={as} index={index} />}<b>{values[at] === null ? '–' : exact(values[at]!)}</b>{name && <span>{name}</span>}</p>)}
        </div>
      )}
    </div>
  );
}

const manyPoints = 300;
function Marks({ index, count, as, values, xAt, yOf, zero, band, read }: { index: number; count: number; as: Form; values: (number | null)[]; xAt: number[]; yOf(value: number): number; zero: number; band: number; read: number | null }) {
  if (as === 'bar') {
    const thick = Math.max(1, Math.min(24, (band * 0.72 - 2 * (count - 1)) / count));
    const first = -((thick + 2) * count - 2) / 2;
    const bar = (value: number, at: number) => {
      const [x, y] = [round(xAt[at]! + first + index * (thick + 2)), yOf(value)];
      const r = Math.min(4, thick / 2, Math.abs(zero - y)) * Math.sign(zero - y);
      const w = round(thick);
      const c = Math.abs(r);
      return `M${x} ${zero}V${y + r}Q${x} ${y} ${x + c} ${y}H${round(x + w - c)}Q${round(x + w)} ${y} ${round(x + w)} ${y + r}V${zero}z`;
    };
    return (
      <g data-series={index}>
        <path data-fill data-behind={read !== null || undefined} d={values.map((value, at) => (value === null || value === 0 ? '' : bar(value, at))).join('')} />
        {read !== null && values[read] ? <path data-fill d={bar(values[read]!, read)} /> : null}
      </g>
    );
  }
  if (as === 'points') {
    const isMany = values.length > manyPoints;
    const dots = values.map((value, at) => (value === null ? '' : shape(index, xAt[at]!, yOf(value), isMany ? 2.5 : 4)));
    return (
      <g data-series={index}>
        {isMany ? <path data-fill data-many d={dots.join('')} /> : dots.map((d, at) => d && <path key={at} data-fill data-ring d={d} />)}
        {read !== null && values[read] !== null && <path data-fill data-ring d={shape(index, xAt[read]!, yOf(values[read]!), 6)} />}
      </g>
    );
  }
  // A place without a value is a gap, never a bridge.
  const stretches: number[][] = [[]];
  values.forEach((value, at) => (value === null ? stretches.push([]) : stretches.at(-1)!.push(at)));
  const lines = stretches.filter((one) => one.length > 0).map((one) => ({ one, d: `M${one.map((at) => `${xAt[at]} ${yOf(values[at]!)}`).join('L')}${one.length === 1 ? 'h0.01' : ''}` }));
  return (
    <g data-series={index}>
      {as === 'area' && <path data-wash d={lines.map(({ one, d }) => `${d}L${xAt[one.at(-1)!]} ${zero}H${xAt[one[0]!]}z`).join('')} />}
      <path data-line d={lines.map(({ d }) => d).join('')} />
      {read !== null && values[read] !== null && values[read] !== undefined && <path data-fill data-ring d={shape(index, xAt[read]!, yOf(values[read]!), 4)} />}
    </g>
  );
}
