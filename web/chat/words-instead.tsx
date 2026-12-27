import { useRef, type ReactNode } from 'react';

import { isOfInputMethod } from './box-keys.ts';

/** One line for own words in place of a button. Enter sends them; empty, it does nothing. */
export function WordsInstead({ label, hint, value, secret, off, onChange, onSend, onFiles }: {
  label: string; hint: string; value: string; secret?: boolean; off: boolean; onChange(words: string): void; onSend(): void; onFiles?(files: File[]): void;
}): ReactNode {
  const composedAt = useRef<number | null>(null);
  return (
    <input
      className="instead" type={secret ? 'password' : 'text'} autoComplete="off" enterKeyHint="send" aria-label={label} placeholder={hint} value={value}
      onChange={(event) => onChange(event.target.value)}
      onPaste={(event) => {
        const files = [...event.clipboardData.files];
        if (!onFiles || files.length === 0 || event.clipboardData.getData('text/plain')) return;
        event.preventDefault();
        onFiles(files);
      }}
      onCompositionEnd={(event) => void (composedAt.current = event.timeStamp)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        if (!isOfInputMethod(event.nativeEvent, composedAt.current) && value.trim() && !off) onSend();
      }}
    />
  );
}
