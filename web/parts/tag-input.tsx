import { X } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { t } from '../words/words.ts';
import { FormField } from './field.tsx';
import './tag-input.css';

/** What was typed or pasted, as single values: parted by commas or lines, each once. */
export const tagsIn = (text: string): string[] => [...new Set(text.split(/[,\n]/).map((one) => one.trim()).filter(Boolean))];

/**
 * Several values in one field. Enter, a comma and leaving the field take what was typed; Backspace in an empty one brings the last back to be put right. `onChange`
 * hears each change at once; where it ends in false, or not at all, what was typed stands in the field again.
 */
export function TagInput({ label, note, look, value: kept, onChange: keep, wrong }: { label: string; note?: ReactNode; look?: 'row'; value: readonly string[]; onChange: (value: string[]) => unknown; wrong?: string | undefined }) {
  /** What was just changed, until it is kept: the next one is often there before that. */
  const [own, setOwn] = useState<readonly string[] | null>(null);
  const value = own ?? kept;
  const [typed, setTyped] = useState('');
  const onChange = (next: string[], fresh: string[] = []) => {
    setOwn(next);
    const over = (came: unknown) => {
      setOwn((now) => (now === next ? null : now));
      if (came === false) setTyped((now) => now || fresh.join(', '));
    };
    void (async () => keep(next))().then(over, () => over(false));
  };
  const field = useRef<HTMLInputElement>(null);
  const take = (text: string) => {
    const fresh = tagsIn(text).filter((one) => !value.includes(one));
    setTyped('');
    if (fresh.length > 0) onChange([...value, ...fresh], fresh);
  };
  return (
    <FormField label={label} note={note} look={look} wrong={wrong} kind="tags">
      {(its) => (
        // A press beside the words means the field.
        <span onPointerDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); field.current!.focus(); } }}>
          {value.map((one) => <code key={one} dir="auto"><bdi>{one}</bdi><button type="button" aria-label={t('box.remove', { name: one })} onClick={() => { onChange(value.filter((other) => other !== one)); field.current!.focus(); }}><X className="small" /></button></code>)}
          <input
            {...its} ref={field} value={typed} autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="done"
            onChange={({ target }) => { if (/[,\n]/.test(target.value)) take(target.value); else setTyped(target.value); }}
            // A list of lines: the field itself would make one line of them.
            onPaste={(event) => {
              const text = event.clipboardData.getData('text');
              if (!/[,\n]/.test(text)) return;
              event.preventDefault();
              const { selectionStart, selectionEnd } = event.currentTarget;
              take(typed.slice(0, selectionStart ?? typed.length) + text + typed.slice(selectionEnd ?? typed.length));
            }}
            onBlur={() => take(typed)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter' && typed.trim()) { event.preventDefault(); take(typed); }
              if (event.key === 'Backspace' && typed === '' && value.length > 0) { event.preventDefault(); setTyped(value.at(-1)!); onChange(value.slice(0, -1)); }
            }}
          />
        </span>
      )}
    </FormField>
  );
}
