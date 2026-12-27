import type { Core } from '../../core.ts';

/** The person agrees to all that the folder of this project brings along now. */
export async function agreeAll({ trust }: Pick<Core, 'trust'>, projectId = 'r'): Promise<void> {
  await trust.answer(projectId, null, (await trust.of(projectId, null)).brought.map(({ id }) => id), true);
}
