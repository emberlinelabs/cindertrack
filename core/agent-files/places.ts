import { existsSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { abouts } from '../../adapters/index.ts';
import type { Places, Side, Where } from '../../adapters/places.ts';
import type { Server } from '../../adapters/server-forms.ts';
import type { BroughtAgent, Heard, SideName } from '../../protocol/agent-files.ts';
import { Refusal } from '../refusal.ts';

/** The one gate: which files the agents' own are, and where a path really leads. */

export interface World {
  /** The person's home folder. */
  home: string;
  environment: NodeJS.ProcessEnv;
  /** The data folder of CinderTrack. */
  data: string;
  /** Null: there is no such project. */
  projectFolder(id: string): string | null;
  /** The ids of all projects. */
  projects(): string[];
  /** The environment with what was set for this project. */
  environmentOf?(projectId: string): NodeJS.ProcessEnv;
  /** What an agent's own command is started with that works with its sign-in: with the account chosen for this project, or for all. */
  signedIn?(agent: string, projectId: string | null): NodeJS.ProcessEnv;
  /** Hears what a tool server answered. */
  heard?(server: Server, heard: Heard): void;
  /** Of the agents the person has added. */
  ownPlaces?(): Places[];
  /** The agents that the program of this one brings along. */
  agentsOf?(agent: string, projectId: string | null): Promise<BroughtAgent[]>;
}
export interface Part {
  agent: Places;
  side: SideName;
  at: Side;
}
export interface Look {
  world: World;
  projectId: string | null;
  /** Its folder. */
  project: string | null;
  parts: Part[];
}
export type Kind = 'instructions' | 'skill' | 'helper' | 'settings';
/** A file, or a folder with files of one ending; without an ending it holds a folder for each skill. */
interface Known {
  kind: Kind;
  side: SideName;
  agent: string;
  path: string;
  isFolder: boolean;
  ending?: string;
}
export interface Spot {
  kind: Kind;
  side: SideName;
  /** Those that read this place. */
  agents: string[];
  path: string;
  /** Where it leads, also when nothing is there yet. */
  real: string;
  isLink: boolean;
}

export const commandsFile = '.cindertrack/commands.json';
/** In our own data folder. */
export const ownCommandsFile = 'commands.json';

export function lookAt(world: World, projectId: string | null): Look {
  const folder = projectId === null ? null : world.projectFolder(projectId);
  if (projectId !== null && (!folder || !existsSync(folder))) throw new Refusal(404, 'not-found', 'There is no such project, or its folder is gone.');
  // A project in the home folder itself would show the person's own files as those of a project.
  const project = folder && realpathSync(folder) !== realOf(world.home) ? path.resolve(folder) : null;
  const where: Where = { home: world.home, environment: world.environment, project };
  const places = [...abouts().flatMap((about) => about.places ?? []), ...(world.ownPlaces?.() ?? [])];
  const parts = places.flatMap((agent): Part[] => [
    { agent, side: 'person', at: agent.person(where) },
    ...(project ? [{ agent, side: 'project' as const, at: agent.project(project, where) }] : []),
  ]);
  return { world, projectId, project, parts };
}

export function partOf(look: Look, agent: string, side: SideName): Part {
  const part = look.parts.find((one) => one.agent.id === agent && one.side === side);
  if (!part) throw new Refusal(404, 'not-found', side === 'project' && !look.project ? 'Choose a project first.' : 'There is no such agent.');
  return part;
}

/** Where the quick commands of a project stand, or without one those of the person. */
export const commandsOf = ({ project, world }: Pick<Look, 'project' | 'world'>): string => (project ? path.join(project, commandsFile) : path.join(world.data, ownCommandsFile));

function knownOf({ parts, project, world }: Look): Known[] {
  const known = parts.flatMap(({ agent, side, at }): Known[] => {
    const file = (kind: Kind, one: string): Known => ({ kind, side, agent: agent.id, path: one, isFolder: false });
    const folder = (kind: Kind, one: string, ending?: string): Known => ({ ...file(kind, one), isFolder: true, ending });
    const switches = [at.skillSwitches, at.helpers?.switches].flatMap((one) => (one ? [one.write, ...one.read] : []));
    const settings = [...at.servers, ...at.servers.flatMap(({ offList }) => offList ?? []), ...switches, ...(at.plugins?.kind === 'settings' ? [at.plugins] : []), ...(at.hooks ? [...at.hooks.files, ...at.hooks.allOff] : []), ...(at.habits ? [at.habits.file] : []), ...(at.rules ?? [])];
    return [
      ...at.instructions.flat().map((one) => file('instructions', one)),
      ...(at.notes ?? []).map((one) => folder('instructions', one.folder, one.ending)),
      ...at.skills.map((one) => folder('skill', one)),
      ...(at.helpers ? [folder('helper', at.helpers.folder, `.${at.helpers.format}`)] : []),
      // A project's part may point to the person's own settings.
      ...settings.map((one): Known => ({ ...file('settings', one.file), side: project && isInside(one.file, project) ? 'project' : 'person' })),
    ];
  });
  return [...known, { kind: 'settings', side: project ? 'project' : 'person', agent: '', path: commandsOf({ project, world }), isFolder: false }];
}

export const isInside = (one: string, folder: string) => one === folder || one.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

/** Where a path really is, links followed, also when its last parts are not there yet. */
export function realOf(one: string): string {
  if (existsSync(one)) return realpathSync(one);
  const parent = path.dirname(one);
  return parent === one ? one : path.join(realOf(parent), path.basename(one));
}

function isIn(known: Known, given: string): boolean {
  if (!known.isFolder) return known.path === given;
  const parts = path.relative(known.path, given).split(path.sep);
  if (parts[0] === '' || parts[0] === '..' || path.isAbsolute(parts[0]!) || parts[0]!.startsWith('.')) return false;
  return known.ending === undefined || (parts.length === 1 && given.endsWith(known.ending) && !parts[0]!.startsWith('.'));
}

/** Refuses every path that is not one of the agents' own, or that a link leads away from them. */
export function spotOf(look: Look, given: string, kinds: readonly Kind[]): Spot {
  const all = knownOf(look);
  const own = given === path.resolve(given) && !given.includes('\0') ? all.filter((one) => kinds.includes(one.kind) && isIn(one, given)) : [];
  const [first] = own;
  if (!first) throw new Refusal(403, 'outside', 'This is none of the files that belong to an agent.');
  const isLink = lstatSync(given, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  const real = realOf(given);
  const spot: Spot = { kind: first.kind, side: first.side, agents: [...new Set(own.map((one) => one.agent))], path: given, real, isLink };
  if (isLink && !existsSync(given)) return refuse('This is a link that leads nowhere.');
  if (first.side === 'project') {
    const folder = realOf(look.project!);
    if (!isInside(real, folder) || path.relative(folder, real).split(path.sep).includes('.git')) refuse('This is a link that leads out of the project.');
    // The person may have put a file or a whole folder of the table elsewhere. What lies in such a folder may have come from anybody.
  } else if (first.isFolder && !isAmong(all, real)) refuse('This is a link that leads away from the files of the agents.');
  return spot;
}

const isAmong = (all: Known[], real: string) =>
  all.some((one) => one.side === 'person' && (one.isFolder ? isInside(real, realOf(one.path)) : real === realOf(one.path)));

/** Whether a real path belongs to what one looks at. */
export const covers = (look: Look, real: string): boolean => {
  const known = knownOf(look);
  const isOfProject = look.project !== null && isInside(real, realOf(look.project)) && known.some((one) => one.side === 'project' && isInside(real, realOf(one.path)));
  return isOfProject || isAmong(known, real);
};
/** The project a real path belongs to, which does not have to be the one that is looked at; undefined: it belongs to none of all this. */
export function projectOf(look: Look, real: string): string | null | undefined {
  if (covers(look, real)) return look.projectId;
  if (look.projectId !== null) return undefined;
  return look.world.projects().find((id) => {
    const folder = look.world.projectFolder(id);
    return folder !== null && existsSync(folder) && isInside(real, realOf(folder)) && covers(lookAt(look.world, id), real);
  });
}
/** Whether a real path is one of the settings: those may hold secrets. The quick commands are none, they go into Git. */
export const isSettings = (look: Look, real: string): boolean => knownOf(look).some((one) => one.kind === 'settings' && one.agent !== '' && realOf(one.path) === real);

function refuse(text: string): never {
  throw new Refusal(403, 'outside', text);
}

/** The entry itself, not what it leads to: for taking away a link. Its folder has to be in place all the same. */
export function entryOf(look: Look, given: string, kinds: readonly Kind[]): Spot {
  const isLink = lstatSync(given, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  if (!isLink) return spotOf(look, given, kinds);
  const beside = path.join(path.dirname(given), `beside-${path.basename(given)}`);
  const spot = spotOf(look, beside, kinds);
  return { ...spot, path: given, real: path.join(path.dirname(spot.real), path.basename(given)), isLink };
}
