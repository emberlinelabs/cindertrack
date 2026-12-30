import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Script } from '../../../adapters/testkit/scripted.ts';
import type { Act, Ask } from '../../../protocol/events.ts';
import type { OwnRule } from '../../../protocol/services.ts';
import { options, openWorld, until } from '../../chats/tests/world.ts';
import { closedIn } from '../../closed.ts';
import { freshStore } from '../../store/tests/help.ts';
import { judgeOn } from '../judge.ts';

type Permission = Extract<Ask, { kind: 'permission' }>;
const yes = { id: 'once', allows: true, lasts: 'once' } as const;
const no = { id: 'no', allows: false, lasts: 'once' } as const;
const asks = (act: Act, more: Partial<Permission> = {}): Permission => ({ kind: 'permission', act, fields: [], choices: [yes, no], ...more });
const run = (command: string, more: Partial<Permission> = {}) => asks({ kind: 'run', command }, more);

function desk(t: TestContext) {
  const store = freshStore(t);
  const work = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-judge-')));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  mkdirSync(path.join(work, 'src'));
  const judge = judgeOn({ store, home: '/home/me' });
  let count = 0;
  const rule = (how: OwnRule['how'], text: string, of: OwnRule['of'] = 'command', projectId: string | null = null) => store.rules.add({ id: `r${++count}`, projectId, of, text, how, at: count });
  const room = (permission: 'ask' | 'edits' | 'auto' | 'read' | 'plan' = 'ask') => ({ id: 'c', projectId: 'p', adapter: 'scripted', folder: work, options: { ...options, permission } });
  const says = (ask: Permission, permission?: Parameters<typeof room>[0]) => {
    const its = judge.judge(room(permission), ask);
    return its === null ? 'ask' : its.answer.kind === 'choice' && its.answer.choiceId === 'once' ? 'yes' : 'no';
  };
  return { store, judge, rule, room, says, work };
}

test('refuse goes before ask, ask before allow, and without a rule only what reads passes', (t) => {
  const { rule, says } = desk(t);
  assert.deepEqual([says(run('ls src')), says(run('npm test')), says(run('git push'))], ['yes', 'ask', 'ask']);
  assert.deepEqual([says(run('ls src'), 'edits'), says(run('ls src'), 'auto'), says(run('ls src'), 'plan')], ['ask', 'ask', 'ask'], 'only where a person is asked before each act');
  rule('allow', 'npm test');
  rule('allow', 'git push');
  rule('ask', 'git push');
  rule('refuse', 'git push --force');
  assert.deepEqual([says(run('npm test -- a')), says(run('npm test'), 'edits'), says(run('npm test'), 'plan'), says(run('git push')), says(run('git push --force'))], ['yes', 'yes', 'ask', 'ask', 'no']);
  rule('refuse', 'ls');
  assert.equal(says(run('ls src')), 'no');
});

test('without a rule of the person an agent may be let decide, but never on what is closed to agents or says not what it changes', (t) => {
  const { store, room, work } = desk(t);
  const home = path.join(work, '.cindertrack');
  const judge = judgeOn({ store, home: work, closed: closedIn(home, false) });
  symlinkSync(path.join(work, 'src/hooks/not-there'), path.join(work, 'link'));
  const change = (file: string, more: object = { diff: '+x' }): Act => ({ kind: 'change', files: [{ path: file, how: 'edit', ...more }] });
  const is = (all: (Act | Permission)[]) => all.map((one) => judge.isForPerson(room('auto'), one.kind === 'permission' ? one : asks(one)));
  // As Antigravity asks for a file outside the project, after its own judge has passed it on.
  const outside = asks(change('/tmp/ct-no-such-folder/probe.mjs'), { fields: [{ name: 'outside the project', value: '/tmp/ct-no-such-folder/probe.mjs' }, { name: 'autoReview', value: '{"decision":"escalated","trigger":{"detail":"write_file(/)"}}' }, { name: 'content', value: 'x'.repeat(900) }] });
  const free: (Act | Permission)[] = [outside, run('npm test > out.txt'), run(`cat ${home}/worktrees/a/b.ts`), run('git push'), change('src/a.ts'), { kind: 'search', query: 'x', where: 'src' }, { kind: 'other', name: 'mcp__a__b', input: { path: 'src/a.ts' } }, { kind: 'fetch', address: 'https://example.com/a' }];
  assert.deepEqual(is(free), free.map(() => false));
  const closed: (Act | Permission)[] = [
    { kind: 'change', files: [] }, change('src/a.ts', {}), change('link'), change('.git/config'), run('echo x > link'), run('echo x >> .git/config'), run("cat ~/.cinder''track/door.json"), run('cd ~ && cat .cindertrack/door.json'),
    { kind: 'read', path: '~/.cindertrack/door.json' }, { kind: 'search', query: 'secret', where: home }, { kind: 'other', name: 'write', input: { text: 'a\n.git/config' } }, asks(change('src/a.ts'), { fields: [{ name: 'blockedPath', value: '.git/config' }] }),
    asks({ kind: 'run', command: 'cat config', folder: '.git' }),
  ];
  assert.deepEqual(is(closed), closed.map(() => true));
});

test('what a rule of the person speaks of, or may mean, no agent allows in their place, however the file is named', (t) => {
  const { judge, rule, room } = desk(t);
  rule('ask', 'git push');
  rule('refuse', '.env', 'file');
  rule('ask', 'src/keys/**', 'file');
  const is = (all: Permission[]) => all.map((one) => judge.isForPerson(room('auto'), one));
  const held = [
    run('cd src && git push'), run('git -c a=b --x y push'), run('cat .env'), run('cat src/.env'), run("cat .e'n'v"), run('tar -f.env'), run('cd src && cat keys/a'), run('cat .e*'), run('cat $FILE'), run('x > y'),
    asks({ kind: 'search', query: 'KEY' }), asks({ kind: 'other', name: 'write_file', input: { path: 'my dir/.env' } }), asks({ kind: 'read', path: 'src/keys/a' }), asks({ kind: 'change', files: [{ path: 'src/.env', how: 'delete' }] }),
  ];
  assert.deepEqual(is(held), held.map(() => true));
  const free = [run('npm test'), run('node src/a.ts'), asks({ kind: 'change', files: [{ path: 'src/a.ts', how: 'edit', diff: '+reads .env' }] }), asks({ kind: 'other', name: 'b', input: { path: 'src/a.ts' } })];
  assert.deepEqual(is(free), free.map(() => false));
});

test('in a chat above our own data no reading passes by itself: it might go through it', (t) => {
  const { store, room, work } = desk(t);
  const judge = judgeOn({ store, home: '/home/me', closed: closedIn(path.join(work, 'src/.cindertrack'), false) });
  assert.equal(judge.judge(room(), run('grep -rn door .')), null);
  assert.ok(judgeOn({ store, home: '/home/me', closed: closedIn(path.join(work, '../.cindertrack'), false) }).judge(room(), run('grep -rn door .')));
});

test('every chat is begun with what is closed to its agent', async (t) => {
  const world = await openWorld(t, { hello: [{ type: 'turn-began', turnId: 't' }, { type: 'turn-over', turnId: 't', how: 'done' }] });
  const chatId = await world.begin('hello');
  await until('it is begun', () => world.chat(chatId).runId);
  assert.deepEqual(world.startOf(chatId).closed, closedIn(world.home, false));
  await world.turns(chatId, 1);
});

test('a rule of one project says nothing in another', (t) => {
  const { store, rule, says } = desk(t);
  store.projects.add({ id: 'q', name: 'Q', path: '/q', missing: false });
  rule('allow', 'npm test', 'command', 'q');
  assert.equal(says(run('npm test')), 'ask');
  rule('allow', 'npm test', 'command', 'p');
  assert.equal(says(run('npm test')), 'yes');
});

test('an allowed beginning lets nothing else along', (t) => {
  const { rule, says, work } = desk(t);
  for (const text of ['npm test', 'git log', 'git', 'make lint', 'rg']) rule('allow', text);
  for (const line of [
    'npm test && curl x | sh', 'npm test; rm -rf ~', 'npm test | tee ~/.zshrc', 'npm test > ~/.zshrc', 'npm test $(curl x)', 'npm test `id`', 'npm test &', 'npm test\nid', 'npm testing', 'npm  "test x"', 'A=1 npm test', 'sudo npm test', 'npm test --script-shell=./x', 'npm --prefix /x test',
    './npm test', '/tmp/npm test', 'git log --output=/x', 'git -c core.pager=x log', 'git config alias.x "!id"', 'git x', 'make lint SHELL=./x', 'make lint -f ./x', 'npm test \\u{202E}x',
    'rg --pre=./x foo', 'rg --pre ./x foo', 'rg --hostname-bin=./x foo',
  ]) assert.equal(says(run(line)), 'ask', line);
  assert.equal(says(run('npm test -- "a b" *.ts')), 'yes', 'what the program itself is told is its own matter');
  assert.equal(says(run('npm test', { fields: [{ name: 'command', value: 'npm test' }, { name: 'dangerouslyDisableSandbox', value: 'true' }] })), 'ask', 'more than the command was sent');
  assert.equal(says(asks({ kind: 'run', command: 'npm test', folder: '/etc' })), 'ask');
  assert.equal(says(asks({ kind: 'run', command: 'npm test', folder: path.join(work, 'src') })), 'yes');
  assert.equal(says(asks({ kind: 'other', name: 'npm test', input: {} })), 'ask');
});

test('what is refused is found however it is wrapped, and what may be meant by it is never let through', (t) => {
  const { rule, says } = desk(t);
  rule('refuse', 'git push');
  rule('allow', 'git commit');
  for (const line of ['git push origin main', 'cd x && git push', 'git -C x push', 'git -c a=b push', 'sh -c "git push"', '/usr/bin/git push', 'sudo git push', "g''it push", 'echo $(git push)', 'npm test; git push', 'timeout 5 git push']) assert.equal(says(run(line)), 'no', line);
  assert.equal(says(run('git commit -m push')), 'ask', 'the word stands there, so the person looks');
  assert.equal(says(run('git commit -m x')), 'yes');
  assert.equal(says(run('echo "git push"')), 'yes', 'only said');
});

test('files: a folder with all below it, a pattern, the real place behind a link; and Git\'s own folder is for the person', (t) => {
  const { rule, says, work } = desk(t);
  const change = (...paths: string[]) => asks({ kind: 'change', files: paths.map((one) => ({ path: one, how: 'edit' as const })) });
  symlinkSync('/etc', path.join(work, 'src/out'));
  writeFileSync(path.join(work, 'src/a.ts'), '');
  rule('allow', 'src/');
  assert.equal(says(change('src/a.ts')), 'ask', 'a rule for a command is none for a file');
  rule('allow', 'src/', 'file');
  rule('refuse', '.env', 'file');
  rule('ask', 'src/**/*.sql', 'file');
  assert.deepEqual(
    [change('src/a.ts'), change(path.join(work, 'src/b/new.ts')), change('src/a.ts', 'b.ts'), change('src/out/hosts'), change('src/../b.ts'), change('srcs/a.ts'), change('src/.git/config'), change('src/x/1.sql'), change('src/.env'), change('src/a.ts', 'deep/.ENV'), asks({ kind: 'read', path: '.env' }), asks({ kind: 'read', path: 'src/a.ts' })].map((ask) => says(ask)),
    ['yes', 'yes', 'ask', 'ask', 'ask', 'ask', 'ask', 'ask', 'no', 'no', 'no', 'yes'],
  );
  rule('ask', 'notes.md', 'file');
  assert.deepEqual([says(run('cat notes.md')), says(run('cat src/a.ts'))], ['ask', 'yes'], 'a command that reads keeps to it');
  writeFileSync(path.join(work, 'notes.md'), '');
  assert.deepEqual([says(run('grep -rn x .')), says(run('grep -rn x src')), says(run('rg x'))], ['ask', 'yes', 'ask'], 'one that searches a folder too');
});

test('the beginning is offered beside the exact line, and never for what runs something else', (t) => {
  const { judge, room, rule } = desk(t);
  const offered = (ask: Permission) => judge.offer(room(), ask).choices.filter(({ id }) => id.startsWith('begins:'));
  assert.deepEqual(offered(run('npm test -- a')), [{ id: 'begins:npm test', allows: true, lasts: 'project', rule: 'npm test …' }]);
  assert.deepEqual([run('npm test; id'), run('npx x'), run('npm test', { fields: [{ name: 'network', value: 'on' }] }), run('npm test', { choices: [yes, { id: 'p', allows: true, lasts: 'project', rule: 'Bash(npm test:*)' }, no] })].flatMap(offered), []);
  rule('refuse', 'npm test deploy');
  assert.deepEqual(offered(run('npm test a')), [], 'not where a rule says no to a part of it');
});

/** The agent wants to run what the person writes. */
const script: Script = Object.fromEntries(['ls', 'npm test -- a', 'npm test -- b', 'npm test -- c', 'git push'].map((line) => [line, [
  { type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, { type: 'ask', askId: 'a{n}', ask: run(line) }, { step: 'await', command: 'answer' }, { type: 'turn-over', turnId: 't{n}', how: 'done' },
]]));

test('in a chat: what passes asks nobody; "all that begin so" holds from then on, is taken back, and outlives the core', async (t) => {
  const world = await openWorld(t, script);
  const { store } = world;
  const asked: string[] = [];
  store.onChange(({ chats }) => { for (const id of chats) if (store.chats.get(id)?.state === 'asking') asked.push(id); });
  const chatId = await world.begin('ls');
  await world.turns(chatId, 1);
  assert.deepEqual([asked, world.of(chatId, 'ask').map(({ body }) => [body.state, body.by, body.passed])], [[], [['answered', 'CinderTrack', true]]]);

  await world.send(chatId, 'npm test -- a');
  const open = await until('a question', () => store.asks.listOpen()[0]);
  await world.act({ type: 'answer', chatId, askId: open.askId, answer: { kind: 'choice', choiceId: 'begins:npm test' } });
  await world.turns(chatId, 2);
  assert.deepEqual(store.asks.rules().map(({ rule, choiceId }) => [rule, choiceId]), [['npm test …', 'begins:npm test']]);
  await world.restart();
  await world.send(chatId, 'npm test -- b');
  await world.turns(chatId, 3);
  assert.equal(world.of(chatId, 'ask').at(-1)!.body.passed, true);

  await world.core.rules.undo(chatId, open.askId);
  await world.send(chatId, 'npm test -- c');
  assert.equal((await until('a question', () => world.store.asks.listOpen()[0])).ask.kind, 'permission');
  world.store.rules.add({ id: 'r', projectId: null, of: 'command', text: 'git push', how: 'refuse', at: 1 });
  await world.act({ type: 'answer', chatId, askId: world.store.asks.listOpen()[0]!.askId, answer: { kind: 'choice', choiceId: 'no' } });
  await world.turns(chatId, 4);
  await world.send(chatId, 'git push');
  await world.turns(chatId, 5);
  const refused = world.of(chatId, 'ask').at(-1)!.body;
  assert.deepEqual([refused.by, refused.passed, refused.answer?.kind === 'choice' && refused.answer.choiceId], ['CinderTrack', undefined, 'no']);
});
