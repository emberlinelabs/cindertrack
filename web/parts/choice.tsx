import { useId, type ReactNode } from 'react';
import './choice.css';

interface ChoiceProps<T extends string> {
  name: string;
  value: T;
  /** `icon`: a mark or a logo before the label. `tip`: what it means, for whoever points at it or listens; a `hint` everybody has to read. */
  options: { value: T; label: string; hint?: string; tip?: string; icon?: ReactNode }[];
  onChange: (value: T) => void;
  /** `pills`: small and without a track, for what only narrows the list under it. */
  look?: 'pills';
}

/** One of a few, all of them seen. With hints they stand under each other. */
export function Choice<T extends string>({ name, value, options, onChange, look }: ChoiceProps<T>) {
  const id = useId();
  return (
    <div className="choice" role="radiogroup" aria-label={name} data-long={options.some(({ hint }) => hint) || undefined} data-pills={look === 'pills' || undefined}>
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
