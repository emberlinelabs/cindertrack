import { useId, type ReactNode } from 'react';
import './switch.css';

/** Acts at once. `off` says why it cannot be changed. */
export function Switch({ label, hint, on, onChange, off }: { label: string; hint?: ReactNode; on: boolean; onChange: (on: boolean) => void; off?: string }) {
  const id = useId();
  const more = off ?? hint;
  return (
    <label className="switch" data-off={off !== undefined || undefined}>
      <span id={`${id}-name`}>{label}</span>
      {more && <small id={id}>{more}</small>}
      <input type="checkbox" role="switch" aria-labelledby={`${id}-name`} checked={on} disabled={off !== undefined} aria-describedby={more ? id : undefined} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}
