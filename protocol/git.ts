// What the core says of a folder that Git keeps. Plain types: it is the core that says it.

/** The rules of `git check-ref-format --branch`, so that a name Git would refuse is refused where it is typed. */
export const isBranchName = (name: string): boolean =>
  !/^-|^@$|[\x00-\x20\x7f~^:?*[\\]|\.\.|@\{|\/\/|\.$|\/$/.test(name) && name.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'));

export type Base = {
  /** What to compare with. */
  from: string;
  /** The branch it is counted from, by its full name; null for a commit. */
  branch: string | null;
  /** The chosen branch is gone, and `branch` is the default one instead. */
  fell: boolean;
};

export type Listed = {
  path: string;
  /** Its old name, when it was renamed. */
  from: string | null;
  how: 'new' | 'edit' | 'delete' | 'move';
  /** `repository`: another repository that lies in this one, which a commit here does not hold. */
  type: 'file' | 'link' | 'submodule' | 'repository';
  /** Whether it can be run, where that changed. */
  runs: boolean | null;
  /** Null: not counted, because it is a picture or the like (`binary`), or too large. */
  added: number | null;
  removed: number | null;
  binary: boolean;
  /** Both sides changed it, and nobody has decided yet: it cannot be chosen for a commit. */
  conflict: boolean;
  staged: boolean;
  /** Only when white space is hidden: nothing else is different. */
  onlySpace: boolean;
  /** Only in a search: whether a line that was added or removed has the text. */
  hit: boolean;
  /** Stands for the difference as it is now: another one means that the file has changed since. */
  mark: string;
};

export type Changes = {
  head: string | null;
  /** Null: no branch is checked out. */
  branch: string | null;
  /** The merge, rebase, cherry-pick or revert that is half done. */
  busy: string | null;
  base: Base;
  files: Listed[];
  /** All there are, also those that are not in `files`. */
  total: number;
  /** Of all files; null when some could not be counted. */
  lines: { added: number; removed: number } | null;
  /** Folders with so many new files that they are not listed one by one. A commit from the list does not hold them. */
  rest: { folder: string; files: number }[];
};

export type Hunk = {
  /** Number of its first line on each side. */
  old: number;
  new: number;
  /** What Git prints behind the numbers, such as the function it is in. */
  heading: string;
  /** Each begins with ` `, `+` or `-`. A line that is only `\` says: the one before has no line end. */
  lines: string[];
  /** Which of `lines` were longer than what is given of them. */
  cut: number[];
};

export type FileDiff = {
  path: string;
  /** The old name of a renamed or copied file. */
  from: string | null;
  how: 'new' | 'edit' | 'delete' | 'move' | 'copy';
  /** Git's modes: 100644, 100755 (a program), 120000 (a link), 160000 (a submodule). Null where Git does not say. */
  modes: { old: string | null; new: string | null };
  binary: boolean;
  hunks: Hunk[];
  /** Of the whole difference, also of what is left out. */
  added: number;
  removed: number;
  /** Lines that are not in `hunks`, because there were too many. */
  left: number;
};

/** Why something could not be done, with the names a sentence about it needs. The app has the words, in 16 languages. */
export type { Stuck } from './landing.ts';

export type Discarded =
  /** `step` null: no file was touched. `lost`: too large to be kept, as was agreed to. */
  | { state: 'done'; step: string | null; lost: string[] }
  /** These are not any more what the person saw. Nothing was done. */
  | { state: 'changed'; files: string[] }
  /** Together over 200 MB: for these there would be no way back. Nothing was done; ask, and come again with `evenLost`. */
  | { state: 'too-large'; files: string[]; size: number }
  /** Asked for the lines of one chat, which cannot be told from others in these files. Nothing was done; ask, and come again with `evenMixed`. */
  | { state: 'mixed'; files: string[] };

/** Why a server could not be reached or did not take something. `rules`: the server's own, such as a protected branch. */
export type Trouble = { why: 'behind' | 'moved' | 'rules' | 'hook' | 'sign-in' | 'network' | 'no-server' | 'other'; said: string };

export type Fetched = { state: 'done' } | { state: 'failed'; trouble: Trouble };

export type Pulled =
  | { state: 'done' }
  /** Both sides changed these files. The merge stands half done, to be finished or given up. */
  | { state: 'half'; files: string[] }
  | { state: 'gone' }
  | { state: 'failed'; trouble: Trouble };

export type Pushed = { state: 'done'; commit: string } | { state: 'refused'; trouble: Trouble };

export type Remote =
  | { state: 'no-server' }
  /** The branch is not on the server yet; `gone`: it was, and somebody deleted it there. */
  | { state: 'unpublished' | 'gone'; remote: string; branch: string }
  | { state: 'published'; remote: string; branch: string; ahead: number; behind: number; /** The server's commit as last heard of. */ theirs: string; fetchedAt: number | null };

export type Branch = {
  /** Such as `refs/heads/main` or `refs/remotes/origin/main`. */
  ref: string;
  name: string;
  /** The server it is on, null for one of this computer. */
  remote: string | null;
  commit: string;
  /** Of the last commit, in milliseconds. */
  at: number;
  subject: string;
  /** Where it is checked out. */
  folder: string | null;
  /** Against the branch it follows on a server: commits only here, and only there. Said where it was asked for and there are any. */
  ahead?: number;
  behind?: number;
};

export type Switched =
  /** `aside`: what was put aside for it. */
  | { state: 'done'; branch: string; aside: string | null }
  /** These changes would be written over. Nothing was done; `aside` puts all changes of the folder aside first. */
  | { state: 'in-the-way'; files: string[] };

/** What was put aside came back. After a conflict it is still kept. */
export type BroughtBack = { state: 'done' } | { state: 'conflict'; files: string[] };

/** `commits`: those that are nowhere else. */
export type Deleted =
  | { state: 'done'; was: string }
  /** Something would go with it. Nothing was done; come again with `agreed` set to `tip`. */
  | { state: 'ask'; tip: string; commits: number; aside: number };

export type Commit = {
  id: string;
  /** The first is the one it was made on; a merge has more. */
  parents: string[];
  author: string;
  at: number;
  subject: string;
  /** Full names of the branches and tags that stand on it. */
  refs: string[];
  /** Whether the chat that was asked about had a hand in it. */
  own?: boolean;
};

/** A page of the commits of a branch. `tip`: where it began; the next page is asked for from there. Null before the first commit. */
export type History = {
  tip: string | null;
  commits: Commit[];
  more: boolean;
  /** The tip is the last commit of what is checked out, on no server and no merge: it can be taken back. */
  loose?: boolean;
};

export type Check = { name: string; state: 'running' | 'passing' | 'failing' | 'skipped'; address: string | null };

export type Comment = {
  author: string;
  at: number;
  /** Shown as what it is: words of somebody else. */
  text: string;
  /** From an owner, member or collaborator of the project. */
  trusted: boolean;
};

/** Answers and no errors: without `gh`, without signing in, or with another server than GitHub everything else still works. */
export type NoHub = { state: 'no-gh' | 'signed-out' | 'elsewhere' } | { state: 'failed'; said: string };
export type IssueLine = { number: number; title: string; address: string; open: boolean; labels: string[]; at: number };
/** `text`: the issue as a message for an agent, quoted as the words of a stranger. */
export type IssuesFound = { state: 'list'; issues: IssueLine[] } | { state: 'issue'; issue: IssueLine; text: string } | NoHub;

export type Request = {
  state: 'open' | 'merged' | 'closed';
  number: number;
  address: string;
  title: string;
  draft: boolean;
  into: string;
  /** The commit it stands at: a merge is only ever asked for exactly this one. */
  commit: string;
  review: 'approved' | 'changes' | 'asked' | null;
  checks: Check[];
  comments: Comment[];
  mergeable: boolean | null;
  /** It will be merged once everything asked for is there. */
  whenReady: boolean;
};

/** Ways in which this project lets a request be merged. */
export type Way = 'merge' | 'squash' | 'rebase';

export type Made =
  | { state: 'made'; address: string }
  /** `gh` could not make it: this page makes it by hand. */
  | { state: 'by-hand'; address: string | null }
  | { state: 'refused'; trouble: Trouble };

/** `sent`: GitHub took it, and could not be asked afterwards what became of it. `waiting`: open until all is ready, or in the project's queue. */
export type Merged = { state: 'merged' | 'waiting' | 'sent' } | { state: 'refused'; said: string } | NoHub;

/** What the app did to files at a person's word, kept so that it can be taken back: the commit is the state after it, its first parent the one before. */
export type StepNote = {
  at: number;
  /** `undo`: files of a turn were put back, or such a step was itself taken back. */
  what: 'undo' | 'discard' | 'aside';
  files: string[];
  branch: string | null;
  head: string | null;
  chat?: string;
  /** Whether the last parent of the state before is the person's index as it was. */
  index?: boolean;
};

/** `commit`: the state before, against the commit it stood on: what the step took away. */
export type KeptStep = StepNote & { id: string; commit: string };

/** Empty: nobody was seen, so it was done outside of the chats. More than one: they all had a hand in it. */
export type Doers = { chatId: string; helper?: string }[];

/** The answer of `GET /api/projects/:id/git/changes`. */
export type FolderChanges =
  | { state: 'no-repository' }
  | (Omit<Changes, 'files'> & {
      state: 'here';
      /** `by` and `open` only when it is asked for a chat: who was seen to change it, and whether it is not committed yet. */
      files: (Listed & { by?: Doers; open?: boolean })[];
      /** Files that others changed since the chat began, when only those of the chat are given. */
      others?: number;
      /** The chat has changed a file, also where nothing of it differs any more. */
      edited?: boolean;
      /** The top of the checkout, and the way from there to the project, which ends in "/". */
      top: string;
      within: string;
      /** Null: nothing to send yet. `unknown`: several servers and none of them the one. */
      remote: Remote | { state: 'unknown' } | null;
      defaultBase: string | null;
      behindBase: number | null;
      /** The chat that is at work in this folder. */
      atWork: string | null;
    });

export type Worktree = { folder: string; head: string | null; branch: string | null; locked: boolean };

export type Tree = Worktree & {
  /** The checkout the repository was made in. */
  main: boolean;
  /** Its folder is not there: perhaps a drive that is not plugged in. */
  missing: boolean;
  /** Null: it could not be read. */
  changed: number | null;
  remote: Remote | null;
  /** Commits of the base that it lacks. */
  behindBase: number | null;
  /** The base holds all its commits. */
  landed?: boolean;
  /** Of its last commit. */
  at: number | null;
};

/** Who has a folder to work in. */
/** Files that several worktrees have changed, or that do not fit into the base any more, as they lie there now. */
export type Overlap = {
  /** Null: the repository has no base, so nobody can say what is whose. */
  into: string | null;
  /** Those with changes. `files`: so many each has changed. */
  trees: { folder: string; branch: string | null; files: number }[];
  files: {
    path: string;
    /** Which of `trees`, by their place. */
    in: number[];
    /** Two versions of it, or one and that of the base, change the same lines: Git cannot bring them together. */
    clash: boolean;
    /** Those whose version does not fit into the base. */
    base: number[];
  }[];
  /** So many files more than are told. */
  more: number;
};

/** What a worktree would bring to the branch `into` of the main checkout. */
export type TreeHome = {
  branch: string;
  commit: string;
  into: string;
  /** How many `into` lacks. */
  commits: number;
  /** Files that both changed: then it cannot be brought there. */
  conflicts: string[];
  /** Files that are not committed, and so would not come along. */
  open: string[];
  /** For all of it as one commit. */
  message: string;
};

export type Lodgers = {
  /** `isAway`: it was put away. `isEndedHelper`: a helper made to work here, whose work is over. */
  chats: { id: string; title: string; isAway: boolean; isEndedHelper: boolean }[];
  /** The names of goals that are not over. */
  goals: string[];
  /** The first of the ports that belong to this folder; null for the main checkout. */
  port?: number | null;
};

export type Loss = {
  /** Uncommitted, or ignored and not the same in the main checkout. */
  files: string[];
  /** Ignored too, but tools can make it again: this alone keeps no worktree. */
  again: string[];
  /** Commits that no other branch, tag or server has. */
  commits: { id: string; title: string }[];
  /** Repositories inside, with a store of their own. */
  repositories: string[];
  running: { pid: number; name: string }[];
  busy: string | null;
  locked: boolean;
  /** Stands for all of the above. To go on anyway, the person's word is given for exactly this. */
  token: string;
};

export type Removed = { gone: true; branch: { name: string; was: string } | null } | { gone: false; loss: Loss };

/** Who wrote each line of a file, as Git tells it. */
export type Blamed = {
  /** From this line on, so many lines are of this commit. */
  runs: { line: number; count: number; commit: string }[];
  /** `at` in milliseconds. A commit that is all zeros: not committed yet. */
  commits: Record<string, { author: string; at: number; subject: string }>;
};

/** An agent that was seen to write something. `model`: of that turn; null when it was not said. */
export type Writer = { chatId: string; title: string; adapter: string; model: string | null; helper: string | null; at: number };

/** The answer of `GET /api/projects/:id/git/writers`. `writer`: a place in `writers`, only where it is certain; the commit stands there all the same. */
export type Written = { runs: (Blamed['runs'][number] & { writer?: number })[]; commits: Blamed['commits']; writers: Writer[] };

/**
 * `GET /api/projects/:id/git/work?chat=`: what a line of the list says of the work of a chat at rest. `lines`: of its own that are not committed; in a
 * folder of its own all that has not come home. `request`: that of its own branch, unless it was closed. Null: there is nothing to say.
 */
export type RowWork = {
  lines: { added: number; removed: number } | null;
  request: { number: number; state: 'open' | 'merged'; checks: 'red' | 'running' | 'green' | null; review: Request['review'] } | null;
};

/** What a branch of ours is called where the person wants nothing else. */
export const usualBranch = '{type}/{name}';
/** Holds the first of the ten ports of a worktree, for every program that is started there. */
export const portName = 'CINDERTRACK_FOLDER_PORT';
