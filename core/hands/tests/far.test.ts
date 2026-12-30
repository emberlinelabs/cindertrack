// A computer with nothing of ours on it, over the real `ssh` of this one, and agents that work there from here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Step } from '../../../adapters/testkit/scripted.ts';
import { newId } from '../../../protocol/ids.ts';
import { farId, machineOf } from '../../../protocol/machines.ts';
import type { Action } from '../../../protocol/wire.ts';
import { openOurs, type Ours, type Page } from '../../machines/tests/ours.ts';
import { openSshHouse, skip, until, type SshHouse } from '../../machines/tests/ssh-house.ts';

let house: SshHouse;
let ours: Ours;
let machine: string;
/** Everything below the home folder over there. */
const allThere = () => execFileSync('find', ['.'], { cwd: house.home, encoding: 'utf8' }).split('\n').sort().filter(Boolean);
let before_: string[];

before(async () => {
  if (skip) return;
  house = await openSshHouse();
  house.trust();
  // No Node, and with it no `cindertrack` the person may have installed beside it: this way needs neither.
  for (const file of ['.zprofile', '.bash_profile', '.profile']) writeFileSync(path.join(house.home, file), 'export PATH=/usr/bin:/bin:/usr/sbin:/sbin\n');
  before_ = allThere();
  ours = await openOurs({ CINDERTRACK_SSH_CONFIG: house.config, CINDERTRACK_TEST_SCRIPT: path.join(house.home, '..', 'script.json') });
});
after(async () => {
  await ours?.close();
  await house?.close();
});

test('nothing is put on a computer where the person chose ssh alone, and the way can be chosen anew', { skip }, async () => {
  const { body } = await ours.ask('/api/machines', 'POST', { host: 'box' });
  machine = body.machine.id;
  assert.equal(body.machine.way, null);
  assert.equal((await ours.comesTo(machine, 'no-app')).way, null);
  await ours.wish(machine, { do: 'way', way: 'ssh' });
  assert.deepEqual([(await ours.comesTo(machine, 'on')).way, allThere()], ['ssh', before_]);
  await ours.wish(machine, { do: 'way', way: 'app' });
  assert.equal((await ours.comesTo(machine, 'no-app')).way, 'app');
  await ours.wish(machine, { do: 'way', way: 'ssh' });
  await ours.comesTo(machine, 'on');
});

test('it comes back by itself when the line broke, and after a restart', { skip }, async () => {
  await house.cut();
  await until('it was away', async () => (await ours.machines())[0]!.state !== 'on');
  await ours.comesTo(machine, 'on');
  await ours.stop('SIGKILL');
  await ours.start();
  assert.equal((await ours.comesTo(machine, 'on')).way, 'ssh');
});

let project: string;
const at = (name: string) => path.join(house.home, name);
const said = async (where: string) => { const { status, body } = await ours.ask(where); assert.equal(status, 200, JSON.stringify(body)); return body; };

test('a folder over there becomes a project, and pages see what lies in it', { skip }, async () => {
  mkdirSync(at('work/app/src'), { recursive: true });
  writeFileSync(at('work/app/src/a.ts'), 'export const one = 1;\n');
  const folders = await said(`/api/machines/${machine}/folders`);
  assert.deepEqual([folders.path, folders.home, folders.folders.map(({ name }: { name: string }) => name)], [house.home, house.home, ['work']]);
  const added = await ours.ask(`/api/machines/${machine}/projects`, 'POST', { kind: 'folder', path: '~/work/app' });
  project = added.body.project.id;
  assert.equal(machineOf(project), machine);
  assert.deepEqual([added.body.project.name, added.body.project.path], ['app', at('work/app')]);
  const again = await ours.ask(`/api/machines/${machine}/projects`, 'POST', { kind: 'folder', path: at('work/app') });
  assert.equal(again.body.project.id, project);
  // It comes with the lists, as those of a whole CinderTrack elsewhere do, and is not told twice.
  const page = ours.page('none');
  const lists = await until('the lists', () => page.of('lists')[0]);
  assert.deepEqual(lists.projects.map(({ id, path }) => [id, path]), [[project, at('work/app')]]);
  assert.deepEqual((await said('/api/projects')).projects, []);
  page.socket.close();

  assert.deepEqual((await said(`/api/projects/${project}/files/folder?path=`)).entries.map(({ name }: { name: string }) => name), ['src']);
  const opened = await said(`/api/projects/${project}/files/open?path=src/a.ts`);
  assert.deepEqual([opened.kind, opened.text, opened.mayWrite], ['text', 'export const one = 1;\n', true]);
  const save = (text: string, hash: string) => ours.ask(`/api/projects/${project}/files/save`, 'POST', { path: 'src/a.ts', text, encoding: 'utf-8', hash });
  assert.equal((await save('export const one = 2;\n', opened.version.hash)).status, 200);
  assert.equal(readFileSync(at('work/app/src/a.ts'), 'utf8'), 'export const one = 2;\n');
  assert.equal((await save('late', opened.version.hash)).body.error.code, 'changed');
  assert.deepEqual((await said(`/api/projects/${project}/files/names?find=a.ts`)).hits.map(({ path }: { path: string }) => path), ['src/a.ts']);
  assert.match(await said(`/api/projects/${project}/files/texts?find=one`), /"path":"src\/a.ts","line":1/);
  assert.deepEqual(await said(`/api/projects/${project}/files/point?text=${encodeURIComponent('src/a.ts:12')}`), { path: 'src/a.ts', kind: 'file', outside: false, line: 12, column: null });

  assert.deepEqual(await said(`/api/projects/${project}/git/changes`), { state: 'no-repository' });
  execFileSync('git', ['init', '-q'], { cwd: at('work/app') });
  assert.deepEqual((await said(`/api/projects/${project}/git/changes`)).files.map(({ path, added }: { path: string; added: number }) => [path, added]), [['src/a.ts', 1]]);
  assert.equal((await said(`/api/projects/${project}`)).folder, at('work/app'));
  // What nobody has thought of says so, and shows nothing of a folder of the same name on this computer.
  for (const name of ['files/archive?path=src', 'git/history', 'files/bin']) assert.equal((await ours.ask(`/api/projects/${project}/${name}`)).body.error.code, 'over-ssh', name);
});

test('out of reach it says so, and in another way its projects are not on the list until it is this one again', { skip }, async () => {
  const names = async () => { const page = ours.page('none'); const { projects } = await until('the lists', () => page.of('lists')[0]); page.socket.close(); return projects.map(({ id }) => id); };
  await house.down();
  await until('it is away', async () => (await ours.machines())[0]!.state === 'away');
  assert.equal((await ours.ask(`/api/projects/${project}/files/folder?path=`)).body.error.code, 'machine-away');
  assert.deepEqual(await names(), [project]);
  await house.up();
  await ours.wish(machine, { do: 'again' });
  await ours.comesTo(machine, 'on');
  await ours.wish(machine, { do: 'way', way: 'app' });
  assert.deepEqual(await names(), []);
  await ours.comesTo(machine, 'no-app');
  await ours.wish(machine, { do: 'way', way: 'ssh' });
  await ours.comesTo(machine, 'on');
  assert.deepEqual(await names(), [project]);
});

const options = { model: null, effort: null, permission: 'edits' as const, fast: false };
const message = (text: string) => ({ id: newId(), text, files: [] });
const script = () => path.join(house.home, '..', 'script.json');
const does = (steps: Record<string, Step[]>) => writeFileSync(script(), JSON.stringify(Object.fromEntries(Object.entries(steps).map(([word, its]) => [word, [{ type: 'turn-began', turnId: `${word}-{n}` }, { step: 'person' }, ...its, { type: 'turn-over', turnId: `${word}-{n}`, how: 'done' }]]))));
const begin = (page: Page, chatId: string, text: string, more: Partial<Extract<Action, { type: 'chat-begin' }>> = {}) => page.do({ type: 'chat-begin', chatId, projectId: project, adapter: 'scripted', options, message: message(text), ownFolder: false, ...more });
const rowsOf = (page: Page) => [...page.rows.values()].sort((a, b) => a.firstSeq - b.firstSeq);
const acts = (page: Page) => rowsOf(page).flatMap((row) => (row.kind === 'act' ? [row.body] : []));

test('an agent of this computer works on the files and in the shell over there, and the talk shows what was done', { skip }, async () => {
  writeFileSync(at('work/app/AGENTS.md'), 'Speak softly.\n');
  does({ go: [
    { step: 'tool', name: 'remote_read', input: { path: 'src/a.ts' } },
    { step: 'tool', name: 'remote_edit', input: { path: 'src/a.ts', old_string: '= 2', new_string: '= 3' } },
    { step: 'tool', name: 'remote_run', input: { command: 'pwd; cat src/a.ts; exit 4' } },
  ] });
  const chatId = farId(machine, newId());
  const page = ours.page(chatId);
  await until('the page is in', () => page.of('lists')[0]);
  page.send({ type: 'look', projectId: project, paths: ['src/a.ts', '.git'] });
  const did = await begin(page, chatId, 'go', { options: { ...options, permission: 'free' } });
  assert.deepEqual([did.error, did.type], [undefined, 'did']);
  await until('three acts are over', () => acts(page).filter(({ state }) => state !== 'running').length === 3);
  const [read, change, run] = acts(page);
  assert.deepEqual([read!.act, read!.output?.text], [{ kind: 'read', path: at('work/app/src/a.ts') }, '1\texport const one = 2;']);
  assert.deepEqual(change!.act, { kind: 'change', files: [{ path: at('work/app/src/a.ts'), how: 'edit', diff: '@@ -1 +1 @@\n-export const one = 2;\n+export const one = 3;', added: 1, removed: 1 }] });
  assert.deepEqual([run!.act, run!.state, run!.output], [{ kind: 'run', command: 'pwd; cat src/a.ts; exit 4', folder: at('work/app') }, 'failed', { text: `${at('work/app')}\nexport const one = 3;\n`, exitCode: 4 }]);
  assert.equal(readFileSync(at('work/app/src/a.ts'), 'utf8'), 'export const one = 3;\n');
  // Nobody can watch a folder over there, so a page hears of what was done from here.
  assert.deepEqual((await until('the page hears of it', () => page.of('files-changed')[0])).paths.sort(), ['.git', 'src/a.ts']);
  const line = page.chats.get(chatId)!;
  assert.deepEqual([line.projectId, line.folder], [project, at('work/app')]);
  page.socket.close();
});

test('what this way does not have yet is refused by name, and so is an agent that would work on this computer', { skip }, async () => {
  const page = ours.page('none');
  const no = async (more: Partial<Extract<Action, { type: 'chat-begin' }>>, chatId = farId(machine, newId())) => { const { error } = await begin(page, chatId, 'x', more); return [error?.code, error?.text]; };
  const notYet = 'This does not work yet on box, which is reached over ssh alone.';
  assert.deepEqual(await no({ ownFolder: true }), ['cannot', notYet]);
  assert.deepEqual(await no({ goal: true }), ['cannot', notYet]);
  assert.deepEqual(await no({ folders: ['/tmp'] }), ['cannot', notYet]);
  assert.deepEqual(await no({}, newId()), ['cannot', 'That would lead from one computer to another.']);
  assert.deepEqual(await no({ options: { ...options, permission: 'fenced' } }), ['cannot', 'The fence is built on this computer and holds nothing on box. Choose another permission.']);
  assert.match((await no({ adapter: 'aider' }))[1]!, /^It is not certain that Aider leaves the files of this computer alone, so it does not work on box over ssh yet\./);
  assert.equal([...page.chats.keys()].filter((id) => machineOf(id) !== null).length, 1);
  page.socket.close();
  // A page that lets an agent be chosen knows it before.
  const { agents, first } = await said(`/api/machines/${machine}/agents?project=${encodeURIComponent(project)}`);
  const barred = (id: string) => agents.find((agent: { id: string }) => agent.id === id).barred;
  assert.deepEqual([barred('aider'), barred('hermes'), barred('claude'), barred('codex'), barred(first)], [true, true, undefined, undefined, undefined]);
  assert.deepEqual(agents.filter(({ abilities }: { abilities: { permissions: string[]; sharesTerminal?: unknown } }) => abilities.permissions.includes('fenced') || abilities.sharesTerminal), []);
  assert.equal((await said('/api/agents')).agents.some((agent: object) => 'barred' in agent), false);
  // Its agents work from here, with the skills that lie here.
  assert.equal((await said(`/api/settings/skills/lean?project=${encodeURIComponent(project)}`)).edited, false);
});

test('the person is asked with the command as it is run over there, and a stop ends it there', { skip }, async () => {
  const mark = String(81_000 + Math.floor(Math.random() * 9000));
  does({ ask: [{ step: 'tool', name: 'remote_run', input: { command: 'touch made', folder: 'src' } }], long: [{ step: 'tool', name: 'remote_run', input: { command: `echo begun; sleep ${mark}; echo over` } }] });
  const chatId = farId(machine, newId());
  const page = ours.page(chatId);
  await begin(page, chatId, 'ask');
  const asked = () => rowsOf(page).flatMap((row) => (row.kind === 'ask' ? [row.body] : []));
  const card = await until('a question', () => asked()[0]);
  assert.deepEqual(card.ask.kind === 'permission' && [card.ask.act, card.ask.choices.map(({ id, rule }) => rule ?? id)], [{ kind: 'run', command: 'touch made', folder: at('work/app/src') }, ['yes', 'touch made\ncwd: src', 'no']]);
  await page.do({ type: 'answer', chatId, askId: card.askId, answer: { kind: 'choice', choiceId: 'no', note: 'Not there' } });
  const [act] = await until('it is over', () => { const its = acts(page); return its[0]?.state === 'failed' ? its : null; });
  assert.match(act!.output!.text!, /The person did not allow this command\. Their words: Not there/);
  await until('the turn is over', () => page.chats.get(chatId)?.state === 'resting');
  await page.do({ type: 'change', chatId, options: { permission: 'free' } });
  await page.do({ type: 'send', chatId, message: message('long') });
  const sleeps = () => execFileSync('sh', ['-c', `ps -A -o args= | grep -c "[s]leep ${mark}" || true`], { encoding: 'utf8' }).trim();
  await until('it runs over there', () => sleeps() !== '0');
  await page.do({ type: 'stop', chatId });
  await until('it is over there too', () => sleeps() === '0');
  page.socket.close();
});

test('a helper works over there too', { skip }, async () => {
  does({ help: [{ step: 'tool', name: 'helper_start', input: { task: 'look' } }], look: [{ step: 'tool', name: 'remote_read', input: { path: 'AGENTS.md' } }], '*': [{ step: 'echo' }] });
  const chatId = farId(machine, newId());
  const page = ours.page(chatId);
  await begin(page, chatId, 'help');
  const helper = await until('the helper is there', () => [...page.chats.values()].find((chat) => chat.parentChatId === chatId));
  assert.deepEqual([machineOf(helper.id), helper.projectId, helper.folder], [machine, project, at('work/app')]);
  await until('it is done', () => page.chats.get(helper.id)?.state === 'resting');
  page.socket.close();
});

test('this core is killed in the middle of a command: it ends over there, and the agent hears that nobody knows', { skip }, async () => {
  const mark = String(91_000 + Math.floor(Math.random() * 9000));
  does({ long: [{ step: 'tool', name: 'remote_run', input: { command: `sleep ${mark}` } }] });
  const chatId = farId(machine, newId());
  let page = ours.page(chatId);
  await begin(page, chatId, 'long', { options: { ...options, permission: 'free' } });
  const sleeps = () => execFileSync('sh', ['-c', `ps -A -o args= | grep -c "[s]leep ${mark}" || true`], { encoding: 'utf8' }).trim();
  await until('it runs over there', () => sleeps() !== '0');
  await ours.stop('SIGKILL');
  await until('it is over there too', () => sleeps() === '0');
  await ours.start();
  page = ours.page(chatId);
  const act = await until('the agent has heard', () => acts(page).find(({ state }) => state === 'failed'));
  assert.deepEqual(act.act, { kind: 'run', command: `sleep ${mark}`, folder: at('work/app') });
  assert.match(act.output!.text!, /nobody knows whether it was done\. Look first/);
  page.socket.close();
});

test('an agent does not begin while the other computer is out of reach, and goes on once it is back', { skip }, async () => {
  does({ back: [{ step: 'tool', name: 'remote_read', input: { path: 'AGENTS.md' } }] });
  await ours.comesTo(machine, 'on');
  await house.down();
  await until('it is away', async () => (await ours.machines())[0]!.state === 'away');
  const chatId = farId(machine, newId());
  const page = ours.page(chatId);
  await begin(page, chatId, 'back');
  const said = await until('the chat says why', () => rowsOf(page).flatMap((row) => (row.kind === 'said' ? [row.body.text] : []))[0]);
  assert.match(said, /box is out of reach\./);
  await house.up();
  await ours.wish(machine, { do: 'again' });
  await ours.comesTo(machine, 'on');
  await page.do({ type: 'queue-go-on', chatId });
  const act = await until('it has read', () => acts(page).find(({ state }) => state === 'ok'));
  assert.equal(act.output?.text, '1\tSpeak softly.');
  page.socket.close();
});

test('a terminal of such a project is a shell over there, also when it is begun anew', { skip }, async () => {
  const opened = await ours.ask('/api/shells', 'POST', { projectId: project, line: 'pwd >here.txt; exit' });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.deepEqual([opened.body.projectId, opened.body.folder, opened.body.isAgent], [project, at('work/app'), undefined]);
  const read = (name: string) => () => { try { return readFileSync(at(`work/app/${name}`), 'utf8'); } catch { return null; } };
  assert.equal(await until('the line has run over there', read('here.txt')), `${at('work/app')}\n`);
  const list = async () => (await ours.ask('/api/shells')).body.find(({ id }: { id: string }) => id === opened.body.id);
  assert.equal((await list()).folder, at('work/app'));
  // Its shell goes on after the line, until the person ends it; and what began it anew begins it over there too.
  assert.equal((await ours.ask(`/api/shells/${opened.body.id}/again`, 'POST')).body.error.code, 'running');
  assert.equal((await ours.ask(`/api/shells/${opened.body.id}?force=1`, 'DELETE')).status, 200);
  assert.equal(await list(), undefined);
  const other = await ours.ask('/api/shells', 'POST', { projectId: project, line: 'kill -9 $PPID' });
  const its = async () => (await ours.ask('/api/shells')).body.find(({ id }: { id: string }) => id === other.body.id);
  await until('its line is gone', async () => (await its()).state === 'ended');
  const again = await ours.ask(`/api/shells/${other.body.id}/again`, 'POST');
  assert.deepEqual([again.status, again.body.id, again.body.state, again.body.folder], [200, other.body.id, 'running', at('work/app')]);
  await ours.ask(`/api/shells/${other.body.id}?force=1`, 'DELETE');
});

test('taken off the list and added again, it has its projects and chats again', { skip }, async () => {
  const seen = async () => { const page = ours.page('none'); const { projects, chats } = await until('the lists', () => page.of('lists')[0]); page.socket.close(); return [projects.map(({ id }) => id), chats.length > 0]; };
  assert.deepEqual(await seen(), [[project], true]);
  assert.equal((await ours.ask(`/api/machines/${machine}`, 'DELETE')).status, 200);
  assert.deepEqual(await seen(), [[], false]);
  const { body } = await ours.ask('/api/machines', 'POST', { host: 'box' });
  assert.equal(body.machine.id, machine);
  await ours.comesTo(machine, 'no-app');
  await ours.wish(machine, { do: 'way', way: 'ssh' });
  await ours.comesTo(machine, 'on');
  assert.deepEqual(await seen(), [[project], true]);
});
