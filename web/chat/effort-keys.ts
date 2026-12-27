import type { AgentOptions } from '../../protocol/commands.ts';
import type { Agent } from '../../protocol/services.ts';
import { useKey } from '../frame/keys.ts';
import { effortsOf, modelOf } from './models.ts';

/** The effort one step from the one that holds; null: there is none on that side. One that is not known counts as the lowest or the highest. */
export function effortBeside(agent: Agent | undefined, { model, effort }: Pick<AgentOptions, 'model' | 'effort'>, by: 1 | -1): string | null {
  const steps = effortsOf(agent, model);
  const at = steps.indexOf(effort ?? modelOf(agent, model)?.defaultEffort ?? '');
  return (at < 0 ? steps.at(by === 1 ? 0 : -1) : steps[at + by]) ?? null;
}

/** More and less effort for the next message, by a key. Laid on one that is held, they are heard while one writes too. */
export function useEffortKeys(agent: Agent | undefined, options: AgentOptions, onChange: (part: Partial<AgentOptions>) => unknown): void {
  const step = (by: 1 | -1): void | false => {
    const effort = effortBeside(agent, options, by);
    if (effort === null) return false;
    onChange({ effort, climbs: undefined });
  };
  useKey('+', () => step(1), { inFields: true });
  useKey('-', () => step(-1), { inFields: true });
}
