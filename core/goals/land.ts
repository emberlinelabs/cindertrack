import { existsSync } from 'node:fs';

import type { Landing } from '../../protocol/goals.ts';
import type { LandingStep } from '../../protocol/landing.ts';
import { commitAll, commitOnly, leftOut } from '../git/commit.ts';
import { cleanBranch, withoutCredits } from '../git/credits.ts';
import { commitOf, contains, count, ready } from '../git/look.ts';
import { entriesOf } from '../git/own-index.ts';
import { copyAcross, ignoredIn, weigh } from '../git/ignored.ts';
import { bringUp, type Here, mergeIn, stuckHere } from '../git/merge.ts';
import { addressOf, fetchTip, openRequest, push, requestAddress, type Server, serverOf, trackingRef } from '../git/push.ts';
import { git, line, list, RunError } from '../git/run.ts';
import { Stop, type Stuck } from '../git/stuck.ts';
import { branchOf, goalName, type Loss, removeWorktree, untilAlone, worktrees } from '../git/worktree.ts';

const rounds = 3;

/** What landing has to know of a goal. */
export type LandingGoal = {
  id: string;
  title: string;
  /** The top of the checkout it worked in. */
  folder: string;
  /** The branch made for it with a worktree of its own; null: it worked in the person's checkout. */
  branch: string | null;
  /** The commit it began at, null before the first one, and the branch that was checked out there. */
  base: string | null;
  from: string | null;
  /** The files it changed, from the top of the checkout. In the person's checkout only these are committed. */
  files: string[];
  /** Files that differ there too and stay, because nobody knows whose they are. */
  notTaken?: string[];
  /** False: lines by which agents name themselves go out of the messages of its own branch, where no server has them yet. */
  credits?: boolean;
  /** Another goal still works in its worktree, so that stays. */
  isShared?: boolean;
};
/** The files as they were proven: all of a worktree as one tree, and what stands for each file. */
export type Proven = { tree: string | null; ids: Record<string, string> };

export type LandingOrder = {
  landing: Landing;
  message: string;
  /** New files over 50 MB that the person agreed to commit. */
  large?: string[];
  /** Ignored files of its worktree go into the main checkout, and then the worktree may go. */
  bring?: boolean;
};

export type LandingTools = {
  /** Looks whether the files are still those that were proven, right before they are committed. Throws where they are not. */
  proven?(): Promise<Proven>;
  /** Writes down where the landing is, before the step is taken. Kept when it resolves. */
  note(note: Note): Promise<void>;
  /** Throws once nobody wants it any more. Asked for only while nothing has left the goal's own branch. */
  stillWanted?(): void;
  /** Throws while somebody works in one of these folders whom the person has not said to work beside. */
  mustRest?(folders: string[]): void;
  /** The project's own tests, null when it has none. Asked for only after something was merged in. */
  test: ((folder: string) => Promise<{ ok: boolean; said: string }>) | null;
  /** Others land into the same branch right after this one: its command is run once, after the last of them, by whoever gave this. */
  later?(command: string, folder: string): boolean;
  /** Runs the project's command after the landing. */
  run(command: string, folder: string): Promise<{ ok: boolean; said: string }>;
};

/** Where a landing goes. The words over the button and the landing itself both come from here. */
export type Route = {
  how: Landing['how'];
  repository: string;
  /** The branch the goal's work is on. */
  branch: string;
  into: string | null;
  server: Server | null;
  after: string | null;
  /** Commits that are not the goal's and go along, because it was built on them. */
  others: number;
  /** For a request: the name of the goal's branch on the server. */
  requestFrom: string;
};

export type After = { state: 'ok' | 'failed' | 'cut-off'; said: string } | { state: 'skipped' };
/** `again`: what went with it and can be made again. `brought`: ignored files that are in the main checkout now. */
export type WorktreeEnd = { state: 'gone'; again?: { path: string; bytes: number | null }[]; brought?: string[] } | { state: 'kept'; loss: Loss | null; said: string };

export type Landed = {
  state: 'landed';
  how: Landing['how'];
  commit: string;
  /** How many the goal brought. 0: there was nothing to land. */
  commits: number;
  /** Files of the goal that are not in it, because Git ignores them. */
  leftOut: string[];
  notTaken?: string[];
  branch: string;
  into: string | null;
  /** The branch on the server that has it now, such as `origin/main`. */
  server: string | null;
  /** The branch `into` on this machine, and the folder it is checked out in. */
  here: Here | null;
  after: After | null;
  worktree: WorktreeEnd | null;
  /** `opened` false: the address leads to the page where the person opens it. */
  request: { opened: boolean; address: string | null } | null;
  /** The commit that took it back. */
  back?: { commit: string; at: number; keeps?: string };
};
/** `commit` is what the goal's branch has by now: work that is committed stays committed. */
export type NotLanded = Stuck & { state: 'stuck'; at: Step; commit: string | null };
export type Result = Landed | NotLanded;

type Step = 'commit' | 'look' | 'merge' | 'test' | 'push' | 'bring-up' | 'after' | 'clear' | 'request' | 'over';
/** What a person is shown of a step. */
export const shownAs: Record<Step, LandingStep> = {
  commit: 'commit', look: 'merge', merge: 'merge', test: 'test', push: 'push', 'bring-up': 'push', after: 'after', clear: 'clear', request: 'request', over: 'clear',
};

/** All a landing knows, as plain data. The last one is enough to go on from. */
export type Note = {
  step: Step;
  /** Files of a checkout are being written right now. */
  touching: boolean;
  goal: LandingGoal;
  route: Route;
  message: string;
  large: string[];
  bring?: boolean;
  /** The branch before anything was done. */
  began: string | null;
  /** What is landed: the goal's own last commit, or the merged one once its tests were green. */
  commit: string | null;
  tested: boolean;
  /** A hook wrote other files into the commit than those that were proven. */
  rewritten?: boolean;
  commits: number;
  leftOut: string[];
  tips: { id: string; name: string }[];
  round: number;
  pushed: boolean;
  here: Here | null;
  after: After | null;
  worktree: WorktreeEnd | null;
  request: Landed['request'];
  result: Result | null;
};

const running = new Map<string, Promise<Result>>();

/** Lands a goal without an agent. A second press while it runs gets the end of the first. */
export function land(goal: LandingGoal, order: LandingOrder, tools: LandingTools): Promise<Result> {
  return once(goal.id, async () => {
    let first: Note;
    try {
      const route = await routeOf(goal, order.landing);
      const empty = { commits: 0, leftOut: [], tested: false, tips: [], round: 1, pushed: false, here: null, after: null, worktree: null, request: null, result: null };
      first = { step: 'commit', touching: false, goal, route, message: withoutCredits(order.message.trim()) || goal.title, large: order.large ?? [], bring: order.bring ?? false, began: await commitOf(goal.folder, 'HEAD'), commit: null, ...empty };
    } catch (error) {
      return { ...stuckOf(error), state: 'stuck', at: 'commit', commit: null };
    }
    return go(first, tools, false);
  });
}

/** Goes on with a landing that a crash or a restart cut off, on the route it was begun with. `notes` are all or only the last. */
export async function resumeLanding(notes: Note[], tools: LandingTools): Promise<Result> {
  const last = notes.at(-1);
  if (!last) throw new Error('nothing was noted: the landing was not begun');
  return once(last.goal.id, async () => last.result ?? go(last, tools, true));
}

function once(id: string, work: () => Promise<Result>): Promise<Result> {
  const now = running.get(id) ?? work().finally(() => running.delete(id));
  running.set(id, now);
  return now;
}

/**
 * Whether nobody but the goal's own branch has anything of it before this step, and no files are half written. A commit or a push that was cut off
 * may have arrived: the step after it finds out.
 */
const mayStillEnd = ({ step, pushed, touching }: Note, again: boolean): boolean =>
  !pushed && !touching && (['merge', 'test', 'bring-up', 'request'].includes(step) || (!again && (step === 'commit' || step === 'push')));

async function go(note: Note, tools: LandingTools, isResumed: boolean): Promise<Result> {
  let again = isResumed;
  for (;;) {
    await tools.note(note);
    if (note.result) return note.result;
    try {
      if (again) await untilAlone(note.route.repository);
      if (mayStillEnd(note, again)) tools.stillWanted?.();
      note = { ...note, touching: false, ...(await steps[note.step](note, tools, again)) };
    } catch (error) {
      note = { ...note, touching: false, step: 'over', result: { ...stuckOf(error), state: 'stuck', at: note.step, commit: note.commit } };
    }
    again = false;
  }
}

/** For everything in `core/git` that throws. */
export function stuckOf(error: unknown): Stuck {
  if (error instanceof Stop) return error.stuck;
  if (error instanceof RunError && error.why === 'no-folder') return { kind: 'gone', what: 'folder', name: error.said };
  return { kind: 'git', said: error instanceof RunError && error.why === 'failed' && error.said ? error.said : String(error instanceof Error ? error.message : error) };
}

/** `again`: this step may have been begun before, and nobody knows how far it came. */
const steps: Record<Step, (note: Note, tools: LandingTools, again: boolean) => Promise<Partial<Note>>> = {
  async commit(note, tools, again) {
    const { goal, route, message, large } = note;
    const { branch } = route;
    if (!again) await mustRest(note, tools);
    const proven = await tools.proven?.();
    let commit: string;
    if (goal.branch) {
      commit = await commitAll(goal.folder, { branch, message, large, tree: proven?.tree });
      if (goal.credits === false) {
        // A line too many is no reason to land nothing.
        await cleanBranch(goal.folder, branch).catch((error) => console.error(`The credit lines of ${branch} could not be taken out:`, error));
        commit = (await commitOf(goal.folder, `refs/heads/${branch}`))!;
      }
    }
    else if (again && (await isCommitted(note))) commit = (await commitOf(goal.folder, `refs/heads/${branch}`))!;
    else commit = await commitOnly(goal.folder, goal.files, { branch, message, large });
    const commits = await count(goal.folder, commit, ...(goal.base ? ['--not', goal.base] : []));
    const rewritten = proven !== undefined && (await isRewritten(goal, commit, proven));
    const next = { commit, commits, rewritten, leftOut: await leftOut(goal.folder, goal.files) };
    if (route.how === 'commit' || (commits === 0 && route.how === 'pull-request')) return over({ ...note, ...next });
    if (commits === 0) return { ...next, step: 'clear' };
    return { ...next, step: route.how === 'pull-request' ? 'request' : 'look' };
  },

  /** Where is `into` now, here and on the server? */
  async look(note) {
    const { goal, route } = note;
    const into = route.into!;
    const commit = note.commit!;
    const there = route.server && (await fetchTip(goal.folder, route.server, into));
    const here = await commitOf(goal.folder, `refs/heads/${into}`);
    const last = route.server ? there : here;
    if (!there && !here) throw new Stop({ kind: 'gone', what: 'into', name: into });
    if (last && (await contains(goal.folder, last, commit))) return { step: 'bring-up', pushed: route.server !== null };
    const tips: Note['tips'] = [];
    if (there && !(await contains(goal.folder, commit, there))) tips.push({ id: there, name: `${route.server!.remote}/${route.server!.branch}` });
    // Where the goal worked on `into` itself, later commits there are the person's, and not to be sent along.
    if (here && into !== route.branch && !(await contains(goal.folder, commit, here))) tips.push({ id: here, name: into });
    if (tips.length) return { tips, step: 'merge' };
    // A merge that an earlier landing left behind with red tests is not taken for the goal's own proven work.
    const isProven = note.tested || (!note.rewritten && (!goal.base || !last || (await contains(goal.folder, goal.base, await forkOf(goal.folder, commit, last)))));
    return { step: isProven ? 'push' : 'test' };
  },

  async merge(note, tools, again) {
    for (const [at, tip] of note.tips.entries()) {
      const touch = () => tools.note({ ...note, tips: note.tips.slice(at), touching: true });
      await mergeIn(note.goal.folder, note.route.branch, tip.id, tip.name, touch, again && note.touching && at === 0);
    }
    return { step: 'test' };
  },

  async test(note, tools) {
    const { folder } = note.goal;
    const { head: commit } = await ready(folder, note.route.branch);
    if (tools.test) {
      const { ok, said } = await tools.test(folder).catch((error) => {
        if (error instanceof Stop) throw error;
        return { ok: false, said: String(error) };
      });
      if (!ok) throw new Stop({ kind: 'tests', said });
      // Somebody went to another branch meanwhile: who knows what was tested.
      await ready(folder, note.route.branch);
    }
    return { commit, tested: true, step: 'push' };
  },

  async push(note, _tools, again) {
    const { goal, route } = note;
    if (!route.server) return { step: 'bring-up' };
    // Whether it arrived is known only to the server.
    if (again) return { step: 'look' };
    const commit = note.commit!;
    let said: string;
    try {
      const answer = await push(goal.folder, commit, route.server);
      if (answer.taken) return { step: 'bring-up', pushed: true };
      said = answer.said;
    } catch (error) {
      // A line that broke may have broken after the server had it all.
      const there = error instanceof RunError ? await fetchTip(goal.folder, route.server, route.into!).catch(() => null) : null;
      if (there && (await contains(goal.folder, there, commit))) return { step: 'bring-up', pushed: true };
      throw error;
    }
    const there = await fetchTip(goal.folder, route.server, route.into!);
    if (there && (await contains(goal.folder, there, commit))) return { step: 'bring-up', pushed: true };
    const hasMoved = there !== null && !(await contains(goal.folder, commit, there));
    if (!hasMoved || note.round >= rounds) throw new Stop({ kind: 'refused', said });
    return { step: 'look', round: note.round + 1 };
  },

  /** The server has it, or there is none. Now the branch on this machine. */
  async 'bring-up'(note, tools, again) {
    const { route } = note;
    const touch = async () => {
      await tools.note({ ...note, touching: true });
      await mustRest(note, tools);
    };
    const here = await bringUp(route.repository, route.into!, note.commit!, touch, again && note.touching).catch((error): Here => {
      if (!note.pushed || (error instanceof Stop && error.stuck.kind === 'working')) throw error;
      const stuck = stuckOf(error);
      return { state: 'left', folder: null, why: 'git', files: [], said: 'said' in stuck ? stuck.said : String(error) };
    });
    if (!note.pushed && here.state === 'left') {
      if (here.why === 'moved' && note.round < rounds) return { step: 'look', round: note.round + 1 };
      throw new Stop(stuckHere(here, route.into!));
    }
    if (!route.after || (here.state === 'up' && here.folder && tools.later?.(route.after, here.folder))) return { here, step: 'clear' };
    // Where the folder was left alone, the command would build what was there before.
    return here.state === 'up' && here.folder ? { here, step: 'after' } : { here, step: 'clear', after: { state: 'skipped' } };
  },

  async after(note, tools, again) {
    // It may be one that must not run twice, such as a deploy.
    if (again) return { step: 'clear', after: { state: 'cut-off', said: '' } };
    const { folder } = note.here as { folder: string };
    const { ok, said } = await tools.run(note.route.after!, folder).catch((error) => ({ ok: false, said: String(error) }));
    return { step: 'clear', after: { state: ok ? 'ok' : 'failed', said } };
  },

  async clear(note, tools) {
    const { goal, route } = note;
    if (!goal.branch || goal.isShared) return over(note);
    let worktree: WorktreeEnd;
    try {
      const into = [`refs/heads/${route.into}`, ...(route.server ? [trackingRef(route.server)] : [])];
      const [main] = await worktrees(route.repository);
      const isThere = existsSync(goal.folder);
      const ignored = isThere ? await ignoredIn(goal.folder, main!.folder) : { files: [], again: [] };
      if (note.bring) await mustRest(note, tools);
      const brought = note.bring && isThere ? copyAcross(goal.folder, main!.folder, [...new Set([...ignored.files, ...note.leftOut])]) : [];
      const again = await weigh(goal.folder, ignored.again);
      const answer = await removeWorktree(goal.folder, { branch: goal.branch, into, ofGoal: note.leftOut.filter((file) => !brought.includes(file)), repository: route.repository });
      worktree = answer.gone ? { state: 'gone', ...(again.length > 0 && { again }), ...(brought.length > 0 && { brought }) } : { state: 'kept', loss: answer.loss, said: '' };
    } catch (error) {
      worktree = { state: 'kept', loss: null, said: error instanceof Stop && error.stuck.kind === 'working' ? error.stuck.chat : String(error instanceof Error ? error.message : error) };
    }
    return over({ ...note, worktree });
  },

  /** Safe to do again: the branch is there already, and `gh` answers with the request that is open. */
  async request(note) {
    const { goal, route, message } = note;
    if (!route.server) throw new Stop({ kind: 'gone', what: 'remote', name: route.into! });
    const { taken, said } = await push(goal.folder, note.commit!, { ...route.server, branch: route.requestFrom });
    if (!taken) throw new Stop({ kind: 'refused', said });
    const [title = '', ...body] = message.split('\n');
    const opened = await openRequest(goal.folder, { from: route.requestFrom, into: route.server.branch, title, body: body.join('\n').trim() });
    const address = opened ?? requestAddress(await addressOf(goal.folder, route.server.remote), route.server.branch, route.requestFrom, said);
    return over({ ...note, request: { opened: opened !== null, address } });
  },

  async over() {
    throw new Error('a landing that is over has a result');
  },
};

/** The files of whoever works where this lands do not change under their hands: the checkout of `into`, and the main one when ignored files go there. */
async function mustRest({ route, bring }: Note, tools: LandingTools): Promise<void> {
  if (!tools.mustRest || (route.how !== 'merge-push' && route.how !== 'merge')) return;
  const all = await worktrees(route.repository);
  tools.mustRest(all.filter(({ branch }, at) => branch === route.into || (bring && at === 0)).map(({ folder }) => folder));
}

function over(note: Note): Partial<Note> {
  const { goal, route, commits, leftOut, here, after, worktree, request, pushed } = note;
  const server = pushed && route.server ? `${route.server.remote}/${route.server.branch}` : null;
  return { ...note, step: 'over', result: { state: 'landed', how: route.how, commit: note.commit!, commits, leftOut, ...(goal.notTaken?.length && { notTaken: goal.notTaken }), branch: route.branch, into: route.into, server, here, after, worktree, request } };
}

/** A hook of the person may format what is committed. */
async function isRewritten({ folder, files }: LandingGoal, commit: string, { ids }: Proven): Promise<boolean> {
  const known = files.filter((file) => ids[file] !== undefined);
  const now = await entriesOf(folder, commit, known);
  return known.some((file) => {
    const entry = now.get(file);
    return entry ? `${entry.mode} ${entry.id}` !== ids[file] : !ids[file]!.startsWith('000000 ');
  });
}

const forkOf = async (folder: string, one: string, other: string): Promise<string> => line(await git(folder, ['merge-base', one, other]));

/** Whether the goal's commit was made before the landing was cut off. The person may have committed in the same checkout since. */
async function isCommitted({ goal, began, message }: Note): Promise<boolean> {
  if ((await commitOf(goal.folder, 'HEAD')) === began) return false;
  const messages = list(await git(goal.folder, ['log', '-z', '--format=%B', began ? `${began}..HEAD` : 'HEAD', '--']));
  return messages.some((one) => one.trim() === message.trim());
}

/** Works out where a landing would go, without asking the server and without changing anything. */
export async function routeOf(goal: LandingGoal, landing: Landing): Promise<Route> {
  const { folder } = goal;
  const { branch, repository, gitFolder } = await ready(folder);
  if (goal.branch && gitFolder === repository) throw new Error(`${folder} is the main checkout, not a worktree of the goal`);
  const route = { how: landing.how, repository, branch, into: null, server: null, after: null, others: 0, requestFrom: branch };
  if (landing.how === 'commit') return route;

  const isLocal = landing.how === 'merge';
  // In the project's own folder a merge is a commit on whatever is checked out there.
  const into = landing.into ?? (isLocal && !goal.branch ? branch : goal.from) ?? (goal.branch ? null : branch);
  // Nobody has named a branch, and there is none on this machine to merge into. Or it is the one the work is on.
  if (isLocal && (into === branch ? !landing.after : !landing.into && !(into && (await commitOf(folder, `refs/heads/${into}`))))) return { ...route, how: 'commit' };
  if (!into || (await git(folder, ['check-ref-format', `refs/heads/${into}`], { ok: [0, 1] })).code) throw new Stop({ kind: 'gone', what: 'into', name: into ?? '' });
  const server = isLocal ? null : await serverOf(folder, into);
  const [here, there] = [await commitOf(folder, `refs/heads/${into}`), server && (await commitOf(folder, trackingRef(server)))];
  const isRequest = landing.how === 'pull-request';
  const built = [goal.base, ...(isRequest || into === branch ? [] : [here])].filter((tip) => tip !== null);
  const known = there ? [there] : server ? [`--remotes=${server.remote}`] : here ? [here] : [];
  return {
    ...route,
    into,
    server,
    after: isRequest ? null : landing.after,
    others: built.length && known.length ? await count(folder, ...built, '--not', ...known) : 0,
    // A request from a branch into itself is none.
    requestFrom: isRequest && branch === into ? branchOf(goal.title, goalName(goal.title)) : branch,
  };
}

/** The sentence over the button, as a key of the language files and its values. */
export function sentence(route: Route): { key: string; values: Record<string, string | number> } {
  const { how, branch, into, server, after, others } = route;
  if (how === 'commit') return { key: 'land.commit', values: { branch } };
  const what = how === 'pull-request' ? how : server ? 'merge-push' : 'merge';
  const values: Record<string, string | number> = { branch, into: into! };
  if (server) values.server = `${server.remote}/${server.branch}`;
  if (after) values.after = after;
  if (others) values.others = others;
  return { key: ['land', what, ...(after ? ['after'] : []), ...(others ? ['others'] : [])].join('.'), values };
}
