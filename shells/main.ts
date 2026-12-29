// `node shells/main.ts <folder>`: owns all shells of this data folder. The core starts it, but it is no child of the core's in any way that
// matters: it lives through the core's restarts and updates, and goes by itself when no shell is left and nobody is connected.

import { readdirSync, rmSync, statSync } from 'node:fs';
import type { Socket } from 'node:net';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { newId } from '../protocol/ids.ts';
import type { ShellPlace } from '../protocol/shells.ts';
import { readShell, Shell } from './shell.ts';
import { generation, listenIn, noteIn, Pipe, socketIn, type Fault, type Lines, type Reply, type Wish } from './socket.ts';

const mostInProject = 8;
const aloneAtFirst = 10_000;

class Refused extends Error implements Fault {
  code: string;
  text: string;
  constructor(code: string, text: string) {
    super(text);
    this.code = code;
    this.text = text;
  }
}

const folder = path.resolve(process.argv[2]!);
const shells = new Map<string, Shell>();
const cores = new Set<Pipe>();
let connections = 0;
let isTelling = false;

// The window the core was started in may close.
process.on('SIGHUP', () => {});
// A mistake in one shell must not end the others.
process.on('uncaughtException', (error) => console.error(error));

let door: Awaited<ReturnType<typeof listenIn>> = null;
door = await listenIn(folder, meet);
if (!door) process.exit(0);

for (const file of readdirSync(folder)) {
  if (!file.endsWith('.shell')) continue;
  try {
    const shell = readShell(folder, path.basename(file, '.shell'), changed);
    shells.set(shell.line.id, shell);
  } catch (error) {
    console.error(`${file} cannot be read:`, error);
  }
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, go);
// A core that started this process and died in the same moment never comes.
setTimeout(goIfDone, aloneAtFirst);

function meet(socket: Socket): void {
  const pipe = new Pipe(socket);
  pipe.hear = (first: { token?: unknown; window?: string; after?: ShellPlace | null; led?: boolean }) => {
    if (!door || !isToken(first.token)) return void socket.destroy();
    // Only now: another process that begins just now knocks to see whether one is here, and its hanging up must not end this one.
    connections++;
    pipe.gone = left;
    if (first.window === undefined) return welcome(pipe);
    const shell = shells.get(first.window);
    if (!shell) {
      pipe.tell({ type: 'bye', error: noShell() });
      return pipe.end();
    }
    shell.join(pipe, first.after ?? null, first.led ?? false);
    const leaveShell = pipe.gone;
    pipe.gone = () => {
      leaveShell();
      left();
    };
  };
}

function isToken(given: unknown): boolean {
  const [own, other] = [Buffer.from(door!.token), Buffer.from(String(given))];
  return own.length === other.length && timingSafeEqual(own, other);
}

function left(): void {
  connections--;
  goIfDone();
}

/** The core itself: it hears the list, now and at every change, and may ask for things. */
function welcome(pipe: Pipe): void {
  pipe.gone = () => {
    cores.delete(pipe);
    left();
  };
  pipe.hear = async ({ n, ...wish }: (Wish | { do: 'watch' }) & { n: number }) => {
    if (wish.do === 'watch') {
      cores.add(pipe);
      return pipe.tell(lines());
    }
    let reply: Reply;
    try {
      reply = { n, value: await carryOut(wish) };
    } catch (error) {
      if (!(error instanceof Refused)) console.error(`"${wish.do}" failed:`, error);
      const { code, text } = error instanceof Refused ? error : { code: 'failed', text: `The shell could not be started: ${(error as Error).message}` };
      reply = { n, error: { code, text } };
    }
    // The core has to know of a new shell when it hears that it is there: it hangs up when it knows of none.
    if (isTelling) tellChanged();
    pipe.tell(reply);
  };
  pipe.tell({ type: 'hello', generation });
}

async function carryOut(wish: Wish): Promise<unknown> {
  if (wish.do === 'open') return open(wish);
  const shell = shells.get(wish.id);
  if (!shell) throw noShell();
  switch (wish.do) {
    case 'name':
      return shell.name(wish.name);
    case 'text':
      return shell.text(wish.most);
    case 'type': {
      const program = shell.program();
      if (shell.line.state !== 'running') throw new Refused('ended', 'This shell has ended.');
      if (program || shell.line.isAgent) throw new Refused('busy', `${program ?? shell.line.name} is still running in this shell.`);
      shell.enter(wish.line);
      return true;
    }
    case 'again':
      if (shell.line.state === 'running') throw new Refused('running', 'This shell is still running.');
      if (shell.line.isAgent) throw new Refused('of-a-chat', 'An agent ran in it. It goes on with a message in its chat.');
      isThere(shell.line.folder);
      shell.start(undefined, { environment: wish.environment });
      return shell.shown;
    case 'press':
      insistOnChat(shell);
      if (shell.line.state !== 'running') throw new Refused('ended', 'This shell has ended.');
      shell.press(wish.keys);
      return true;
    case 'hold':
      insistOnChat(shell);
      shell.holdKeys(wish.how);
      return true;
    case 'end':
      insistOnChat(shell);
      await shell.end();
      return true;
    case 'close': {
      const program = shell.program();
      if (program && !wish.force) throw new Refused('busy', `${program} is still running in this shell.`);
      await shell.close();
      shells.delete(wish.id);
      return changed();
    }
  }
}

/** All others belong to the person: nobody else types into them. */
function insistOnChat({ line }: Shell): void {
  if (line.chatId === undefined) throw noShell();
}

async function open({ projectId, folder: where, byAgent, name, line, run, environment, chatId, in: before, others: elsewhere = [] }: Extract<Wish, { do: 'open' }>) {
  const had = before === undefined ? undefined : shells.get(before);
  if (had && had.line.chatId === chatId && run) {
    isThere(where);
    await had.end();
    Object.assign(had.line, { folder: where, ...(name && { name }) });
    had.start(undefined, { run });
    return had.shown;
  }
  // Those of a chat go with it, and take no room from the person's own.
  const others = [...elsewhere, ...[...shells.values()].map((shell) => shell.line).filter((other) => other.projectId === projectId && other.chatId === undefined).map((other) => other.name)];
  if (chatId === undefined && others.length >= mostInProject) throw new Refused('too-many', `This project has ${mostInProject} shells already. Close one first.`);
  isThere(where);
  const names = new Set(others);
  const free = Array.from({ length: mostInProject }, (_, index) => (index === 0 ? 'Shell' : `Shell ${index + 1}`)).find((one) => !names.has(one))!;
  const id = newId();
  const shell = new Shell(
    folder,
    { id, projectId, name: name ?? free, folder: where, byAgent, ...(run && { isAgent: true }), ...(chatId !== undefined && { chatId }), state: 'running', exitCode: null, title: '', cols: 80, rows: 24, createdAt: Date.now() },
    changed,
  );
  try {
    shell.start(line, { run, environment });
  } catch (error) {
    void shell.close();
    throw error;
  }
  shells.set(id, shell);
  changed();
  return shell.shown;
}

function isThere(where: string): void {
  if (!statSync(where, { throwIfNoEntry: false })?.isDirectory()) throw new Refused('no-folder', `The folder ${where} is not there any more.`);
}

function lines(): Lines {
  return { type: 'shells', shells: [...shells.values()].map((shell) => shell.shown).sort((a, b) => a.createdAt - b.createdAt) };
}

/** Several changes of one moment are told once. */
function changed(): void {
  if (isTelling) return;
  isTelling = true;
  setImmediate(() => isTelling && tellChanged());
}

function tellChanged(): void {
  isTelling = false;
  for (const core of cores) core.tell(lines());
  goIfDone();
}

/**
 * The core hangs up when it hears of an empty list and wants nothing: so nobody can be asking for a shell at this moment. Shells that have
 * ended are on disk, and the next process shows them again: without a core nobody has to stay for them.
 */
function goIfDone(): void {
  if (connections === 0 && ![...shells.values()].some((shell) => shell.line.state === 'running')) go();
}

function go(): void {
  for (const shell of shells.values()) shell.flush();
  for (const file of [noteIn(folder), socketIn(folder)]) rmSync(file, { force: true });
  process.exit(0);
}

function noShell(): Refused {
  return new Refused('no-shell', 'There is no such shell.');
}
