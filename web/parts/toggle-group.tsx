import type { ReactNode } from 'react';
import './choice.css';

/** Any number of a few, all of them seen: looks as `Choice` does, where always one holds. */
export function ToggleGroup<T extends string>({ name, value, options, onChange }: { name: string; value: readonly T[]; options: { value: T; label: string; icon?: ReactNode }[]; onChange: (value: T[]) => void }) {
  return (
    <div className="choice" role="group" aria-label={name}>
      {options.map((option) => (
        <label key={option.value}>
          <input
            type="checkbox" checked={value.includes(option.value)}
            // In the order of the options, whichever was pressed first.
            onChange={({ target }) => onChange(options.map((one) => one.value).filter((one) => (one === option.value ? target.checked : value.includes(one))))}
          />
          <span>{option.icon}{option.label}</span>
        </label>
      ))}
    </div>
  );
}
