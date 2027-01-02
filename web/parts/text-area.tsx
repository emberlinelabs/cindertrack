import { Maximize2, Minimize2 } from 'lucide-react';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { number, t } from '../words/words.ts';
import { FormField } from './field.tsx';
import './text-area.css';

/** Words of several lines. It grows with them up to a third of the window, and by its button to all that there is room for. With `maxLength` it counts once that comes near. */
export function TextArea({ label, note, wrong, value, maxLength, rows = 3, ...its }: Omit<ComponentProps<'textarea'>, 'value'> & { label: string; note?: ReactNode; wrong?: string | undefined; value: string }) {
  const [isLarge, setLarge] = useState(false);
  const isNear = maxLength !== undefined && value.length > maxLength * 0.8;
  return (
    <FormField label={label} note={note} wrong={wrong} kind="long">
      {(named) => (
        <span data-large={isLarge || undefined}>
          <textarea {...its} {...named} value={value} maxLength={maxLength} rows={rows} />
          <button type="button" className="in-field" aria-label={t(isLarge ? 'parts.smaller' : 'parts.larger')} aria-pressed={isLarge} onClick={() => setLarge(!isLarge)}>{isLarge ? <Minimize2 /> : <Maximize2 />}</button>
          {isNear && <span aria-live="polite">{number(value.length)} / {number(maxLength)}</span>}
        </span>
      )}
    </FormField>
  );
}
