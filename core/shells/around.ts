// What stands beside the shells of a folder: the ports its programs listen on, and the commands its repository keeps.

import { readFileSync, realpathSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { idOf } from '../../adapters/brings.ts';
import type { ZodType } from 'zod';
import { hides, isFreeKey, mostCommands, QuickCommandSchema, QuickPromptSchema } from '../../protocol/agent-files.ts';
import type { Listening, SavedCommand, SavedCommands, SavedPrompt } from '../../protocol/shells.ts';
import type { Brought } from '../../protocol/trust.ts';
import { commandsFile as file, ownCommandsFile } from '../agent-files/places.ts';
import { readSettings, valueAt } from '../agent-files/settings-text.ts';
import { within, type Room } from '../files/places.ts';
import { run, RunError } from '../git/run.ts';

const longestLook = 4_000;

/** Records of `lsof -F`: a process, then what it holds. Each line is a letter and a value. */
function* recordsOf(text: string): Generator<Record<string, string>> {
  let now: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const [kind, value] = [line[0], line.slice(1)];
    if (kind === 'p') now = {};
    if (!kind) continue;
    now[kind] = value;
    if (kind === 'n') yield { ...now };
  }
}

// shortcut: `lsof` is on every Mac and most Linux machines; Windows and a bare Linux get an empty list until somebody runs it there.
async function lsof(folder: string, ...words: string[]): Promise<string> {
  try {
    // 1: some of what was asked for is not there (any more).
    return String((await run('lsof', ['-nP', '-w', '-a', ...words], folder, { time: longestLook, ok: [0, 1] })).out);
  } catch (error) {
    if (error instanceof RunError) return '';
    throw error;
  }
}

/** The folders processes work in, by their number. */
export async function foldersOf(ids: number[], from: string): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  return new Map([...recordsOf(await lsof(from, '-p', ids.join(), '-d', 'cwd', '-Fn'))].map(({ p, n }) => [Number(p), n!]));
}

export type Listener = Listening & { pid: number };
/** What `lsof` knows of the programs of this user that listen, and the folders they work in. */
interface Heard { listening: Record<string, string>[]; folders: Map<number, string> }

export async function whoListens(from: string): Promise<Heard> {
  const user = process.getuid?.();
  if (user === undefined) return { listening: [], folders: new Map() };
  const listening = [...recordsOf(await lsof(from, '-u', String(user), '-iTCP', '-sTCP:LISTEN', '-Fcn'))].filter(({ p }) => Number(p) !== process.pid);
  return { listening, folders: await foldersOf([...new Set(listening.map(({ p }) => Number(p)))], from) };
}

/** Programs of this user that began in the folder and listen; none where nobody can tell. */
export async function listenersIn(folder: Room, heard?: Heard): Promise<Listener[]> {
  const { listening, folders } = heard ?? (await whoListens(folder));
  const found = new Map<number, Listener>();
  for (const { p, c, n } of listening) {
    const where = folders.get(Number(p));
    const [, host, port] = n?.match(/^(.*):(\d+)$/) ?? [];
    if (!where || !port || within(folder, where) === null) continue;
    const everywhere = !/^(?:127\.|localhost$|\[::1\]$)/.test(host!) || (found.get(Number(port))?.everywhere ?? false);
    // On Linux Node gives its first thread this name.
    found.set(Number(port), { port: Number(port), program: c === 'MainThread' ? 'node' : c!, everywhere, pid: Number(p) });
  }
  return [...found.values()].sort((a, b) => a.port - b.port);
}

const largestFile = 64 * 1024;
/** A hundred of the longest there may be. */
const largestOwn = 1024 * 1024;

/** Beside its quick commands a repository may name one that makes a new folder ready, and one that tidies it before it goes. */
export type FolderStep = NonNullable<Brought['step']>;
const folderSteps: FolderStep[] = ['setup', 'cleanup'];

/** Null: this is no list of commands. */
function commandsOf(text: string): SavedCommands | null {
  const settings = readSettings('json', text);
  const entries = valueAt(settings, ['commands']);
  const words = valueAt(settings, ['prompts']);
  if (!Array.isArray(entries) && !(entries === undefined && (Array.isArray(words) || folderSteps.some((step) => valueAt(settings, [step]) !== undefined)))) return null;
  const wrong: string[] = [];
  const read = <T, U>(rows: unknown, shape: ZodType<T>, as: (row: T) => U): U[] => (Array.isArray(rows) ? rows : []).slice(0, mostCommands).flatMap((entry, index) => {
    const its = shape.safeParse(entry);
    if (its.success) return [as(its.data)];
    wrong.push(typeof entry?.name === 'string' && entry.name.trim() && !hides.test(entry.name) ? entry.name.slice(0, 60) : String(index + 1));
    return [];
  });
  const commands = read(entries, QuickCommandSchema, ({ name, command: line, shortcut }): SavedCommand => ({ name, line, ...(shortcut && { shortcut }) }));
  const prompts = read(words, QuickPromptSchema, ({ name, prompt, send, shortcut }): SavedPrompt => ({ name, text: prompt, ...(send && { send }), ...(shortcut && { shortcut }) }));
  return { commands, wrong, ...(prompts.length > 0 && { prompts }) };
}

/** The person's own, then those of the project. The latter come with the repository, so nobody has looked at them yet: `wrong` names what was left out. */
export async function commandsIn(room: Room, home: string, agreed: readonly string[] = []): Promise<SavedCommands> {
  const own = await ownCommands(path.join(home, ownCommandsFile));
  const ofProject = projectCommands(room);
  const prompts = [...(own.prompts ?? []).map((prompt) => ({ ...prompt, own: true as const })), ...(ofProject.prompts ?? [])];
  return { ...(prompts.length > 0 && { prompts }), commands: [...own.commands.map((command) => ({ ...command, own: true as const })), ...ofProject.commands.map((command) => ({ ...command, id: idOfCommand(command), agreed: agreed.includes(idOfCommand(command)) }))], wrong: [...own.wrong, ...ofProject.wrong] };
}

async function ownCommands(place: string): Promise<SavedCommands> {
  try {
    if ((await stat(place)).size > largestOwn) return { commands: [], wrong: [place] };
    return commandsOf(await readFile(place, 'utf8')) ?? { commands: [], wrong: [place] };
  } catch (error) {
    return { commands: [], wrong: (error as { code?: string }).code === 'ENOENT' ? [] : [place] };
  }
}

/** Its keys too: a command must not come to lie on others unseen. */
const idOfCommand = ({ name, line, shortcut }: SavedCommand) => idOf('cindertrack', 'command', name, line, shortcut ?? '');

/** What the project's file of commands holds; undefined: there is none; null: nothing one may read. */
function textIn(folder: string): string | null | undefined {
  const place = path.join(folder, file);
  if (!statSync(place, { throwIfNoEntry: false })) return undefined;
  const real = realpathSync(place);
  const there = statSync(real);
  return within(realpathSync(folder), real) === null || !there.isFile() || there.size > largestFile ? null : readFileSync(real, 'utf8');
}

/** A key that means something already is left away, whatever the form that writes the file thinks of it: it may have been written by hand. */
function projectCommands(folder: string): SavedCommands {
  const nothing: SavedCommands = { commands: [], wrong: [file] };
  try {
    const text = textIn(folder);
    if (text === undefined) return { commands: [], wrong: [] };
    const read = text === null ? null : commandsOf(text);
    const onFreeKey = <T extends { shortcut?: string }>({ shortcut, ...one }: T) => ({ ...one, ...(shortcut && isFreeKey(shortcut) && { shortcut }) });
    return read ? { ...read, commands: read.commands.map(onFreeKey), ...(read.prompts && { prompts: read.prompts.map(onFreeKey) }) } : nothing;
  } catch {
    return nothing;
  }
}

/** The same, as what a folder brings along. */
export const commandsBroughtBy = (folder: string): Brought[] =>
  projectCommands(folder).commands.map((command) => ({ id: idOfCommand(command), kind: 'command', agent: null, name: command.name, runs: command.line, file }));

/** The commands for a new folder that the repository in it brings. */
export function stepsBroughtBy(folder: string): Brought[] {
  try {
    const settings = readSettings('json', textIn(folder) ?? '');
    return folderSteps.flatMap((step) => {
      const line = QuickCommandSchema.shape.command.safeParse(valueAt(settings, [step]));
      return line.success ? [{ id: idOf('cindertrack', step, line.data), kind: 'command' as const, agent: null, name: step, runs: line.data, file, step }] : [];
    });
  } catch {
    // Not JSON: the list of its commands says so.
    return [];
  }
}
