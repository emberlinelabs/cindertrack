import { useCallback, useEffect, useState } from 'react';
import type { z } from 'zod';
import { ask } from './ask.ts';
import { useLineTo } from './machines.ts';

export interface Asked<T> {
  /** What was read last. It stays while a newer one is read, and when that fails. */
  value: T | null;
  error: Error | null;
  again(): void;
}

/** Two parts of a page that show the same ask once. The stamp belongs to it: what was asked before a change says nothing about after. */
const onTheirWay = new Map<string, Promise<unknown>>();
function askOnce<T extends z.ZodType>(shape: T, where: string, key: string): Promise<z.infer<T>> {
  const mine = onTheirWay.get(key) ?? ask(shape, where).finally(() => onTheirWay.delete(key));
  onTheirWay.set(key, mine);
  return mine as Promise<z.infer<T>>;
}

/** What `GET` at this address answers, for one who shows it; read again when `stamp` is another one, and when the line is back. Null: nothing is to be asked. */
export function useAsked<T extends z.ZodType>(shape: T, where: string | null, stamp: string | number = 0): Asked<z.infer<T>> {
  const isAway = useLineTo(/[a-z0-9]{12}~[\w-]+/.exec(where ?? '')?.[0] ?? '').is === 'away';
  const [read, setRead] = useState<{ where: string | null; value: z.infer<T> | null; error: Error | null }>({ where, value: null, error: null });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    // Without a line there is no answer, only an error over what was read.
    if (isAway || where === null) return;
    let isMeant = true;
    askOnce(shape, where, `${where} ${stamp} ${tries}`).then(
      (value) => isMeant && setRead({ where, value, error: null }),
      (error: Error) => isMeant && setRead((last) => ({ where, value: last.where === where ? last.value : null, error })),
    );
    return () => void (isMeant = false);
  }, [shape, where, stamp, tries, isAway]);
  const again = useCallback(() => setTries((count) => count + 1), []);
  return read.where === where ? { value: read.value, error: read.error, again } : { value: null, error: null, again };
}
