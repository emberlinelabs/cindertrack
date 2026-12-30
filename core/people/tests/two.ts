// An owner's core as a process of its own, people who come in by a code, and what both of them have, under names that tell whose it is.
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Person } from '../../../protocol/people.ts';
import { newId } from '../../../protocol/ids.ts';
import type { Action, ServerFrame } from '../../../protocol/wire.ts';
import { signal } from '../../../adapters/processes.ts';
import { noteIn } from '../../../shells/socket.ts';
import { endRunners } from '../../chats/tests/world.ts';
import { Reader } from '../../tests/house.ts';

export async function until<T>(what: string, look: () => T | Promise<T>): Promise<NonNullable<Exclude<T, false>>> {
  for (const giveUp = Date.now() + 60_000; ; await new Promise((resolve) => setTimeout(resolve, 25))) {
    const found = await look();
    if (found) return found as NonNullable<Exclude<T, false>>;
    if (Date.now() > giveUp) assert.fail(`This never came: ${what}`);
  }
}

export interface Reply { status: number; headers: Headers; body: any; text: string }

/** A page of somebody, which is known as its line is opened. */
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

export type Two = Awaited<ReturnType<typeof openTwo>>;
export type Side = ReturnType<Two['sideOf']>;

export async function openTwo(environment: Record<string, string> = {}) {
  // Short, because the path of a socket may have 103 bytes.
  const root = realpathSync(mkdtempSync('/tmp/ct-two-'));
  const home = path.join(root, 'h');
  const routesFile = path.join(root, 'routes.json');
  // Some tests ask every route there is, also those that open a folder: no window comes up on the computer they run on.
  const quiet = path.join(root, 'quiet');
  mkdirSync(quiet);
  for (const name of ['open', 'xdg-open']) writeFileSync(path.join(quiet, name), '#!/bin/sh\n', { mode: 0o755 });
  let core: ChildProcess;
  let said = '';
  let door = { address: '', secret: '' };
  /** The same one at every start, as a page knows it. */
  let port = '0';

  async function start(): Promise<void> {
    core = spawn(process.execPath, [path.join(import.meta.dirname, '../../main.ts')], {
      env: { PATH: `${quiet}:${process.env.PATH}`, SHELL: '/bin/sh', USER: process.env.USER, HOME: root, CINDERTRACK_HOME: home, CINDERTRACK_PORT: port, CINDERTRACK_TEST_ADAPTERS: '1', CINDERTRACK_TEST_ROUTES: routesFile, ...environment },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const before = said.length;
    for (const stream of [core.stdout!, core.stderr!]) stream.on('data', (piece) => (said += piece));
    await until('the core listens', () => {
      if (core.exitCode !== null) throw new Error(said);
      return said.slice(before).includes('CinderTrack on ');
    });
    door = JSON.parse(readFileSync(path.join(home, 'door.json'), 'utf8'));
    ({ port } = new URL(door.address));
  }

  async function ask(where: string, { method = 'GET', body, token, headers = {} }: { method?: string; body?: unknown; token?: string; headers?: Record<string, string> } = {}): Promise<Reply> {
    const answer = await fetch(door.address + where, {
      method, signal: AbortSignal.timeout(60_000),
      headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await answer.text();
    return { status: answer.status, headers: answer.headers, text, body: answer.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(text) : text };
  }

  const pair = async (code: string, name: string): Promise<string> => {
    const { status, body, text } = await ask('/api/pair', { method: 'POST', body: { code, name } });
    assert.equal(status, 200, text);
    return body.token;
  };
  const sideOf = (token: string) => ({
    token,
    ask: (where: string, how: Parameters<typeof ask>[1] = {}) => ask(where, { ...how, token }),
    /** Asks and has to get it. */
    async get(where: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<any> {
      const answer = await ask(where, { method, body, token });
      assert.equal(answer.status, 200, `${method} ${where}: ${answer.text}`);
      return answer.body;
    },
    page: (chatId = 'none', after: Reader['cursor'] = null) => new Page(Number(port), '', chatId, after, { headers: { authorization: `Bearer ${token}` } }),
  });

  await start();
  const { body: { code } } = await ask('/api/codes', { method: 'POST', token: door.secret });
  const owner = sideOf(await pair(code, 'sesam device'));

  return {
    root, home, ask, owner, sideOf, pair, start,
    routesFile,
    said: () => said,
    get address() { return door.address; },
    get secret() { return door.secret; },
    get pid() { return core.pid!; },
    people: async (): Promise<Person[]> => (await owner.get('/api/people')).people,
    async invite(name: string, how: object = {}) {
      const before = new Set((await this.people()).map(({ id }) => id));
      const { code } = await owner.get('/api/people', { name, ...how });
      const token = await pair(code, `${name} device`);
      const { id } = (await this.people()).find((one) => !before.has(one.id))!;
      return { ...sideOf(token), id, folder: path.join(home, 'people', id) };
    },
    async stop(signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
      if (core.exitCode !== null || core.signalCode !== null) return;
      core.kill(signal);
      await once(core, 'exit');
    },
    async close(): Promise<void> {
      await this.stop();
      const homes = [home, ...(existsSync(path.join(home, 'people')) ? readdirSync(path.join(home, 'people')).map((id) => path.join(home, 'people', id, 'data')) : [])];
      for (const one of homes) {
        endRunners(one);
        try {
          signal(JSON.parse(readFileSync(noteIn(path.join(one, 'shells')), 'utf8')).pid, 'SIGTERM');
        } catch {
          // It had none.
        }
      }
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

const scripted = { model: null, effort: null, permission: 'ask', fast: false } as const;

/** Gives somebody some of everything, each with `word` in its name or in what is in it. */
export async function fill(side: Side, work: string, word: string) {
  const folder = path.join(work, `${word}-folder`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${word}-file.txt`), `${word} text\n`);
  const git = (...words: string[]) => execFileSync('git', ['-c', `user.name=${word}`, '-c', `user.email=${word}@x.invalid`, ...words], { cwd: folder, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', `${word} commit`);
  writeFileSync(path.join(folder, `${word}-file.txt`), `${word} text, changed\n`);

  const { project } = await side.get('/api/projects', { kind: 'folder', path: folder });
  const chatId = newId();
  const page = side.page(chatId);
  await begin(page, project.id, chatId, `${word} question`);
  assert.equal((await page.do({ type: 'draft', chatId, text: `${word} draft`, files: [] })).error, undefined);
  page.socket.close();
  const { secret } = await side.get('/api/keys', { name: `${word} key`, projects: [project.id], budget: null, endsAt: null });
  const { schedule } = await side.get('/api/rounds', { projectId: project.id, name: `${word} schedule`, prompt: `${word} prompt`, adapter: 'scripted', begins: { kind: 'call' }, zone: 'UTC' });
  await side.get('/api/settings/environment', { project: project.id, set: { [`${word}_name`]: `${word}-value` } });
  const shell = await side.get('/api/shells', { projectId: project.id, name: `${word} shell`, line: `echo ${word}-in-the-shell` });
  const goal = await side.ask('/api/v1/goals', { method: 'POST', body: { project: project.id, wish: `${word} wish`, provider: 'scripted' }, headers: { authorization: `Bearer ${secret}` } });
  assert.equal(goal.status, 202, goal.text);
  const [device] = await side.get('/api/devices');
  const [key] = await side.get('/api/keys');
  return { word, folder, file: path.join(folder, `${word}-file.txt`), ids: { project: project.id as string, chat: chatId, round: schedule.id as string, goal: goal.body.goalId as string, shell: shell.id as string, device: device.id as string, key: key.id as string }, secret: secret as string };
}

export async function begin(page: Page, projectId: string, chatId: string, text: string): Promise<void> {
  const did = await page.do({ type: 'chat-begin', chatId, projectId, adapter: 'scripted', options: scripted, message: { id: newId(), text, files: [] }, ownFolder: false });
  assert.equal(did.error, undefined, JSON.stringify(did.error));
  page.send({ type: 'watch', chatId, after: null });
  await until(`the answer to "${text}"`, () => page.texts.length >= 2);
}
