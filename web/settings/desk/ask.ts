import { useEffect } from 'react';
import type { z } from 'zod';
import { DeskAgentsSchema, type DeskAgent, type SideName } from '../../../protocol/agent-files.ts';
import { machineOf } from '../../../protocol/machines.ts';
import { useHome } from '../../chat/asked.ts';
import { answersChanged, useAnswer } from '../../live/answers.ts';
import { ask } from '../../live/ask.ts';
import { Refused } from '../../live/connection.ts';
import { useLists } from '../../live/use-store.ts';
import { t, type WordKey } from '../../words/words.ts';
import { useAgents } from '../ask.ts';
import { useScope } from '../pieces.tsx';

/** The agents' own files, asked of the core and changed through it. */

const addressOf = (name: string, project: string | null, more: Record<string, string> = {}) => {
  const asked = new URLSearchParams({ ...more, ...(project !== null && { project }) }).toString();
  return `/api/agent-files/${name}${asked && `?${asked}`}`;
};

/** What one looks at now. Agents and editors write these files too, so it is asked again when one comes back to the window. */
export function useDesk<T extends z.ZodType>(name: string, shape: T) {
  const [project] = useScope();
  const answer = useAnswer(shape, addressOf(name, project));
  const { again } = answer;
  useEffect(() => {
    addEventListener('focus', again);
    return () => removeEventListener('focus', again);
  }, [again]);
  return answer;
}

export const askDesk = <T extends z.ZodType>(shape: T, name: string, project: string | null, more?: Record<string, string>): Promise<z.infer<T>> => ask(shape, addressOf(name, project, more));

/** Something is changed, and all that shows these files asks again. */
export async function tellDesk<T extends z.ZodType>(shape: T, name: string, body: object): Promise<z.infer<T>> {
  try {
    return await ask(shape, `/api/agent-files/${name}`, { method: 'POST', body });
  } finally {
    // Also when it was refused: then somebody else has changed something.
    answersChanged(['agent-files']);
  }
}

const known = ['changed', 'exists', 'outside', 'not-text', 'dots', 'sees-it', 'bad-name', 'not-found', 'too-long', 'away'] as const;
/** Why something was refused, in words of the person's language where the reason has a name. Else the core's own words say more. */
export function whyOf(error: unknown): string {
  if (!(error instanceof Refused)) return error instanceof Error ? error.message : String(error);
  const { file, line } = error.more;
  if (error.code === 'broken-file' && line) return t('desk.why.broken-file', { file: nameOf(String(file)), line: Number(line) });
  const code = known.find((one) => one === error.code);
  return code ? t(`desk.why.${code}` satisfies WordKey) : error.message;
}

/** Paths as people write them: from the home folder on, and in a project from its folder on. */
export function useShort(): (path: string) => string {
  const home = useHome();
  const project = useProjectHere()?.path;
  return (path) => (project && path.startsWith(`${project}/`) ? path.slice(project.length + 1) : home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);
}
export const nameOf = (path: string): string => path.split('/').at(-1)!;

export interface OneAgent {
  id: string;
  label: string;
  person: DeskAgent;
  /** Null while one looks at what holds for all projects. */
  project: DeskAgent | null;
}
/** The agents of the computer the project one looks at is on. */
function useAgentsThere() {
  const [project] = useScope();
  return useAgents(project !== null && machineOf(project) !== null ? project : null);
}
/** Whether some of these agents are still being looked for: a slow one keeps nobody waiting for the others. */
export const useIsLooking = (): boolean => useAgentsThere().value?.agents.some(({ state }) => state === 'looking') ?? true;
/** Those of them that keep such files, those the person has only; null until one is known. A form begins with the first, so who cannot work stands last. */
export function useOneAgents(): OneAgent[] | null {
  const { value: all } = useAgentsThere();
  const { value: desk } = useDesk('agents', DeskAgentsSchema);
  const isLooking = useIsLooking();
  if (!all || !desk || (isLooking && !all.agents.some(({ installed }) => installed))) return null;
  return all.agents.filter(({ installed }) => installed).toSorted((a, b) => Number(a.signedIn === false) - Number(b.signedIn === false)).flatMap(({ id, label }): OneAgent[] => {
    const person = desk.find((one) => one.id === id && one.side === 'person');
    return person ? [{ id, label, person, project: desk.find((one) => one.id === id && one.side === 'project') ?? null }] : [];
  });
}

/** The project one looks at, by name; null: all of them. */
export function useProjectHere(): { id: string; name: string; path: string } | null {
  const [scope] = useScope();
  return useLists().projects.find(({ id }) => id === scope) ?? null;
}

export const sideName = (side: SideName, project: string | undefined): string => (side === 'person' ? t('desk.side.person') : t('desk.side.project', { project: project ?? '' }));
