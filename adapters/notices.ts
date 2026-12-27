import type { Abilities, About } from './contract.ts';

/** What a person has to know before their first chat with an agent. The screen has words of its own for each code; these are for all others. */
export interface Notice {
  code: 'does-everything' | 'only-words' | 'only-terminal' | 'forgets' | 'untried' | 'note';
  text: string;
}

export function noticesOf({ label, untried, note }: About, { permissions, seen, resume, asks }: Abilities): Notice[] {
  const notices: (Notice | false)[] = [
    permissions.every((one) => one === 'free') && { code: 'does-everything', text: `${label} cannot be held back: it changes files and runs commands in the project without asking.` },
    seen === 'words' && { code: 'only-words', text: `Only the answers of ${label} are seen here, not what it does.` },
    seen === 'terminal' && { code: 'only-terminal', text: `${label} works in a terminal. CinderTrack knows whether it runs, and nothing of what it does.` },
    // One that can ask says itself what it can do, once it is started.
    !resume && asks.length === 0 && seen !== 'terminal' && { code: 'forgets', text: `${label} does not remember a chat once its process is gone. It is told again what was said.` },
    untried === true && { code: 'untried', text: `${label} was taken in by its public documents. Nobody has tried it here yet.` },
    note !== undefined && { code: 'note', text: note },
  ];
  return notices.filter((one) => one !== false);
}
