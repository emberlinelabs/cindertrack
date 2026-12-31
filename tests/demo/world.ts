// A made-up home with a core on it, for pictures of the app and for `paths.ts`: `node tests/demo/world.ts <folder>` (and `npm run build:web` before it).
// All that stands in it came through the app's own doors. Ctrl+C ends it and takes the folder away. It never touches the agents, the files or
// the settings of whoever starts it.
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { endRunners, readJson, until } from '../../core/chats/tests/world.ts';
import { endShells } from '../../core/shells/tests/help.ts';
import { Reader } from '../../core/tests/house.ts';
import type { AgentOptions } from '../../protocol/commands.ts';
import type { GoalLine } from '../../protocol/goals.ts';
import { newId } from '../../protocol/ids.ts';
import { idBeside } from '../../protocol/machines.ts';
import type { ScheduleWish } from '../../protocol/rounds.ts';
import type { Action, ProjectLine } from '../../protocol/wire.ts';
import type { StateFile } from '../../runner/life.ts';
import { signsInAs } from './agents.ts';
import { book, wishes } from './told.ts';
import { writeProjects, type ProjectName } from './projects.ts';

const root = path.join(import.meta.dirname, '../..');
const minute = 60_000;
const day = 24 * 60;

export type World = Awaited<ReturnType<typeof openWorld>>;

/** `bare`: the home and the projects on the disk, and nothing in the app yet. `more`: OpenCode and Antigravity too, for pictures of many agents. `ssh`: a config that names other computers, for whoever tries the app by hand a container or a real one. */
export async function openWorld(folder: string, { bare = false, more = false, ssh = process.env.CINDERTRACK_SSH_CONFIG }: { bare?: boolean; more?: boolean; ssh?: string | undefined } = {}) {
  assert.ok(!existsSync(folder) || readdirSync(folder).length === 0, `${folder} is not empty, and it is deleted at the end`);
  assert.ok(existsSync(path.join(root, 'web/dist/index.html')), 'The web app is not built: npm run build:web');
  mkdirSync(folder, { recursive: true });
  const top = realpathSync(folder);
  const at = (...names: string[]) => path.join(top, ...names);
  const [home, data, work] = [at('home'), at('data'), at('home/work')];
  for (const place of [work, at('go'), at('bin'), at('servers')]) mkdirSync(place, { recursive: true });
  // Only Node: what else stands beside it are the real agents of whoever runs this.
  symlinkSync(process.execPath, at('bin/node'));
  writeFileSync(at('home/.gitconfig'), '[user]\n\tname = Robin Quay\n\temail = robin@quay.example\n');
  if (more) execFileSync('/bin/sh', ['-c', signsInAs('robin@quay.example', 0.61)], { cwd: home });
  const environment = { PATH: `${at('bin')}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: home, SHELL: '/bin/sh', LANG: 'en_US.UTF-8', TMPDIR: process.env.TMPDIR ?? '/tmp' };

  const start = Date.now();
  writeFileSync(at('clock'), '0'.padEnd(16));
  const setClock = (away: number) => writeFileSync(at('clock'), String(away).padEnd(16), { flag: 'r+' });
  const clock = (minutesAgo: number) => setClock(start - minutesAgo * minute - Date.now());
  const isNow = () => setClock(0);
  // Without it the core would ask that of the owner of this computer, where it always lies in the same place.
  // The word of welcome names whoever the account of the computer belongs to: here it is nobody real.
  writeFileSync(at('bin/id'), `#!/bin/sh\n[ "$1" = -F ] && echo Alice || exec /usr/bin/id "$@"\n`, { mode: 0o755 });
  writeFileSync(at('bin/tailscale'), `#!/bin/sh\necho '{"BackendState":"Stopped"}'\n`, { mode: 0o755 });
  // What Git writes down has to be of the same time, or the commits of days ago would count for the chats of today.
  writeFileSync(at('bin/git'), `#!/bin/sh
case " $* " in *" commit"*|*" merge "*) GIT_AUTHOR_DATE="$(($(date +%s) + $(cat '${at('clock')}') / 1000)) +0000"; GIT_COMMITTER_DATE=$GIT_AUTHOR_DATE; export GIT_AUTHOR_DATE GIT_COMMITTER_DATE;; esac
exec '${path.join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), 'git')}' "$@"
`, { mode: 0o755 });
  writeFileSync(at('book.json'), JSON.stringify(book).replaceAll('{world}', top).replace(/"\{in ([\d.]+)\}"/g, (_, hours) => String(Math.round(start + Number(hours) * 60 * minute))));
  writeProjects(work, at('servers'), start, environment);

  let core: ChildProcess | null = null;
  let reader: Reader;
  let door = { address: '', secret: '' };
  let token = '';

  async function ask<Answer = any>(where: string, body?: object, by = token): Promise<Answer> {
    const answer = await fetch(door.address + where, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${by}` }, ...(body && { body: JSON.stringify(body) }) });
    const said = await answer.json();
    assert.ok(answer.ok, `${where}: ${JSON.stringify(said)}`);
    return said;
  }
  const code = async () => (await ask<{ code: string; link: string }>('/api/codes', {}, door.secret));

  async function begin(): Promise<void> {
    const child = (core = spawn(process.execPath, [path.join(root, 'core/main.ts')], {
      env: {
        ...environment, CINDERTRACK_HOME: data, CINDERTRACK_PORT: door.address ? new URL(door.address).port : '0', CINDERTRACK_DEMO_CLOCK: at('clock'), CINDERTRACK_DEMO_BOOK: at('book.json'),
        ...(more && { CINDERTRACK_DEMO_MORE: '1' }),
        ...(ssh && { CINDERTRACK_SSH_CONFIG: ssh }),
        NODE_OPTIONS: `--import=${pathToFileURL(path.join(import.meta.dirname, 'inside.ts')).href}`,
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    }));
    let said = '';
    child.stdout!.on('data', (text) => (said += text));
    await until('the core listens', () => said.includes('\n') || child.exitCode !== null);
    assert.equal(child.exitCode, null, 'the core did not begin');
    door = JSON.parse(readFileSync(path.join(data, 'door.json'), 'utf8'));
    token ||= (await ask<{ token: string }>('/api/pair', { code: (await code()).code, name: 'The world' })).token;
    reader = new Reader(Number(new URL(door.address).port), token, 'none', null);
    await until('the lists of the core', () => reader.of('lists').length > 0);
  }

  const chat = (id: string) => reader.chats.get(id);
  const goals = (): GoalLine[] => [...new Map(reader.of('lists').flatMap((frame) => frame.goals).map((goal) => [goal.id, goal])).values()];
  const chats = () => [...reader.chats.values()];
  async function act(action: Action): Promise<void> {
    const id = newId();
    reader.send({ type: 'do', id, action });
    const did = await until(`an answer to ${action.type}`, () => reader.of('did').find((frame) => frame.id === id));
    assert.equal(did.error, undefined, `${action.type}: ${did.error?.text}`);
  }
  const project = async (name: string) => (await ask<{ projects: ProjectLine[] }>('/api/projects')).projects.find((one) => one.name === name)!.id;

  const kill = async (signal: 'SIGTERM' | 'SIGKILL') => {
    if (!core || core.exitCode !== null || core.signalCode !== null) return;
    const gone = once(core, 'exit');
    reader?.socket.close();
    core.kill(signal);
    await gone;
  };
  const world = {
    folder: top, data, work,
    get address() { return door.address; },
    /** Lets a browser in, once, on this page. */
    linkTo: async (where = '/') => `${door.address}${where}#in=${(await code()).code}`,
    code, ask, act, chat, chats, goals, project, begin, kill,
    /** What a script waits for with `hold(name)`. */
    go: (name: string) => writeFileSync(at('go', name), ''),
    holdAgain: (...names: string[]) => names.forEach((name) => rmSync(at('go', name), { force: true })),
    /** So many hours go by at once, for the core and the agents. A browser keeps its own clock, and what an agent says next brings the world back to now. */
    pass: (hours: number) => setClock(hours * 60 * minute),
    atRest: (id: string) => until(`the end of the turn in "${chat(id)?.title}"`, () => chat(id)?.state === 'resting' && chat(id)?.queue.length === 0),
    async beginChat(projectId: string, adapter: string, text: string, { options = {}, ownFolder = false }: { options?: Partial<AgentOptions>; ownFolder?: boolean } = {}): Promise<string> {
      const chatId = idBeside(projectId, newId());
      await act({ type: 'chat-begin', chatId, projectId, adapter, options: { model: null, effort: null, permission: 'auto', fast: false, ...options }, message: { id: newId(), text, files: [] }, ownFolder });
      await until('the new chat', () => chat(chatId));
      return chatId;
    },
    async stop(): Promise<void> {
      await kill('SIGTERM');
      endRunners(data);
      endShells(data);
      rmSync(top, { recursive: true, force: true, maxRetries: 5 });
    },
  };

  try {
    await begin();
    if (!bare) await fill(world, clock, isNow);
  } catch (error) {
    await world.stop();
    throw error;
  }
  return world;
}

async function fill(world: World, clock: (minutesAgo: number) => void, isNow: () => void): Promise<void> {
  const { act, ask, atRest, beginChat, goals } = world;
  await ask('/api/settings', { set: { level: 'balanced', language: 'en', nameChats: false, keepAwake: 'never', landing: { how: 'merge-push', into: null, after: null, commits: 'app' } } });
  const ids = {} as Record<ProjectName, string>;
  for (const name of ['harbour-board', 'seed-ledger', 'paper-kites'] as const) ids[name] = (await ask<{ project: ProjectLine }>('/api/projects', { kind: 'folder', path: path.join(world.work, name) })).project.id;

  // Codex does not judge commands by itself, so its goal would stop to ask for this one.
  await ask('/api/settings', { project: ids['seed-ledger'], set: { tests: 'node --test' } });

  /** One chat that long ago, up to where `over` says. */
  async function chatOf(minutesAgo: number, name: ProjectName, adapter: string, text: string, title: string, { over = atRest, ...how }: Parameters<typeof beginChat>[3] & { over?: (id: string) => Promise<unknown> } = {}) {
    clock(minutesAgo);
    const id = await beginChat(ids[name], adapter, text, how);
    await over(id);
    await act({ type: 'name', chatId: id, title });
    await act({ type: 'seen', chatId: id });
    return id;
  }
  const goalOf = (state: GoalLine['state']) => (id: string) => until(`a goal that is "${state}"`, () => goals().some((goal) => goal.leadChatId === id && goal.state === state));
  const opus = { options: { model: 'opus', effort: 'medium' } };
  // Without the judge of its own, which would ask before each proof.
  const gpt = { options: { model: 'gpt', effort: 'medium', permission: 'free' as const } };

  for (const chatId of [
    await chatOf(6 * day, 'harbour-board', 'pi', wishes.format, 'The columns of the timetable'),
    await chatOf(5 * day, 'seed-ledger', 'claude', wishes.columns, 'Longer names for the columns'),
    await chatOf(4 * day, 'paper-kites', 'codex', wishes.footer, 'A darker footer'),
  ]) await act({ type: 'archive', chatId, archived: true });
  await chatOf(3 * day + 200, 'harbour-board', 'claude', wishes.midnight, 'Why the board is empty at night', opus);

  const landed = await chatOf(2 * day + 90, 'harbour-board', 'claude', wishes.tide, 'High water on the board', { ...opus, ownFolder: true, over: goalOf('ready') });
  await atRest(landed);
  const { id: goalId } = goals().find((goal) => goal.leadChatId === landed)!;
  await act({ type: 'goal-land', goalId, seen: (await ask(`/api/goals/${goalId}`)).lands.seen });
  await goalOf('done')(landed);

  await chatOf(day + 140, 'seed-ledger', 'codex', wishes.sheet, 'From the spreadsheet to the ledger', gpt);

  clock(day + 60);
  const round = (more: Pick<ScheduleWish, 'name' | 'prompt' | 'begins' | 'isOn'>, name: ProjectName) => ask('/api/rounds', { projectId: ids[name], adapter: 'pi', zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...more } satisfies ScheduleWish);
  const { schedule } = await round({ name: 'Morning look at the board', prompt: wishes.morning, begins: { kind: 'clock', cron: '0 8 * * 1-5' }, isOn: false }, 'harbour-board');
  await round({ name: 'Dead links, once a month', prompt: wishes.links, begins: { kind: 'clock', cron: '0 9 1 * *' }, isOn: false }, 'paper-kites');
  await ask(`/api/rounds/${schedule.id}/run`, {});
  for (let runs = []; !runs.some(({ state }: { state: string }) => state === 'over'); ) ({ runs } = await ask(`/api/rounds/${schedule.id}/runs`));

  await chatOf(5 * 60, 'paper-kites', 'pi', wishes.links, 'Dead links');
  const old = await chatOf(100, 'seed-ledger', 'codex', wishes.expiry, 'Seeds that get too old', { ...gpt, over: goalOf('ready') });
  await atRest(old);
  // For its next turn: nobody shall see in a picture that an agent may do anything it likes.
  await act({ type: 'change', chatId: old, options: { permission: 'fenced' } });
  await chatOf(50, 'harbour-board', 'claude', wishes.storm, 'Words for a storm', opus);
  await chatOf(34, 'harbour-board', 'claude', wishes.rows, 'A quicker board', { ...opus, ownFolder: true, over: async (id) => {
    const its = () => world.chats().filter((chat) => chat.parentChatId === id);
    // One after the other, so that they always stand in the same order.
    await until('the helper with the edited file', () => its().some((chat) => chat.title === 'edited-file' && chat.doing?.kind === 'run'));
    world.go('odd-days');
    await until('two subagents at work', () => its().length === 2 && its().every((chat) => chat.doing?.kind === 'run'));
    await until('the plan of the chat', () => world.chat(id)?.context?.used === 58_000);
  } });
  await chatOf(18, 'paper-kites', 'claude', wishes.picture, 'A picture for the front page', { ...opus, over: goalOf('needs-you') });
  await chatOf(4, 'paper-kites', 'codex', wishes.captions, 'Captions for the kites', { ...gpt, over: (id) => until('what it reads', () => world.chat(id)?.doing?.text.includes('sled')) });
  isNow();
  // Not before: it would catch up on every morning that went by.
  await ask(`/api/rounds/${schedule.id}/switch`, { isOn: true });
  endIdle(world.data);
}

/** The runners of what is long over would stay another ten minutes. */
function endIdle(data: string): void {
  for (const name of readdirSync(path.join(data, 'run'))) {
    const state = readJson<StateFile>(path.join(data, 'run', name, 'state.json'));
    if (state && !state.busy && !state.ended) process.kill(state.pid, 'SIGTERM');
  }
}

if (import.meta.main) {
  const [folder] = process.argv.slice(2);
  if (!folder) throw new Error('usage: node tests/demo/world.ts <folder>, a new one');
  const began = performance.now();
  const opening = openWorld(folder);
  // From the beginning, or what it has started by then would stay.
  const end = () => void opening.then((world) => world.stop()).finally(() => process.exit());
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, end);
  const world = await opening;
  console.log(`The world stands after ${((performance.now() - began) / 1000).toFixed(1)} s. Ctrl+C or "kill -INT ${process.pid}" ends it and deletes ${world.folder}\n${await world.linkTo()}`);
}
