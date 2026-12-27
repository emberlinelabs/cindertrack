import { realpathSync } from 'node:fs';
import { z } from 'zod';

import { bringHome, homeOf } from './git/tree-home.ts';
import { type GitWays, IdSchema, RefSchema } from './git/routes.ts';
import { openWorktree } from './git/worktree.ts';
import { insist, type Grounds } from './files/grounds.ts';
import type { Services } from './services.ts';
import type { Trees } from './trees.ts';
import { folderForTrees } from './trees.ts';

const HomeSchema = z.object({ commit: IdSchema, into: RefSchema, how: z.enum(['merge', 'squash']), message: z.string().trim().max(100_000).default('') })
  .refine(({ how, message }) => how === 'merge' || message !== '', 'one commit needs a message');

/** What a person does with worktrees by hand, below `/api/projects/:id/git/`. Listing and removing them is with the other ways of Git. */
export const treeRoutes = ({ trees, home, grounds, valueOf }: { trees: Trees; home: string; grounds: Grounds; valueOf: Services['valueOf'] }) => ({ get, post, bodyOf }: GitWays) => [
  post('worktrees/make', async (place) => {
    const { branch, from } = bodyOf(z.object({ branch: RefSchema.trim(), from: RefSchema.optional() }), place);
    const { top } = place.spot;
    const below = await folderForTrees(realpathSync(top), home, valueOf(place.request.params.id!, 'treesIn'));
    if (below) insist(grounds, below);
    const made = await openWorktree({ project: top, home, below, branch, from });
    trees.note(made.folder, 'person');
    return made;
  }),
  get('worktrees/home', async ({ spot }) => homeOf(spot.top)),
  post('worktrees/home', async (place) => bringHome(place.spot.top, bodyOf(HomeSchema, place), place.atWork)),
];
