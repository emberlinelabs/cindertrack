import type { AgentOptions } from '../../protocol/commands.ts';
import type { Schedule, ScheduleChange } from '../../protocol/rounds.ts';
import { useAgents } from '../chat/asked.ts';
import { effortWord, modelOf } from '../chat/models.ts';
import { useKept } from '../frame/kept.ts';
import { go } from '../frame/place.ts';
import { facts, t } from '../words/words.ts';
import { zoneHere } from './when.ts';

export type Draft = Required<ScheduleChange>;
/** What was written stays while one looks elsewhere. */
/** In these an agent asks before a command, and at night nobody answers. */
export const asksFirst = (permission: AgentOptions['permission'] | undefined): boolean => permission === 'ask' || permission === 'edits';

export const draftKey = (id: string | null) => `schedule draft ${id ?? 'new'}`;

const day = 1440;
export const lateOf = ({ lateMinutes, begins }: Pick<Draft, 'lateMinutes' | 'begins'>): number => lateMinutes ?? (begins.kind === 'once' ? day : 7 * day);

export const emptyDraft = (projectId: string, adapter: string): Draft => ({
  projectId, name: '', prompt: '', adapter, options: null, begins: { kind: 'clock', cron: '0 9 * * 1-5' }, zone: zoneHere(), opens: { kind: 'new' },
  ownFolder: false, quiet: false, checkFirst: null, lateMinutes: null, cap: null, until: { kind: 'off' },
});
export function draftOf(it: Schedule): Draft {
  const { projectId, name, prompt, adapter, options, begins, zone, opens, ownFolder, quiet, checkFirst, lateMinutes, cap, until } = it;
  return { projectId, name, prompt, adapter, options, begins, zone, opens, ownFolder, quiet, checkFirst, lateMinutes, cap, until };
}
export const copyOf = (it: Schedule): Draft => ({ ...draftOf(it), zone: zoneHere() });

/**
 * Opens the sheet for a new schedule with what is known already. The message box gives its words, project and agent; a goal gives
 * `opens: { kind: 'goal', goalId, sameChat: false }` with its project.
 */
export function useNewSchedule(): (from: Partial<Draft> & Pick<Draft, 'projectId' | 'adapter'>) => void {
  const [, setDraft] = useKept<Draft | null>(draftKey(null), null);
  return (from) => {
    setDraft({ ...emptyDraft(from.projectId, from.adapter), ...from });
    go({ view: 'schedules', id: 'new' });
  };
}

/** Who does it: "Claude, Opus 5.6, Cao". */
export function useAgentNames(projectId: string): (adapter: string, options: AgentOptions | null) => string {
  const all = useAgents(projectId);
  return (adapter, options) => {
    const agent = all?.agents.find(({ id }) => id === adapter);
    const name = agent?.label ?? adapter;
    if (!options) return `${name}, ${t('schedule.asAgent')}`;
    return facts(name, modelOf(agent, options.model)?.label ?? options.model, options.climbs ? t('box.asNeeded') : options.effort && effortWord(options.effort), t(`box.permissions.${options.permission}`));
  };
}
