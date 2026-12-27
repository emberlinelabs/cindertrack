import { looseProject } from '../../protocol/ids.ts';
import { idThere } from '../../protocol/machines.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import { t } from '../words/words.ts';

/** The project of the chats that belong to none, of this computer or another one. */
export const isLoose = (projectId: string): boolean => idThere(projectId) === looseProject;
/** The project a chat stands in, as it is named beside the chat, with what its mark is drawn from (`parts/project-mark.tsx`); undefined: it is not known. */
export const projectIn = (projectId: string, projects: ProjectLine[]): Pick<ProjectLine, 'id' | 'name' | 'sign' | 'icon'> | undefined => (isLoose(projectId) ? { id: projectId, name: t('loose.name') } : projects.find(({ id }) => id === projectId));
/** Its name alone, for a text. */
export const projectName = (projectId: string, projects: ProjectLine[]): string => projectIn(projectId, projects)?.name ?? '';
