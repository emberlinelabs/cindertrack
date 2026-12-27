import { emptyTree } from './diff.ts';
import { knownBy } from './known.ts';
import { contains } from './look.ts';
import { git, line, list } from './run.ts';
import { commitTree, dropRefs, ours, refPart, setRef } from './states.ts';

/**
 * Where the work in `commit` stands on: `base`, with all that was merged in from elsewhere since. What differs between the two is that work alone.
 * Only the first parents are followed: on that line a merge brings the others in by its second one. Both are named by their ids.
 */
export const groundOf = (top: string, base: string | null, commit: string): Promise<string> => knownBy(`ground ${top} ${base} ${commit}`, () => ground(top, base, commit));

async function ground(top: string, base: string | null, commit: string): Promise<string> {
  let ground = base;
  const merges = String((await git(top, ['rev-list', '--first-parent', '--merges', '--reverse', '--parents', ...(base ? [`${base}..${commit}`] : [commit]), '--'])).out).split('\n').filter(Boolean);
  for (const tip of merges.flatMap((words) => words.split(' ').slice(2))) {
    if (ground === null || (await contains(top, tip, ground))) ground = tip;
    else if (!(await contains(top, ground, tip))) {
      const [tree, ...conflicts] = list(await git(top, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', ground, tip], { ok: [0, 1] })).filter(Boolean);
      // Nobody can say how two others fit together; the last one is nearer to what was merged.
      ground = conflicts.length > 0 ? tip : await commitTree(top, tree!, [ground, tip], { at: 0 });
    }
  }
  return ground ?? emptyTree(top);
}

const landedOf = (chatId: string) => `${ours}/landed/${refPart(chatId)}`;
/** So that Git never throws away what a landing brought, also when its branch is deleted and the server made another commit of it. `name`: what tells the landings of a chat apart. */
export const keepLanded = (top: string, chatId: string, name: string, commit: string): Promise<void> => setRef(top, `${landedOf(chatId)}/${refPart(name)}`, commit);
export const forgetLanded = async (top: string, chatId: string): Promise<void> =>
  dropRefs(top, String((await git(top, ['for-each-ref', '--format=%(refname)', landedOf(chatId)])).out).split('\n').filter(Boolean));
