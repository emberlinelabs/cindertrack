// A folder of its own is ready to work in: cut from the newest code, made ready by a command of the project, tidied by another before it goes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { gitRoutes } from '../../git/routes.ts';
import { commit, newProject, pushFromElsewhere, put, read, sh } from '../../git/tests/repositories.ts';
import { portsOf } from '../../live/from-store.ts';
import { works } from '../../goals/tests/ready.ts';
import { openWorld, until } from './world.ts';

/** An agent that writes down, beside its folder, what it finds in it. */
const looks = works('ls -A > "$PWD.part"; mv "$PWD.part" "$PWD.txt"');

async function worldOf(t: TestContext, files: Record<string, string> = {}) {
  const { folder, server } = newProject({ 'a.txt': 'one\n', '.gitignore': 'made*\nmore\nsecret*\n', ...files });
  const w = await openWorld(t, { looks });
  w.store.projects.add({ id: 'r', name: 'R', path: folder, missing: false });
  const set = (values: Record<string, unknown>) => { for (const [name, value] of Object.entries(values)) w.store.settings.set('r', name, value); };
  const begin = (text = 'looks') => w.begin(text, { projectId: 'r', ownFolder: true });
  const said = (chatId: string) => w.of(chatId, 'said').map(({ body }) => [body.level, body.text]);
  const seen = (chatId: string) => until('the agent looked', () => (fs.existsSync(`${w.line(chatId).folder}.txt`) ? fs.readFileSync(`${w.line(chatId).folder}.txt`, 'utf8').split('\n').filter(Boolean) : null));
  const remove = async (chatId: string) => {
    const routes = gitRoutes({ ports: portsOf(w.store, { act: async () => {}, goalLines: () => [] }), grounds: { has: () => true, temporary: [] } });
    const route = routes.find((one) => one.path === '/api/projects/:id/git/worktrees/remove')!;
    const answer = await route.run({ params: { id: 'r' }, body: {}, query: new URLSearchParams({ folder: w.line(chatId).folder }) } as never, {} as never);
    return (answer as { body: { gone: boolean } }).body;
  };
  return { w, folder, server, set, begin, said, seen, remove };
}

test('the command of the project runs once before the agent begins, and its run can be read', async (t) => {
  const { w, set, begin, said, seen } = await worldOf(t);
  set({ setup: 'echo "it was $(ls)"; echo x >> made' });
  const chatId = await begin();
  await w.turns(chatId, 1);
  assert.ok((await seen(chatId)).includes('made'), 'the agent found it');
  assert.deepEqual(said(chatId), [['info', 'Got the folder ready: echo "it was $(ls)"; echo x >> made']]);
  assert.match(w.of(chatId, 'said')[0]!.body.more!, /it was a\.txt/);
  assert.equal(w.rows(chatId)[0]!.kind, 'said', 'it stands before the first turn');
  await w.send(chatId, 'looks');
  await w.turns(chatId, 2);
  assert.equal(read(w.line(chatId).folder, 'made'), 'x\n');
  const inProject = await w.begin('looks', { projectId: 'r' });
  await w.turns(inProject, 1);
  assert.deepEqual(said(inProject), [], 'only in a new folder');
});

test('one that fails says so, and neither the folder nor the message is lost', async (t) => {
  const { w, set, begin, said, seen } = await worldOf(t);
  set({ setup: 'echo no such package >&2; exit 3' });
  const chatId = await begin();
  await w.turns(chatId, 1);
  assert.deepEqual(said(chatId), [['warning', 'echo no such package >&2; exit 3 failed, so the folder may not be ready. The agent begins all the same.']]);
  assert.match(w.of(chatId, 'said')[0]!.body.more!, /no such package/);
  assert.ok((await seen(chatId)).includes('a.txt'));
});

test('a command the repository brings runs only once the person has agreed to just this one; their own wins over it', async (t) => {
  const brings = (setup: string) => ({ '.cindertrack/commands.json': `{ "setup": ${JSON.stringify(setup)} }\n` });
  const { w, folder, set, begin, said, seen } = await worldOf(t, brings('touch made'));
  const agree = async () => {
    const { state, brought } = await w.core.trust.of('r', null);
    if (state !== 'yes') await w.core.trust.answer('r', null, brought.map(({ id }) => id), true);
    return [state, brought.map(({ step, runs }) => [step, runs])];
  };
  const first = await begin();
  await w.turns(first, 1);
  assert.ok(!(await seen(first)).includes('made'));
  assert.deepEqual(said(first), [['info', 'The repository brings a command for new folders: touch made. It did not run, because you have not agreed to it yet.']]);
  assert.deepEqual(await agree(), ['open', [['setup', 'touch made']]]);

  const second = await begin();
  await w.turns(second, 1);
  assert.ok((await seen(second)).includes('made'));

  commit(folder, 'another one', brings('touch made more'));
  sh(folder, 'push', '-q');
  assert.equal((await w.core.trust.of('r', null)).state, 'open', 'asked about again');
  const third = await begin();
  await w.turns(third, 1);
  assert.ok(!(await seen(third)).includes('made'));

  set({ setup: 'touch made-by-me' });
  const fourth = await begin();
  await w.turns(fourth, 1);
  assert.deepEqual([(await seen(fourth)).includes('made-by-me'), (await seen(fourth)).includes('more')], [true, false]);
});

test('a stop ends the command and keeps the message; a core that ends leaves both to the next one', async (t) => {
  const { w, set, begin, said, seen } = await worldOf(t);
  set({ setup: 'echo x >> made; test -e ../go || exec sleep 1000' });
  const stopped = await begin();
  await until('it runs', () => fs.existsSync(path.join(w.line(stopped).folder, 'made')));
  assert.match(said(stopped)[0]![1]!, /^Getting the folder ready/);
  const { state, since } = w.line(stopped);
  assert.equal(state, 'working', 'so the page has a Stop');
  await w.act({ type: 'stop', chatId: stopped, since: since! });
  await until('it was stopped', () => /^Stopped/.test(said(stopped)[0]![1]!));
  assert.deepEqual([w.of(stopped, 'turn').length, w.store.outbox.isHeldByPerson(stopped), w.line(stopped).state], [0, true, 'resting']);

  const cut = await begin();
  const folder = w.line(cut).folder;
  await until('it runs', () => fs.existsSync(path.join(folder, 'made')));
  await w.restart(() => put(path.dirname(folder), 'go', ''));
  await w.turns(cut, 1);
  assert.ok((await seen(cut)).includes('made'));
  assert.equal(read(folder, 'made'), 'x\nx\n', 'it was begun anew');
  assert.match(said(cut)[0]![1]!, /^Got the folder ready/);
});

test('it is cut from the newest code of the server; without one, or where it does not answer, from what is here, and that is said', async (t) => {
  const { w, folder, server, begin, said, seen } = await worldOf(t);
  pushFromElsewhere(server, { 'new.txt': 'new\n' });
  const fresh = await begin();
  await w.turns(fresh, 1);
  assert.deepEqual([(await seen(fresh)).includes('new.txt'), said(fresh), sh(folder, 'status', '--porcelain')], [true, [], '']);

  sh(folder, 'remote', 'set-url', 'origin', 'file:///nowhere/at/all.git');
  const alone = await w.begin('looks', { projectId: 'r', ownFolder: true, from: 'refs/heads/other' }).catch((error) => error);
  assert.match(String(alone), /other/);
  sh(folder, 'branch', '-q', 'other', 'HEAD');
  sh(folder, 'config', 'branch.other.remote', 'origin');
  sh(folder, 'config', 'branch.other.merge', 'refs/heads/other');
  const late = await w.begin('looks', { projectId: 'r', ownFolder: true, from: 'refs/heads/other' });
  await w.turns(late, 1);
  assert.deepEqual(said(late), [['info', 'The server did not answer in time, so this folder was cut from the code that is on this computer.']]);
});

test('files that .worktreeinclude names and that could not come along are told', async (t) => {
  const { w, folder, begin, said, seen } = await worldOf(t, { '.worktreeinclude': 'secret*\n' });
  put(folder, 'secret.env', 'x\n');
  fs.symlinkSync('/etc/hosts', path.join(folder, 'secret-link'));
  const chatId = await begin();
  await w.turns(chatId, 1);
  assert.deepEqual([(await seen(chatId)).includes('secret.env'), (await seen(chatId)).includes('secret-link')], [true, false]);
  assert.deepEqual(said(chatId), [['info', '.worktreeinclude names these files, but they could not be copied into the folder: secret-link.']]);
});

test('the other command runs before the folder is taken away; when it fails the folder stays, and why is said', async (t) => {
  const { w, folder, set, begin, said, remove } = await worldOf(t);
  const note = path.join(path.dirname(folder), 'went.txt');
  set({ cleanup: `test -e a.txt && echo no database >&2 && exit 1` });
  const chatId = await begin('looks');
  await w.turns(chatId, 1);
  const its = w.line(chatId).folder;
  await w.act({ type: 'archive', chatId, archived: true } as never);
  await assert.rejects(remove(chatId), /failed before the folder was taken away, so the folder stays/);
  assert.ok(fs.existsSync(its));
  assert.match(said(chatId).at(-1)!.join(' '), /^warning .*so the folder stays/);
  assert.match(w.of(chatId, 'said').at(-1)!.body.more!, /no database/);
  set({ cleanup: `ls a.txt > '${note}'` });
  assert.equal((await remove(chatId)).gone, true);
  assert.deepEqual([fs.existsSync(its), fs.readFileSync(note, 'utf8')], [false, 'a.txt\n']);
});
