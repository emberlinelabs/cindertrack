import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { type Answered, type Asked as Request, check, type Route } from '../http.ts';
import type { AskOnce } from '../chats/ask-once.ts';
import type { Ports } from '../live/ports.ts';
import { insist, type Grounds } from '../files/grounds.ts';
import type { RowWork } from '../../protocol/git.ts';
import { Refusal } from '../refusal.ts';
import { baseOf, defaultBase } from './base.ts';
import { type AtWork, bringAside, createBranch, deleteBranch, dropAside, listAside, listBranches, mustRest, putAside, switchTo } from './branches.ts';
import { listChanges, oneAtATime } from './changes.ts';
import { commitOnly, takeBackCommit } from './commit.ts';
import { type Between, countLines, isName, readDiff, readLines, readPicture } from './diff.ts';
import { bringBack, discard } from './discard.ts';
import { bringIn, fetchAll, pull, pushBranch, pushOver, type Remote, remoteState, withAside } from './exchange.ts';
import { writersOf } from './hands.ts';
import { findCommits } from './find-commits.ts';
import { filesOf, giveUp, goOn, history, pick, sidesOf } from './history.ts';
import { groundOf } from './landed.ts';
import { checkoutOf, commitOf, contains, count, ready, type Spot, spotOf } from './look.ts';
import type { LandedSpan } from './own-part.ts';
import { checksOf, findIssue, issueText, listIssues, makeRequest, mergeRequest, requestOf, waysToMerge } from './requests.ts';
import { weigh } from './ignored.ts';
import { serverOf } from './push.ts';
import { git, isMissing, line as wordIn, RunError } from './run.ts';
import { messageIn, questionFor } from './sentence.ts';
import { stepsOf } from './steps.ts';
import { Stop } from './stuck.ts';
import { listTrees } from './trees.ts';
import { whatComesBack } from './undo.ts';
import { changesOf, nameIn, workOf } from './whose.ts';
import { overlapOf } from './overlap.ts';
import { removeWorktree, wouldLose, worktrees } from './worktree.ts';

export const FileSchema = z.string().max(4096).refine(isName, 'not a path below the folder');
export const IdSchema = z.string().regex(/^([0-9a-f]{40}|[0-9a-f]{64})$/, 'not the whole id of a commit');
export const RefSchema = z.string().min(1).max(500);
const FilesSchema = z.array(FileSchema).max(5000);
const flag = z.enum(['0', '1']).default('0').transform((value) => value === '1');
const line = z.coerce.number().int().min(1);

/** `chat`: what this chat changed since it began, committed or not; with `all` what everybody did. */
const ListSchema = z.object({ base: RefSchema.optional(), hideSpace: flag, text: z.string().max(500).optional(), chat: z.string().optional(), all: flag });
/** One file of the folder against `base`, or of `commit` against the one before it, or of `to` against the commit `base`. */
const OneSchema = z.object({ path: FileSchema, from: FileSchema.optional(), base: RefSchema.optional(), commit: IdSchema.optional(), to: IdSchema.optional(), hideSpace: flag });
const LinesSchema = z.object({ path: FileSchema, commit: IdSchema.optional(), first: line, last: line }).refine(({ first, last }) => last - first < 2000, 'more than 2,000 lines');
/** `chat`: marks what this chat had a hand in. */
const HistorySchema = z.object({ of: RefSchema.optional(), skip: z.coerce.number().int().min(0).default(0), chat: z.string().optional() });
const PictureSchema = OneSchema.extend({ side: z.enum(['old', 'new']) });
const CommitSchema = z.object({ branch: RefSchema, message: z.string().trim().min(1).max(100_000), files: FilesSchema.min(1), large: FilesSchema.default([]) });
/** `chat`: only the lines of this chat; in the files of `evenMixed` also those that cannot be told from them. */
const DiscardSchema = z.object({ files: z.array(z.object({ path: FileSchema, mark: z.string() })).min(1).max(5000), evenLost: FilesSchema.default([]), chat: z.string().optional(), evenMixed: FilesSchema.default([]) });
const AgreedSchema = z.object({ token: z.string(), also: FilesSchema.default([]) });
const RequestSchema = z.object({ branch: RefSchema, commit: IdSchema, into: RefSchema, title: z.string().trim().min(1).max(256), text: z.string().max(20_000), draft: z.boolean().default(false) });
const MergeSchema = z.object({ number: z.number().int().positive(), commit: IdSchema, way: z.enum(['merge', 'squash', 'rebase']), whenReady: z.boolean().default(false) });

const megabyte = 1024 * 1024;

type Place = { spot: Spot; request: Request; atWork: AtWork };
/** How a way below `/git/` is made. */
export interface GitWays {
  at(name: string): string;
  inside(request: Request, work: (place: Place) => Promise<Answered>): Promise<Answered>;
  get(name: string, work: (place: Place) => Promise<unknown>): Route;
  post(name: string, work: (place: Place) => Promise<unknown>, takes?: number): Route;
  queryOf<T extends z.ZodType>(schema: T, place: Place): z.infer<T>;
  bodyOf<T extends z.ZodType>(schema: T, place: Place): z.infer<T>;
}

/**
 * Everything the panel of changes asks for, below `/api/projects/:id/git/`. `?folder=` names a worktree of the project's repository, word for word
 * as Git lists it. `acted` hears of each act, so that other screens can look again.
 */
export function gitRoutes({ ports, grounds, askOnce, acted = () => {}, more }: { ports: Pick<Ports, 'lists' | 'projects' | 'living' | 'deeds' | 'brought' | 'cutFrom' | 'edits' | 'lodgers'>; grounds: Grounds; /** Left out: nobody can be asked. */ askOnce?: AskOnce; acted?: (folder: string) => void; /** More below the same address, by those who need a chat too. */ more?: (ways: GitWays) => Route[] }): Route[] {
  const inOrder = oneAtATime();

  /** The chat that is at work in this checkout, also with something in the background after its turn. */
  const atWork: AtWork = (folder) => {
    // Whose folder it is stands on the disk, so that is asked last.
    const chat = ports.living().find((one) => (one.state === 'working' || one.state === 'asking' || one.background.length > 0) && checkoutOf(one.folder) === folder);
    return chat?.title ?? null;
  };

  async function placeOf(request: Request): Promise<Spot | null> {
    const project = ports.projects().find((one) => one.id === request.params.id);
    if (!project) throw new Refusal(404, 'not-found', 'There is no such project.');
    insist(grounds, project.path);
    const spot = await spotOf(project.path);
    // A project may be a part of its repository; then all of that would come with it.
    if (spot) insist(grounds, spot.top);
    const named = request.query.get('folder');
    if (!spot || named === null) return spot;
    // A chat may name it by a way through a link; Git, and what may be opened, go by the folder itself.
    const folder = path.resolve(named) === named && existsSync(named) ? realpathSync(named) : named;
    if (folder === spot.top) return spot;
    if (!grounds.has(folder) || !(await worktrees(spot.top)).some((one) => one.folder === folder)) throw new Refusal(404, 'not-found', 'There is no such worktree.');
    if (!existsSync(folder)) throw new Stop({ kind: 'gone', what: 'folder', name: folder });
    return { top: folder, within: existsSync(path.join(folder, spot.within)) ? spot.within : '' };
  }

  /** The branch this folder is held against: the one it was cut from for a chat, else the first of the repository. */
  async function cutBase(top: string): Promise<string | null> {
    const from = ports.cutFrom(top)?.branch;
    return from !== undefined && (await commitOf(top, `refs/heads/${from}`)) ? `refs/heads/${from}` : defaultBase(top);
  }

  /**
   * Where the folder that was cut for this chat left the branch it came from, or was moved on to since: the last commit on its own line that
   * is on the line of that branch too, here or on a server. Null: nobody can tell.
   */
  async function cutAt(top: string, chatId: string, head: string): Promise<string | null> {
    const from = ports.cutFrom(top);
    if (from?.chatId !== chatId) return null;
    const theirs = wordIn(await git(top, ['for-each-ref', '--format=^%(objectname)', `refs/heads/${from.branch}`, `refs/remotes/*/${from.branch}`])).split('\n').filter(Boolean);
    if (theirs.length === 0) return null;
    const own = wordIn(await git(top, ['rev-list', '--first-parent', '--exclude-first-parent-only', '--parents', head, ...theirs, '--']));
    return own === '' ? head : (own.split('\n').at(-1)!.split(' ')[1] ?? null);
  }

  /** When a chat began, what it was seen to change, and whether all that changed here since is its work. */
  async function chatIn(projectId: string, spot: Spot, chatId: string) {
    const [chat] = ports.lists({ projects: [], chats: [chatId], goals: [], surfaces: [] }).chats.filter((one) => one.projectId === projectId);
    if (!chat) throw new Refusal(404, 'not-found', 'There is no such chat.');
    // shortcut: the commit a chat began at is not kept, so it is the last one from before; to be kept with the chat when a rebase tells it wrong too often.
    const beganIn = async (...more: string[]) => wordIn(await git(spot.top, ['rev-list', '-1', ...more, `--before=${Math.floor(chat.createdAt / 1000)}`, 'HEAD'], { ok: [0, 128] }));
    const own = await spotOf(ports.projects().find((one) => one.id === projectId)!.path);
    const deeds = ports.deeds(chat.folder, chat.createdAt);
    if (own?.top !== spot.top) {
      // In its own worktree all is its work but what was merged in, such as the branch it came from.
      const head = await commitOf(spot.top, 'HEAD');
      const first = head && ((await cutAt(spot.top, chatId, head)) ?? (await beganIn('--first-parent')));
      return { id: chatId, began: first ? await groundOf(spot.top, first, head!) : '', ownsAll: true, deeds };
    }
    // What landed since from other folders was no act in this one.
    const brought = ports.brought(projectId).filter(({ at, folder }) => folder !== null && folder !== chat.folder && at >= chat.createdAt);
    const landed: LandedSpan[] = [];
    for (const { by, base, commit, at } of brought) {
      deeds.push(...by.flatMap((one) => one.files.map((file) => ({ chatId: one.chatId, path: file }))));
      // Another branch may be checked out here by now.
      if (by.some((one) => one.chatId === chatId) && (await contains(spot.top, 'HEAD', commit).catch(() => false))) landed.push({ before: await groundOf(spot.top, base, commit), after: commit, until: at });
    }
    return { id: chatId, began: await beganIn(), ownsAll: false, deeds, landed };
  }
  async function listOfChat(projectId: string, spot: Spot, { chat: chatId, ...asked }: { chat: string; all: boolean; hideSpace: boolean; text?: string }) {
    const { deeds, ...chat } = await chatIn(projectId, spot, chatId);
    return changesOf(spot, chat, deeds, asked);
  }

  /** For a line of the list: asked for many chats, so whoever never wrote a file costs one look into the store. */
  async function workOfRow(projectId: string, spot: Spot, chatId: string): Promise<RowWork> {
    const [chat] = ports.lists({ projects: [], chats: [chatId], goals: [], surfaces: [] }).chats.filter((one) => one.projectId === projectId);
    if (!chat) throw new Refusal(404, 'not-found', 'There is no such chat.');
    if (chat.branch === null && !ports.deeds(chat.folder, chat.createdAt).some((deed) => deed.chatId === chatId)) return { lines: null, request: null };
    const [files, asked] = await Promise.all([
      listOfChat(projectId, spot, { chat: chatId, all: false, hideSpace: false }).then(({ files }) => files.filter(({ open }) => open || chat.branch !== null)),
      chat.branch === null ? null : requestOf(spot.top, chat.branch).catch(() => null),
    ]);
    const sum = files.reduce((all, { added, removed }) => ({ added: all.added + (added ?? 0), removed: all.removed + (removed ?? 0) }), { added: 0, removed: 0 });
    const request = asked && 'number' in asked && asked.state !== 'closed' ? { number: asked.number, state: asked.state, checks: checksOf(asked.checks), review: asked.review } : null;
    return { lines: sum.added + sum.removed > 0 ? sum : null, request };
  }

  const at = (name: string) => `/api/projects/:id/git/${name}`;
  const answered = async (work: () => Promise<Answered>): Promise<Answered> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof RunError && isMissing(error)) throw new Refusal(409, 'no-git', 'Git is not installed on this computer, so changes cannot be shown, kept or committed. Install it from git-scm.com, then try again.');
      const stuck = error instanceof Stop ? error.stuck : error instanceof RunError ? { kind: 'git' as const, said: error.said || error.message } : null;
      if (!stuck) throw error;
      // The app has the words for each `kind`; what Git or a hook said goes beneath them.
      return { status: 409, body: { error: { code: 'stuck', text: 'said' in stuck && stuck.said ? stuck.said : stuck.kind, stuck } } };
    }
  };
  const inside = (request: Request, work: (place: Place) => Promise<Answered>) =>
    answered(async () => {
      const spot = await placeOf(request);
      if (!spot) throw new Refusal(409, 'no-repository', 'This folder is in no Git repository.');
      return work({ spot, request, atWork });
    });
  const get = (name: string, work: (place: Place) => Promise<unknown>): Route => ({
    method: 'GET', path: at(name), for: 'device', run: (request) => inside(request, async (place) => ({ body: await work(place) })),
  });
  const post = (name: string, work: (place: Place) => Promise<unknown>, takes?: number): Route => ({
    method: 'POST', path: at(name), for: 'device', takes,
    run: (request) =>
      inside(request, async (place) => {
        try {
          return { body: (await work(place)) ?? {} };
        } finally {
          // Also after a failure: some of it may be done.
          acted(place.spot.top);
        }
      }),
  });
  const queryOf = <T extends z.ZodType>(schema: T, { request }: Place): z.infer<T> => check(schema, Object.fromEntries(request.query));
  const bodyOf = <T extends z.ZodType>(schema: T, { request }: Place): z.infer<T> => check(schema, request.body ?? {});

  async function betweenOf(top: string, { base, commit, to }: { base?: string; commit?: string; to?: string }): Promise<Between> {
    return commit ? sidesOf(top, commit) : { from: (await baseOf(top, base)).from, to: to ?? null };
  }

  return [
    {
      method: 'GET', path: at('work'), for: 'device',
      run: (request) => answered(async () => {
        const spot = await placeOf(request);
        const { chat } = check(z.object({ chat: z.string() }), Object.fromEntries(request.query));
        return { body: spot ? await workOfRow(request.params.id!, spot, chat) : ({ lines: null, request: null } satisfies RowWork) };
      }),
    },
    {
      method: 'GET', path: at('changes'), for: 'device',
      run: (request) =>
        answered(async () => {
          const spot = await placeOf(request);
          if (!spot) return { body: { state: 'no-repository' } };
          const asked = check(ListSchema, Object.fromEntries(request.query));
          const body = await inOrder(spot.top, JSON.stringify([spot.within, asked]), async () => {
            const list = asked.chat === undefined ? await listChanges(spot, asked) : await listOfChat(request.params.id!, spot, { ...asked, chat: asked.chat });
            const main = await cutBase(spot.top);
            return {
              state: 'here',
              ...spot,
              ...list,
              remote: list.branch && list.head ? await remoteOf(spot.top, list.branch) : null,
              defaultBase: main,
              behindBase: main && list.head ? await count(spot.top, main, `^${list.head}`) : null,
              atWork: atWork(spot.top),
            };
          });
          return { body };
        }),
    },
    {
      method: 'POST', path: at('make'), for: 'device',
      run: (request) =>
        answered(async () => {
          const project = ports.projects().find((one) => one.id === request.params.id);
          if (await placeOf(request)) throw new Refusal(409, 'there', 'There is a repository here already.');
          await git(project!.path, ['init', '-q']);
          acted(project!.path);
          return {};
        }),
    },

    get('diff', async (place) => {
      const { path: file, from, hideSpace, ...which } = queryOf(OneSchema, place);
      const between = await betweenOf(place.spot.top, which);
      const files = await readDiff(place.spot.top, { path: file, from }, between, hideSpace);
      const isCounted = files.length === 1 && !files[0]!.binary && files[0]!.how !== 'delete' && files[0]!.hunks.length > 0;
      return { files, end: isCounted ? await countLines(place.spot.top, file, between.to) : null };
    }),
    get('lines', async (place) => {
      const { path: file, commit, first, last } = queryOf(LinesSchema, place);
      return { lines: await readLines(place.spot.top, file, commit ?? null, first, last) };
    }),
    {
      method: 'GET', path: at('picture'), for: 'device', ticket: true,
      run: (request) =>
        inside(request, async (place) => {
          const { path: file, from, side, ...which } = queryOf(PictureSchema, place);
          const between = await betweenOf(place.spot.top, which);
          const picture = side === 'new' ? await readPicture(place.spot.top, file, between.to) : await readPicture(place.spot.top, from ?? file, between.from);
          if (picture.state === 'none') throw new Refusal(404, 'not-found', 'There is no such picture.');
          if (picture.state === 'too-large') throw new Refusal(413, 'too-large', `This picture has ${Math.round(picture.size / megabyte)} MB.`);
          return { headers: { 'content-type': picture.type }, body: picture.bytes };
        }),
    },
    get('writers', async (place) => {
      const { path: file } = queryOf(z.object({ path: FileSchema }), place);
      return writersOf(place.spot.top, file, ports.edits(path.posix.basename(file)));
    }),

    post('commit', async (place) => {
      const { top } = place.spot;
      const { files, ...order } = bodyOf(CommitSchema, place);
      const chosen = new Set(files);
      // The list has a renamed file once, by its new name.
      const old = (await listChanges(place.spot)).files.flatMap((file) => (file.from && chosen.has(file.path) ? [file.from] : []));
      return { commit: await commitOnly(top, [...files, ...old], { ...order, evenStaged: true }) };
    }, megabyte),
    {
      // It changes nothing, so nobody has to look again. Whoever asked and has gone is not waited for, nor paid for.
      method: 'POST', path: at('sentence'), for: 'device', takes: megabyte,
      run: (request) =>
        inside(request, async (place) => {
          const { chat, files } = bodyOf(z.object({ chat: z.string(), files: FilesSchema.min(1) }), place);
          if (!askOnce) throw new Refusal(409, 'cannot', 'This agent cannot be asked something beside its chat.');
          const answer = await askOnce(chat, await questionFor(place.spot, files), request.gone).catch((error) => {
            throw error instanceof Refusal ? error : new Refusal(502, 'no-sentence', `The agent could not write it: ${(error as Error).message}`);
          });
          const message = messageIn(answer);
          if (!message) throw new Refusal(502, 'no-sentence', 'What the agent wrote is no message for a commit.');
          return { body: { message } };
        }),
    },
    post('commit/take-back', async (place) => takeBackCommit(place.spot.top, bodyOf(z.object({ commit: IdSchema }), place).commit)),
    post('discard', async (place) => {
      const { files, evenLost, evenMixed, chat: chatId } = bodyOf(DiscardSchema, place);
      if (chatId === undefined) return discard(place.spot.top, files, { evenLost });
      const { deeds, ...chat } = await chatIn(place.request.params.id!, place.spot, chatId);
      return discard(place.spot.top, files, { evenLost, of: { look: (spot) => workOf(spot, chat, deeds), evenMixed } });
    }, megabyte),
    get('steps', async ({ spot }) => ({ discarded: await stepsOf(spot.top, 'discard') })),
    get('steps/:step', async ({ spot, request }) => whatComesBack(spot.top, request.params.step!)),
    post('steps/:step/back', async (place) => bringBack(place.spot.top, place.request.params.step!, bodyOf(AgreedSchema, place)), megabyte),

    get('branches', async (place) => {
      const { search, counted } = queryOf(z.object({ search: z.string().max(500).optional(), counted: flag }), place);
      const branches = await listBranches(place.spot.top, search, { counted });
      return { branches: branches.map((one) => (one.folder && !grounds.has(one.folder) ? { ...one, folder: null } : one)), defaultBase: await defaultBase(place.spot.top) };
    }),
    post('branches', async (place) => createBranch(place.spot.top, bodyOf(z.object({ name: RefSchema }), place).name)),
    post('branches/switch', async (place) => {
      const { ref, aside } = bodyOf(z.object({ ref: RefSchema, aside: z.boolean().default(false) }), place);
      return switchTo(place.spot.top, ref, { aside, atWork });
    }),
    post('branches/delete', async (place) => {
      const { name, agreed } = bodyOf(z.object({ name: RefSchema, agreed: IdSchema.optional() }), place);
      return deleteBranch(place.spot.top, name, agreed);
    }),
    get('aside', async ({ spot }) => ({ aside: await listAside(spot.top) })),
    post('aside', async ({ spot }) => ({ aside: await putAside(spot.top, { atWork }) })),
    post('aside/:step/back', async ({ spot, request }) => bringAside(spot.top, request.params.step!, { atWork })),
    post('aside/:step/drop', async ({ spot, request }) => dropAside(spot.top, request.params.step!)),

    get('history', async (place) => {
      const { top } = place.spot;
      const { chat: chatId, ...page } = queryOf(HistorySchema, place);
      if (chatId === undefined) return history(top, page);
      const { id, began, ownsAll, deeds } = await chatIn(place.request.params.id!, place.spot, chatId);
      const paths = deeds.flatMap((deed) => (deed.chatId === id ? (nameIn(top, deed.path) ?? []) : [])).filter((name) => !name.includes('\n'));
      return history(top, { ...page, own: { began, paths: ownsAll ? null : paths } });
    }),
    get('commits', async (place) => ({ commits: await findCommits(place.spot.top, queryOf(z.object({ words: z.string().max(500) }), place).words) })),
    get('history/:commit', async ({ spot, request }) => filesOf(spot.top, request.params.commit!)),
    post('pick', async (place) => pick(place.spot.top, bodyOf(z.object({ commit: IdSchema }), place).commit, atWork)),
    post('go-on', async (place) => goOn(place.spot.top, bodyOf(z.object({ solved: FilesSchema }), place).solved, atWork)),
    post('give-up', async ({ spot }) => giveUp(spot.top, atWork)),

    post('fetch', async ({ spot }) => fetchAll(spot.top)),
    post('pull', async (place) => pull(place.spot.top, atWork, bodyOf(z.object({ aside: z.boolean().default(false) }), place))),
    post('push', async ({ spot }) => pushBranch(spot.top)),
    post('push-over', async (place) => pushOver(place.spot.top, bodyOf(z.object({ branch: RefSchema, mine: IdSchema, theirs: IdSchema }), place))),
    post('bring-in', async (place) => {
      const { top } = place.spot;
      const { ref, aside } = bodyOf(z.object({ ref: RefSchema, aside: z.boolean().default(false) }), place);
      mustRest(top, atWork);
      const { from, branch, fell } = await baseOf(top, ref);
      const tip = branch && !fell ? await commitOf(top, branch) : null;
      if (!tip || !from) throw new Stop({ kind: 'gone', what: 'branch', name: ref });
      const own = (await ready(top)).branch;
      const bring = () => bringIn(top, own, tip, ref.replace(/^refs\/(heads|remotes)\//, ''), atWork);
      return aside ? withAside(top, atWork, bring) : bring();
    }),

    get('worktrees', async ({ spot }) => {
      const all = (await listTrees(spot.top, await defaultBase(spot.top))).filter((one) => grounds.has(one.folder));
      return { worktrees: all.map((tree) => ({ ...tree, ...ports.lodgers.of(tree.folder) })) };
    }),
    get('worktrees/overlap', async ({ spot: { top } }) => overlapOf(top, await defaultBase(top), grounds.has)),
    // Apart from the list: a folder with all its packages takes a while.
    get('worktrees/size', async ({ spot: { top } }) => ({ bytes: (await weigh(path.dirname(top), [path.basename(top)]))[0]!.bytes })),
    get('worktrees/loss', async ({ spot }) => lossOf(spot.top)),
    post('worktrees/remove', async (place) => {
      const { top } = place.spot;
      const { agreed, keepsBranch } = bodyOf(z.object({ agreed: z.string().optional(), keepsBranch: z.boolean().optional() }), place);
      mustRest(top, atWork);
      const { branch } = await lossOf(top);
      const { chats, goals } = ports.lodgers.of(top);
      const lodger = goals[0] ?? chats.find((chat) => !chat.isAway)?.title;
      if (lodger !== undefined) throw new Refusal(409, 'lived-in', `"${lodger}" works in this folder. Archive that chat first, or end the goal.`);
      const base = await defaultBase(top);
      const removed = await removeWorktree(top, { branch, into: base ? [base] : [], agreed, keepsBranch });
      if (removed.gone) ports.lodgers.moveOut(top);
      return removed;
    }),

    get('request', async (place) => {
      const { branch, again } = queryOf(z.object({ branch: RefSchema, again: flag }), place);
      // On the server it may have another name, as in a folder made for a pull request.
      const server = await serverOf(place.spot.top, branch).catch(() => null);
      return { request: await requestOf(place.spot.top, server?.branch ?? branch, { again }) };
    }),
    get('request/ways', async ({ spot }) => waysToMerge(spot.top)),
    post('request', async (place) => makeRequest(place.spot.top, bodyOf(RequestSchema, place)), megabyte),
    post('request/merge', async (place) => mergeRequest(place.spot.top, bodyOf(MergeSchema, place))),
    get('issues', async (place) => listIssues(place.spot.top, queryOf(z.object({ search: z.string().max(500).optional() }), place).search)),
    get('issue', async (place) => {
      const found = await findIssue(place.spot.top, queryOf(z.object({ asked: z.string().min(1).max(500) }), place).asked);
      return found.state === 'issue' ? { ...found, text: issueText(found.issue) } : found;
    }),
    ...(more?.({ at, inside, get, post, queryOf, bodyOf }) ?? []),
  ];
}

/** `unknown`: several servers and none of them the one. That is asked about when something is sent, and is no reason to show no changes. */
const remoteOf = (top: string, branch: string): Promise<Remote | { state: 'unknown' }> =>
  remoteState(top, branch).catch((error) => {
    if (error instanceof Stop) return { state: 'unknown' as const };
    throw error;
  });

/** What would go with a worktree, and its branch. The main checkout is never removed, nor one on no branch. */
async function lossOf(top: string) {
  const [main, ...others] = await worktrees(top);
  const tree = others.find((one) => one.folder === top);
  if (!tree || main!.folder === top) throw new Refusal(409, 'main-checkout', 'This is the main checkout of the repository.');
  if (!tree.branch) throw new Stop({ kind: 'gone', what: 'branch', name: top });
  return { branch: tree.branch, loss: await wouldLose(top, tree.branch) };
}
