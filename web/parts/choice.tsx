import { useId, useRef, type ReactNode } from 'react';
import './choice.css';

interface ChoiceProps<T extends string> {
  name: string;
  /** Null: none of them. */
  value: T | null;
  /** `icon`: a mark or a logo before the label. `tip`: what it means, for whoever points at it or listens; a `hint` everybody has to read. */
  options: { value: T; label: string; hint?: string; tip?: string; icon?: ReactNode }[];
  onChange: (value: T) => void;
  /** `pills`: small and without a track, for what only narrows the list under it. */
  look?: 'pills';
}

/** One of a few, all of them seen. With hints they stand under each other. */
export function Choice<T extends string>({ name, value, options, onChange, look }: ChoiceProps<T>) {
  const id = useId();
  /** Pressed on one and let go over another one: that is the one that is meant. Not where they stand under each other with a line for each: there it is a change of mind. */
  const from = useRef<Element | null>(null);
  const isLong = options.some(({ hint }) => hint);
  return (
    <div
      className="choice" role="radiogroup" aria-label={name} data-long={isLong || undefined} data-pills={look === 'pills' || undefined}
      onPointerDown={({ target }) => { from.current = isLong ? null : (target as Element).closest('label'); }} onPointerCancel={() => { from.current = null; }}
      onPointerUp={({ currentTarget, clientX, clientY }) => {
        // A finger stays with what it was put on, so the page is asked what lies under it.
        const over = document.elementFromPoint?.(clientX, clientY)?.closest('label');
        if (from.current && over && over !== from.current && currentTarget.contains(over)) over.querySelector('input')!.click();
        from.current = null;
      }}
    >
      {options.map((option) => (
        <label key={option.value} title={option.tip}>
          <input type="radio" name={id} value={option.value} checked={option.value === value} aria-description={option.tip} onChange={() => onChange(option.value)} />
          <span>{option.icon}{option.label}</span>
          {option.hint && <small>{option.hint}</small>}
        </label>
      ))}
    </div>
  );
}
