import { z } from 'zod';
import { idThere, machineOf } from '../../protocol/machines.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import { ask } from '../live/ask.ts';
import { here } from '../live/here.ts';
import { wayBeside } from '../live/machines.ts';
import { t } from '../words/words.ts';
import { layOut } from './order.ts';
import { movedTo } from './projects.ts';
import { tell } from './way-back.ts';

const wayOf = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}` as const;
export const renameProject = (projectId: string, name: string): Promise<unknown> => ask(z.unknown(), wayOf(projectId), { method: 'POST', body: { name } });

/** The projects of one computer as they stand now, those of the list and in its order, and how many of them stand first by hand. */
function standing(of: ProjectLine): { ids: string[]; placed: number } {
  const { projects, chats } = here().store.lists();
  const mine = projects.filter(({ id, missing }) => !missing && machineOf(id) === machineOf(of.id));
  const families = chats.filter(({ archivedAt }) => archivedAt === null).map((chat) => ({ chat, helpers: [], heat: 'older' as const, since: chat.changedAt, goals: { asking: 0, ready: 0, working: 0 }, helpersAsking: 0, helpersWorking: 0 }));
  const ids = layOut(families, mine, { by: 'project', opened: {}, onScreen: null, now: Date.now() }).flatMap((entry) => (entry.kind === 'head' && entry.projectId ? [entry.projectId] : []));
  return { ids, placed: mine.filter(({ place }) => place !== undefined).length };
}

/** Keeps these projects first on this computer, in this order; empty returns all to last use. */
export const orderProjects = (project: ProjectLine, ids: string[]): Promise<void> =>
  ask(z.unknown(), wayBeside(project.id, '/api/projects/order'), { method: 'POST', body: { ids: ids.map(idThere) } }).then(() => {});

export async function moveProject(project: ProjectLine, to: 1 | -1 | 'top' | 'free'): Promise<void> {
  const { ids, placed } = standing(project);
  const next = movedTo(ids, placed, project.id, to);
  if (next) await orderProjects(project, next);
}

/** Projects off all lists, their chats with them, and the way back. */
export async function putAway(those: ProjectLine[]): Promise<void> {
  const done: string[] = [];
  try {
    // One after the other: the first that cannot go says why, and those before it can still come back.
    for (const { id } of those) {
      await ask(z.unknown(), wayOf(id), { method: 'DELETE' });
      done.push(id);
    }
  } finally {
    if (done.length > 0) tell(() => t('settings.projects.didPutAway', { count: done.length }), async () => {
      for (const id of done) await ask(z.unknown(), `${wayOf(id)}/back`, { method: 'POST' });
    });
  }
}
