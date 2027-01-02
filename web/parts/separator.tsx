import './separator.css';

/** A hairline between two groups; with a word in its middle it says what begins under it. `upright`: between two things in one line. */
export function Separator({ label, upright = false }: { label?: string; upright?: boolean }) {
  return <div className="separator" role="separator" aria-orientation={upright ? 'vertical' : undefined} aria-label={label} data-upright={upright || undefined}>{label && <span aria-hidden="true">{label}</span>}</div>;
}
