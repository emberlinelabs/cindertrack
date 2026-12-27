import type { ProofKind } from '../../protocol/goals.ts';

/* What the agent of a run is told, in English. What a person is told of a schedule stands in `core/words`. */

const quietly = 'If there is nothing to report, end your turn without any words: nobody is told then.';
const oldCode = (why: string) => `The newest code of the branch could not be fetched, so this folder may be behind the server: ${why}`;

/** The message a run begins with. `event` comes framed. */
export function messageFor(it: { prompt: string; isQuiet: boolean; notFetched: string | null; event: string | null; goal: string | null }): string {
  // Behind a command of the agent our words would become its arguments.
  const isCommand = it.goal === null && it.prompt.trimStart().startsWith('/');
  return [it.goal, it.prompt.trim(), !isCommand && it.notFetched && oldCode(it.notFetched), !isCommand && it.isQuiet && quietly, it.event].filter(Boolean).join('\n\n');
}

const longestLast = 4000;

export function roundText({ title, wish, round, last, wants }: { title: string; wish: string; round: number; last: string | null; wants: ProofKind[] }): string {
  return [
    `This is round ${round} of a goal that is done again and again: "${title}". The goal is open already, and this chat works on it.\n\n${wish}`,
    last && `The last round ended with these words:\n\n${last.length > longestLast ? `… ${last.slice(-longestLast)}` : last}`,
    `Look first whether there is anything to do. If there is, do it, show it with goal_prove (wanted: ${wants.join(', ')}) and call goal_ready. If there is nothing to change, change nothing and say so.`,
  ].filter(Boolean).join('\n\n');
}
