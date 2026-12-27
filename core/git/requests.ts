import type { Check, Comment, IssueLine, NoHub, Request, Way, Made, Merged } from '../../protocol/git.ts';
import { newId } from '../../protocol/ids.ts';
import { Refusal } from '../refusal.ts';
import { pushBranch, remoteState, type Trouble } from './exchange.ts';
import { ready } from './look.ts';
import { addressOf, ghEnv, openRequest, requestAddress, serverOf } from './push.ts';
import { minute, repositoryOf, run, RunError } from './run.ts';

export type { Check, Comment, IssueLine, NoHub, Request, Way, Made, Merged };

const secs = 1000;

export async function gh(folder: string, args: string[], input?: string): Promise<{ state: 'answer'; value: any } | NoHub> {
  try {
    return { state: 'answer', value: JSON.parse(String((await run('gh', args, folder, { env: await ghEnv(folder), time: 20 * secs, input })).out) || 'null') };
  } catch (error) {
    if (!(error instanceof RunError)) return { state: 'failed', said: String(error) };
    if (error.why === 'no-program') return { state: 'no-gh' };
    if (error.code === 4 || /gh auth login|HTTP 401/.test(error.said)) return { state: 'signed-out' };
    if (/known GitHub host|no git remotes found|not a git repository|gitfile does not point to/.test(error.said)) return { state: 'elsewhere' };
    return { state: 'failed', said: error.said || error.message };
  }
}

const kept = new Map<string, { at: number; answer: Promise<Request | null | NoHub> }>();
/** Another account may see what this one did not. */
export const forgetRequests = (): void => kept.clear();

/**
 * The pull request of a branch, null when there is none. Whoever looks may ask as often as they like: GitHub is asked once a minute, and where
 * there is no GitHub not again until `again`.
 */
export async function requestOf(folder: string, branch: string, { again = false, now = Date.now } = {}): Promise<Request | null | NoHub> {
  const key = `${await repositoryOf(folder)}\0${branch}`;
  const last = kept.get(key);
  if (last && !again) {
    const answer = await last.answer;
    const isElsewhere = answer !== null && ['no-gh', 'signed-out', 'elsewhere'].includes(answer.state);
    if (isElsewhere || last.at > now() - minute) return answer;
  }
  // Somebody else may have asked while we waited.
  const newer = kept.get(key);
  if (newer && newer !== last) return newer.answer;
  const answer = readRequest(folder, branch);
  kept.set(key, { at: now(), answer });
  return answer;
}

export const fields = 'number,url,title,state,isDraft,baseRefName,headRefOid,reviewDecision,statusCheckRollup,mergeable,autoMergeRequest,comments,isCrossRepository';

async function readRequest(folder: string, branch: string): Promise<Request | null | NoHub> {
  // By `list` and not by `view`, which takes a branch named "12" for a number.
  const read = await gh(folder, ['pr', 'list', `--head=${branch}`, '--state=all', '--limit=10', `--json=${fields}`]);
  if (read.state !== 'answer') return read;
  const own = (read.value as any[]).filter((one) => !one.isCrossRepository);
  const one = own.find((request) => request.state === 'OPEN') ?? own[0];
  return one ? requestFrom(one) : null;
}

export function requestFrom(one: any): Request {
  return {
    state: ({ OPEN: 'open', MERGED: 'merged' } as const)[one.state as 'OPEN'] ?? 'closed',
    number: one.number,
    address: one.url,
    title: one.title,
    draft: one.isDraft,
    into: one.baseRefName,
    commit: one.headRefOid,
    review: ({ APPROVED: 'approved', CHANGES_REQUESTED: 'changes', REVIEW_REQUIRED: 'asked' } as const)[one.reviewDecision as 'APPROVED'] ?? null,
    checks: (one.statusCheckRollup ?? []).map(checkFrom),
    comments: commentsFrom(one.comments, 20, 2000),
    mergeable: ({ MERGEABLE: true, CONFLICTING: false } as const)[one.mergeable as 'MERGEABLE'] ?? null,
    whenReady: Boolean(one.autoMergeRequest),
  };
}

/** GitHub tells of two kinds: runs of its own, and what other services report. */
/** All checks in a word: one that failed counts most. Null: there are none. */
export const checksOf = (checks: Check[]): 'red' | 'running' | 'green' | null =>
  checks.some(({ state }) => state === 'failing') ? 'red' : checks.some(({ state }) => state === 'running') ? 'running' : checks.some(({ state }) => state === 'passing') ? 'green' : null;

export function checkFrom(one: any): Check {
  const word = String((one.status && one.status !== 'COMPLETED' ? 'PENDING' : one.conclusion) || one.state || 'PENDING');
  const state = { SUCCESS: 'passing', NEUTRAL: 'skipped', SKIPPED: 'skipped', PENDING: 'running', EXPECTED: 'running' }[word] as Check['state'] | undefined;
  const address = String(one.detailsUrl ?? one.targetUrl ?? '');
  return { name: String(one.name ?? one.context ?? ''), state: state ?? 'failing', address: /^https?:\/\//.test(address) ? address : null };
}

export const commentsFrom = (all: any[] | undefined, most: number, length: number): Comment[] =>
  (all ?? []).slice(-most).map((one) => ({
    author: String(one.author?.login ?? ''),
    at: Date.parse(one.createdAt),
    text: ofStranger(String(one.body ?? ''), length),
    trusted: ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(one.authorAssociation),
  }));

/** Signs that cannot be seen are shown. */
export const allSeen = (text: string): string => text.replace(/[^\P{C}\n\t]|[\u115f\u1160\u3164\uffa0]/gu, (sign) => `[U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`);

/** Words of somebody we do not know: what cannot be seen is shown, no picture tells its owner who looks, and no name in it calls anybody. */
export function ofStranger(text: string, most: number): string {
  const shown = text
    .replace(/\r\n?/g, '\n')
    .replace(/!\[([^\]]*)\](\([^)]*\)|\[[^\]]*\])/g, '[picture: $1]')
    .replace(/<(img|picture|source|video|audio|iframe|object|embed)\b[^>]*>/gi, '[picture]');
  const plain = allSeen(shown).replace(/(^|[^\p{L}\p{N}_])@(?=[\p{L}\p{N}_-])/gu, '$1@ ');
  return plain.length > most ? `${plain.slice(0, most)} […]` : plain;
}

export async function waysToMerge(folder: string): Promise<{ state: 'ways'; ways: Way[] } | NoHub> {
  const read = await gh(folder, ['repo', 'view', '--json=mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed']);
  if (read.state !== 'answer') return read;
  const { mergeCommitAllowed, squashMergeAllowed, rebaseMergeAllowed } = read.value;
  return { state: 'ways', ways: [...(mergeCommitAllowed ? ['merge' as const] : []), ...(squashMergeAllowed ? ['squash' as const] : []), ...(rebaseMergeAllowed ? ['rebase' as const] : [])] };
}

/** Makes a pull request of the checked out branch, pushed first when the server lacks it. `commit`: what stood here when the form was opened. */
export async function makeRequest(folder: string, order: { branch: string; commit: string; into: string; title: string; text: string; draft?: boolean }): Promise<Made> {
  const { head, branch } = await ready(folder, order.branch);
  if (head !== order.commit) throw new Refusal(409, 'moved', 'The branch has changed since. Look at it again.');
  if (branch === order.into) throw new Refusal(409, 'same-branch', 'A pull request goes from one branch into another.');
  const before = await remoteState(folder, branch);
  if (before.state === 'published' && before.behind) throw new Refusal(409, 'behind', 'The server has commits of this branch that are not here. Pull first.');
  if (before.state !== 'published' || before.ahead) {
    const pushed = await pushBranch(folder);
    if (pushed.state === 'refused') return pushed;
  }
  const after = await remoteState(folder, branch);
  if (after.state !== 'published') throw new Error('The branch was pushed and is not known to be there');
  const address = await openRequest(folder, { from: after.branch, into: order.into, title: order.title, body: order.text, draft: order.draft });
  kept.delete(`${await repositoryOf(folder)}\0${after.branch}`);
  if (address) return { state: 'made', address };
  const server = await serverOf(folder, branch);
  return { state: 'by-hand', address: server && requestAddress(await addressOf(folder, server.remote), order.into, after.branch, '') };
}

/** Merges a request, only at the commit that was shown. No branch is deleted and no rule passed over. */
export async function mergeRequest(folder: string, order: { number: number; commit: string; way: Way; whenReady?: boolean }): Promise<Merged> {
  try {
    await run('gh', ['pr', 'merge', String(order.number), `--${order.way}`, `--match-head-commit=${order.commit}`, ...(order.whenReady ? ['--auto'] : [])], folder, { env: await ghEnv(folder), time: minute });
  } catch (error) {
    if (!(error instanceof RunError)) throw error;
    if (error.why === 'no-program') return { state: 'no-gh' };
    if (error.code === 4) return { state: 'signed-out' };
    return { state: 'refused', said: error.said || error.message };
  } finally {
    kept.clear();
  }
  const now = await gh(folder, ['pr', 'view', String(order.number), '--json=state']);
  if (now.state !== 'answer') return { state: 'sent' };
  return { state: now.value.state === 'MERGED' ? 'merged' : 'waiting' };
}

export type Issue = IssueLine & { author: string; text: string; comments: Comment[] };

const issueLine = (one: any): IssueLine => ({
  number: one.number,
  title: ofStranger(String(one.title), 256),
  address: one.url,
  open: one.state === 'OPEN',
  labels: (one.labels ?? []).slice(0, 12).map((label: any) => ofStranger(String(label.name), 100)),
  at: Date.parse(one.updatedAt),
});

/** The person's open issues, or those that fit `search`. */
export async function listIssues(folder: string, search = ''): Promise<{ state: 'list'; issues: IssueLine[] } | NoHub> {
  const which = search ? [`--search=${search}`, '--state=all'] : ['--assignee=@me', '--state=open'];
  const read = await gh(folder, ['issue', 'list', ...which, '--limit=30', '--json=number,title,url,state,labels,updatedAt']);
  return read.state === 'answer' ? { state: 'list', issues: (read.value as any[]).map(issueLine) } : read;
}

/** One issue by `12`, `#12` or its address; what is no issue is looked for as a word. */
export async function findIssue(folder: string, asked: string): Promise<{ state: 'issue'; issue: Issue } | { state: 'list'; issues: IssueLine[] } | NoHub> {
  const text = asked.trim();
  const address = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/(issues|pull)\/(\d+)(?:[/?#].*)?$/.exec(text);
  if (address) {
    const here = await gh(folder, ['repo', 'view', '--json=nameWithOwner']);
    if (here.state !== 'answer') return here;
    if (String(here.value.nameWithOwner).toLowerCase() !== address[1]!.toLowerCase()) throw new Refusal(409, 'other-repository', 'This issue belongs to another repository.');
    if (address[2] === 'pull') throw new Refusal(409, 'no-issue', 'This is a pull request and not an issue.');
  }
  const number = address?.[3] ?? /^#?(\d{1,10})$/.exec(text)?.[1];
  if (number === undefined) return listIssues(folder, text);
  const read = await gh(folder, ['issue', 'view', number, '--json=number,title,url,state,labels,updatedAt,author,body,comments']);
  if (read.state === 'answer' && !/\/pull\/\d+$/.test(read.value.url)) {
    const { author, body, comments } = read.value;
    return { state: 'issue', issue: { ...issueLine(read.value), author: String(author?.login ?? ''), text: ofStranger(String(body ?? ''), 3000), comments: commentsFrom(comments, 8, 800) } };
  }
  if (read.state !== 'answer' && !(read.state === 'failed' && /Could not resolve to an issue/i.test(read.said))) return read;
  return listIssues(folder, text.replace(/^#/, ''));
}

/** Only how it stands now, without what was said in it. */
export async function issueNow(folder: string, number: number): Promise<{ state: 'issue'; issue: IssueLine } | NoHub> {
  const read = await gh(folder, ['issue', 'view', String(number), '--json=number,title,url,state,labels,updatedAt']);
  return read.state === 'answer' ? { state: 'issue', issue: issueLine(read.value) } : read;
}

/** The issue a message was begun with (`issueText`), as long as it still stands there. */
export function issueIn(text: string): { number: number; title: string; address: string } | null {
  const [, address, number, title] = /^(https:\/\/\S+\/issues\/(\d+))\n\n--- begin issue \2 \w+ ---\n(.*)/.exec(text) ?? [];
  return address && title ? { number: Number(number), title: title.slice(0, 256), address } : null;
}

/** An issue as text for the message box: quoted between marks that nothing in it can imitate, 12,000 characters at most. */
export function issueText(issue: Issue): string {
  const mark = `issue ${issue.number} ${newId()}`;
  const comments = issue.comments.map((comment) => `${comment.author}:\n${comment.text}`);
  const inside = [issue.title, issue.labels.join(', '), issue.text, ...comments].filter(Boolean).join('\n\n');
  return `${issue.address}\n\n--- begin ${mark} ---\n${inside.slice(0, 11_700)}\n--- end ${mark} ---`;
}
