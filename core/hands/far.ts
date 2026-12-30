import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { farId, machineOf } from '../../protocol/machines.ts';
import { newId } from '../../protocol/ids.ts';
import type { Folders, Project, ProjectState } from '../../protocol/services.ts';
import type { ShellLine } from '../../protocol/shells.ts';
import type { Topic } from '../../protocol/wire.ts';
import type { Run } from '../../shells/socket.ts';
import { farFolders } from '../closed.ts';
import type { Lists } from '../live/ports.ts';
import { Refusal } from '../refusal.ts';
import type { KeptProject } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import { FarFault } from './files.ts';
import type { Hands } from './hands.ts';
import { Away } from './reach.ts';
import type { System } from './system.ts';
import { wordsOf } from './words.ts';

/** A computer of the person that is reached over ssh alone. */
export interface FarComputer {
  name: string;
  hands: Hands;
}
/** A project over there, and all that can be done in it. */
export type FarPlace = ReturnType<Hands['in']> & { machine: string; root: string; system: System };

const names = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const mostFolders = 1000;
/** The setting of a computer that is not on the list any more. */
const takenOff = 'taken-off';

export type Far = ReturnType<typeof createFar>;

/**
 * Projects that lie on another computer where nothing of ours is, while their chats and agents are here. They stand in this store under ids that begin with that computer's, as those
 * of a whole CinderTrack elsewhere do: so one look at an id says that nothing of it lies here.
 */
export function createFar({ store, home, news }: { store: Store; home: string; news(...topics: Topic[]): void }) {
  let computerOf: (machine: string) => FarComputer | null = () => null;
  const kept = (projectId: string): KeptProject | undefined => store.projects.list().find(({ id }) => id === projectId);
  const farOf = (projectId: string): string | null => (machineOf(projectId) === null ? null : (kept(projectId)?.far ?? null));
  const theComputer = (machine: string): FarComputer => computerOf(machine) ?? refuse(404, 'not-found', 'There is no such machine.');

  /** Throws `Away` while that computer is out of reach. */
  function at(projectId: string): FarPlace {
    const root = farOf(projectId);
    if (root === null) return refuse(404, 'not-found', 'There is no such project.');
    const { name, hands } = theComputer(machineOf(projectId)!);
    const system = hands.system();
    if (!system) throw new Away(`${name} is out of reach.`);
    return { ...hands.in(root), machine: name, root, system };
  }

  const answerFor = (project: KeptProject): Project => ({ ...seen(project), chats: 0, lastAt: null, ...store.shown.chatsByProject().get(project.id) });
  /** As pages know it: by its folder over there. */
  const seen = ({ far, ...project }: KeptProject): KeptProject => (far === undefined ? project : { ...project, path: far });

  /** By project, who wants to know when something was done in it from here: nobody can watch a folder over there. */
  const lookers = new Map<string, Set<() => void>>();
  /** By project, what its agents are told before the first message. */
  const words = new Map<string, string>();

  return {
    /** Who tells of the computers. Until then all of them are out of reach. */
    use: (find: typeof computerOf): void => void (computerOf = find),
    at,
    nameOf: (machine: string): string => theComputer(machine).name,
    /** To be called before an agent begins in a project over there. Throws `Away` where it could do nothing. */
    async prepare(projectId: string): Promise<void> {
      words.set(projectId, await wordsOf(at(projectId)));
    },
    wordsFor: (projectId: string): string | null => words.get(projectId) ?? null,
    /** Null for a project of this computer. */
    onChange(projectId: string, tell: () => void): (() => void) | null {
      if (farOf(projectId) === null) return null;
      const its = lookers.get(projectId) ?? lookers.set(projectId, new Set()).get(projectId)!;
      its.add(tell);
      return () => void its.delete(tell);
    },
    changed: (projectId: string): void => lookers.get(projectId)?.forEach((tell) => tell()),
    /** The folder of a project over there; null for one of this computer. */
    folderOf: farOf,
    /** What a page is told: folders as they are called over there, and nothing of a computer that is not on the list, or is reached in another way now. */
    asSeen<T extends Lists>(lists: T): T {
      const isHidden = (id: string) => { const machine = machineOf(id); return machine !== null && computerOf(machine) === null; };
      if (![...lists.projects, ...lists.chats, ...lists.goals, ...lists.surfaces].some(({ id }) => machineOf(id) !== null)) return lists;
      return {
        ...lists,
        projects: lists.projects.filter(({ id }) => !isHidden(id)).map(seen),
        chats: lists.chats.filter(({ id }) => !isHidden(id)).map((chat) => { const far = farOf(chat.projectId); return far === null ? chat : { ...chat, folder: far }; }),
        goals: lists.goals.filter(({ id }) => !isHidden(id)),
        surfaces: lists.surfaces.filter(({ id }) => !isHidden(id)),
      };
    },
    /** A shell of the person in the folder of a project over there, over a connection of its own; null for a project of this computer. */
    async terminalIn(projectId: string, line?: string): Promise<Run | null> {
      const root = farOf(projectId);
      if (root === null) return null;
      return { ...(await theComputer(machineOf(projectId)!).hands.terminal(root, line)), environment: known(process.env) };
    },
    /** As pages know it: a shell like any other, in the folder over there. */
    seenShell: ({ isAgent: _, ...shell }: ShellLine): ShellLine => ({ ...shell, folder: farOf(shell.projectId!)! }),
    /** All that hangs on a computer: ids for a change of the lists. */
    idsOf(machine: string) {
      const its = <T extends { id: string }>(all: T[]) => all.filter(({ id }) => machineOf(id) === machine).map(({ id }) => id);
      return { projects: its(store.projects.list()), chats: its(store.chats.lines()), goals: its(store.goals.list()), surfaces: its(store.surfaces.lines()) };
    },
    /** Taken off the list. Its chats stay here, and it gets them back when it is added again: `place` is what ssh makes of its name. */
    remember: (machine: string, place: string): void => void store.settings.set(machine, takenOff, place),
    idBefore: (place: string): string | null => store.projects.list().map(({ id }) => machineOf(id)).find((machine) => machine !== null && store.settings.get(machine, takenOff) === place) ?? null,
    /** The names of chats there in which an agent is at work. */
    busyOn: (machine: string): string[] => store.projects.list().filter(({ id }) => machineOf(id) === machine).flatMap(({ id }) => store.shown.busyIn(id)),

    /** The folders in one of a computer; none named: the person's home there. */
    async folders(machine: string, asked: string | null): Promise<Folders> {
      const { hands, name } = theComputer(machine);
      const system = hands.system();
      if (!system) throw new Away(`${name} is out of reach.`);
      const { real, entries } = await hands.in('/').files.list(wholePath(asked || '~', system.home));
      const projects = new Map(store.shown.projects(store.projects.list()).filter(({ id }) => machineOf(id) === machine).map(({ id }) => [farOf(id), id]));
      const within = (one: string) => path.posix.join(real, one);
      const folders = entries.filter(({ kind, name }) => kind === 'folder' && name !== '.git').sort((a, b) => Number(isHidden(a.name)) - Number(isHidden(b.name)) || names.compare(a.name, b.name));
      return {
        path: real, parent: real === '/' ? null : path.posix.dirname(real), home: system.home, repository: entries.some(({ name }) => name === '.git'), projectId: projects.get(real) ?? null,
        folders: folders.slice(0, mostFolders).map((one) => ({ name: one.name, path: within(one.name), hidden: isHidden(one.name), repository: one.repository, closed: one.closed, projectId: projects.get(within(one.name)) ?? null })),
        more: folders.length > mostFolders,
      };
    },
    /** This folder becomes a project; one that is one already comes back on the list. */
    async add(machine: string, asked: string): Promise<Project> {
      const { hands, name } = theComputer(machine);
      const system = hands.system();
      if (!system) throw new Away(`${name} is out of reach.`);
      const { real } = await hands.in('/').files.list(wholePath(asked, system.home));
      const before = store.projects.list().find(({ id, far }) => machineOf(id) === machine && far === real);
      const id = before?.id ?? farId(machine, newId());
      store.inOne(() => {
        if (!before) store.projects.add({ id, name: path.posix.basename(real) || real, path: placeFor(home, id), missing: false, far: real });
        store.shown.setOff(id, null);
      });
      news('projects');
      return answerFor(kept(id)!);
    },
    async state(projectId: string): Promise<ProjectState> {
      const { files, git, root } = at(projectId);
      const nothing = { folder: root, missing: false, repository: false, branch: null, changed: 0, busy: null };
      try {
        await files.list('.');
      } catch (error) {
        if (error instanceof FarFault && error.why === 'no-project') return { ...nothing, missing: true };
        throw error;
      }
      const changes = await git.changes();
      return changes ? { ...nothing, repository: true, branch: changes.branch, busy: changes.busy, changed: changes.total } : nothing;
    },
  };
}

/** An empty folder of ours for the agents of a project that lies elsewhere. It is made anew when it is gone. */
export function placeFor(home: string, projectId: string): string {
  const folder = path.join(home, farFolders, projectId);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

const isHidden = (name: string) => name.startsWith('.');
function wholePath(asked: string, home: string): string {
  const wanted = asked.replace(/^\s+|[\r\n]+$/g, '').replace(/^~(?=$|\/)/, home);
  return wanted.startsWith('/') && !wanted.includes('\0') ? wanted : refuse(400, 'bad-name', `"${asked}" is not a whole path. It begins with "/" or "~".`);
}
function refuse(status: number, code: string, text: string): never {
  throw new Refusal(status, code, text);
}

const known = (environment: NodeJS.ProcessEnv): Record<string, string> => Object.fromEntries(Object.entries(environment).filter((one): one is [string, string] => one[1] !== undefined));
