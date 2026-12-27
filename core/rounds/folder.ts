import { commitOf, contains, look } from '../git/look.ts';
import { fetchTip, serverOf } from '../git/push.ts';

/**
 * The newest code of the branch a project is on: the server's, where it only goes further than the one here. `base` null: the commit the
 * project is at. `trouble`: the server could not be asked.
 */
export async function newestCode(folder: string): Promise<{ base: string | null; trouble: string | null }> {
  const branch = (await look(folder))?.branch;
  if (!branch) return { base: null, trouble: null };
  try {
    const server = await serverOf(folder, branch);
    const tip = server && (await fetchTip(folder, server, branch));
    const head = await commitOf(folder, 'HEAD');
    return { base: tip && head && (await contains(folder, tip, head)) ? tip : null, trouble: null };
  } catch (error) {
    return { base: null, trouble: (error as Error).message.slice(0, 500) };
  }
}
