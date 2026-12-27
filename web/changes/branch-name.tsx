import { useState } from 'react';
import { confirmsWord } from '../files/match.ts';
import { t } from '../words/words.ts';
import './branch-name.css';

/** Asks for the name of a new branch, in the place of the button that was pressed. Null: none after all. */
export function BranchName({ onDone }: { onDone: (name: string | null) => void }) {
  const [text, setText] = useState('');
  return (
    <input
      className="branch-name" autoFocus aria-label={t('change.newBranch')} placeholder={t('change.branchName')} value={text} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(event) => setText(event.target.value.replaceAll(' ', '-'))} onBlur={() => onDone(null)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') onDone(null);
        if (event.key === 'Enter' && !confirmsWord(event.nativeEvent)) onDone(text.trim());
      }}
    />
  );
}
