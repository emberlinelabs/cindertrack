import { statSync } from 'node:fs';
import { access, constants, mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

import { looseProject, newId } from '../../protocol/ids.ts';
import { machineOf } from '../../protocol/machines.ts';
import type { Folders, Project, ProjectState } from '../../protocol/services.ts';
import type { ProjectLine, Topic } from '../../protocol/wire.ts';
import { insist, type Grounds } from '../files/grounds.ts';
import { refusalOf, within } from '../files/places.ts';
import { changes, look as lookAt } from '../git/look.ts';
import { worktrees } from '../git/worktree.ts';
import { root } from '../programs.ts';
import { Refusal } from '../refusal.ts';
import type { Store } from '../store/open.ts';
import { languageIn, wordsIn } from '../words/words.ts';
import { findIcon } from './icons.ts';

const mostFolders = 1000;
const lookEvery = 30_000;
const iconEvery = 5 * 60_000;

export type Projects = ReturnType<typeof createProjects>;

/** The folders a person works in. `home` is our own data folder, which is never one of them. */
export function createProjects({ store, home, grounds, now, news }: { store: Store; home: string; grounds: Grounds; now(): number; news(...topics: Topic[]): void }) {
  const lineOf = (id: string) => store.projects.list().find((project) => project.id === id);
  const shown = () => store.shown.projects(store.projects.list());

  function known(id: string): ProjectLine {
    return shown().find((project) => project.id === id) ?? refuse(404, 'not-found', 'There is no such project.');
  }

  function withChats(lines: ProjectLine[]): Project[] {
    const chats = store.shown.chatsByProject();
    return lines.map((line) => ({ ...line, chats: 0, lastAt: null, ...chats.get(line.id) }));
  }
  const answerFor = (id: string): Project => withChats([lineOf(id)!])[0]!;

  /** The project whose folder this is, on the list or not. By its number on the disk: links, letter case and Unicode forms all lead to one. */
  function projectAt(real: string): ProjectLine | undefined {
    const all = store.projects.list();
    const { dev, ino } = statSync(real, { bigint: true });
    const isSame = ({ path: other }: ProjectLine) => {
      const there = statSync(other, { bigint: true, throwIfNoEntry: false });
      return there?.dev === dev && there.ino === ino;
    };
    return all.find((project) => project.path === real) ?? all.find(isSame);
  }

  async function add(asked: string): Promise<Project> {
    const real = await folderAt(asked, grounds);
    if (within(await realpath(home), real) !== null) return addOwnerOf(real);
    return put(real, path.basename(real).normalize('NFC') || real);
  }

  /** Waits for nothing: two that add the same folder at once get the same project. `real` may be a copy in our own folder that we fetched. */
  function put(real: string, name: string): Project {
    return store.inOne(() => {
      const project = projectAt(real);
      const id = project?.id ?? newId();
      if (project) store.projects.change(id, { path: real, missing: false });
      else store.projects.add({ id, name, path: real, missing: false });
      store.shown.setOff(id, null);
      news('projects');
      iconAt.delete(id);
      queueMicrotask(seen);
      return answerFor(id);
    });
  }

  /** In our own folder lie the checkouts of goals: they belong to the project they were cut from. */
  async function addOwnerOf(real: string): Promise<Project> {
    const goal = store.goals.list().find(({ folder }) => within(folder, real) !== null);
    const owner = goal && lineOf(goal.projectId)?.path;
    const main = owner ?? ((await lookAt(real)) && (await worktrees(real))[0]?.folder);
    if (!main || within(await realpath(home), main) !== null) return refuse(403, 'closed', `${real} belongs to CinderTrack itself and cannot be a project.`);
    return add(main);
  }

  /** Folders whose disk has not answered yet: each question holds a thread for as long. */
  const asked = new Set<string>();
  /** When each was last looked through for its icon. */
  const iconAt = new Map<string, number>();
  let isNews = false;
  let isOver = false;
  /** Notices folders that are gone or back. The only one that asks the disk for all of them: whoever wants the list gets what was seen last. */
  async function look(): Promise<void> {
    // What lies on another computer is looked at when somebody asks for it.
    const all = Promise.all(shown().filter(({ id }) => !asked.has(id) && machineOf(id) === null).map(async ({ id, path: folder, missing }) => {
      asked.add(id);
      const isGone = await stat(folder).then((there) => !there.isDirectory(), ({ code }) => (code === 'ENOENT' || code === 'ENOTDIR' ? true : missing));
      const isMeant = () => !isOver && lineOf(id)?.path === folder;
      if (isGone !== missing && isMeant()) isNews = store.projects.change(id, { missing: isGone }) || isNews;
      if (!isGone && now() - (iconAt.get(id) ?? 0) >= iconEvery) {
        iconAt.set(id, now());
        // A disk that does not answer now is no word about the icon.
        const icon = await findIcon(folder).catch(() => undefined);
        if (icon !== undefined && isMeant()) store.projects.setIcon(id, icon);
      }
      asked.delete(id);
    }));
    // One disk that is slow holds up nobody else; what it says late is told the next time.
    await Promise.race([all, new Promise((resolve) => void setTimeout(resolve, 2_000).unref())]);
    if (isNews && !isOver) news('projects');
    isNews = false;
  }
  const seen = () => void look().catch((error) => console.error('The folders of the projects could not be looked at:', error));
  const timer = setInterval(seen, lookEvery).unref();
  seen();

  return {
    add,
    put,
    known,
    /** The project somebody works in who stands in this folder: the innermost one around it, else the folder itself, which becomes one. */
    async around(asked: string): Promise<Project> {
      const real = await folderAt(asked, grounds);
      const [nearest] = shown().filter((project) => within(project.path, real) !== null).sort((a, b) => b.path.length - a.path.length);
      return nearest ? answerFor(nearest.id) : add(real);
    },
    look,
    /** The one of the chats that belong to none. */
    async loose(): Promise<Project> {
      const folder = path.join(await realpath(home), 'loose');
      await mkdir(folder, { recursive: true, mode: 0o700 });
      if (!lineOf(looseProject)) {
        store.projects.add({ id: looseProject, name: wordsIn(languageIn((name) => store.settings.get('all', name)))('noProject'), path: folder, missing: false });
        news('projects');
      }
      return answerFor(looseProject);
    },
    /** Those of this computer; pages hear of the others with the lists. */
    list: (): Project[] => withChats(shown().filter(({ id }) => id !== looseProject && machineOf(id) === null)),
    /** Back on the list, also while its folder is gone: then nobody could choose that anew. */
    putBack(id: string): Project {
      if (!lineOf(id)) refuse(404, 'not-found', 'There is no such project.');
      store.shown.setOff(id, null);
      news('projects');
      return answerFor(id);
    },
    close(): void {
      isOver = true;
      clearInterval(timer);
    },
    async make(parent: string, name: string): Promise<Project> {
      const folder = path.join(await folderAt(parent, grounds), nameOf(name));
      await mkdir(folder).catch((error) => { throw refusalOf(error, folder); });
      return add(folder);
    },
    /** `chatId`: of the folder this chat works in, which may be one of its own. */
    async state(id: string, chatId: string | null): Promise<ProjectState> {
      const project = known(id);
      const chat = chatId === null ? null : store.chats.get(chatId);
      if (chatId !== null && chat?.projectId !== id) refuse(404, 'not-found', 'There is no such chat in this project.');
      const folder = chat?.folder ?? project.path;
      const nothing = { folder, missing: false, repository: false, branch: null, changed: 0, busy: null };
      const there = await stat(folder).catch(() => null);
      if (!there?.isDirectory()) return { ...nothing, missing: true };
      const place = await lookAt(folder);
      if (!place) return nothing;
      return { ...nothing, repository: true, branch: place.branch, busy: place.busy, changed: (await changes(folder)).length };
    },
    /** Another name, or another sign. */
    dress(id: string, { name, sign }: { name?: string; sign?: string | null }): Project {
      known(id);
      if (typeof sign === 'string' && !isOneEmoji(sign)) refuse(400, 'bad-name', 'The sign of a project is one emoji.');
      store.projects.change(id, { ...(name !== undefined && { name }), ...(sign !== undefined && { sign }) });
      news('projects');
      return answerFor(id);
    },
    order(ids: string[]): void {
      store.projects.order(ids);
      news('projects');
    },
    takeOff(id: string): void {
      const { name } = known(id);
      if (id === looseProject) refuse(409, 'cannot', 'CinderTrack cannot do this yet.');
      const busy = store.shown.busyIn(id);
      if (busy.length > 0) refuse(409, 'busy', `Agents are at work in ${name}. Stop them first: ${busy.join(', ')}`, { chats: busy });
      store.shown.setOff(id, now());
      news('projects');
    },
    async folders(asked: string | null): Promise<Folders> {
      const folder = await folderAt(asked || (await startedIn()) || '~', grounds);
      const data = await realpath(home);
      if (within(data, folder) !== null) refuse(403, 'closed', `${folder} belongs to CinderTrack itself.`);
      const entries = await readdir(folder, { withFileTypes: true }).catch((error) => { throw refusalOf(error, folder); });
      const projects = new Map(shown().map((project) => [project.path, project.id]));
      const inside = entries
        .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && entry.name !== '.git')
        .sort((a, b) => Number(isHidden(a.name)) - Number(isHidden(b.name)) || byName.compare(a.name, b.name));
      const found = await Promise.all(inside.slice(0, mostFolders).map(async ({ name }) => {
        const real = await realpath(path.join(folder, name)).catch(() => null);
        if (!real || !(await stat(real).catch(() => null))?.isDirectory()) return [];
        const isOpen = within(data, real) === null && grounds.has(real) && (await access(real, constants.R_OK | constants.X_OK).then(() => true, () => false));
        const repository = isOpen && (await isThere(path.join(real, '.git')));
        return [{ name, path: path.join(folder, name), hidden: isHidden(name), repository, closed: !isOpen, projectId: projects.get(real) ?? null }];
      }));
      return {
        path: folder,
        parent: path.dirname(folder) === folder || !grounds.has(path.dirname(folder)) ? null : path.dirname(folder),
        home: await realpath(homedir()),
        repository: await isThere(path.join(folder, '.git')),
        projectId: projects.get(folder) ?? null,
        folders: found.flat(),
        more: inside.length > mostFolders,
      };
    },
  };
}

/** One sign as a person counts them, drawn as a picture: no letters, that would look like a name. */
const isOneEmoji = (text: string) => [...new Intl.Segmenter().segment(text)].length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(text);
const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const isHidden = (name: string) => name.startsWith('.');
const isThere = (file: string) => stat(file).then(() => true, () => false);

export function refuse(status: number, code: string, text: string, more?: Record<string, unknown>): never {
  throw new Refusal(status, code, text, more);
}

/** The real place of a folder a person names, in the disk's own spelling. */
export async function folderAt(asked: string, grounds: Grounds): Promise<string> {
  const wanted = asked.replace(/^\s+|[\r\n]+$/g, '').replace(/^~(?=$|[/\\])/, homedir());
  if (!path.isAbsolute(wanted) || wanted.includes('\0')) refuse(400, 'bad-name', `"${asked}" is not a whole path. It begins with "/" or "~".`);
  insist(grounds, wanted);
  try {
    const real = await realpath(wanted);
    if (!(await stat(real)).isDirectory()) refuse(400, 'not-a-folder', `${real} is not a folder.`);
    return real;
  } catch (error) {
    throw refusalOf(error, wanted);
  }
}

/** Where the person typed the command, which is mostly the project they want. Null: at home or outside it, as when nobody typed anything, or in our own sources. */
async function startedIn(): Promise<string | null> {
  try {
    const here = process.cwd();
    return within(await realpath(homedir()), here) && within(root, here) === null ? here : null;
  } catch {
    // It is gone meanwhile.
    return null;
  }
}

/** The name of a folder that is to be made in another. */
export function nameOf(name: string): string {
  const plain = name.trim();
  if (!plain || plain === '.' || plain === '..' || /[/\\\0]/.test(plain)) refuse(400, 'bad-name', `"${name}" cannot be the name of a folder.`);
  return plain;
}
