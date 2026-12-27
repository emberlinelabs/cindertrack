// The development servers a project names in `.claude/launch.json`, in the form Claude Code publishes. Each runs in a terminal like any other: its
// log, its end and its life beyond a restart are those of the terminal. Here stands only which terminal is which server, and at which port it is.

import { readFileSync, realpathSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';
import { z } from 'zod';

import { idOf } from '../../adapters/brings.ts';
import { hides } from '../../protocol/agent-files.ts';
import { DevServerWishSchema, type DevServer, type DevServers, type ShellLine } from '../../protocol/shells.ts';
import type { Brought } from '../../protocol/trust.ts';
import { realOf } from '../agent-files/places.ts';
import { readSettings, valueAt } from '../agent-files/settings-text.ts';
import { within } from '../files/places.ts';
import { inTurn } from '../goals/check-run.ts';
import { check, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { Store } from '../store/open.ts';
import type { Shells } from './shells.ts';

export const launchFile = '.claude/launch.json';
const largestFile = 64 * 1024;
const mostServers = 20;
/** A shell reads its start files before it runs what was typed: so long one without a program is only on its way. */
const beginsWithin = 6_000;
const answersWithin = 500;

const word = z.string().max(2000).refine((text) => !hides.test(text));
const LaunchSchema = z.object({
  name: word.trim().min(1).max(60),
  runtimeExecutable: word.trim().min(1).optional(),
  runtimeArgs: z.array(word).max(100).default([]),
  program: word.trim().min(1).optional(),
  args: z.array(word).max(100).default([]),
  port: z.number().int().min(1).max(65_535).default(3000),
  cwd: word.optional(),
  env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), word).default({}),
  autoPort: z.boolean().optional(),
}).refine(({ runtimeExecutable, program }) => runtimeExecutable !== undefined || program !== undefined);
type Launch = z.infer<typeof LaunchSchema>;

const quoted = (text: string) => (/^(?:-[\w@%+=:,./-]*|[\w@%+:,./-]+)$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`);

/** The port in the words it was written in: `--port 3000`, `--port=3000`, `-p 3000`. */
const moved = (words: string[], port: number) => words.map((one, at) => (/^(?:--port|-p)$/.test(words[at - 1] ?? '') && /^\d+$/.test(one) ? String(port) : one.replace(/^(--port=|-p=?)\d+$/, `$1${port}`)));

/** As it is typed into the terminal. Everything that decides what runs is seen in it. */
function lineOf({ runtimeExecutable, runtimeArgs, program, args, cwd, env }: Launch, port: number): string {
  const words = runtimeExecutable !== undefined ? [runtimeExecutable, ...moved(runtimeArgs, port), ...(program === undefined ? [] : [program, ...moved(args, port)])] : ['node', program!, ...moved(args, port)];
  const folder = cwd?.replace(/^\$\{workspaceFolder\}\/?/, '');
  const set = Object.entries({ ...env, PORT: String(port) }).map(([name, value]) => `${name}=${quoted(value)}`);
  return `${folder && folder !== '.' ? `cd ${quoted(folder)} && ` : ''}${[...set, ...words.map(quoted)].join(' ')}`;
}

const idOfLaunch = (launch: Launch) => idOf('cindertrack', 'server', launch.name, lineOf(launch, launch.port), launch.autoPort === true);

/** `wrong`: the names or numbers of those that are not used, or the file itself. */
export function launchesIn(folder: string): { launches: Launch[]; wrong: string[]; looks: boolean } {
  const nothing = { launches: [], wrong: [launchFile], looks: true };
  try {
    const place = path.join(folder, launchFile);
    if (!statSync(place, { throwIfNoEntry: false })) return { ...nothing, wrong: [] };
    const root = realpathSync(folder);
    const real = realpathSync(place);
    const there = statSync(real);
    if (within(root, real) === null || !there.isFile() || there.size > largestFile) return nothing;
    const settings = readSettings('json', readFileSync(real, 'utf8'));
    const entries = valueAt(settings, ['configurations']);
    if (!Array.isArray(entries)) return nothing;
    const launches: Launch[] = [];
    const wrong: string[] = [];
    for (const [index, entry] of entries.slice(0, mostServers).entries()) {
      const { data } = LaunchSchema.safeParse(entry);
      const where = data && path.resolve(root, (data.cwd ?? '.').replace(/^\$\{workspaceFolder\}/, root));
      if (data && within(root, realOf(where!)) !== null && !launches.some(({ name }) => name === data.name)) launches.push(data);
      else wrong.push(data?.name ?? String(index + 1));
    }
    return { launches, wrong, looks: valueAt(settings, ['autoVerify']) !== false };
  } catch {
    return nothing;
  }
}

/** The same, as what a folder brings along: nothing of it runs before the person agreed to exactly it. */
export const serversBroughtBy = (folder: string): Brought[] =>
  launchesIn(folder).launches.map((launch) => ({ id: idOfLaunch(launch), kind: 'command', agent: null, name: launch.name, runs: lineOf(launch, launch.port), file: launchFile }));

/** Somebody answers there, whoever it is. */
async function answers(port: number): Promise<boolean> {
  const at = (host: string) => new Promise<boolean>((done) => {
    const socket = connect({ host, port, timeout: answersWithin });
    const over = (is: boolean) => () => { socket.destroy(); done(is); };
    socket.once('connect', over(true)).once('error', over(false)).once('timeout', over(false));
  });
  return (await Promise.all([at('127.0.0.1'), at('::1')])).includes(true);
}

interface Kept { shell: string; name: string; folder: string; port: number }
/** What is about to be typed, and at which port it will answer. */
export interface Ready { name: string; line: string; port: number }

export interface DevServersPorts {
  store: Store;
  agreed(projectId: string): string[];
  /** The folder of a project, or of a chat in it; null: there is none that may be opened. */
  folderOf(projectId: string, chatId: string | null): string | null;
  /** False: whoever was let in without a terminal starts nothing. */
  mayRun: boolean;
}

export type DevServersOf = ReturnType<typeof devServersOn>;

export function devServersOn({ store, agreed, folderOf, mayRun }: DevServersPorts) {
  let shells: Shells | null = null;
  const own = () => shells ?? refuse(503, 'cannot', 'There are no terminals here.');
  const oneByOne = inTurn();
  const keptOf = (projectId: string) => (store.settings.get(projectId, 'dev-servers') ?? []) as Kept[];

  /** Those whose terminal is there. */
  async function living(projectId: string): Promise<(Kept & { line: ShellLine })[]> {
    const lines = await own().list();
    return keptOf(projectId).flatMap((kept) => lines.filter(({ id }) => id === kept.shell).map((line) => ({ ...kept, line })));
  }
  async function stateOf({ line, port }: { line: ShellLine; port: number }): Promise<DevServer['state']> {
    if (line.state !== 'running') return 'ended';
    if (line.program === null) return Date.now() - line.createdAt < beginsWithin ? 'starting' : 'ended';
    return (await answers(port)) ? 'up' : 'starting';
  }

  async function list(projectId: string, folder: string): Promise<DevServers> {
    const { launches, wrong } = launchesIn(folder);
    const yes = agreed(projectId);
    const alive = launches.length > 0 ? await living(projectId) : [];
    const servers = await Promise.all(launches.map(async (launch): Promise<DevServer> => {
      const its = alive.findLast((one) => one.name === launch.name && one.folder === folder);
      const id = idOfLaunch(launch);
      return { name: launch.name, id, agreed: yes.includes(id), line: lineOf(launch, launch.port), port: its?.port ?? launch.port, state: its ? await stateOf(its) : 'off', ...(its && { shell: its.shell }) };
    }));
    return { servers, wrong };
  }

  /** What would be typed for this one now, or the server itself when it runs already. */
  async function prepare(projectId: string, folder: string, name: string): Promise<Ready | DevServer> {
    const launch = launchesIn(folder).launches.find((one) => one.name.toLowerCase() === name.trim().toLowerCase()) ?? refuse(404, 'not-found', 'There is no such server.');
    const its = (await list(projectId, folder)).servers.find((one) => one.name === launch.name)!;
    if (its.state === 'up' || its.state === 'starting') return its;
    if (!its.agreed) return refuse(403, 'not-agreed', 'This command came with the folder, and nobody has agreed to it yet.', { ids: [its.id] });
    const taken = new Set((await living(projectId)).filter(({ line }) => line.program !== null).map(({ port }) => port));
    const isFree = async (port: number) => !taken.has(port) && !(await answers(port));
    let { port } = launch;
    const last = launch.autoPort ? Math.min(port + 100, 65_535) : port;
    while (port <= last && !(await isFree(port))) port++;
    if (port > last) return refuse(409, 'port-taken', `Another program is at port ${launch.port} already. End it, or let this server take another port: "autoPort": true in ${launchFile}, if it listens where PORT says.`);
    return { name: launch.name, line: lineOf(launch, port), port };
  }

  /** Types it into a terminal of its own. One that ended before makes room. */
  async function open(chat: { projectId: string; chatId: string | null; folder: string }, { name, line, port }: Ready, byAgent: boolean): Promise<ShellLine> {
    const { projectId, chatId, folder } = chat;
    for (const old of await living(projectId)) if (old.name === name && old.folder === folder) await own().close(old.shell, true);
    const shell = await own().open({ projectId, ...(chatId !== null && { chatId }), line, name, byAgent });
    store.settings.set(projectId, 'dev-servers', [...(await living(projectId)).map(({ line: _, ...kept }) => kept), { shell: shell.id, name, folder, port }]);
    return shell;
  }

  const isReady = (one: Ready | DevServer): one is Ready => !('state' in one);
  function insistFolder(projectId: string, chatId: string | null): string {
    return folderOf(projectId, chatId) ?? refuse(404, 'not-found', 'There is no such project or chat.');
  }
  const way = '/api/projects/:id/servers';
  const routes: Route[] = [
    { method: 'GET', path: way, for: 'device', run: async ({ params, query }) => ({ body: await list(params.id!, insistFolder(params.id!, query.get('chat'))) }) },
    {
      method: 'POST',
      path: way,
      for: 'device',
      async run({ params, query, body }) {
        if (!mayRun) refuse(403, 'no-terminal', 'Whoever let you in here did so without a terminal.');
        const { name, go } = check(DevServerWishSchema, body);
        const [projectId, chatId] = [params.id!, query.get('chat')];
        const folder = insistFolder(projectId, chatId);
        await oneByOne(folder, async () => {
          if (go === 'stop') {
            for (const one of await living(projectId)) if (one.name === name && one.folder === folder) await own().close(one.shell, true);
            return;
          }
          const ready = await prepare(projectId, folder, name);
          if (isReady(ready)) await open({ projectId, chatId, folder }, ready, false);
        });
        return { body: await list(projectId, folder) };
      },
    },
  ];

  return {
    routes,
    list,
    prepare,
    isReady,
    open: (...given: Parameters<typeof open>) => oneByOne(given[0].folder, () => open(...given)),
    /** From now on terminals can be opened. */
    use(given: Shells): void {
      shells = given;
    },
  };
}

function refuse(status: number, code: string, text: string, more?: Record<string, unknown>): never {
  throw new Refusal(status, code, text, more);
}
