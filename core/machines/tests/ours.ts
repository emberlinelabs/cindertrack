// Our own core, in a process that can be killed, and a page of it.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Cursor } from '../../../protocol/items.ts';
import type { Machine } from '../../../protocol/machines.ts';
import { newId } from '../../../protocol/ids.ts';
import type { Action, ServerFrame } from '../../../protocol/wire.ts';
import { endRunners } from '../../chats/tests/world.ts';
import { Reader } from '../../tests/house.ts';
import { until } from './ssh-house.ts';

/** A page that also does things. */
export class Page extends Reader {
  async do(action: Action, id = newId()): Promise<Extract<ServerFrame, { type: 'did' }>> {
    await until('the page is in', () => this.of('lists').length > 0);
    this.send({ type: 'do', id, action });
    return until(`an answer to ${action.type}`, () => this.of('did').find((one) => one.id === id));
  }
  get texts(): string[] {
    return [...this.rows.values()].sort((a, b) => a.firstSeq - b.firstSeq).flatMap((row) => (row.kind === 'words' ? [row.body.text] : []));
  }
}

export type Ours = Awaited<ReturnType<typeof openOurs>>;

export async function openOurs(environment: Record<string, string>) {
  // Short, because a socket's path may have 104 bytes.
  const folder = realpathSync(mkdtempSync('/tmp/ct-ours-'));
  const home = path.join(folder, 'home');
  let core: ChildProcess;
  let said = '';
  let door = { address: '', secret: '' };
  let token = '';

  async function start(): Promise<void> {
    core = spawn(process.execPath, [path.join(import.meta.dirname, '../../main.ts')], {
      env: { ...process.env, HOME: folder, CLAUDE_CONFIG_DIR: folder, CODEX_HOME: folder, PI_CODING_AGENT_DIR: folder, CINDERTRACK_HOME: home, CINDERTRACK_PORT: '0', CINDERTRACK_TEST_ADAPTERS: '1', ...environment },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const before = said.length;
    for (const stream of [core.stdout!, core.stderr!]) stream.on('data', (piece) => (said += piece));
    await until('our core listens', () => {
      if (core.exitCode !== null) throw new Error(said);
      return said.slice(before).includes('CinderTrack on ');
    });
    door = JSON.parse(readFileSync(path.join(home, 'door.json'), 'utf8'));
  }
  async function ask(where: string, method = 'GET', body?: unknown, more: Record<string, string> = {}) {
    const headers = { ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && { 'content-type': 'application/json' }), ...more };
    const answer = await fetch(door.address + where, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const isJson = answer.headers.get('content-type')?.startsWith('application/json');
    return { status: answer.status, headers: answer.headers, body: isJson ? await answer.json() : await answer.text() } as { status: number; headers: Headers; body: any };
  }
  await start();
  const codes = await fetch(`${door.address}/api/codes`, { method: 'POST', headers: { authorization: `Bearer ${door.secret}` } }).then((answer) => answer.json());
  token = (await ask('/api/pair', 'POST', { code: codes.code, name: 'A page' })).body.token;

  const machines = async (): Promise<Machine[]> => (await ask('/api/machines')).body.machines;
  return {
    folder, home, ask, start, machines,
    said: () => said,
    get address() { return door.address; },
    get token() { return token; },
    get pid() { return core.pid!; },
    wish: (id: string, body: unknown) => ask(`/api/machines/${id}`, 'POST', body),
    comesTo: (id: string, state: Machine['state']): Promise<Machine> => until(`${id} is ${state}`, async () => (await machines()).find((one) => one.id === id && one.state === state)).catch(async (error) => {
      throw new Error(`${error.message}\n${JSON.stringify(await machines())}\n${said}`);
    }),
    page: (chatId: string, after: Cursor | null = null) => new Page(Number(new URL(door.address).port), token, chatId, after),
    async stop(signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
      if (core.exitCode !== null || core.signalCode !== null) return;
      core.kill(signal);
      await once(core, 'exit');
    },
    async close(): Promise<void> {
      await this.stop();
      endRunners(home);
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
