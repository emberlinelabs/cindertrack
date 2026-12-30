import { useCallback, useSyncExternalStore } from 'react';
import { machineOf } from '../../protocol/machines.ts';
import { useOverSsh } from '../live/machines.ts';
import type { ShellLine } from '../../protocol/shells.ts';
import { watchShells } from './link.ts';

interface Watched {
  shells: ShellLine[] | null;
  end(): void;
  listeners: Set<() => void>;
}
/** By machine, null for this one. */
const watched = new Map<string | null, Watched>();

function subscribeTo(machine: string | null, listener: () => void): () => void {
  let its = watched.get(machine);
  if (!its) {
    const mine: Watched = { shells: null, listeners: new Set(), end: () => {} };
    watched.set(machine, (its = mine));
    mine.end = watchShells(machine, (told) => {
      mine.shells = told;
      for (const one of mine.listeners) one();
    });
  }
  const { listeners, end } = its;
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    end();
    watched.delete(machine);
  };
}

/** All shells of all projects of the machine where `beside` lives, on one line as long as somebody shows them; null until the first word of it. */
export function useShells(beside: string): ShellLine[] | null {
  // A terminal over ssh is one of this computer, with a shell of the other in it.
  const isHere = useOverSsh(beside) !== null;
  const machine = isHere ? null : machineOf(beside);
  const subscribe = useCallback((listener: () => void) => subscribeTo(machine, listener), [machine]);
  return useSyncExternalStore(subscribe, () => watched.get(machine)?.shells ?? null);
}
