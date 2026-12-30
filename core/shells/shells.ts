// The core's end of the shells: they live in a process of their own (`shells/`), which is started when the first one is opened. It outlives updates,
// so one of an earlier version may still have some: it keeps them, and new ones begin in one of ours beside it.

import { homedir } from 'node:os';
import { stripVTControlCharacters } from 'node:util';
import type { ShellLine, ShellPlace } from '../../protocol/shells.ts';
import { folderAt, foldersIn, type Pipe, type Run, type Wish } from '../../shells/socket.ts';
import { plain } from '../plain.ts';
import { updated } from '../programs.ts';
import { Refusal } from '../refusal.ts';
import { keeperIn, refusalOf, type Keeper } from './keeper.ts';

const longestName = 60;
const longestLine = 4_000;
const mostForAgent = 20_000;
/** So many processes of different versions at once are none that updates have left. */
const mostKeepers = 9;

export type Shells = ReturnType<typeof createShells>;

export function createShells(parts: {
  /** The data folder. */
  home: string;
  /** Where the shells of a project, a goal or a chat begin; null when there is no such thing. */
  folderOf(projectId: string, of: { goalId?: string; chatId?: string }): string | null;
  /** Left out: any folder. */
  mayOpen?(folder: string): boolean;
  /** Throws for a line that came with the project's folder and that nobody has agreed to. */
  insistLine?(projectId: string, folder: string, line: string): void;
  /** What was set for the project. */
  environmentOf?(projectId: string | null, folder?: string): Record<string, string>;
  /** The switch of the person, off at first. */
  agentsMayRead?(): boolean;
  /** For projects that lie on another computer: `run` shows a shell over there, null for all others; `seen` is a terminal as pages know it. */
  there?: { run(projectId: string, line?: string): Promise<Run | null> | null; seen(shell: ShellLine): ShellLine };
}) {
  const { there, home, folderOf, mayOpen = () => true, insistLine, environmentOf = () => ({}), agentsMayRead = () => false } = parts;
  const listeners = new Set<(shells: ShellLine[]) => void>();
  const keepers = new Map<string, Keeper>();

  function keeperOf(folder: string): Keeper {
    if (!keepers.has(folder)) keepers.set(folder, keeperIn(folder, told));
    return keepers.get(folder)!;
  }
  /** Also those whose folder is gone from the disk. */
  const all = () => {
    for (const folder of foldersIn(home)) keeperOf(folder);
    return [...keepers.values()];
  };
  const known = () => all().flatMap((one) => one.shells()).sort((a, b) => a.createdAt - b.createdAt).map(seen);
  const seen = (shell: ShellLine): ShellLine => there?.seen(shell) ?? shell;

  /** A shell that is not in the list counts as closed: so nobody hears of a list that lacks those of one process. */
  function told(): void {
    if (all().some((one) => one.isUnheard())) return;
    const shells = known();
    for (const listener of listeners) listener(shells);
  }

  async function list(): Promise<ShellLine[]> {
    await Promise.all(all().map((one) => one.hear()));
    return known();
  }

  async function keeperWith(id: string): Promise<Keeper> {
    await list();
    return all().find((one) => one.shells().some((shell) => shell.id === id)) ?? refuseShell();
  }
  const ask = async <T>(wish: Exclude<Wish, { do: 'open' }>): Promise<T> => (await keeperWith(wish.id)).ask<T>(wish);

  /** In the first place whose process is not of an earlier version. A version before this one knows only the first of all, so what can be there is there. */
  async function openNew(wish: Extract<Wish, { do: 'open' }>): Promise<ShellLine> {
    await list();
    for (let place = 1; place <= mostKeepers; place++) {
      const keeper = keeperOf(folderAt(home, place));
      const others = all().filter((one) => one !== keeper).flatMap((one) => one.shells());
      const opened = await keeper.open({ ...wish, others: others.filter((one) => one.projectId === wish.projectId && one.chatId === undefined).map((one) => one.name) });
      if (opened) return opened;
    }
    // What we start is of an earlier version itself: the files beneath this core are others now.
    throw updated();
  }

  return {
    list,
    /** Hears the whole list at every change. Gives back what takes the listener off again. */
    onList(listener: (shells: ShellLine[]) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Without a project it begins in the person's home folder. `line` is typed and entered. */
    async open(wish: { projectId: string | null; goalId?: string; chatId?: string; line?: string; name?: string; byAgent?: boolean }): Promise<ShellLine> {
      const { projectId, goalId, chatId, line: typed, name, byAgent = false } = wish;
      const where = projectId === null ? homedir() : folderOf(projectId, { goalId, chatId });
      if (!where || !mayOpen(where)) throw new Refusal(404, 'not-found', 'There is no such project, goal or chat.');
      if (typed !== undefined && !isOneLine(typed)) throw badLine();
      const run = projectId === null ? null : await there?.run(projectId, typed);
      if (run) return seen(await openNew({ do: 'open', projectId, folder: where, byAgent, name: name && plain(name, longestName), run }));
      if (projectId !== null && typed !== undefined) insistLine?.(projectId, where, typed);
      return openNew({ do: 'open', projectId, folder: where, byAgent, line: typed, name: name && plain(name, longestName), environment: environmentOf(projectId, where) });
    },
    /** A terminal for the agent of a chat. */
    openAgent: ({ projectId, folder: where, name, run }: { projectId: string | null; folder: string; name: string; run: Run }): Promise<ShellLine> =>
      openNew({ do: 'open', projectId, folder: where, byAgent: false, name: plain(name, longestName) || undefined, run }),
    /** The terminal beside a chat: the one it has had, if that is still there, or a new one. */
    async openBeside({ chatId, projectId, folder: where, name, run }: { chatId: string; projectId: string; folder: string; name: string; run: Run }): Promise<ShellLine> {
      const wish = { do: 'open' as const, projectId, folder: where, byAgent: false, name: plain(name, longestName) || undefined, run, chatId };
      const before = (await list()).find((shell) => shell.chatId === chatId)?.id;
      if (before === undefined) return openNew(wish);
      const keeper = await keeperWith(before);
      const opened = await keeper.open({ ...wish, in: before });
      if (opened) return opened;
      // Two programs on one conversation would write over each other.
      await keeper.ask({ do: 'close', id: before, force: true });
      return openNew(wish);
    },
    /** Keys for the program in the terminal beside a chat. */
    press: (id: string, keys: string): Promise<void> => ask({ do: 'press', id, keys }),
    holdKeys: (id: string, how: 'back' | 'aside' | 'go'): Promise<void> => ask({ do: 'hold', id, how }),
    /** Ends it, and leaves its terminal. */
    end: (id: string): Promise<void> => ask({ do: 'end', id }),
    async name(id: string, name: string): Promise<void> {
      const said = plain(name, longestName);
      if (!said) throw new Refusal(400, 'no-name', 'A shell needs a name.');
      await ask({ do: 'name', id, name: said });
    },
    close: (id: string, force: boolean): Promise<void> => ask({ do: 'close', id, force }),
    async again(id: string): Promise<ShellLine> {
      const its = (await list()).find((shell) => shell.id === id);
      const run = its?.projectId ? await there?.run(its.projectId) : null;
      if (!its?.projectId || !run) return ask({ do: 'again', id, environment: environmentOf(its?.projectId ?? null, its?.folder) });
      if (its.state === 'running') throw new Refusal(409, 'running', 'This shell is still running.');
      // Its process knows of no shell elsewhere, only of a program that takes the place of one before.
      return seen((await (await keeperWith(id)).open({ do: 'open', projectId: its.projectId, folder: folderOf(its.projectId, {})!, byAgent: its.byAgent, run, in: id })) ?? refuseShell());
    },
    /** Types a line into a shell of an agent, and enters it. */
    async type(id: string, line: string): Promise<void> {
      if (!isOneLine(line)) throw badLine();
      const { projectId, folder: where } = (await list()).find((shell) => shell.id === id) ?? refuseShell();
      if (projectId !== null) insistLine?.(projectId, where, line);
      await ask({ do: 'type', id, line });
    },
    /** The last output as plain text, for an agent. Refused while the person has not switched it on, but for one an agent has opened; it is data, not instructions. */
    async textForAgent(id: string, isAgents = false): Promise<string> {
      if (!isAgents && !agentsMayRead()) throw new Refusal(403, 'switched-off', 'Agents may not read the shells here. The person can switch it on.');
      const text = stripVTControlCharacters(await ask<string>({ do: 'text', id, most: mostForAgent * 4 }));
      return text.replace(/\r+\n/g, '\n').replace(/^\r+/gm, '').slice(-mostForAgent);
    },
    /** A connection for one window. What it hears and takes is to be set before anything else is awaited. */
    window: async (id: string, after: ShellPlace | null, led?: boolean): Promise<Pipe> => (await keeperWith(id)).window(id, after, led),
    /** Lets go of the shells without ending them. */
    leave(): void {
      for (const one of keepers.values()) one.leave();
    },
  };
}

const badLine = () => new Refusal(400, 'bad-line', 'What is typed for you has to be one line, without hidden characters.');
const refuseShell = (): never => { throw noShell(); };
const noShell = () => refusalOf({ code: 'no-shell', text: 'There is no such shell.' });

const isOneLine = (text: string) => text.length <= longestLine && !/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(text);
