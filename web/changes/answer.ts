import { useCallback, useEffect, useRef, useState } from 'react';
import { useLook, type FilesOf } from '../live/looks.ts';
import { askCore } from '../panels/ask-core.ts';

/** An answer of Git about the folder of a chat. With `watched` it is asked for again whenever something moved there. The one before stays until then. Null: nothing is asked. */
export function useAnswer<T>(of: Required<FilesOf>, way: string | null, { watched = true } = {}): { answer: T | null; error: Error | null; again: () => Promise<void> } {
  const [known, setKnown] = useState<{ way: string | null; answer: T | null; error: Error | null }>({ way, answer: null, error: null });
  const turn = useRef(0);
  const again = useCallback(async () => {
    const mine = ++turn.current;
    if (way === null) return;
    const next = await askCore<T>(way).then((answer) => ({ way, answer, error: null }), (error: Error) => ({ way, answer: null, error }));
    if (turn.current === mine) setKnown(next);
  }, [way]);
  useEffect(() => void again(), [again]);
  useLook(of, watched ? ['.git'] : [], again);
  return known.way === way ? { ...known, again } : { answer: null, error: null, again };
}
