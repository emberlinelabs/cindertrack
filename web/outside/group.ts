import type { OutsideLine } from '../../protocol/outside.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import { t } from '../words/words.ts';

export interface OutsideGroup {
  folder: string;
  name: string;
  chats: OutsideLine[];
}

const isIn = (folder: string, place: string) => folder === place || folder.startsWith(place + (place.includes('\\') ? '\\' : '/'));
export const nameOf = (folder: string): string => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

/** What is to know of it before one opens it. */
export const stateOf = ({ open, missing }: OutsideLine): string | undefined => (open ? t(`outside.${open}`) : missing ? t('outside.missing') : undefined);

/** The project a chat was begun in: of those around its folder the innermost. */
export function projectOf(folder: string, projects: ProjectLine[]): ProjectLine | undefined {
  return projects.filter(({ path }) => isIn(folder, path)).reduce<ProjectLine | undefined>((best, one) => (best && best.path.length >= one.path.length ? best : one), undefined);
}

/** Those of each project, and by folder those that are in none, the folder with the newest first. In each the newest chat is first. */
export function sorted(chats: OutsideLine[], projects: ProjectLine[]): { inProjects: Map<string, OutsideLine[]>; elsewhere: OutsideGroup[] } {
  const inProjects = new Map<string, OutsideLine[]>();
  const elsewhere: OutsideGroup[] = [];
  const byFolder = Map.groupBy(chats.toSorted((a, b) => b.changedAt - a.changedAt), ({ folder }) => folder);
  for (const [folder, its] of byFolder) {
    const project = projectOf(folder, projects);
    if (project) inProjects.set(project.id, [...(inProjects.get(project.id) ?? []), ...its]);
    else elsewhere.push({ folder, name: nameOf(folder), chats: its });
  }
  for (const its of inProjects.values()) its.sort((a, b) => b.changedAt - a.changedAt);
  return { inProjects, elsewhere };
}
