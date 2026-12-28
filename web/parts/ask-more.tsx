import { useRef, useState } from 'react';
import { sendsWords } from '../files/match.ts';
import { useKept } from '../frame/kept.ts';
import { t } from '../words/words.ts';
import { Button } from './button.tsx';
import { Over } from './over.tsx';
import './ask-more.css';

/** Words that stay until they have been sent, wherever they are drawn under the same `keptAs`. `send` says whether they were taken. */
export function useWords(keptAs: string, onSend: (text: string) => Promise<void>) {
  const [text, setText] = useKept(`words ${keptAs}`, '');
  const [wrong, setWrong] = useState('');
  const sending = useRef(false);
  async function send(): Promise<boolean> {
    if (sending.current || !text.trim()) return false;
    sending.current = true;
    setWrong('');
    try {
      await onSend(text.trim());
      setText('');
      return true;
    } catch (error) {
      setWrong(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      sending.current = false;
    }
  }
  return { text, setText, wrong, send };
}

/** A button that ends in "…" and the small field that opens under it. What was written stays until it has been sent, wherever the field is drawn under the same `keptAs`. */
export function AskMore({ about, keptAs, onSend, kind = 'bare' }: { about: string; keptAs: string; onSend: (text: string) => Promise<void>; kind?: 'plain' | 'bare' }) {
  const { text, setText, wrong, send: sendWords } = useWords(keptAs, onSend);
  const send = async (close: () => void) => void (await sendWords() && close());
  return (
    <Over button={<Button kind={kind} label={about} />} kind="dialog" name={about} focus="always">
      {(close) => (
        <div className="ask-more">
          <textarea
            data-first="" rows={3} aria-label={about} placeholder={about} value={text} onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (!sendsWords(event.nativeEvent)) return;
              event.preventDefault();
              void send(close);
            }}
          />
          {wrong && <p role="alert">{wrong}</p>}
          <Button label={t('chat.send')} hint="⏎" off={!text.trim()} onPress={() => send(close)} />
        </div>
      )}
    </Over>
  );
}
