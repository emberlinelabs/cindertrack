import type { Check, NoHub, Request } from '../../protocol/git.ts';
import type { Pull, PullLine, PullList, PullRead, PullRemark, Reviewed, Verdict } from '../../protocol/pulls.ts';
import { compare } from '../git/changes.ts';
import { readDiff } from '../git/diff.ts';
import { commitOf } from '../git/look.ts';
import { ghEnv } from '../git/push.ts';
import { allSeen, commentsFrom, fields, gh, ofStranger, requestFrom } from '../git/requests.ts';
import { git, inTurn, line, minute, run, RunError } from '../git/run.ts';
import { ours } from '../git/states.ts';
import { Stop } from '../git/stuck.ts';
import { Refusal } from '../refusal.ts';

/** The commit a pull request was last fetched at, for as long as this repository is. */
const keptAs = (number: number) => `${ours}/pulls/${number}`;
const lineFields = 'number,title,url,state,isDraft,author,baseRefName,headRefName,updatedAt,reviewDecision';

const lineFrom = (one: any): PullLine => {
  const { number, address, state, draft, into, review } = requestFrom(one);
  return { number, address, state, draft, into, review, title: ofStranger(String(one.title), 256), author: ofStranger(String(one.author?.login ?? ''), 100), branch: String(one.headRefName ?? ''), at: Date.parse(one.updatedAt) };
};

/** The number in `12`, `#12` or an address. */
export const numberIn = (asked: string): number | null => Number(/^(?:#?|https?:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/)(\d{1,10})(?:[/?#].*)?$/.exec(asked.trim())?.[1] ?? 0) || null;
const isMissing = (read: { state: string; said?: string }) => read.state === 'failed' && /Could not resolve to a PullRequest/i.test(read.said ?? '');

/** The open ones, or those that fit what is asked for: words, a number or an address. */
export async function listPulls(folder: string, asked = ''): Promise<PullList> {
  const number = numberIn(asked);
  if (number !== null) {
    const read = await gh(folder, ['pr', 'view', String(number), `--json=${lineFields}`]);
    if (read.state !== 'answer') return isMissing(read) ? { state: 'list', pulls: [] } : read;
    const pull = lineFrom(read.value);
    if (/^https?:/.test(asked.trim()) && !asked.trim().toLowerCase().startsWith(pull.address.toLowerCase())) throw new Refusal(409, 'other-repository', 'This pull request belongs to another repository.');
    return { state: 'list', pulls: [pull] };
  }
  const read = await gh(folder, ['pr', 'list', '--limit=30', ...(asked.trim() ? [`--search=${asked.trim()}`, '--state=all'] : ['--state=open']), `--json=${lineFields}`]);
  return read.state === 'answer' ? { state: 'list', pulls: (read.value as any[]).map(lineFrom) } : read;
}

/** Where a request lies: its host, and its project there. */
function placeIn(address: string): { host: string; owner: string; name: string } {
  const { host, pathname } = new URL(address);
  const [, owner = '', name = ''] = pathname.split('/');
  return { host, owner, name };
}

/** The request of this number, as it is now. */
export async function requestAt(folder: string, number: number): Promise<{ state: 'request'; request: Request } | NoHub> {
  const read = await gh(folder, ['pr', 'view', String(number), `--json=${fields}`]);
  return read.state === 'answer' ? { state: 'request', request: requestFrom(read.value) } : read;
}

const query = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
reviewThreads(last:50){nodes{isResolved path line originalLine comments(first:20){nodes{author{login} authorAssociation body createdAt}}}}
reviews(last:30){nodes{author{login} authorAssociation body createdAt state}}}}}`;

/** What reviews say that nobody has settled: every open thread, and the last words of each reviewer about all of it, unless they agreed since. */
export async function remarksOf(folder: string, { number, address }: Pick<Request, 'number' | 'address'>): Promise<{ state: 'remarks'; remarks: PullRemark[] } | NoHub> {
  const { host, owner, name } = placeIn(address);
  const read = await gh(folder, ['api', 'graphql', '--hostname', host, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${number}`, '-f', `query=${query}`]);
  if (read.state !== 'answer') return read;
  const { reviewThreads, reviews } = read.value.data.repository.pullRequest;
  const last = new Map<string, any>();
  for (const review of reviews.nodes) if (review.state === 'APPROVED' || review.body?.trim()) last.set(review.author?.login ?? '', review);
  return {
    state: 'remarks',
    remarks: [
      ...[...last.values()].filter(({ state }) => state !== 'APPROVED' && state !== 'DISMISSED').map((review): PullRemark => ({ path: null, line: null, said: commentsFrom([review], 1, 4000) })),
      ...reviewThreads.nodes.filter((thread: any) => !thread.isResolved).map((thread: any): PullRemark => ({ path: String(thread.path), line: thread.line ?? thread.originalLine ?? null, said: commentsFrom(thread.comments.nodes, 20, 4000) })),
    ],
  };
}

/** The server that holds a request, by the name it has here. */
async function remoteFor(folder: string, address: string): Promise<string> {
  const { owner, name } = placeIn(address);
  const remotes = String((await git(folder, ['remote'])).out).split('\n').filter(Boolean);
  for (const remote of remotes) {
    const there = line(await git(folder, ['remote', 'get-url', '--end-of-options', remote])).replace(/\/$/, '').replace(/\.git$/, '');
    if (there.split(/[/:]/).slice(-2).join('/').toLowerCase() === `${owner}/${name}`.toLowerCase()) return remote;
  }
  // It may be reached by another name, or was renamed there.
  if (remotes.includes('origin')) return 'origin';
  throw new Stop({ kind: 'gone', what: 'remote', name: `${owner}/${name}` });
}

/** Fetches what a request holds and the branch it goes into. Nothing of it is checked out, and nothing of it runs. */
async function fetchPull(folder: string, { number, address, into }: Pick<Request, 'number' | 'address' | 'into'>, branch?: string): Promise<{ remote: string; commit: string; from: string }> {
  const remote = await remoteFor(folder, address);
  const tracked = (name: string) => `+refs/heads/${name}:refs/remotes/${remote}/${name}`;
  const refs = [`+refs/pull/${number}/head:${keptAs(number)}`, tracked(into), ...(branch ? [tracked(branch)] : [])];
  await inTurn(folder, (write) => write(folder, ['fetch', '-q', '--no-tags', '--no-prune', '--no-write-fetch-head', '--no-recurse-submodules', '--end-of-options', remote, ...refs], { time: 10 * minute }));
  const [commit, tip] = await Promise.all([commitOf(folder, keptAs(number)), commitOf(folder, `refs/remotes/${remote}/${into}`)]);
  if (!commit || !tip) throw new Stop({ kind: 'gone', what: 'commit', name: `#${number}` });
  // Without a common forebear all of it is different.
  return { remote, commit, from: line(await git(folder, ['merge-base', commit, tip], { ok: [0, 1] })).split('\n')[0] || tip };
}

export async function readPull(folder: string, number: number): Promise<PullRead> {
  const read = await gh(folder, ['pr', 'view', String(number), `--json=${fields},author,headRefName,body,updatedAt`]);
  if (read.state !== 'answer') {
    if (isMissing(read)) throw new Refusal(404, 'not-found', 'There is no such pull request.');
    return read;
  }
  const { checks } = requestFrom(read.value);
  const its = lineFrom(read.value);
  const [{ commit, from }, said] = await Promise.all([fetchPull(folder, its), remarksOf(folder, its)]);
  const files = [...(await compare(folder, '', from, [commit])).values()].map(({ path, from: was, how, added, removed, binary }) => ({ path, from: was, how, added, removed, binary }));
  return { state: 'pull', pull: { ...its, text: ofStranger(String(read.value.body ?? ''), 20_000), checks, commit, from, files, remarks: said.state === 'remarks' ? said.remarks : [] } };
}

/** For a folder of its own: the commit it stands at, and the branch of our server that its work goes back to; null for one that comes from somebody's copy. */
export async function pullPlace(folder: string, number: number): Promise<{ commit: string; title: string; upstream: string | null } | NoHub> {
  const read = await gh(folder, ['pr', 'view', String(number), `--json=${lineFields},isCrossRepository`]);
  if (read.state !== 'answer') return read;
  const its = lineFrom(read.value);
  // The branch of one that is over may be gone.
  const branch = !read.value.isCrossRepository && its.state === 'open' ? its.branch : undefined;
  const { remote, commit } = await fetchPull(folder, its, branch);
  return { commit, title: its.title, upstream: branch ? `${remote}/${branch}` : null };
}

const mostLines = 120;
const kept = 64 * 1024;

/** The end of what a failing job printed, without the times and names before each line. Null: only GitHub's own jobs tell it. */
export async function logOf(folder: string, check: Check, most: number): Promise<string | null> {
  const job = /\/actions\/runs\/\d+\/job\/(\d+)/.exec(check.address ?? '')?.[1];
  if (!job) return null;
  let end: Buffer = Buffer.alloc(0);
  try {
    await run('gh', ['run', 'view', '--job', job, '--log-failed'], folder, { env: await ghEnv(folder), time: minute, each: (piece) => void (end = Buffer.concat([end, piece]).subarray(-kept)) });
  } catch (error) {
    if (error instanceof RunError) return null;
    throw error;
  }
  const lines = String(end).trimEnd().split(/\r?\n/).slice(end.length === kept ? 1 : 0)
    .map((one) => one.replace(/^[^\t]*\t[^\t]*\t\ufeff?(?:\d{4}-\d\d-\d\dT[\d:.]+Z ?)?/, '').replace(/\u001b\[[\d;]*[A-Za-z]/g, '').trimEnd());
  return allSeen(lines.slice(-mostLines).join('\n').trim()).slice(-most) || null;
}

const verdicts = { comment: 'COMMENT', approve: 'APPROVE', changes: 'REQUEST_CHANGES' } as const;
export type Said = { path: string; from?: string; side: 'old' | 'new'; first: number; last: number; text: string };

/** Sends what a person says of a request, all at once and about the commit they have read. A line GitHub does not show as changed cannot carry a remark there: that one goes into the words about all of it. */
export async function sendReview(folder: string, { number, from, commit, verdict, text, remarks }: { number: number; from: string; commit: string; verdict: Verdict; text: string; remarks: Said[] }): Promise<Reviewed | NoHub> {
  const read = await requestAt(folder, number);
  if (read.state !== 'request') return read;
  const { host, owner, name } = placeIn(read.request.address);
  const shown = new Map<string, Awaited<ReturnType<typeof readDiff>>>();
  const loose: string[] = [];
  const comments: object[] = [];
  for (const { path, from: was, side, first, last, text: words } of remarks) {
    const diffs = shown.get(path) ?? (await readDiff(folder, { path, from: was }, { from, to: commit }));
    shown.set(path, diffs);
    const isOne = (hunk: (typeof diffs)[number]['hunks'][number]) => {
      const start = side === 'old' ? hunk.old : hunk.new;
      return first >= start && last < start + hunk.lines.filter((one) => one[0] === ' ' || one[0] === (side === 'old' ? '-' : '+')).length;
    };
    if (!diffs.some((diff) => diff.hunks.some(isOne))) {
      loose.push(`\`${path}:${first}${last > first ? `-${last}` : ''}\`\n${words}`);
      continue;
    }
    const there = side === 'old' ? 'LEFT' : 'RIGHT';
    comments.push({ path, line: last, side: there, ...(last > first && { start_line: first, start_side: there }), body: words });
  }
  const body = [text.trim(), ...loose].filter(Boolean).join('\n\n');
  if (!body && comments.length === 0 && verdict !== 'approve') throw new Refusal(400, 'empty', 'There is nothing in this review.');
  const sent = await gh(folder, ['api', '--hostname', host, '--method', 'POST', `repos/${owner}/${name}/pulls/${number}/reviews`, '--input', '-'], JSON.stringify({ commit_id: commit, event: verdicts[verdict], body, comments }));
  if (sent.state === 'answer') return { state: 'sent' };
  return sent.state === 'failed' ? { state: 'refused', said: sent.said } : sent;
}
