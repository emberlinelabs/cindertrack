import { useId, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { Tick as Ticked } from '../parts/checkbox.tsx';
import { Choice } from '../parts/choice.tsx';
import { Field } from '../parts/field.tsx';
import { MomentField } from '../parts/moment-field.tsx';
import { PickOne } from '../parts/select.tsx';
import { ToggleGroup } from '../parts/toggle-group.tsx';
import { t } from '../words/words.ts';
import { useFault, useField, useGround, useReader, useText, useValue } from './ground.ts';
import { asText, exact, isFields } from './values.ts';
import type { Drawn } from './parts.tsx';

/** What its agent wants to hear of at once, when something was chosen or typed to its end. */
function useTeller({ its, spot }: Drawn): () => void {
  const { tell } = useGround();
  const read = useReader(spot);
  const event = isFields(its.action) && isFields(its.action.event) ? its.action.event : null;
  // The value that was just put there is read when it is told, not when this was drawn.
  return () => void (event && tell(asText(event.name), (read(event.context ?? {}) ?? {}) as Record<string, unknown>));
}

/**
 * While somebody writes in a field, what they write stands there and nothing else: neither the agent nor another screen takes a letter away.
 * `end` is called once they are through with it and it is another one than before.
 */
function useWriting(value: string, fill: (text: string) => void, end: () => void) {
  const [own, setOwn] = useState<string | null>(null);
  const first = useRef('');
  const over = (now: string) => {
    if (now === first.current) return;
    first.current = now;
    end();
  };
  return {
    shown: own ?? value,
    write(text: string) {
      setOwn(text);
      fill(text);
    },
    around: {
      onFocus: ({ target }: FocusEvent) => {
        if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
        first.current = value;
        setOwn(value);
      },
      onBlur: () => {
        over(own ?? value);
        setOwn(null);
      },
      onKeyDown: (event: { key: string; target: EventTarget; nativeEvent: { isComposing: boolean } }) => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) over(own ?? value);
      },
    },
  };
}

const Under = ({ fault, children }: { fault: string | null; children?: ReactNode }) => (fault || children ? <small data-failed={fault ? '' : undefined} role={fault ? 'status' : undefined}>{fault ?? children}</small> : null);

const numberIn = (text: string): number | null => {
  const plain = text.trim().replaceAll(/\s/g, '').replace(',', '.');
  return plain !== '' && Number.isFinite(Number(plain)) ? Number(plain) : null;
};

export function TextField(props: Drawn) {
  const { its, spot } = props;
  const id = useId();
  const label = useText(its.label, spot);
  const hint = useText(its.placeholder, spot);
  const [value, fill] = useField(its.value, spot);
  const fault = useFault(its['@checks'], spot);
  const isNumber = its.variant === 'number';
  const teller = useTeller(props);
  const { shown, write, around } = useWriting(asText(value), (text) => fill(isNumber ? (numberIn(text) ?? text) : text), teller);
  const wrong = isNumber && shown.trim() !== '' && numberIn(shown) === null ? t('surface.notNumber') : (shown !== '' && fault) || undefined;
  if (its.variant === 'longText')
    return (
      <div className="surface-field" {...around}>
        <label htmlFor={id}>{label}</label>
        <textarea id={id} rows={4} value={shown} placeholder={hint || undefined} aria-invalid={wrong ? true : undefined} onChange={({ target }) => write(target.value)} />
        <Under fault={wrong ?? null} />
      </div>
    );
  return (
    <div className="surface-field" {...around}>
      <Field label={label} value={shown} kind={isNumber ? 'number' : its.variant === 'obscured' ? 'password' : 'text'} wrong={wrong} onChange={write} />
      <Under fault={null}>{its.variant === 'obscured' ? t('surface.secret') : hint}</Under>
    </div>
  );
}

function Tick({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return <label className="surface-tick"><Ticked checked={on} onChange={({ target }) => onChange(target.checked)} /><bdi>{label}</bdi></label>;
}

export function CheckBox(props: Drawn) {
  const { its, spot } = props;
  const [value, fill] = useField(its.value, spot);
  const teller = useTeller(props);
  return <Tick label={useText(its.label, spot)} on={value === true} onChange={(on) => { fill(on); teller(); }} />;
}

const mostSeen = 5;
const mostUnsearched = 10;
export function ChoicePicker(props: Drawn) {
  const { its, spot } = props;
  const label = useText(its.label, spot);
  const given = useValue(its.options, spot);
  const options = Array.isArray(given) ? given.map((one) => (isFields(one) ? { label: asText(one.label), value: asText(one.value ?? one.label) } : { label: asText(one), value: asText(one) })) : [];
  const [value, fill] = useField(its.value, spot);
  const fault = useFault(its['@checks'], spot);
  const teller = useTeller(props);
  const [wanted, setWanted] = useState('');
  const choose = (next: unknown) => { fill(next); teller(); };
  // One of A2UI's own is a list also when only one can be chosen.
  const chosen = (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]).map(asText);
  if (its.variant === 'multipleSelection') {
    const shown = options.filter((one) => one.label.toLowerCase().includes(wanted.toLowerCase()));
    const set = (one: string, on: boolean) => choose(options.map((option) => option.value).filter((option) => (option === one ? on : chosen.includes(option))));
    // A few short ones stand in a row, as they do where only one can be chosen.
    if (its.filterable !== true && options.length <= mostSeen && options.every((one) => one.label.length <= 24)) {
      return (
        <div className="surface-choice">
          {label && <span aria-hidden>{label}</span>}
          <ToggleGroup name={label || t('surface.values')} value={chosen} options={options} onChange={choose} />
          <Under fault={fault} />
        </div>
      );
    }
    return (
      <fieldset className="surface-choice">
        {label && <legend>{label}</legend>}
        {(its.filterable === true || options.length > 2 * mostUnsearched) && <input type="search" value={wanted} aria-label={t('surface.filter')} placeholder={t('surface.filter')} onChange={({ target }) => setWanted(target.value)} />}
        <div>{shown.map((one) => <Tick key={one.value} label={one.label} on={chosen.includes(one.value)} onChange={(on) => set(one.value, on)} />)}</div>
        <Under fault={fault} />
      </fieldset>
    );
  }
  const now = chosen[0] ?? '';
  const asList = Array.isArray(value);
  const pick = (one: string) => choose(asList ? [one] : one);
  return (
    <div className="surface-choice">
      {label && <span aria-hidden={options.length <= mostSeen || undefined}>{label}</span>}
      {options.length <= mostSeen ? (
        <Choice name={label || t('surface.values')} value={now} options={options} onChange={pick} />
      ) : (
        <PickOne name={label || t('surface.values')} value={now} none="…" options={options} onChange={pick} />
      )}
      <Under fault={fault} />
    </div>
  );
}

export function Slider(props: Drawn) {
  const { its, spot } = props;
  const id = useId();
  const [min, max] = [Number(its.min ?? 0), Number(its.max ?? 100)];
  const steps = Number(its.steps);
  const [value, fill] = useField(its.value, spot);
  const [own, setOwn] = useState<number | null>(null);
  const teller = useTeller(props);
  const known = Number(own ?? value);
  const at = value === undefined && own === null ? min : Number.isFinite(known) ? known : min;
  const settle = () => {
    if (own === null) return;
    setOwn(null);
    teller();
  };
  return (
    <div className="surface-slider">
      <label htmlFor={id}>{useText(its.label, spot)}</label>
      <output htmlFor={id}>{exact(at)}</output>
      <input
        id={id} type="range" min={min} max={max} step={steps > 0 ? (max - min) / steps : 'any'} value={at} aria-valuetext={exact(at)}
        onChange={({ target }) => {
          // A step of a third leaves a tail nobody means.
          const next = Number(Number(target.value).toPrecision(10));
          setOwn(next);
          fill(next);
        }}
        onPointerUp={settle} onKeyUp={settle} onBlur={settle}
      />
    </div>
  );
}

const two = (part: number) => String(part).padStart(2, '0');
export function DateTimeInput(props: Drawn) {
  const { its, spot } = props;
  const id = useId();
  const type = its.enableTime === true ? (its.enableDate === false ? 'time' : 'datetime-local') : 'date';
  const [value, fill] = useField(its.value, spot);
  const written = asText(value);
  // A moment with its zone is shown as it is here.
  const moment = type !== 'time' && /[zZ]$|[+-]\d\d:\d\d$/.test(written) ? new Date(written) : null;
  const local = moment && !Number.isNaN(moment.getTime()) ? `${moment.getFullYear()}-${two(moment.getMonth() + 1)}-${two(moment.getDate())}T${two(moment.getHours())}:${two(moment.getMinutes())}` : written;
  const { shown, write, around } = useWriting(local.slice(0, { date: 10, time: 5, 'datetime-local': 16 }[type]), fill, useTeller(props));
  return (
    <div className="surface-field" {...around}>
      <label htmlFor={id}>{useText(its.label, spot) || t('surface.values')}</label>
      <MomentField id={id} type={type} value={shown} min={useText(its.min, spot) || undefined} max={useText(its.max, spot) || undefined} onChange={({ target }) => write(target.value)} />
      <Under fault={useFault(its['@checks'], spot)} />
    </div>
  );
}
