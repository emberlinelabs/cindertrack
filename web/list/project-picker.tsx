import type { ReactNode } from 'react';
import { machineOf } from '../../protocol/machines.ts';
import { ProjectsSchema } from '../../protocol/services.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import { useAnswer } from '../live/answers.ts';
import { useMachines } from '../live/machines.ts';
import { useLists } from '../live/use-store.ts';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { number, t } from '../words/words.ts';
import { foldersAbove, inOrder } from './projects.ts';

/** So many are seen at a glance; with more there is a field to find one in, and those without a chat are folded. */
const few = 10;

export interface Choosing {
  /** The one that is chosen now, null for none; left out where a press is an act and chooses nothing that stays. */
  value?: string | null | undefined;
  onPick(projectId: string): void;
  /** Which can be chosen; left out, all whose folder is there. */
  only?: (project: ProjectLine) => boolean;
  /** What else can be chosen, above the projects. */
  first?: MenuItem[];
}

/** In their order, those with a chat, put at the top by hand or chosen; of many, the others apart. */
export function useNear(some: ProjectLine[], value?: string | null): { near: ProjectLine[]; older: ProjectLine[] } {
  const { chats } = useLists();
  // The lists have only the last chats, and the core counts those of its own projects only.
  const { value: known } = useAnswer(ProjectsSchema, '/api/projects');
  const inUse = new Set([...(known?.projects ?? []).filter((one) => one.chats > 0).map(({ id }) => id), ...chats.filter(({ archivedAt }) => archivedAt === null).map(({ projectId }) => projectId)]);
  const projects = inOrder(some);
  const { near = [], older = [] } = Object.groupBy(projects, ({ id, place }) => (inUse.has(id) || place !== undefined || id === value ? 'near' : 'older'));
  return projects.length > few && near.length > 0 ? { near, older } : { near: projects, older: [] };
}

/** The projects as they stand wherever one is chosen: above those with a chat or put at the top by hand, below, folded, the others. */
export function useProjectItems({ value, onPick, only = ({ missing }) => !missing, first = [] }: Choosing): { items: (MenuItem | 'line')[]; find: string | false } {
  const machines = useMachines();
  const projects = useLists().projects.filter(only);
  const above = foldersAbove(projects);
  const { near, older } = useNear(projects, value);
  const itemOf = (project: ProjectLine): MenuItem => ({
    label: project.name, before: above.get(project.id), icon: <ProjectMark of={project} />, whole: project.path, fact: machines.find(({ id }) => id === machineOf(project.id))?.name,
    ...(value !== undefined && { on: project.id === value }), onPress: () => onPick(project.id),
  });
  return {
    find: projects.length > few && t('list.findProject'),
    items: [
      ...first.map((item) => ({ ...item, stays: true })), 'line',
      ...near.map(itemOf), 'line',
      ...(older.length > 0 ? [{ label: t('list.olderProjects'), fact: number(older.length), folded: older.map(itemOf) }] : []),
    ],
  };
}

/** One of the projects, or one of the things that can stand in their place. */
export function ProjectPicker({ button, ...choosing }: Choosing & { button: ReactNode }) {
  return <Menu button={button} {...useProjectItems(choosing)} />;
}
