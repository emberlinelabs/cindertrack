import { useEffect, useRef } from 'react';
import { useKey } from '../frame/keys.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { useProposal } from './proposal.tsx';
import { setMessage, useMessage } from './remarks.ts';
import './commit-box.css';

/** The sentence of a commit, and what will be in it. What was typed stays when this is closed. */
export function CommitBox({ folder, branch, files, chosen, hidden, isAway = false, onCommit, onClose, onDiscard, onPropose }: { /** Without a connection. */ isAway?: boolean; folder: string; branch: string | null; /** Another text when other files are chosen. */ files: string; chosen: number; /** Not on the screen, so not in it. */ hidden: number; onCommit: (message: string) => Promise<void>; onClose: () => void; onDiscard: () => Promise<void>; /** Left out: this agent cannot. */ onPropose?: (stop: AbortSignal) => Promise<string> }) {
  const message = useMessage(folder);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!matchMedia('(pointer: coarse)').matches) field.current!.focus({ preventScroll: true });
  }, []);
  const canCommit = chosen > 0 && message.trim() !== '' && branch !== null && !isAway;
  const commit = () => {
    stop();
    return onCommit(message.trim());
  };
  // Also after one has ticked files; the field has a key of its own.
  useKey('mod+Enter', () => { if (!canCommit) return false; void commit(); });
  // It is for just these files.
  const { button, trouble, stop } = useProposal({ of: `${folder}\n${files}`, ask: onPropose, now: message, isOwn: message.trim() !== '', put: (text) => setMessage(folder, text), hint: 'change.proposeHint', replaced: 'change.proposed', off: chosen === 0 });
  return (
    <section className="commit-box" aria-label={t('change.commit')}>
      <textarea
        ref={field} rows={2} value={message} aria-label={t('change.message')} placeholder={t('change.message')} onChange={(event) => setMessage(folder, event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && canCommit) {
            event.preventDefault();
            void commit();
          }
        }}
      />
      {trouble && <p role="alert">{trouble}</p>}
      <p>{branch === null ? t('change.noBranch') : chosen === 0 ? t('change.nothingChosen') : t('change.willCommit', { branch })}</p>
      {hidden > 0 && <p>{t('change.hiddenOut', { count: hidden })}</p>}
      <div>
        <Button kind="main" label={t('change.commitSome', { count: chosen })} hint="⌘⏎" off={!canCommit} onPress={commit} />
        <Button label={t('panel.no')} onPress={onClose} />
        {button}
        <Button kind="bare" label={t('change.discardChosen', { count: chosen })} off={chosen === 0 || isAway} onPress={onDiscard} />
      </div>
    </section>
  );
}
