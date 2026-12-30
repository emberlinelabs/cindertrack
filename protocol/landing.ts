import { z } from 'zod';

import { kinded } from './tagged.ts';

/** Where a landing that runs is. `wait`: an agent of the goal is still in a turn, and nothing is touched before that ends. */
export const LandingStepSchema = z.enum(['wait', 'commit', 'merge', 'test', 'push', 'after', 'clear', 'request']);
export type LandingStep = z.infer<typeof LandingStepSchema>;

const files = z.array(z.string());
const said = z.string();

/** Why something could not be done with Git, with the names a sentence about it needs. */
export const StuckSchema = z.discriminatedUnion('kind', [
  /** Both sides changed these files. `with` is the branch that was to be merged in. */
  kinded('conflict', { files, with: z.string().optional() }),
  /** Red after the merge. */
  kinded('tests', { said }),
  /** The tests are a command an agent named, and a rule of the person refuses it or wants to be asked. */
  kinded('rule', { how: z.enum(['refuse', 'ask']), rule: z.string(), command: z.string() }),
  /** The key of this name began the goal and was taken back while it landed. */
  kinded('key', { key: z.string() }),
  /** They changed after they were proven; `['']`: nobody can name them. */
  kinded('unproven', { files }),
  /** The server did not take it. */
  kinded('refused', { said }),
  /** `files` of `busy` names what Git is in the middle of; `open` and `untracked` are in the way. */
  kinded('dirty', { why: z.enum(['large', 'staged', 'repository', 'busy', 'open', 'untracked']), files, folder: z.string() }),
  kinded('gone', { what: z.enum(['folder', 'commit', 'branch', 'into', 'remote']), name: z.string() }),
  /** This chat is at work in the folder, or these: `chat` has their names. */
  kinded('working', { chat: z.string(), ids: z.array(z.string()).optional() }),
  kinded('hook', { hook: z.enum(['commit', 'merge', 'push']), said }),
  /** Its agent was to commit first, and nothing was merged. `not`: it did not do it. `open`: it left these files out. `stray`: these it committed are not the goal's. */
  kinded('committer', { why: z.enum(['not', 'open', 'stray']), agent: z.string(), files }),
  /** `kept`: the ref under which the state from before is kept. */
  kinded('git', { said, files: files.optional(), kept: z.string().optional() }),
]);
export type Stuck = z.infer<typeof StuckSchema>;

const HereSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('up'), folder: z.string().nullable() }),
  z.object({ state: z.literal('left'), folder: z.string().nullable(), why: z.enum(['open', 'untracked', 'busy', 'moved', 'gone', 'half', 'git']), files, said }),
  z.object({ state: z.literal('none') }),
]);

/** What a landing did. */
export const LandedSchema = z.object({
  how: z.enum(['commit', 'merge-push', 'pull-request', 'merge']),
  commit: z.string(),
  /** How many the goal brought. 0: there was nothing to land. */
  commits: z.number().int(),
  /** Files of the goal that are not in it, because Git ignores them. */
  leftOut: files,
  /** Files that nobody was seen to change, or that are not the goal's alone, and the person did not say to take along. */
  notTaken: files.optional(),
  branch: z.string(),
  into: z.string().nullable(),
  /** The branch on the server that has it now, such as `origin/main`. */
  server: z.string().nullable(),
  /** What became of the branch `into` on this machine. */
  here: HereSchema.nullable(),
  /** The command of the project after it. */
  after: z.union([z.object({ state: z.enum(['ok', 'failed', 'cut-off']), said }), z.object({ state: z.literal('skipped') })]).nullable(),
  worktree: z
    .discriminatedUnion('state', [
      /** `again`: what went with it, and tools make again. `brought`: files Git ignores that are in the project's folder now. */
      z.object({ state: z.literal('gone'), again: z.array(z.object({ path: z.string(), bytes: z.number().nullable() })).optional(), brought: files.optional() }),
      /** `loss`: what would have been lost with it. */
      z.object({ state: z.literal('kept'), loss: z.object({ files, commits: z.array(z.object({ id: z.string(), title: z.string() })), repositories: files }).nullable(), said }),
    ])
    .nullable(),
  /** `opened` false: the address leads to the page where the person opens it. */
  request: z.object({ opened: z.boolean(), address: z.string().nullable() }).nullable(),
  /** It was taken back, by this commit. `keeps`: the branch on a server that has the work all the same. */
  back: z.object({ commit: z.string(), at: z.number(), keeps: z.string().optional() }).optional(),
});
export type Landed = z.infer<typeof LandedSchema>;
