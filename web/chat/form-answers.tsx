import { useId, useRef, useState, type ReactNode } from 'react';

import type { Ask } from '../../protocol/events.ts';
import { visible } from '../../protocol/visible.ts';
import { Button } from '../parts/button.tsx';
import { Checkbox } from '../parts/checkbox.tsx';
import { MomentField } from '../parts/moment-field.tsx';
import { FormSelect } from '../parts/select.tsx';
import { t } from '../words/words.ts';
import type { AnswerProps } from './ask-card.tsx';
import { useUnsent } from './asks.ts';
import { entriesOf, valuesOf, webAddress, type Entry } from './form.ts';

/** A tool server wants a page opened or something filled in. The browser itself checks the fields and says what is wrong. */
export function FormAnswers({ ask, name, busy, onAnswer }: AnswerProps<Extract<Ask, { kind: 'form' }>>): ReactNode {
  const form = useRef<HTMLFormElement>(null);
  /** What was filled in so far, as the form would send it; null: nothing yet. */
  const [half, setHalf] = useUnsent<[name: string, value: string][] | null>(name, null);
  const skip = <Button kind="bare" off={busy} onPress={() => onAnswer({ kind: 'form', sent: false })} label={t('ask.skip')} />;
  if (ask.address !== undefined) return <Page address={ask.address} text={ask.text} busy={busy} skip={skip} onDone={() => onAnswer({ kind: 'form', sent: true })} />;
  const entries = entriesOf(ask.schema);
  return (
    <form
      ref={form} className="form" onChange={(event) => setHalf([...new FormData(event.currentTarget)].map(([its, value]) => [its, String(value)]))}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onAnswer({ kind: 'form', sent: true, values: valuesOf(entries, new FormData(event.currentTarget)) });
      }}
    >
      <p className="asked"><bdi>{ask.text}</bdi></p>
      {entries.map((entry) => <Line key={entry.name} entry={entry} kept={half?.flatMap(([its, value]) => (its === entry.name ? [value] : []))} />)}
      <div className="answers">
        {skip}
        <Button kind="main" off={busy} label={t('ask.send')} onPress={() => form.current!.requestSubmit()} />
      </div>
    </form>
  );
}

const ready = 'main';

function Page({ address, text, busy, skip, onDone }: { address: string; text: string; busy: boolean; skip: ReactNode; onDone(): void }): ReactNode {
  const url = webAddress(address);
  const [wasOpened, setOpened] = useState(false);
  return (
    <>
      <p className="asked"><bdi>{text}</bdi></p>
      <div className="what"><pre tabIndex={0} dir="ltr"><code>{visible(address)}</code></pre></div>
      {!url && <p className="trouble">{t('ask.badAddress')}</p>}
      <div className="answers">
        {skip}
        {wasOpened && <Button kind={ready} off={busy} onPress={onDone} label={t('ask.pageDone')} />}
        {url && <Button kind={wasOpened ? 'plain' : ready} onPress={() => { window.open(url, '_blank', 'noopener,noreferrer'); setOpened(true); }} label={t('ask.openPage', { host: url.host })} />}
      </div>
    </>
  );
}

/** `kept`: what stood in it when the page was left. It is only what the field begins with, for the browser keeps what is typed. */
function Line({ entry, kept }: { entry: Entry; kept: string[] | undefined }): ReactNode {
  const id = useId();
  const { name, label, note, kind, options, required, first } = entry;
  const begins = (otherwise: string) => (kept ? (kept[0] ?? '') : otherwise);
  const given = { id, name, required, 'aria-describedby': note ? `${id}-note` : undefined };
  const told = note && <small id={`${id}-note`}><bdi>{note}</bdi></small>;
  if (kind === 'yes-no') return <div className="entry"><Checkbox {...given} required={false} label={label} defaultChecked={kept ? kept.length > 0 : first === true} />{told}</div>;
  if (kind === 'some') {
    const least = entry.min ?? (required ? 1 : 0);
    const check = (field: HTMLElement) => {
      const boxes = [...field.querySelectorAll('input')];
      boxes[0]?.setCustomValidity(boxes.filter((box) => box.checked).length < least ? t('ask.fewest', { count: least }) : '');
    };
    return (
      <fieldset className="entry" ref={(field) => void (field && check(field))} onChange={(event) => check(event.currentTarget)}>
        <legend><bdi>{label}</bdi></legend>
        {told}
        {options.map((option) => <Checkbox key={option.value} label={option.label} name={name} value={option.value} defaultChecked={kept ? kept.includes(option.value) : Array.isArray(first) && first.includes(option.value)} />)}
      </fieldset>
    );
  }
  return (
    <div className="entry">
      <label htmlFor={id}><bdi>{label}</bdi></label>
      {told}
      {kind === 'one' ? (
        <FormSelect {...given} defaultValue={begins(typeof first === 'string' ? first : '')}>
          <option value="" disabled={required}>{t('ask.choose')}</option>
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </FormSelect>
      ) : kind === 'raw' ? (
        <textarea {...given} rows={3} spellCheck={false} defaultValue={begins(first === undefined ? '' : JSON.stringify(first, null, 2))} ref={(field) => void (field && checkJson(field))} onChange={({ currentTarget }) => checkJson(currentTarget)} />
      ) : entry.input === 'date' || entry.input === 'datetime-local' ? <MomentField {...given} type={entry.input} defaultValue={begins(first === undefined ? '' : String(first))} autoComplete="off" /> : (
        <input
          {...given} type={kind === 'number' ? 'number' : entry.input} defaultValue={begins(first === undefined ? '' : String(first))} autoComplete="off"
          {...(kind === 'number' ? { min: entry.min, max: entry.max, step: entry.whole ? 1 : 'any' } : { minLength: entry.shortest, maxLength: entry.longest, pattern: entry.pattern })}
        />
      )}
    </div>
  );
}

const checkJson = (field: HTMLTextAreaElement) => field.setCustomValidity(isJson(field.value) ? '' : t('ask.wrongJson'));
function isJson(text: string): boolean {
  if (text.trim() === '') return true;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
