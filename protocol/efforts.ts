import type { AgentOptions } from './commands.ts';

/** With these an agent hardly thinks or not at all: no work is begun so. */
const tooLittle = new Set(['off', 'none', 'minimal']);

/**
 * The steps of "as much as it takes", in the order of the model: from its lowest useful effort to `most`, the one the person has set for new chats;
 * where they have set none, or this model lacks it, to its own default. Fewer than two: there is nothing to climb, and none are given.
 */
export function stepsFor({ efforts, defaultEffort }: { efforts: readonly string[]; defaultEffort: string | null }, most: string | null): string[] {
  const useful = efforts.filter((effort) => !tooLittle.has(effort));
  const top = most !== null && useful.includes(most) ? most : defaultEffort;
  const steps = useful.slice(0, top === null ? 0 : useful.indexOf(top) + 1);
  return steps.length < 2 ? [] : steps;
}

/** What an agent is told: a real step in `effort`, and nothing of the climbing, which is the core's. */
export function forAgent<T extends Partial<AgentOptions>>({ climbs: _, ...options }: T): Omit<T, 'climbs'> {
  return options;
}
