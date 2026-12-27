import type { Check, Comment, Listed, NoHub, Request } from './git.ts';

/** A pull request as a list shows it. */
export type PullLine = Pick<Request, 'number' | 'title' | 'address' | 'draft' | 'state' | 'into' | 'review'> & { author: string; branch: string; at: number };

/** What a review says at a place, with the answers to it. `path` null: about all of it. */
export type PullRemark = { path: string | null; line: number | null; said: Comment[] };

/** One that is read: what differs since it parted from the branch it goes into. */
export type Pull = PullLine & {
  text: string;
  from: string;
  commit: string;
  checks: Check[];
  /** Those nobody has settled yet. */
  remarks: PullRemark[];
  files: Pick<Listed, 'path' | 'from' | 'how' | 'added' | 'removed' | 'binary'>[];
};

/** Why GitHub cannot be asked, in the words of the core. */
export const noHub = { 'no-gh': 'gh is not installed', 'signed-out': 'gh is not signed in: gh auth login', elsewhere: 'This project is not on GitHub' } as const;
export const saidOfHub = (hub: NoHub): string => (hub.state === 'failed' ? hub.said : noHub[hub.state]);

export type PullList = { state: 'list'; pulls: PullLine[] } | NoHub;
export type PullRead = { state: 'pull'; pull: Pull } | NoHub;
export type PullWords = { title: string; text: string };
export type Reviewed = { state: 'sent' } | { state: 'refused'; said: string };
export type Verdict = 'comment' | 'approve' | 'changes';

/** A chat that follows its pull request until its checks pass. `left`: how often its agent may yet be sent back to it. */
export type PullWatch = { number: number; left: number };
