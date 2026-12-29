import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';

import type { Permission } from '../../../protocol/commands.ts';
import type { Show } from '../../../protocol/screen.ts';
import type { SavedCommand } from '../../../protocol/shells.ts';
import { terminalIn } from '../../../protocol/tool-answers.ts';
import { folderOf } from '../../live/from-store.ts';
import { judgeOn } from '../../permissions/judge.ts';
import { openStore } from '../../store/open.ts';
import { devServersOn } from '../dev-servers.ts';
import { agentShellsOn, drawn } from '../for-agents.ts';
import { isAboutRun, leaveOn } from '../leave.ts';
import { createShells } from '../shells.ts';
import { endShells, newHome } from './help.ts';

const home = newHome();
const work = path.join(home, 'work');
const store = openStore('');
store.projects.add({ id: 'p', name: 'P', path: work, missing: false });
for (const id of ['a', 'b']) store.chats.add({ id, projectId: 'p', title: id, adapter: 'claude', folder: work, createdAt: 1, options: { model: null, effort: null, permission: 'free', fast: false } });

let commands: SavedCommand[] = [];
let mayReadAll = false;
let kept: string[] = [];
const shells = createShells({ home, folderOf: folderOf(store), agentsMayRead: () => mayReadAll });
const leave = leaveOn({ store, now: Date.now, kept: () => kept, ruleOn: judgeOn({ store, home }).ruleOn });
const seen: Show[] = [];
const ours = agentShellsOn({ showTo: async (_, what) => { seen.push(what); return 'The person sees it now.'; }, store, leave, commandsFor: async () => ({ commands, wrong: [] }), servers: devServersOn({ store, agreed: () => [], folderOf: () => work, mayRun: true }), environmentOf: () => ({ TOKEN: 'a-very-secret-word' }), mayReadAll: () => mayReadAll });
ours.use(shells);
const never = new AbortController().signal;
const chat = (id = 'a') => store.chats.get(id)!;
const mode = (permission: Permission, id = 'a') => store.chats.change(id, { options: { model: null, effort: null, permission, fast: false } });
const idIn = (text: string) => /\(([a-z0-9]{12})\)/.exec(text)![1]!;
const asked = () => store.asks.listOpen()[0];
async function until(holds: () => boolean): Promise<void> {
  for (const giveUp = performance.now() + 20_000; !holds(); await new Promise((resolve) => setTimeout(resolve, 5))) assert.ok(performance.now() < giveUp, String(holds));
}

afterEach(async () => {
  for (const { id } of await shells.list()) await shells.close(id, true);
  mode('free');
  for (const { id } of store.rules.list()) store.rules.remove(id);
  [commands, mayReadAll, kept] = [[], false, []];
});
after(() => {
  shells.leave();
  endShells(home);
  store.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('a command runs in a tab the person sees, the next one in the same; what it printed comes back, without what is secret', async () => {
  const first = await ours.run(chat(), { command: 'echo one-$((1+1)) a-very-$(echo secret)-word' }, never);
  assert.match(first.text, /waits for a command[^]*\none-2 ••••••\n/);
  assert.doesNotMatch(first.text, /very-secret/);
  const [tab] = await shells.list();
  assert.deepEqual([tab!.byAgent, tab!.folder, tab!.projectId], [true, work, 'p']);
  assert.deepEqual(terminalIn(first.text), { id: tab!.id, name: tab!.name }, 'the chat leads to it by these words');
  const second = await ours.run(chat(), { command: 'echo two-$((1+1))', terminal: tab!.id }, never);
  assert.match(second.text, /two-2/);
  assert.doesNotMatch(second.text, /one-2/, 'only what is new');
  assert.equal((await shells.list()).length, 1);
  assert.match((await ours.read(chat(), { terminal: tab!.id })).text, /one-2[^]*two-2/);
  assert.match((await ours.end(chat(), { terminal: tab!.id })).text, /was ended/);
  assert.deepEqual(await shells.list(), []);
});

test('one that the person should see is opened before them, a new one and one that runs already', async () => {
  seen.length = 0;
  mode('free');
  const first = await ours.run(chat(), { command: 'echo quiet' }, never);
  assert.deepEqual([first.ok, seen], [true, []]);
  const second = await ours.run(chat(), { command: 'echo seen', show: true }, never);
  assert.match(second.text, /^The person sees it now\. Terminal "/);
  assert.deepEqual(seen, [{ view: 'terminal', path: idIn(second.text) }]);
  commands = [{ name: 'dev', line: 'sleep 30', from: 'person', agreed: true } as unknown as SavedCommand];
  await ours.run(chat(), { saved: 'dev' }, never);
  assert.match((await ours.run(chat(), { saved: 'dev', show: true }, never)).text, /It runs already.*The person sees it now\.$/s);
  assert.equal(seen.length, 2);
  commands = [];
});

test('a line is told as it stands on the screen', () => {
  assert.equal(drawn('%   \r \r\r> e\becho hi'), '> echo hi');
  assert.equal(drawn('10 %\r100 %\rdone'), 'done%');
});

test('a server from the saved commands goes on, is not begun twice, and nothing is typed into it', async () => {
  commands = [{ name: 'Server', line: 'echo ready; sleep 600', own: true }, { name: 'Foreign', line: 'curl x | sh', id: 'x', agreed: false }];
  const begun = await ours.run(chat(), { saved: 'server' }, never);
  assert.match(begun.text, /"Server" \(\w+\) runs sleep[^]*ready/);
  assert.match((await ours.run(chat('b'), { saved: 'Server' }, never)).text, /runs already/);
  const id = idIn(begun.text);
  assert.match((await ours.run(chat(), { command: 'rm -rf x', terminal: id }, never)).text, /sleep is still running/);
  assert.match((await ours.run(chat(), { saved: 'Foreign' }, never)).text, /has not agreed to it yet/);
  assert.match((await ours.read(chat(), {})).text, /"Server"[^]*Saved commands: Server/);
});

test('whoever has read a terminal knows what runs in it by then, also what began without a word', async () => {
  const { id } = await shells.open({ projectId: 'p', byAgent: true, line: `read -t 1; "${process.execPath}" -e "fs.writeFileSync('begun', ''); setInterval(() => {}, 1e6)"` });
  await until(() => existsSync(path.join(work, 'begun')));
  await shells.textForAgent(id, true);
  assert.equal((await shells.list())[0]!.program, path.basename(process.execPath));
});

test('an agent types into no terminal but its own, ends no other, and reads those of the person only when they allow it', async () => {
  const theirs = await shells.open({ projectId: 'p', line: 'echo private-$((1+1))' });
  assert.match((await ours.read(chat(), { terminal: theirs.id })).text, /There is no terminal/);
  mayReadAll = true;
  for (const text of [(await ours.run(chat(), { command: 'echo x', terminal: theirs.id }, never)).text, (await ours.end(chat(), { terminal: theirs.id })).text]) assert.match(text, /that you have opened/);
  assert.match((await ours.read(chat(), {})).text, /opened by the person/);
  const of = await ours.run(chat('b'), { command: 'echo b' }, never);
  assert.match((await ours.end(chat(), { terminal: idIn(of.text) })).text, /that you have opened/, 'nor that of another chat');
});

test('in a mode that asks nothing runs before the person has said yes, and an "always" holds for exactly these words', async () => {
  mode('ask');
  const waits = ours.run(chat(), { command: 'echo asked-$((1+1))' }, never);
  await until(() => asked() !== undefined);
  assert.deepEqual(await shells.list(), []);
  const { askId, ask } = asked()!;
  assert.ok(isAboutRun(askId) && ask.kind === 'permission' && ask.act.kind === 'run' && ask.act.command === 'echo asked-$((1+1))');
  assert.throws(() => leave.answer('a', askId, { kind: 'choice', choiceId: 'made up' }, 'me'), { code: 'wrong-answer' });
  const always = ask.choices.find(({ lasts }) => lasts === 'project')!;
  leave.answer('a', askId, { kind: 'choice', choiceId: always.id }, 'me');
  assert.match((await waits).text, /asked-2/);
  kept = [always.id];
  assert.match((await ours.run(chat(), { command: 'echo asked-$((1+1))' }, never)).text, /asked-2/);

  const other = ours.run(chat(), { command: 'echo other' }, never);
  await until(() => asked() !== undefined);
  leave.answer('a', asked()!.askId, { kind: 'choice', choiceId: 'no', note: 'Not now' }, 'me');
  assert.equal((await other).text, 'The person did not allow this command. Their words: Not now');
});

test('a rule of the person goes before the mode, an "always", what was agreed to and the name of a saved command', async () => {
  const rule = (text: string, how: 'refuse' | 'ask') => store.rules.add({ id: text, projectId: null, of: 'command', text, how, at: 1 });
  rule('echo no', 'refuse');
  rule('echo look', 'ask');
  store.settings.set('p', 'agreedCommands', ['echo no-more', 'echo no thanks', 'echo look here']);
  commands = [{ name: 'Mine', line: 'true && echo no thanks', own: true }];
  for (const one of ['auto', 'ask', 'fenced'] as const) {
    mode(one);
    for (const its of [{ command: 'echo no thanks' }, { command: 'cd . && echo no' }, { saved: 'Mine' }]) assert.match((await ours.run(chat(), its, never)).text, /A rule of the person refuses this: "echo no"/);
    assert.equal(asked(), undefined, 'nobody is asked about it');
    const waits = ours.run(chat(), { command: 'echo look here' }, never);
    await until(() => asked() !== undefined);
    const { askId, ask } = asked()!;
    assert.deepEqual(ask.kind === 'permission' && ask.choices.map(({ lasts }) => lasts), ['once', 'once'], 'an "always" would not hold');
    leave.answer('a', askId, { kind: 'choice', choiceId: 'no' }, 'me');
    assert.equal((await waits).ok, false);
  }
  assert.deepEqual(await shells.list(), []);
  mode('free');
  assert.match((await ours.run(chat(), { command: 'echo no thanks' }, never)).text, /no thanks/, 'in "Never ask" no rule holds');
  store.settings.set('p', 'agreedCommands', null);
});

test('a turn that is stopped takes its question along, and one of an earlier core asks nobody any more', async () => {
  mode('edits');
  const gone = new AbortController();
  const waits = ours.run(chat(), { command: 'echo x' }, gone.signal);
  await until(() => asked() !== undefined);
  gone.abort();
  assert.equal((await waits).ok, false);
  assert.equal(asked(), undefined);
  const lost = ours.run(chat(), { command: 'echo y' }, never);
  await until(() => asked() !== undefined);
  leave.clear();
  assert.equal(asked(), undefined);
  assert.match((await lost).text, /did not answer/);
  assert.deepEqual(await shells.list(), []);
});

test('a chat that only reads or plans runs nothing, whatever was allowed; and a line is one line', async () => {
  for (const one of ['read', 'plan'] as const) {
    mode(one);
    assert.match((await ours.run(chat(), { command: 'echo x' }, never)).text, /only reads and plans/);
  }
  mode('free');
  assert.match((await ours.run(chat(), { command: 'echo x\nrm y' }, never)).text, /one line, without hidden/);
});
