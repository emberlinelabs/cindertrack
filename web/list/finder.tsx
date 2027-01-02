import { Search } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useFinding, useFindsSecond } from '../frame/finding.ts';
import { useKey } from '../frame/keys.ts';
import { Piece } from '../frame/pieces.tsx';
import { Kbd } from '../parts/kbd.tsx';
import { t } from '../words/words.ts';
import { WayBack } from './way-back-bar.tsx';
import './finder.css';

/** The field is there with the key, and takes what is typed. What it finds comes with the talk (`finder-hits.tsx`). */
function Panel({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState<string>();
  const onKey = useRef<(event: KeyboardEvent) => void>(null);
  const close = () => dialog.current!.close();
  useEffect(() => dialog.current!.showModal(), []);
  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      close();
    } else onKey.current?.(event);
  };
  return (
    <dialog className="finder" ref={dialog} aria-label={t('list.finder.name')} onClose={onClose} onClick={(event) => event.target === event.currentTarget && close()} onKeyDown={onKeyDown}>
      <div>
        <label>
          <Search />
          <input
            type="text" autoFocus role="combobox" aria-expanded aria-controls={id} aria-activedescendant={active} aria-label={t('list.finder.name')} placeholder={t('list.finder.name')}
            value={query} enterKeyHint="go" autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(event) => setQuery(event.target.value)}
          />
          <button type="button" aria-label={t('frame.close')} onClick={close}><Kbd>Esc</Kbd><span>{t('frame.close')}</span></button>
        </label>
        <Piece is="Hits" id={id} query={query} onActive={setActive} takesKeys={(take) => { onKey.current = take; }} close={close} />
      </div>
    </dialog>
  );
}

/** ⌘K from anywhere, also out of the message box. It stands once in the page, and brings the way back after an act with it. */
export function Finder() {
  const [isOpen, setOpen] = useFinding();
  const [, setFindsSecond] = useFindsSecond();
  useKey('mod+K', () => setOpen(true), { inFields: true });
  return (
    <>
      {isOpen && <Panel onClose={() => { setOpen(false); setFindsSecond(false); }} />}
      <WayBack />
    </>
  );
}
