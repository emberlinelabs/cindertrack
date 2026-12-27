import { useId } from 'react';
import './field.css';

interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  kind?: 'text' | 'number' | 'password';
  unit?: string;
  /** What is wrong with what stands there, and what would be right. */
  wrong?: string;
}

export function Field({ label, value, onChange, kind = 'text', unit, wrong }: FieldProps) {
  const id = useId();
  return (
    <div className="field" data-kind={kind}>
      <label htmlFor={id}>{label}</label>
      <span>
        {/* A field of the kind "number" turns under the wheel and does not take a comma. */}
        <input
          id={id} type={kind === 'password' ? 'password' : 'text'} inputMode={kind === 'number' ? 'decimal' : undefined} value={value} autoComplete="off" spellCheck={false}
          aria-invalid={wrong !== undefined || undefined} aria-describedby={wrong ? `${id}-wrong` : undefined} onChange={(event) => onChange(event.target.value)}
        />
        {unit && <span aria-hidden="true">{unit}</span>}
      </span>
      {wrong && <small id={`${id}-wrong`} role="alert">{wrong}</small>}
    </div>
  );
}
