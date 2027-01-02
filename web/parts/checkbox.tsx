import { useEffect, useId, useRef, type ComponentProps, type ReactNode } from 'react';
import './checkbox.css';

type TickProps = Omit<ComponentProps<'input'>, 'type' | 'ref'> & { /** Some of what it stands for is chosen, and not all of it. */ some?: boolean };

/** The box alone, in a line that has its own words and is its `label`. */
export function Tick({ some = false, ...its }: TickProps) {
  const box = useRef<HTMLInputElement>(null);
  // There is no attribute for it.
  useEffect(() => { box.current!.indeterminate = some; });
  return <input ref={box} type="checkbox" {...its} className="checkbox-tick" />;
}

/** One of several that may be on beside each other, or a yes that counts only once something else is pressed. What acts at once is a `Switch`. */
export function Checkbox({ label, note, ...its }: TickProps & { label: ReactNode; note?: ReactNode }) {
  const id = useId();
  return (
    <label className="checkbox">
      <Tick aria-labelledby={`${id}-name`} aria-describedby={note ? `${id}-note` : undefined} {...its} />
      <bdi id={`${id}-name`}>{label}</bdi>
      {note && <small id={`${id}-note`}>{note}</small>}
    </label>
  );
}
