import { Check } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { t } from '../words/words.ts';
import './field.css';

interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  kind?: 'text' | 'number' | 'password';
  unit?: string;
  /** What is wrong with what stands there, and what would be right. */
  wrong?: string;
  /** What to write, in one sentence under the label. */
  note?: ReactNode;
  /** `row`: a line of a card, with its name at the start and what one writes in at the end, as a menu or a switch stands there. */
  look?: 'row';
  /** One that keeps itself says so in its end, where nothing moves by it. */
  isKept?: boolean;
}

export function Field({ label, value, onChange, kind = 'text', unit, wrong, note, look, isKept }: FieldProps) {
  const id = useId();
  return (
    <div className="field" data-kind={kind} data-look={look}>
      <label htmlFor={id}>{label}</label>
      {note && <small id={`${id}-note`} className="note">{note}</small>}
      <span>
        {/* A field of the kind "number" turns under the wheel and does not take a comma. */}
        <input
          id={id} type={kind === 'password' ? 'password' : 'text'} inputMode={kind === 'number' ? 'decimal' : undefined} value={value} autoComplete="off" spellCheck={false}
          aria-invalid={wrong !== undefined || undefined} aria-describedby={[wrong && `${id}-wrong`, note && `${id}-note`].filter(Boolean).join(' ') || undefined} onChange={(event) => onChange(event.target.value)}
        />
        {unit && !isKept && <span aria-hidden="true">{unit}</span>}
        {isKept !== undefined && <span role="status">{isKept && <><Check className="small" />{t('desk.edit.saved')}</>}</span>}
      </span>
      {wrong && <small id={`${id}-wrong`} role="alert">{wrong}</small>}
    </div>
  );
}
