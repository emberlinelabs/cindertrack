import { z } from 'zod';
import type { ProjectLine } from '../../protocol/wire.ts';
import { ask } from '../live/ask.ts';
import { t } from '../words/words.ts';
import { tell } from './way-back.ts';

const wayOf = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}` as const;
export const renameProject = (projectId: string, name: string): Promise<unknown> => ask(z.unknown(), wayOf(projectId), { method: 'POST', body: { name } });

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
