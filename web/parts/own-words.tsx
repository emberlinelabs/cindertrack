import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { sendsWords } from '../files/match.ts';
import { t } from '../words/words.ts';
import { useWords } from './ask-more.tsx';
import { Button } from './button.tsx';
import './own-words.css';

/** The last line of the answers, for words of one's own; it grows with them. Enter sends, under a finger the arrow does. `children`: what else can be done in place of an answer. */
export function OwnWords({ label, hint = label, value, secret = false, off, canSend, wrong, onChange, onSend, onFiles, children }: {
  label: string; hint?: string; value: string; secret?: boolean; off: boolean; /** The arrow is there: nothing else on the screen sends them. */ canSend: boolean; wrong?: string;
  onChange(words: string): void; onSend(): void; onFiles?(files: File[]): void; children?: ReactNode;
}): ReactNode {
  /** Each question draws its own line, so the next secret begins hidden. */
  const [isSeen, setSeen] = useState(false);
  const field = {
    'aria-label': label, placeholder: hint, value,
    onChange: ({ target }: { target: { value: string } }) => onChange(target.value),
    onPaste: (event: React.ClipboardEvent) => {
      const files = [...event.clipboardData.files];
      if (!onFiles || files.length === 0 || event.clipboardData.getData('text/plain')) return;
      event.preventDefault();
      onFiles(files);
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      if (!(secret ? event.key === 'Enter' && !event.nativeEvent.isComposing : sendsWords(event.nativeEvent))) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && value.trim() && !off) onSend();
    },
  };
  return (
    <div className="own-words">
      {secret ? <input type={isSeen ? 'text' : 'password'} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="send" {...field} /> : <textarea rows={1} {...field} />}
      {secret && <Button kind="bare" icon={isSeen ? EyeOff : Eye} hint={t(isSeen ? 'parts.hide' : 'parts.show')} on={isSeen} onPress={() => setSeen(!isSeen)} />}
      {children}
      {canSend && <button className="go" type="button" aria-label={t('ask.send')} aria-disabled={off || undefined} onClick={() => !off && onSend()}><ArrowRight /></button>}
      {wrong && <p role="alert">{wrong}</p>}
    </div>
  );
}

/** Words that stay until they are sent, wherever the line is drawn under the same `keptAs`. */
export function KeptWords({ about, keptAs, off, onSend }: { about: string; keptAs: string; off: boolean; onSend(text: string): Promise<void> }): ReactNode {
  const { text, setText, wrong, send } = useWords(keptAs, onSend);
  return <OwnWords label={about} value={text} off={off} canSend={text.trim() !== ''} wrong={wrong} onChange={setText} onSend={() => void send()} />;
}
