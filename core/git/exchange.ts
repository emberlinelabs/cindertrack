import type { Trouble, Fetched, Pulled, Pushed, Remote } from '../../protocol/git.ts';
import { statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Refusal } from '../refusal.ts';
import { type AtWork, bringAside, mustRest, putAside } from './branches.ts';
import { changes, commitOf, contains, count, look, ready } from './look.ts';
import { bringUp, inTheWay, mergeIn } from './merge.ts';
import { fetchTip, push, send, type Server, serverOf, trackingRef } from './push.ts';
import { git, inTurn, line, list, minute, RunError } from './run.ts';
import { Stop } from './stuck.ts';

export type { Trouble, Fetched, Pulled, Pushed, Remote };

const nobody: AtWork = () => null;
const usual = new Set(['main', 'master', 'develop']);
const long = 10 * minute;

/**
 * Where the work of a branch goes. A branch cut from `origin/main` often follows that one, and to push it there would put the work into main: one
 * that follows a branch of another name which is the server's main one, or is also a branch here, has no place of its own yet.
 */
async function placeOf(folder: string, branch: string): Promise<{ server: Server; isOwn: boolean } | null> {
  const server = await serverOf(folder, branch);
  if (!server) return null;
  const follows = line(await git(folder, ['config', '--get', `branch.${branch}.merge`], { ok: [0, 1] }));
  if (server.branch === branch) return { server, isOwn: Boolean(follows) };
  const isBase = usual.has(server.branch) || (await mainOf(folder, server.remote)) === server.branch || (await commitOf(folder, `refs/heads/${server.branch}`)) !== null;
  return isBase ? { server: { ...server, branch }, isOwn: false } : { server, isOwn: true };
}

/** The server's main branch as this repository last heard of it. */
async function mainOf(folder: string, remote: string): Promise<string | null> {
  const name = line(await git(folder, ['symbolic-ref', '-q', `refs/remotes/${remote}/HEAD`], { ok: [0, 1, 128] }));
  return name ? name.slice(`refs/remotes/${remote}/`.length) : null;
}

/** How a branch stands to its server, without asking the server. */
export async function remoteState(folder: string, branch: string): Promise<Remote> {
  const place = await placeOf(folder, branch);
  if (!place) return { state: 'no-server' };
  const { server, isOwn } = place;
  const theirs = await commitOf(folder, trackingRef(server));
  if (!theirs) return { state: isOwn ? 'gone' : 'unpublished', ...server };
  const mine = `refs/heads/${branch}`;
  const [ahead, behind] = await Promise.all([count(folder, mine, `^${theirs}`), count(folder, theirs, `^${mine}`)]);
  return { state: 'published', ...server, ahead, behind, theirs, fetchedAt: await lastFetch(folder) };
}

/** Our own fetches leave the person's record of theirs alone and keep this one. */
const ourRecord = 'cindertrack-fetched';

async function lastFetch(folder: string): Promise<number | null> {
  const place = await look(folder);
  if (!place) return null;
  const times = [path.join(place.repository, ourRecord), path.join(place.repository, 'FETCH_HEAD'), path.join(place.gitFolder, 'FETCH_HEAD')].map((file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0);
  return Math.max(...times) || null;
}

async function recordFetch(folder: string): Promise<void> {
  const place = await look(folder);
  if (!place) return;
  const file = path.join(place.repository, ourRecord);
  writeFileSync(file, '');
  utimesSync(file, new Date(), new Date());
}

/** By Git's own end and words. A hook's words never get here: with one Git ends in another way. */
function troubleOf(error: unknown): Trouble {
  if (error instanceof Stop && error.stuck.kind === 'hook') return { why: 'hook', said: error.stuck.said };
  if (!(error instanceof RunError)) throw error;
  const { said, why } = error;
  if (why === 'time') return { why: 'network', said };
  if (/Authentication failed|could not read (Username|Password)|Permission denied|terminal prompts disabled|Host key verification failed|error: 40[13]/.test(said)) return { why: 'sign-in', said };
  if (/Could not resolve host|Couldn't connect|Failed to connect|Connection (refused|timed out|reset|closed)|Network is unreachable|Operation timed out|unable to access/i.test(said)) return { why: 'network', said };
  if (/does not appear to be a git repository|No such remote|Repository not found/i.test(said)) return { why: 'no-server', said };
  return { why: 'other', said };
}

/** Asks all servers for news, and forgets branches that are gone there. */
export function fetchAll(folder: string): Promise<Fetched> {
  return inTurn(folder, async (write) => {
    try {
      await write(folder, ['fetch', '-q', '--all', '--prune', '--no-write-fetch-head', '--no-recurse-submodules'], { time: long });
    } catch (error) {
      return { state: 'failed', trouble: troubleOf(error) };
    }
    await recordFetch(folder);
    return { state: 'done' };
  });
}

/**
 * Brings the server's commits of the checked out branch in: forward where that is enough, else by a merge. `aside`: files of the person that are in
 * the way are put aside first, and kept on this branch.
 */
export async function pull(folder: string, atWork = nobody, { aside = false } = {}): Promise<Pulled> {
  mustRest(folder, atWork);
  const { branch } = await ready(folder);
  const place = await placeOf(folder, branch);
  if (!place) return { state: 'failed', trouble: { why: 'no-server', said: '' } };
  let found: string | null;
  try {
    found = await fetchTip(folder, place.server, branch);
    await recordFetch(folder);
  } catch (error) {
    if (error instanceof Stop && error.stuck.kind === 'gone') return { state: 'gone' };
    return { state: 'failed', trouble: troubleOf(error) };
  }
  if (!found) return { state: 'gone' };
  const tip = found;
  const bring = () => bringIn(folder, branch, tip, `${place.server.remote}/${place.server.branch}`, atWork);
  return aside ? withAside(folder, atWork, bring) : bring();
}

/** `work` with the files put aside that stop it, however often it finds more. Where it cannot be done all the same, they are back. */
export async function withAside(folder: string, atWork: AtWork, work: () => Promise<Pulled>): Promise<Pulled> {
  const kept: string[] = [];
  try {
    for (;;) {
      try {
        return await work();
      } catch (error) {
        const stuck = error instanceof Stop && error.stuck.kind === 'dirty' && (error.stuck.why === 'open' || error.stuck.why === 'untracked') ? error.stuck : null;
        const id = stuck && (await putAside(folder, { atWork, only: stuck.files }));
        if (!id) throw error;
        kept.push(id);
      }
    }
  } catch (error) {
    // Each by itself: one that cannot come back now holds up no other, and stays among what was put aside.
    for (const one of kept.reverse()) await bringAside(folder, one, { atWork }).catch((why) => console.error(`What was put aside in ${folder} could not be brought back:`, why));
    throw error;
  }
}

/** Merges a commit into the checked out branch. A conflict is left standing for the person, once nothing of theirs is in its way. */
export async function bringIn(folder: string, branch: string, tip: string, name: string, atWork = nobody): Promise<Pulled> {
  const touch = async () => mustRest(folder, atWork);
  const head = await commitOf(folder, 'HEAD');
  if (head && (await contains(folder, tip, head))) {
    const here = await bringUp(folder, branch, tip, touch, false);
    if (here.state !== 'left') return { state: 'done' };
    if (here.why === 'open' || here.why === 'untracked') throw new Stop({ kind: 'dirty', why: here.why, files: here.files, folder });
    throw new Stop({ kind: 'git', said: here.said || here.why, files: here.files });
  }
  try {
    await mergeIn(folder, branch, tip, name, touch, false);
    return { state: 'done' };
  } catch (error) {
    if (!(error instanceof Stop) || error.stuck.kind !== 'conflict' || !error.stuck.with) throw error;
  }
  return inTurn(folder, async (write) => {
    const { head } = await ready(folder, branch);
    const open = (await changes(folder)).filter((change) => change.kind !== 'untracked').map((change) => change.path);
    if (open.length) throw new Stop({ kind: 'dirty', why: 'open', files: open, folder });
    const [tree] = list(await git(folder, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', head!, tip], { ok: [0, 1] }));
    const { untracked } = await inTheWay(folder, tree!);
    if (untracked.length) throw new Stop({ kind: 'dirty', why: 'untracked', files: untracked, folder });
    await touch();
    const merge = ['-c', 'submodule.recurse=false', 'merge', '-q', '--no-autostash', '--no-overwrite-ignore', '--no-stat', '--no-edit', '-m', `Merge branch '${name}' into ${branch}`, tip];
    const { code } = await write(folder, merge, { ok: [0, 1] });
    if (code === 0) return { state: 'done' };
    const files = (await changes(folder)).filter((change) => change.kind === 'conflict').map((change) => change.path);
    return { state: 'half', files };
  });
}

/** Sends the checked out branch to its server, never by force. One that is not there yet is published, and followed from then on. */
export async function pushBranch(folder: string): Promise<Pushed> {
  const { branch, head } = await ready(folder);
  if (!head) throw new Stop({ kind: 'gone', what: 'commit', name: folder });
  const place = await placeOf(folder, branch);
  if (!place) return { state: 'refused', trouble: { why: 'no-server', said: '' } };
  try {
    const { taken, said, why = 'rules' } = await push(folder, head, place.server);
    if (!taken) return { state: 'refused', trouble: { why, said } };
  } catch (error) {
    return { state: 'refused', trouble: troubleOf(error) };
  }
  if (!place.isOwn) await follow(folder, branch, place.server);
  return { state: 'done', commit: head };
}

const follow = (folder: string, branch: string, server: Server): Promise<unknown> =>
  inTurn(folder, async (write) => {
    await write(folder, ['config', `branch.${branch}.remote`, server.remote]);
    await write(folder, ['config', `branch.${branch}.merge`, `refs/heads/${server.branch}`]);
  });

/**
 * Pushes over the server's version of the checked out branch, only against exactly what the person was shown: their commit there and our own here.
 * Never on the server's main branch.
 */
export async function pushOver(folder: string, shown: { branch: string; mine: string; theirs: string }): Promise<Pushed> {
  const { branch, head } = await ready(folder, shown.branch);
  const place = await placeOf(folder, branch);
  if (!place) return { state: 'refused', trouble: { why: 'no-server', said: '' } };
  if (!place.isOwn) throw new Refusal(409, 'unpublished', 'This branch is not on the server yet. There is nothing to push over.');
  const { server } = place;
  if (head !== shown.mine) throw new Refusal(409, 'moved', 'There is another commit here by now.');
  let main: string | null;
  try {
    // Asked anew: what this repository remembers may be wrong.
    const { out } = await git(folder, ['ls-remote', '--symref', '--end-of-options', server.remote, 'HEAD']);
    main = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(String(out))?.[1] ?? null;
  } catch (error) {
    return { state: 'refused', trouble: troubleOf(error) };
  }
  // A server that does not say which one is its main branch might mean this one.
  if (!main || server.branch === main || usual.has(server.branch)) throw new Refusal(403, 'main-branch', `CinderTrack never pushes over ${server.branch}.`);
  const known = await commitOf(folder, shown.theirs);
  if (!known) throw new Refusal(409, 'moved', 'Fetch first, and look at what is there.');
  if ((await contains(folder, head, known)) || (await contains(folder, known, head))) throw new Refusal(409, 'not-parted', 'Both sides do not have commits of their own. Pushing over could only throw some away.');
  try {
    const { taken, said, why = 'rules' } = await inTurn(folder, (write) => send(write, folder, head, server, shown.theirs));
    return taken ? { state: 'done', commit: head } : { state: 'refused', trouble: { why, said } };
  } catch (error) {
    return { state: 'refused', trouble: troubleOf(error) };
  }
}

export type Fresh = {
  commit: string;
  /** Where it was taken from. `both`: each side has commits of its own, and those made here were taken. */
  from: 'server' | 'here' | 'both';
  /** Why the server was not heard; `gone`: it no longer has the branch. */
  trouble: Trouble | 'gone' | null;
  fetchedAt: number | null;
};

const answers = new Map<string, { at: number; answer: Promise<Trouble | 'gone' | null> }>();

/** The newest commit of a branch of this computer, to begin new work from. Waits `wait` for the server, whose answer holds for half a minute. */
export async function freshest(folder: string, branch: string, { wait = 8000, now = Date.now } = {}): Promise<Fresh> {
  const mine = await commitOf(folder, `refs/heads/${branch}`);
  const server = await serverOf(folder, branch);
  if (!server) {
    if (!mine) throw new Stop({ kind: 'gone', what: 'branch', name: branch });
    return { commit: mine, from: 'here', trouble: null, fetchedAt: null };
  }
  const key = `${(await look(folder))?.repository ?? folder}\0${trackingRef(server)}`;
  let asked = answers.get(key);
  if (!asked || asked.at < now() - 30_000) {
    const ask = async () => {
      try {
        const tip = await fetchTip(folder, server, branch);
        await recordFetch(folder);
        return tip ? null : 'gone';
      } catch (error) {
        return error instanceof Stop && error.stuck.kind === 'gone' ? 'gone' : troubleOf(error);
      }
    };
    asked = { at: now(), answer: ask() };
    asked.answer.catch(() => answers.delete(key));
    answers.set(key, asked);
  }
  const late = Promise.withResolvers<Trouble>();
  const timer = setTimeout(() => late.resolve({ why: 'network', said: '' }), wait);
  const trouble = await Promise.race([asked.answer, late.promise]).finally(() => clearTimeout(timer));
  const theirs = trouble === 'gone' ? null : await commitOf(folder, trackingRef(server));
  const commit = mine ?? theirs;
  if (!commit) throw new Stop({ kind: 'gone', what: 'branch', name: branch });
  const fetchedAt = await lastFetch(folder);
  if (!mine || !theirs || mine === theirs) return { commit, from: mine ? 'here' : 'server', trouble, fetchedAt };
  if (await contains(folder, theirs, mine)) return { commit: theirs, from: 'server', trouble, fetchedAt };
  return { commit: mine, from: (await contains(folder, mine, theirs)) ? 'here' : 'both', trouble, fetchedAt };
}
