import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

import type { Closed, Fence } from '../protocol/commands.ts';

/** Where the fence of a chat stands (`adapters/fence.ts` makes it). What an agent has to write of its own its adapter adds. */
export interface FenceAt {
  folder: string;
  moreFolders: string[];
  /** Of the person. */
  home: string;
  /** Our own data, which is hidden (`closed.ts`). */
  closed: Pick<Closed, 'folder'>[];
  dataFolder: string;
  projectId: string;
  /** The files in a folder through which an agent starts something by itself. */
  starts(folder: string): string[];
}

/** Places with keys, or with what opens doors. Those that are not there are held all the same. */
const keys = [
  '.ssh', '.aws', '.azure', '.config/gcloud', '.config/gh', '.config/op', '.gnupg', '.kube', '.netrc', '.git-credentials', '.config/git/credentials', '.docker/config.json', '.password-store', 'Library/Keychains', '.local/share/keyrings',
  // Sign-ins stand in the profiles of browsers.
  'Library/Application Support/Google/Chrome', 'Library/Application Support/Chromium', 'Library/Application Support/BraveSoftware', 'Library/Application Support/Microsoft Edge', 'Library/Application Support/Arc',
  'Library/Application Support/Firefox', 'Library/Safari', 'Library/Containers/com.apple.Safari', 'Library/Cookies', '.config/google-chrome', '.config/chromium', '.mozilla',
];

const refused = (text: string) => Object.assign(new Error(text), { code: 'no-fence' });
const isWithin = (folder: string, place: string) => { const way = path.relative(folder, place); return way === '' || (!way.startsWith('..') && !path.isAbsolute(way)); };

/** The Git folders of a checkout: its own, and the one all worktrees share. Null: there is none. Read as Git does, without starting it. */
export function gitOf(folder: string): { mark: string; own: string; shared: string } | null {
  for (let at = folder; ; at = path.dirname(at)) {
    const mark = path.join(at, '.git');
    if (existsSync(mark)) {
      if (statSync(mark).isDirectory()) return { mark, own: mark, shared: mark };
      const to = /^gitdir: (.+?)\r?\n?$/.exec(readFileSync(mark, 'utf8'))?.[1];
      const own = to === undefined ? null : path.resolve(at, to);
      if (own === null || !existsSync(own)) throw refused('No fence could be put around the agent, so it was not started.');
      const common = path.join(own, 'commondir');
      return { mark, own, shared: existsSync(common) ? path.resolve(own, readFileSync(common, 'utf8').trim()) : own };
    }
    if (path.dirname(at) === at) return null;
  }
}

/** What in the Git folders is open for commits, and what decides over what Git runs or where it looks. */
function git(folder: string): Pick<Fence, 'write' | 'closed'> {
  const its = gitOf(folder);
  if (!its) return { write: [], closed: [] };
  const { mark, own, shared } = its;
  const others = path.join(shared, 'worktrees');
  return {
    write: [...new Set([own, shared])],
    closed: [
      ...[...new Set([own, shared])].flatMap((one) => ['hooks', 'config', 'config.worktree', 'info', 'modules'].map((name) => path.join(one, name))),
      ...(own === shared ? [] : [mark, path.join(own, 'commondir'), path.join(own, 'gitdir')]),
      ...(existsSync(others) ? readdirSync(others).map((name) => path.join(others, name)).filter((one) => realpathSync(one) !== realpathSync(own)) : []),
    ],
  };
}

/** Throws `no-fence` where one would hold nothing. Makes the folder for caches, which the chats of a project share. */
export function fenceOf({ folder, moreFolders, home, closed, dataFolder, projectId, starts }: FenceAt): Fence {
  const folders = [...new Set([folder, ...moreFolders].map((one) => realpathSync(one)))];
  for (const one of folders) {
    const held = [home, ...closed.map((its) => its.folder)].find((its) => existsSync(its) && isWithin(one, realpathSync(its)));
    if (held) throw refused(`A fence around ${one} would hold nothing back, for ${held} lies in it. Choose another permission, or work in a folder below it.`);
  }
  const cache = path.join(dataFolder, 'fences', projectId, 'cache');
  mkdirSync(path.join(cache, 'tmp'), { recursive: true, mode: 0o700 });
  const ofGit = folders.map(git);
  return {
    write: [...new Set([...folders, ...ofGit.flatMap(({ write }) => write), cache])],
    closed: [...new Set([...ofGit.flatMap((one) => one.closed), ...folders.flatMap(starts)])],
    hidden: [...keys.map((name) => path.join(home, name)), ...closed.map((its) => its.folder)],
    shown: ['skills', 'commands', 'libraries'].map((name) => path.join(dataFolder, name)),
    cache,
  };
}

/** What an agent behind it is told, once. */
export const fenceWords = ({ write, cache }: Fence): string =>
  `You work behind a fence. You can write in ${write.filter((one) => one !== cache && !/[/\\]\.git([/\\]|$)/.test(one)).join(', ')} and nowhere else; temporary files go into $TMPDIR, not /tmp. Some files with keys cannot be read. "Operation not permitted" there is meant so: do not work around it. What has to be done outside, ask for.`;

/**
 * What our own tools can do for an agent beyond its fence, by name. `asks`: the person sees it before it happens, whatever the mode. A tool that is not
 * listed fails a test (`tests/fence.test.ts`): whoever adds one says here why it leads nowhere out.
 */
export const beyond: Record<string, 'safe' | 'asks'> = {
  // They change rows of ours, and what they run runs behind the fence.
  goal_open: 'safe', goal_prove: 'safe', goal_ask: 'safe', goal_ready: 'safe',
  // A helper goes no further than its chat.
  helper_start: 'safe', helper_wait: 'safe', helper_look: 'safe',
  // What a surface runs the person has agreed to word for word; it is saved by them.
  surface_put: 'safe', surface_data: 'safe', surface_wait: 'safe',
  // Off at first; a letter has no more power than words, and is marked as from an agent.
  chat_list: 'safe', chat_read: 'safe', chat_wait: 'safe', chat_write: 'safe', chat_change: 'safe', chat_propose: 'asks', schedule: 'asks',
  // They open pages for the person to see, and propose what the person then presses.
  screen_show: 'safe', screen_propose: 'safe',
  // A tab stands outside the fence.
  terminal_read: 'safe', terminal_run: 'asks', terminal_end: 'safe',
  // Only a chat has them whose project lies on another computer, and that can have no fence.
  remote_read: 'asks', remote_find: 'asks', remote_edit: 'asks', remote_write: 'asks', remote_run: 'asks',
  // A browser of its own, which opens no files, and is handed only those of the project.
  page_open: 'safe', page_look: 'safe', page_press: 'safe', page_type: 'safe', page_key: 'safe', page_file: 'safe', page_wait: 'safe', page_windows: 'safe',
  phone_open: 'safe', phone_look: 'safe', phone_touch: 'safe', phone_type: 'safe', phone_devices: 'safe',
};
