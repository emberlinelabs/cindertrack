import { Undo2, X } from 'lucide-react';
import { useState } from 'react';
import { browserKeys } from '../../protocol/agent-files.ts';
import { KeysTable } from '../frame/keys-sheet.tsx';
import { firstKeyOf, isSameKey, keyOf, keyWords, layKeys, noKey, pressedAs, whyNot } from '../frame/keys.ts';
import { signed } from '../shells/quick.ts';
import { Button } from '../parts/button.tsx';
import { Kbd } from '../parts/kbd.tsx';
import { t, withMore, type WordKey } from '../words/words.ts';
import { useSettings } from './ask.ts';
import { GiveBack, Leaf, Troubles } from './pieces.tsx';
import './shortcuts.css';

type Keys = Record<string, string>;

/** The sheet that "?" opens, as a page: a phone has no such key, and here it is found; and here each key can be laid elsewhere. */
export function KeysPage() {
  const settings = useSettings(null);
  const keys = settings.answer?.values.keys;
  // Before it is drawn, so that the page shows what was just chosen.
  if (keys) layKeys(keys);
  return (
    <Leaf name={t('keys.name')} note={t('keys.note', { key: keyWords(keyOf('keys.does.sheet')) })} aside={<GiveBack settings={settings} names={['keys']} of={t('keys.name')} isNamed />}>
      <KeysTable {...(keys && { change: (does: WordKey) => <KeyChoice does={does} keys={keys} onChange={(next, back) => settings.change({ set: { keys: next } }, back ? () => ({ names: ['keys'], text: back }) : undefined)} /> })} />
      <Troubles settings={settings} />
    </Leaf>
  );
}

/** One key: pressed, it takes the next one that is pressed. What it cannot be is said and not kept. `back`: tells of a change with these words, and with the way back. */
function KeyChoice({ does, keys, onChange }: { does: WordKey; keys: Keys; onChange: (keys: Keys, back?: string) => Promise<unknown> }) {
  const [isTaking, setTaking] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [now, first] = [keyOf(does), firstKeyOf(does)];
  const { [does]: mine, ...others } = keys;
  function take(key: string): void {
    const not = whyNot(does, key);
    const shown = keyWords(key);
    if (not === 'known') return setWhy(t('keys.known', { key: shown }));
    if (not === 'held') return setWhy(t('keys.held', { key: shown, keys: ['⌘', '⌥'].map((sign) => keyWords(sign).trim()).join(' / ') }));
    if (not) return setWhy(t('keys.taken', { key: shown, name: t(not) }));
    // It is kept, for the window of the app on the computer has it; a browser keeps it to itself.
    setWhy([...browserKeys].some((one) => isSameKey(signed(one), key)) ? t('desk.commands.keyBrowser', { key: shown }) : null);
    setTaking(false);
    void onChange(isSameKey(key, first) ? others : { ...others, [does]: key });
  }
  return (
    <span className="key-choice">
      {mine !== undefined && <Button icon={Undo2} hint={t('settings.asFirst')} onPress={() => { setWhy(null); void onChange(others, withMore(t(does), t('settings.undone.first'))); }} />}
      {now !== noKey && <span className="near"><Button icon={X} hint={t('keys.turnOff')} onPress={() => { setWhy(null); void onChange({ ...others, [does]: noKey }); }} /></span>}
      <button
        type="button" className="key-field" aria-label={t('keys.change', { name: t(does), key: now === noKey ? t('keys.off') : keyWords(now) })} aria-pressed={isTaking}
        // Safari gives no focus to a button that is pressed.
        onClick={({ currentTarget }) => { currentTarget.focus(); setTaking(true); setWhy(null); }}
        onBlur={() => setTaking(false)}
        onKeyDown={(event) => {
          if (!isTaking) return;
          if (event.key === 'Tab') return;
          event.preventDefault();
          event.stopPropagation();
          // It ends the taking of a key, and nothing else.
          if (event.key === 'Escape') return setTaking(false);
          const key = pressedAs(event);
          if (key) take(key);
        }}
      >
        {isTaking ? t('desk.commands.press') : now === noKey ? t('keys.off') : <Kbd>{now}</Kbd>}
      </button>
      {why && <small role="alert">{why}</small>}
    </span>
  );
}
