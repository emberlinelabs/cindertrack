import { PenLine } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { tell } from '../list/way-back.ts';
import { Button } from '../parts/button.tsx';
import { t, type WordKey } from '../words/words.ts';

interface Proposed<T> {
  /** What it is written for: with another, nobody waits for it any more. */
  of: string;
  /** Left out: this agent cannot. */
  ask?: (stop: AbortSignal) => Promise<T>;
  /** What stands in the field, and whether the person wrote any of it. */
  now: T;
  isOwn: boolean;
  put: (words: T) => void;
  hint: WordKey;
  replaced: WordKey;
  off?: boolean;
}

/** Has the agent of the chat write what the person would type. What stood there before comes back with one press. */
export function useProposal<T>({ of, ask, now: words, isOwn, put, hint, replaced, off }: Proposed<T>): { button: ReactNode; trouble: string; stop: () => void } {
  const [isWriting, setWriting] = useState(false);
  const [trouble, setTrouble] = useState('');
  const writing = useRef<AbortController>(null);
  const now = useRef(words);
  now.current = words;
  const stop = () => {
    writing.current?.abort();
    setWriting(false);
  };
  useEffect(() => () => writing.current?.abort(), [of]);
  async function propose(): Promise<void> {
    const its = (writing.current = new AbortController());
    const before = now.current;
    setTrouble('');
    setWriting(true);
    try {
      const next = await ask!(its.signal);
      // What was typed meanwhile is the person's, and stays.
      if (its.signal.aborted || now.current !== before) return;
      put(next);
      if (isOwn) tell(() => t(replaced), async () => put(before));
    } catch (error) {
      if (!its.signal.aborted) setTrouble((error as Error).message);
    } finally {
      if (writing.current === its) setWriting(false);
    }
  }
  const button = ask && (isWriting
    ? <span className="writing" role="status">{t('change.proposing')} <Button kind="bare" label={t('change.proposeStop')} onPress={stop} /></span>
    : <Button kind="bare" icon={PenLine} label={t('change.propose')} hint={t(hint)} off={off} onPress={() => void propose()} />);
  return { button, trouble, stop };
}
