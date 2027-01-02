import { ArrowDown, ArrowUp } from 'lucide-react';
import { Card } from './card.tsx';
import './change-summary.css';

/** `tone`: whether that is good. Left out: it is more or less, and no more can be said. */
interface Moved { way: 'up' | 'down'; tone?: 'good' | 'bad' | undefined }

/** Before a change in words: which way it went. The words say it too, so nobody has to hear of it. */
export const Trend = ({ way, tone }: Moved) => <span className="trend" data-tone={tone} aria-hidden="true">{way === 'up' ? <ArrowUp className="small" /> : <ArrowDown className="small" />}</span>;

/** What moved since the time before, a line for each measure. `than`: since when. */
export function ChangeSummary({ name, than, changes }: { name: string; than: string; changes: (Moved & { label: string; change: string })[] }) {
  return (
    <Card name={name} aside={<span>{than}</span>}>
      <dl className="change-summary">
        {changes.map(({ label, change, way, tone }) => <div key={label}><dt>{label}</dt><dd><Trend way={way} tone={tone} />{change}</dd></div>)}
      </dl>
    </Card>
  );
}
