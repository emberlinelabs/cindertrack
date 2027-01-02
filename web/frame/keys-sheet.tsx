import { useEffect, useRef, useState, type ReactNode } from 'react';
import { boxKeys, moreBoxKeys } from '../chat/box-keys.ts';
import { answerNow } from '../live/answers.ts';
import type { SettingsAnswer } from '../../protocol/services.ts';
import { Button } from '../parts/button.tsx';
import { Kbd } from '../parts/kbd.tsx';
import { t, type WordKey } from '../words/words.ts';
import { canChange, everywhere, keyOf, keyWords, noKey, onCard, onLine, onQuestion, onText, useKey } from './keys.ts';
import './keys-sheet.css';

const plain = (text: string) => text.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll('đ', 'd').replaceAll('Đ', 'D').toLowerCase();
const rowsOf = (keys: Record<string, WordKey>) => Object.values(keys).map((does) => ({ key: does === 'keys.does.nth' ? '1 … 9' : keyOf(does), does }));
/** Those of a card are the same for everybody. */
const cardRows = (keys: Record<string, WordKey>) => Object.entries(keys).map(([key, does]) => ({ key, does }));

/** Every key there is, from the tables of those who listen to them, with a field to find one in. `change`: in the place of a key that can be laid elsewhere. */
export function KeysTable({ change }: { change?: (does: WordKey) => ReactNode }) {
  const [typed, setTyped] = useState('');
  const wanted = plain(typed.trim());
  const sendWith = (answerNow('/api/settings') as SettingsAnswer | null)?.values.sendWith ?? 'enter';
  const groups = ([['everywhere', rowsOf(everywhere)], ['box', [...boxKeys(sendWith), ...moreBoxKeys.map(({ key, does }) => ({ does, key: canChange(does) ? keyOf(does) : key }))]], ['card', cardRows(onCard)], ['question', cardRows(onQuestion)], ['line', rowsOf(onLine)], ['text', rowsOf(onText)]] as const)
    .map(([where, rows]) => ({ where, rows: rows.filter(({ key, does }) => plain(t(does)).includes(wanted) || plain(keyWords(key)).replaceAll(' ', '').includes(wanted.replaceAll(' ', ''))) }))
    .filter(({ rows }) => rows.length > 0);
  return (
    <div className="keys-table">
      <input type="search" aria-label={t('keys.find')} placeholder={t('keys.find')} value={typed} autoComplete="off" spellCheck={false} onChange={(event) => setTyped(event.target.value)} />
      {groups.map(({ where, rows }) => (
        <section key={where}>
          <h3>{t(`keys.where.${where}`)}</h3>
          {/* On its page in the settings a group is a card as every other one there. */}
          <dl className={change && 'leaf-rows'}>{rows.map(({ key, does }) => <div key={does}><dt>{t(does)}</dt><dd>{(canChange(does) && change?.(does)) || (key === noKey ? t('keys.off') : <Kbd>{key}</Kbd>)}</dd></div>)}</dl>
        </section>
      ))}
      {groups.length === 0 && <p>{t('keys.nothing')}</p>}
    </div>
  );
}

/** The same over whatever one is at, by "?". Escape and a press beside it close it. */
export function KeysSheet() {
  const [isOpen, setOpen] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null);
  useKey('?', () => setOpen(true));
  useEffect(() => {
    if (!isOpen) return;
    sheet.current!.showModal();
    // Nothing else is there to begin with.
    sheet.current!.querySelector('input')!.focus();
  }, [isOpen]);
  if (!isOpen) return null;
  return (
    <dialog
      className="keys-sheet" ref={sheet} aria-label={t('keys.name')} onClose={() => setOpen(false)}
      onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
    >
      <div>
        <header><h2>{t('keys.name')}</h2><Button kind="bare" label={t('keys.close')} onPress={() => sheet.current?.close()} /></header>
        <KeysTable />
      </div>
    </dialog>
  );
}
