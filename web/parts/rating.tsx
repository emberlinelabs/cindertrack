import { Star } from 'lucide-react';
import { useId } from 'react';
import './rating.css';

/** How good something was, from one to `most`. `nameOf`: what so many stars are called. */
export function Rating({ name, value, most = 5, nameOf, onChange }: { name: string; value: number; most?: number; nameOf: (stars: number) => string; onChange: (value: number) => void }) {
  const id = useId();
  return (
    <div className="rating" role="radiogroup" aria-label={name}>
      {Array.from({ length: most }, (_, at) => at + 1).map((stars) => (
        <label key={stars} data-on={stars <= value || undefined} title={nameOf(stars)}><input type="radio" name={id} checked={stars === value} aria-label={nameOf(stars)} onChange={() => onChange(stars)} /><Star aria-hidden="true" /></label>
      ))}
    </div>
  );
}
