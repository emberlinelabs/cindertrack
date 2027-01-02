import { Trend } from '../../parts/change-summary.tsx';
import { curveOf, type Measure } from './measures.ts';

export interface Figure {
  of: Measure;
  name: string;
  value: string;
  /** What it is compared with, or what is known of it besides. */
  under: string | null;
  /** Which way it went since the days before, where that is what `under` says. More is neither good nor bad. */
  way?: 'up' | 'down' | undefined;
  /** How it came about, by day or by turn: drawn beside the number, which says it. */
  course: (number | null)[];
}

export function Figures({ figures }: { figures: Figure[] }) {
  return (
    <dl className="figures">
      {figures.map(({ of, name, value, under, way, course }) => {
        const values = course.map((one) => one ?? 0);
        const curve = values.length > 1 && values.some((one) => one > 0) ? curveOf(values, Math.max(...values)) : null;
        return (
          <div key={of} data-of={of}>
            <dt>{name}</dt>
            <dd><b>{value}</b>{under && <small>{way && <Trend way={way} />}{under}</small>}</dd>
            {curve && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path className="under-it" d={`${curve}V100H0Z`} /><path className="course" d={curve} /></svg>}
          </div>
        );
      })}
    </dl>
  );
}
