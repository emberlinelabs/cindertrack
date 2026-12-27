import { globSync, readFileSync, realpathSync } from 'node:fs';
import { availableParallelism, loadavg } from 'node:os';
import path from 'node:path';
import type { Running } from '../protocol/more-settings.ts';
import type { StartFile } from '../runner/socket.ts';
import type { Core } from './core.ts';
import type { Room } from './files/places.ts';
import { run } from './git/run.ts';
import type { Route } from './http.ts';
import { Refusal } from './refusal.ts';
import { listenersIn, whoListens } from './shells/around.ts';
import type { Shells } from './shells/shells.ts';
import { endable, isTooWide, ofProject } from './shells/stop.ts';

interface Process { parent: number; bytes: number; began: number; words: string }

/** Empty where there is no `ps`. */
async function processes(): Promise<Map<number, Process>> {
  const { out } = await run('ps', ['-Aww', '-o', 'pid=,ppid=,rss=,lstart=,args='], '/', { env: { ...process.env, LC_ALL: 'C' } }).catch(() => ({ out: '' }));
  return new Map(String(out).split('\n').flatMap((line): [number, Process][] => {
    const [, pid, parent, size, began, words] = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.*)$/.exec(line) ?? [];
    return pid ? [[Number(pid), { parent: Number(parent), bytes: Number(size) * 1024, began: Date.parse(began!), words: words! }]] : [];
  }));
}

/** What a process takes with everything below it. Pages that several share are counted for each of them. */
function weigh(all: Map<number, Process>, pid: number): Pick<Running['core'], 'bytes' | 'since'> {
  const its = all.get(pid);
  if (!its) return { bytes: null, since: null };
  const below = [pid];
  for (const one of below) for (const [child, { parent }] of all) if (parent === one) below.push(child);
  return { bytes: below.reduce((sum, one) => sum + all.get(one)!.bytes, 0), since: its.began || null };
}

function read<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** What of ours runs on this computer now, how much memory it takes, and the way to end just one of it. */
export function runningOn({ core, shells, home, logEnd }: { core: Core; shells: Pick<Shells, 'list'>; home: string; logEnd(): string }): { routes: Route[] } {
  const { store } = core;

  /** The agents of chats: each with its runner, which began it. */
  function agentsIn(all: Map<number, Process>): Running['chats'] {
    return globSync('*/state.json', { cwd: path.join(home, 'run') }).flatMap((file) => {
      const folder = path.join(home, 'run', path.dirname(file));
      const [state, start] = [read<{ pid: number }>(path.join(folder, 'state.json')), read<StartFile>(path.join(folder, 'start.json'))];
      const chat = start && store.chats.get(start.input.chatId);
      // The number may be somebody else's by now.
      if (!state || !chat || !all.get(state.pid)?.words.includes(path.basename(folder))) return [];
      return [{ id: chat.id, title: chat.title, adapter: start.input.adapter, isBusy: chat.state === 'working' || chat.state === 'asking' || chat.background.length > 0, ...weigh(all, state.pid) }];
    });
  }

  /** What listens in a project, or in the folder a chat has for itself. */
  async function serversIn(all: Map<number, Process>): Promise<Running['servers']> {
    const projects = store.projects.list().filter(({ missing }) => !missing);
    const own = store.chats.lines().filter((chat) => chat.archivedAt === null && !projects.some((project) => project.path === chat.folder));
    const places = new Map([...own.map((chat) => ({ projectId: chat.projectId, chatId: chat.id, folder: chat.folder })), ...projects.map((project) => ({ projectId: project.id, chatId: null, folder: project.path }))].map((place) => [place.folder, place]));
    const heard = await whoListens('/');
    const found = new Map<number, Running['servers'][number]>();
    for (const { folder, projectId, chatId } of places.values()) {
      let room: Room;
      try {
        room = realpathSync(folder) as Room;
      } catch {
        continue;
      }
      if (isTooWide(room)) continue;
      const here = (await listenersIn(room, heard)).filter(({ port }) => !found.has(port));
      if (here.length === 0) continue;
      const its = await ofProject(home, new Map(here.map(({ pid }) => [pid, room])));
      const may = await endable(room, home, [...its]);
      for (const { pid, port, program } of here) if (its.has(pid)) found.set(port, { port, program, projectId, chatId, pid: may.has(pid) ? pid : null, ...weigh(all, pid) });
    }
    return [...found.values()].sort((a, b) => a.port - b.port);
  }

  return {
    routes: [
      {
        method: 'GET',
        path: '/api/running',
        for: 'device',
        async run() {
          const all = await processes();
          const list = await shells.list();
          return {
            body: {
              ...(process.platform !== 'win32' && { computer: { load: loadavg()[0]!, cores: availableParallelism() } }),
              core: { bytes: process.memoryUsage.rss(), since: Date.now() - Math.round(process.uptime() * 1000) },
              chats: agentsIn(all),
              shells: list.filter(({ state }) => state === 'running').map(({ id, name, program, pid }) => ({ id, name, program, ...weigh(all, pid ?? -1) })),
              servers: await serversIn(all),
              log: logEnd(),
            } satisfies Running,
          };
        },
      },
      {
        method: 'POST',
        path: '/api/running/:id/stop',
        for: 'device',
        async run({ params }) {
          if (!store.chats.get(params.id!)) throw new Refusal(404, 'not-found', 'There is no such chat.');
          await core.endAgent(params.id!);
          return {};
        },
      },
    ],
  };
}
