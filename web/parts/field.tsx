import { Check, Eye, EyeOff, Minus, Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { t } from '../words/words.ts';
import { stepped } from './stepped.ts';
import './field.css';

interface Around {
  label: string;
  /** What is wrong with what stands there, and what would be right. */
  wrong?: string | undefined;
  /** What to write, in one sentence under the label. */
  note?: ReactNode;
  /** `row`: a line of a card, with its name at the start and what one writes in at the end, as a menu or a switch stands there. */
  look?: 'row' | undefined;
}
/** What the control gets, so that its name, its note and its fault are told with it. */
interface Named { id: string; 'aria-invalid': true | undefined; 'aria-describedby': string | undefined }

/** The frame around whatever is filled in: its name, what to write, what is wrong. */
export function FormField({ label, wrong, note, look, kind, children }: Around & { kind?: string; children: (its: Named) => ReactNode }) {
  const id = useId();
  return (
    <div className="field" data-kind={kind} data-look={look}>
      <label htmlFor={id}>{label}</label>
      {note && <small id={`${id}-note`} className="note">{note}</small>}
      {children({ id, 'aria-invalid': wrong !== undefined || undefined, 'aria-describedby': [wrong && `${id}-wrong`, note && `${id}-note`].filter(Boolean).join(' ') || undefined })}
      {wrong && <small id={`${id}-wrong`} role="alert">{wrong}</small>}
    </div>
  );
}

interface FieldProps extends Around {
  value: string;
  onChange: (value: string) => void;
  kind?: 'text' | 'number' | 'password' | undefined;
  unit?: string | undefined;
  /** One that keeps itself says so in its end, where nothing moves by it. */
  isKept?: boolean;
  /** A number with this has − and +, and goes by the arrow keys too, never beyond `least` and `most`. */
  step?: number | undefined;
  least?: number | undefined;
  most?: number | undefined;
  /** A press on − or + is over: for a field that keeps itself when one leaves it, which nobody does there. */
  onStepped?: () => void;
}

export function Field({ label, value, onChange, kind = 'text', unit, wrong, note, look, isKept, step, least, most, onStepped }: FieldProps) {
  const [isSeen, setSeen] = useState(false);
  /** Held down, it goes on before React has drawn the last one. */
  const now = useRef(value);
  now.current = value;
  const go = (by: number) => {
    const next = stepped(now.current, by, least, most);
    if (next !== now.current) onChange((now.current = next));
  };
  const byKey = (event: KeyboardEvent) => {
    const times = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[event.key];
    if (!step || !times || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    go(step * times);
  };
  return (
    <FormField label={label} wrong={wrong} note={note} look={look} kind={kind}>
      {(its) => (
        <span>
          {/* A field of the kind "number" turns under the wheel and does not take a comma. */}
          <input
            {...its} type={kind === 'password' && !isSeen ? 'password' : 'text'} inputMode={kind === 'number' ? 'decimal' : undefined} value={value} autoComplete="off" spellCheck={false}
            {...(kind === 'password' && { autoCapitalize: 'none' })} onChange={(event) => onChange(event.target.value)} onKeyDown={byKey}
          />
          {unit && !isKept && <span aria-hidden="true">{unit}</span>}
          {isKept !== undefined && <span role="status">{isKept && <><Check className="small" />{t('desk.edit.saved')}</>}</span>}
          {step && ([-1, 1] as const).map((by) => <Step key={by} by={by} isEnd={stepped(value, by * step, least, most) === value} onGo={() => go(by * step)} onOver={onStepped} />)}
          {kind === 'password' && <button type="button" className="in-field" aria-label={t(isSeen ? 'parts.hide' : 'parts.show')} aria-pressed={isSeen} onClick={() => setSeen(!isSeen)}>{isSeen ? <EyeOff /> : <Eye />}</button>}
        </span>
      )}
    </FormField>
  );
}

/** How long it is held before it goes on by itself, and how fast it goes then. */
const [holds, every] = [400, 70];
/** − or +. The keyboard has the arrows, so it is no stop of its own there. */
function Step({ by, isEnd, onGo, onOver }: { by: 1 | -1; isEnd: boolean; onGo: () => void; onOver?: (() => void) | undefined }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(onGo);
  latest.current = onGo;
  /** It went on while it was held: the click at the end of that is none of its own. */
  const wasHeld = useRef(false);
  const isDown = useRef(false);
  const end = () => { clearTimeout(timer.current); isDown.current = false; };
  /** Let go beside it there is no click, so what it came to is told here. A finger leaves only after it was let go, and its click still comes. */
  const leave = () => {
    const isBeside = isDown.current && wasHeld.current;
    end();
    if (!isBeside) return;
    wasHeld.current = false;
    onOver?.();
  };
  useEffect(() => end, []);
  const again = (after: number) => { timer.current = setTimeout(() => { wasHeld.current = true; latest.current(); again(every); }, after); };
  const Icon = by === 1 ? Plus : Minus;
  return (
    <button
      type="button" className="in-field" tabIndex={-1} aria-label={t(by === 1 ? 'settings.more' : 'settings.less')} aria-disabled={isEnd || undefined}
      // The field keeps the focus it has, and under a finger no keyboard comes up.
      onMouseDown={(event) => event.preventDefault()} onPointerDown={(event) => { wasHeld.current = false; if (event.button === 0) { isDown.current = true; again(holds); } }}
      onPointerUp={end} onPointerLeave={leave} onPointerCancel={leave} onContextMenu={(event) => event.preventDefault()}
      onClick={() => { end(); if (!wasHeld.current) onGo(); wasHeld.current = false; onOver?.(); }}
    >
      <Icon />
    </button>
  );
}
