import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import type { Finding } from './use-find.ts';
import './find-bar.css';

/** The field to search a chat in, over the corner of what is read. */
export function FindBar({ find }: { find: Finding }) {
  const { words, setWords, count, at, isFailed, step, close } = find;
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current!.select(), []);
  const said = isFailed ? t('chat.find.failed') : !words.trim() || count === null ? '' : count === 0 ? t('chat.find.none') : t('chat.find.at', { at, count });
  return (
    <form
      className="find-bar" role="search"
      onSubmit={(event) => { event.preventDefault(); step(1); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
        if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); step(-1); }
      }}
    >
      <input
        ref={field} type="search" value={words} onChange={(event) => setWords(event.target.value)} aria-label={t('chat.find.name')} placeholder={t('chat.find.name')}
        autoFocus autoComplete="off" spellCheck={false} enterKeyHint="search"
      />
      <span role="status">{said}</span>
      <Button icon={ChevronUp} hint={t('chat.find.before')} off={!count} onPress={() => step(-1)} />
      <Button icon={ChevronDown} hint={t('chat.find.after')} off={!count} onPress={() => step(1)} />
      <Button icon={X} hint={t('chat.close')} onPress={close} />
    </form>
  );
}
