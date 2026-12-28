// `node keeper-of-before.ts <folder> <number> <shells>`: a process that keeps shells as CinderTrack 0.1.1 did, or, with a number, as another version. It
// knows no chats and takes a new shell from whoever asks. It begins with the shells it is given; those of a chat run `cat`.
import type { Socket } from 'node:net';
import { rmSync } from 'node:fs';
import { newId } from '../../../protocol/ids.ts';
import { Shell } from '../../../shells/shell.ts';
import { listenIn, noteIn, Pipe, socketIn } from '../../../shells/socket.ts';

export interface Given { projectId: string | null; name: string; folder: string; chatId?: string }

const [folder, number, given] = process.argv.slice(2) as [string, string, string];
const shells = new Map<string, Shell>();
const cores = new Set<Pipe>();
let connections = 0;

const door = (await listenIn(folder, meet))!;
for (const one of JSON.parse(given) as Given[]) open(one);
console.log('ready');

function open({ projectId, name, folder: where, chatId }: Given) {
  const line = { id: newId(), projectId, name, folder: where, byAgent: false, ...(chatId && { chatId, isAgent: true }), state: 'running' as const, exitCode: null, title: '', cols: 80, rows: 24, createdAt: Date.now() };
  const shell = new Shell(folder, line, () => setImmediate(tell));
  shell.start(undefined, chatId ? { run: { program: '/bin/cat', words: [], environment: {} } } : {});
  shells.set(line.id, shell);
  return shell.shown;
}

function meet(socket: Socket): void {
  connections++;
  const pipe = new Pipe(socket);
  const left = () => {
    connections--;
    cores.delete(pipe);
    goIfDone();
  };
  pipe.gone = left;
  pipe.hear = ({ token, window, after, led }) => {
    if (token !== door.token) return void socket.destroy();
    if (window !== undefined) {
      shells.get(window)!.join(pipe, after ?? null, led ?? false);
      const leaveShell = pipe.gone;
      pipe.gone = () => (leaveShell(), left());
      return;
    }
    pipe.hear = async ({ n, ...wish }) => {
      if (wish.do === 'watch') return cores.add(pipe), tell();
      const value = await carryOut(wish);
      tell();
      pipe.tell({ n, value });
    };
    pipe.tell({ type: 'hello', ...(Number(number) && { generation: Number(number) }) });
  };
}

async function carryOut(wish: any): Promise<unknown> {
  if (wish.do === 'open') return open({ projectId: wish.projectId, name: wish.name ?? 'Shell', folder: wish.folder });
  const shell = shells.get(wish.id)!;
  if (wish.do === 'name') return shell.name(wish.name);
  if (wish.do === 'text') return shell.text(wish.most);
  if (wish.do === 'type') return shell.enter(wish.line), true;
  if (wish.do !== 'close') return;
  await shell.close();
  shells.delete(wish.id);
}

function tell(): void {
  for (const core of cores) core.tell({ type: 'shells', shells: [...shells.values()].map((shell) => shell.shown) });
  goIfDone();
}

function goIfDone(): void {
  if (connections > 0 || [...shells.values()].some((shell) => shell.line.state === 'running')) return;
  for (const file of [noteIn(folder), socketIn(folder)]) rmSync(file, { force: true });
  process.exit(0);
}
