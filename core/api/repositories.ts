import { existsSync, mkdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';

import { newId } from '../../protocol/ids.ts';
import { git, inTurn, minute } from '../git/run.ts';
import type { Projects } from '../projects/projects.ts';
import type { Settings } from '../settings.ts';

export interface Repository {
  /** `owner/name` in small letters: GitHub does not tell large ones apart. */
  id: string;
  /** Put together anew from its parts, so that nothing else that was sent gets to Git. */
  address: string;
}

const form = /^(https:\/\/github\.com\/|git@github\.com:)([a-z\d](?:[a-z\d-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?\/?$/i;

/** Null: this is no repository on GitHub. */
export function repositoryOf(given: string): Repository | null {
  const [, way, owner, name] = given.trim().match(form) ?? [];
  if (!owner || !name || /^\.{1,2}$|\.git$/i.test(name)) return null;
  return { id: `${owner}/${name}`.toLowerCase(), address: `${way!.toLowerCase()}${owner}/${name}.git` };
}

/**
 * Whatever the settings of the person say, no other kind of address is followed, also not where a server sends us on. Nobody sits before it:
 * what would ask fails at once.
 */
const closed = ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always', '-c', 'http.followRedirects=false'];
const options = { time: 30 * minute, env: { GIT_ASKPASS: '', SSH_ASKPASS: '' } };

export const folderOfCopies = (home: string) => path.join(home, 'repositories');

/** One copy of each repository in our own folder, fetched with the person's own sign-in. Goals are cut from what the server has. */
export function createRepositories({ home, projects, settings }: { home: string; projects: Pick<Projects, 'put'>; settings: Settings }) {
  const all = folderOfCopies(home);
  // No owner's name begins with a dot. What lies there was not whole when a core ended.
  const halves = path.join(all, '.half');
  rmSync(halves, { recursive: true, force: true });
  const turns = new Map<string, Promise<unknown>>();

  async function bring({ id, address }: Repository): Promise<string> {
    const folder = path.join(all, ...id.split('/'));
    if (existsSync(folder)) await inTurn(folder, (write) => write(folder, [...closed, 'fetch', '-q', '--no-recurse-submodules', '--end-of-options', 'origin'], options));
    else await clone(address, folder);
    const project = projects.put(realpathSync(folder), id);
    // Nobody works in this copy: what is made here is of use only once it is back on the server.
    if (!settings.ownOf(project.id).includes('landing')) settings.change(project.id, { landing: { how: 'pull-request', into: null, after: null } });
    return project.id;
  }

  async function clone(address: string, folder: string): Promise<void> {
    mkdirSync(halves, { recursive: true, mode: 0o700 });
    mkdirSync(path.dirname(folder), { recursive: true, mode: 0o700 });
    const half = path.join(halves, newId());
    try {
      await git(halves, [...closed, 'clone', '-q', '--no-recurse-submodules', '--end-of-options', address, half], options);
      renameSync(half, folder);
    } finally {
      rmSync(half, { recursive: true, force: true });
    }
  }

  return {
    /** The project of this repository, as it is on the server now. */
    async project(repository: Repository): Promise<string> {
      const mine = (turns.get(repository.id) ?? Promise.resolve()).then(() => bring(repository));
      const over = mine.catch(() => {});
      turns.set(repository.id, over);
      void over.then(() => turns.get(repository.id) === over && turns.delete(repository.id));
      return mine;
    },
  };
}
