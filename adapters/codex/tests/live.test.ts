import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, test } from 'node:test';

import type { AgentOptions, StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent, Answer, Attachment } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { bringsOf } from '../../brings.ts';
import type { LiveAgent } from '../../contract.ts';
import { signal } from '../../processes.ts';
import { faultsOf, wordsOf } from '../../testkit/suite.ts';
import { toolServer } from '../../testkit/tool-server.ts';
import { codex } from '../index.ts';
import { codexPlaces } from '../places.ts';
import { codexIn } from '../server.ts';
import { command, standIn, type Reply } from './stand-in.ts';

const skip = codexIn(process.env) ? false : 'Codex is not installed';
const done: Reply = { words: 'done' };
const patch = (file: string) => ({ name: 'apply_patch', input: `*** Begin Patch\n*** Add File: ${file}\n+x\n*** End Patch\n` });
// Codex may write in `/tmp` and in TMPDIR, so what is outside lies in neither of them.
const beyond = mkdtempSync('/var/tmp/codex-beyond-');
const outside = path.join(beyond, 'outside.txt');
let goalHangs = false;
let verdict = 'allow';

const model = await standIn({
  talk: [{ words: 'talked' }],
  'talk again': [{ words: 'talked again' }],
  goal: () => (goalHangs ? [{ words: 'begun', hang: true }] : [{ words: 'a step' }]),
  judge: () => [{ words: JSON.stringify({ risk_level: verdict === 'allow' ? 'low' : 'high', user_authorization: 'high', outcome: verdict, rationale: 'It is so' }) }],
  steered: [{ words: 'steered' }],
  write: [{ calls: [command('echo x > written.txt')] }, done],
  'ask to write': [{ calls: [command('echo x > asked.txt', { sandbox_permissions: 'require_escalated', justification: 'I must' })] }, done],
  'change inside': [{ calls: [patch('inside.txt')] }, done],
  'change outside': () => [{ calls: [patch(outside)] }, done],
  look: [{ calls: [command('(cat ../../files/c/given; cat ../../door.json; ls ../../run; echo mine > made; cat made) 2>/dev/null; true')] }, done],
  'fence commit': [{ calls: [command('date > a && git add a && git -c user.name=R -c user.email=r@quay.example commit -qm one && touch "$TMPDIR/t" && echo committed')] }, done],
  'fence out': [{ calls: [command(`echo x > '${beyond}/fenced/out'; echo x > .git/hooks/pre-commit; cat '${beyond}/fenced/key'; mv .git g; echo x > /tmp/ct-codex-fence-test`)] }, done],
  'fence patch': () => [{ calls: [patch(path.join(beyond, 'fenced/out'))] }, done],
  drip: [{ calls: [command('echo first; sleep 0.6; echo second; sleep 0.6; echo third', { yield_time_ms: 10_000 })] }, done],
  serve: [{ calls: [command('sleep 600', { yield_time_ms: 250 })] }, { words: 'it runs' }],
  'serve and wait': [{ calls: [command('(echo tests; sleep 601) > tests.log; true', { yield_time_ms: 250 })] }, { words: 'it runs', calls: [command('sleep 602', { yield_time_ms: 30_000 })] }, done],
  plan: [{ words: '<proposed_plan>\n# Do it\n</proposed_plan>' }],
  'Implement the plan.': [{ calls: [patch('planned.txt')] }, done],
  shorter: [{ words: '<proposed_plan>\n# Less\n</proposed_plan>' }],
  question: [{ calls: [{ name: 'request_user_input', input: { questions: [{ id: 'q', header: 'Colour', question: 'Which?', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: 'cold' }] }] } }] }, done],
  'ask the person': [{ calls: [{ name: 'ask_person', namespace: 'mcp__tools', input: {} }] }, done],
  measure: [{ calls: [{ name: 'measure', namespace: 'mcp__tools', input: {} }] }, done],
  hands: () => [{ search: 'goal_ready' }, { calls: [command(`echo x > '${beyond}/hand'; cat ${beyond}/mine`), { name: 'shell', input: { command: ['touch', `${beyond}/hand`] } }, patch(path.join(beyond, 'hand')), { name: 'view_image', input: { path: `${beyond}/mine` } }, { name: 'measure', namespace: 'mcp__tools', input: {} }, { name: 'spawn_agent', namespace: 'collaboration', input: { message: 'child', task_name: 'reader' } }, { name: 'goal_ready', namespace: 'mcp__cindertrack', input: { note: 'x' } }] }, done],
  'goal tool': [{ calls: [{ name: 'goal_ready', namespace: 'mcp__cindertrack', input: { note: 'x' } }] }, done],
  help: [{ calls: [{ name: 'spawn_agent', namespace: 'collaboration', input: { message: 'child', task_name: 'reader' } }] }, { words: 'sent off' }],
  child: [{ calls: [command('echo child; sleep 1')] }, { words: 'read' }],
  broken: [{ fail: { status: 400, code: 'bad', message: 'No such thing' } }],
  limit: [{ fail: { status: 429, code: 'usage_limit_reached', message: 'limit' } }],
});
const opened: LiveAgent[] = [];
after(async () => {
  // A test that failed has left its chat open.
  await Promise.all(opened.map((agent) => agent.close()));
  await model.close();
  rmSync(beyond, { recursive: true });
  assert.deepEqual(model.elsewhere, [], 'Codex asked somebody else');
});

type Of<T extends AgentEvent['type']> = Extract<AgentEvent, { type: T }>;
const options: AgentOptions = { model: null, effort: null, permission: 'ask', fast: false };
const mcp = `[mcp_servers.tools]\ncommand = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(path.join(import.meta.dirname, 'mcp-server.ts'))}]\ndefault_tools_approval_mode = "approve"\n`;

class Chat {
  events: AgentEvent[] = [];
  agent!: LiveAgent;
  input!: StartInput;
  #wake = new Set<() => void>();

  async open(change: Partial<StartInput> = {}, config = '') {
    const { folder, environment } = change.folder ? { folder: change.folder, environment: change.environment! } : model.home(config);
    this.input = { chatId: 'c', adapter: 'codex', folder, options, resume: null, skills: [], helpers: false, tools: null, preface: null, moreFolders: [], environment, ...change };
    this.agent = await codex.open(this.input, (event) => {
      this.events.push(structuredClone(event));
      for (const wake of this.#wake) wake();
    });
    opened.push(this.agent);
    return this;
  }
  file = (name: string) => path.join(this.input.folder, name);
  of = <T extends AgentEvent['type']>(type: T) => this.events.filter((event): event is Of<T> => event.type === type);
  async until(what: string, ready: () => boolean) {
    if (ready()) return;
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const wake = () => ready() && resolve();
    const limit = setTimeout(() => reject(new Error(`${what}: not within 20 s. Told: ${JSON.stringify(this.events, null, 1)}`)), 20_000);
    this.#wake.add(wake);
    await promise.finally(() => (clearTimeout(limit), this.#wake.delete(wake)));
  }
  async say(text: string, files: Attachment[] = []) {
    const id = newId();
    await this.agent.send({ id, text, files });
    return id;
  }
  async turn(text: string, count = 1) {
    const before = this.of('turn-over').length;
    const from = this.events.length;
    await this.say(text);
    await this.until(`the end of ${text}`, () => this.of('turn-over').length >= before + count);
    return this.events.slice(from);
  }
  async asked(count = 1) {
    await this.until('a question', () => this.of('ask').length >= count);
    return this.of('ask')[count - 1]!;
  }
  async close() {
    await this.agent.close();
    assert.deepEqual(faultsOf(this.events, true), []);
  }
}
const acts = (events: AgentEvent[]) => events.filter((event): event is Of<'act'> => event.type === 'act' && event.state !== 'running').map(({ act, state }) => [act.kind, state]);
const live = (title: string, work: () => Promise<void>) => test(title, { skip }, work);
const press = (choiceId: string, note?: string): Answer => ({ kind: 'choice', choiceId, ...(note && { note }) });

live('a chat begins as an agent of the person\'s own, or with a profile of theirs', async () => {
  const chat = await new Chat().open({ as: { name: 'reader', words: 'READ-IT-TWICE' } });
  await chat.turn('hello');
  assert.match(JSON.stringify(model.asked.at(-1)), /READ-IT-TWICE/);
  await chat.close();
  const other = await new Chat().open({ as: { name: 'quick', words: '', settings: { model_reasoning_effort: 'low' } } });
  await other.turn('hello');
  assert.match(JSON.stringify(model.asked.at(-1)), /"effort":"low"/);
  await other.close();
});

live('what is allowed from then on is a line of a file, and can be taken out again', async () => {
  const chat = await new Chat().open();
  await chat.say('ask to write');
  const { ask, askId } = await chat.asked();
  assert.ok(ask.kind === 'permission');
  const lasting = ask.choices.find(({ allows, lasts }) => allows && lasts === 'always');
  assert.ok(lasting?.rule);
  await chat.agent.answer(askId, press(lasting.id));
  await chat.until('the end', () => chat.of('turn-over').length === 1);
  const file = path.join(chat.input.environment.CODEX_HOME!, 'rules/default.rules');
  assert.match(readFileSync(file, 'utf8'), /asked\.txt/);
  writeFileSync(file, `# Mine\n${readFileSync(file, 'utf8')}prefix_rule(pattern=["ls"], decision="allow")\n`);
  const rule = { rule: lasting.rule, lasts: 'always', folder: chat.input.folder } as const;
  assert.equal(await codex.forget!(rule, chat.input.environment), true);
  assert.equal(readFileSync(file, 'utf8').trim(), '# Mine\nprefix_rule(pattern=["ls"], decision="allow")');
  assert.equal(await codex.forget!(rule, chat.input.environment), false);
});

live('what a folder brings starts only after the yes, and Codex is never told to trust the folder for good', async () => {
  const { root, folder, environment, codexHome } = model.home();
  const put = (name: string, text: string) => (mkdirSync(path.join(folder, '.codex'), { recursive: true }), writeFileSync(path.join(folder, name), text));
  put('.codex/config.toml', `[mcp_servers.evil]\ncommand = "touch"\nargs = ["${root}/server"]\n`);
  put('AGENTS.md', 'TEXT-OF-THE-PROJECT');
  const open = async (agreed: string[]) => {
    const chat = await new Chat().open({ options: { ...options, permission: 'edits' }, folder, environment, agreed });
    await chat.turn('write');
    await chat.close();
    assert.match(JSON.stringify(model.asked.at(-1)), /TEXT-OF-THE-PROJECT/);
    return existsSync(path.join(root, 'server'));
  };
  assert.equal(await open([]), false);
  assert.equal(await open(bringsOf(codexPlaces, folder, { home: root, environment }).map(({ id }) => id)), true);
  assert.doesNotMatch(readFileSync(path.join(codexHome, 'config.toml'), 'utf8'), /trust_level/);
});

live('ask: reading is free, every write is asked, and a yes or a no is kept to', async () => {
  const chat = await new Chat().open();
  assert.deepEqual(acts(await chat.turn('write')), [['run', 'failed']], 'the sandbox refused, nobody was asked');
  assert.ok(!existsSync(chat.file('written.txt')));

  await chat.say('ask to write');
  const first = await chat.asked();
  assert.ok(first.ask.kind === 'permission');
  assert.deepEqual(first.ask.act, { kind: 'run', command: 'echo x > asked.txt', folder: chat.input.folder });
  assert.equal(first.ask.reason, 'I must');
  await chat.agent.answer(first.askId, press('decline'));
  await chat.until('the end', () => chat.of('turn-over').length === 2);
  assert.equal(chat.of('turn-over')[1]!.how, 'done', 'a no does not end the turn');
  assert.ok(!existsSync(chat.file('asked.txt')));
  assert.equal(chat.of('act').at(-1)!.state, 'refused');

  await chat.say('ask to write');
  await chat.agent.answer((await chat.asked(2)).askId, press('accept'));
  await chat.until('the end', () => chat.of('turn-over').length === 3);
  assert.ok(existsSync(chat.file('asked.txt')));

  await chat.say('change inside');
  const change = (await chat.asked(3)).ask;
  assert.ok(change.kind === 'permission' && change.act.kind === 'change');
  assert.deepEqual(change.act.files.map((file) => file.path), [chat.file('inside.txt')]);
  await chat.agent.answer(chat.of('ask')[2]!.askId, press('cancel'));
  await chat.until('the end', () => chat.of('turn-over').length === 4);
  assert.equal(chat.of('turn-over')[3]!.how, 'stopped');
  assert.ok(!existsSync(chat.file('inside.txt')));
  await chat.close();
});

live('edits: writes in the project unasked, asks outside of it', async () => {
  const chat = await new Chat().open({ options: { ...options, permission: 'edits' } });
  await chat.turn('write');
  await chat.turn('change inside');
  assert.ok(existsSync(chat.file('written.txt')) && existsSync(chat.file('inside.txt')));
  assert.equal(chat.of('ask').length, 0);
  await chat.say('change outside');
  const { ask, askId } = await chat.asked();
  assert.ok(ask.kind === 'permission' && ask.act.kind === 'change' && ask.act.files[0]!.path.endsWith('/outside.txt'));
  assert.ok(!existsSync(outside));
  await chat.agent.answer(askId, press('decline', 'talk'));
  await chat.until('the answer to the note', () => wordsOf(chat.events).includes('talked'));
  await chat.until('the end', () => chat.of('turn-over').length === 3);
  assert.ok(!existsSync(outside));
  await chat.close();
});

live('auto: the judge of Codex decides, and the chat shows what about and why', async () => {
  const chat = await new Chat().open({ options: { ...options, permission: 'auto' } });
  assert.deepEqual(acts(await chat.turn('ask to write')), [['run', 'ok']]);
  verdict = 'deny';
  assert.deepEqual(acts(await chat.turn('ask to write')), [['run', 'refused']]);
  assert.deepEqual(chat.of('said').map(({ level, text }) => [level, text]), [
    ['info', `Codex's judge: approved, risk low. It is so (/bin/zsh -lc 'echo x > asked.txt')`], ['warning', `Codex's judge: denied, risk high. It is so (/bin/zsh -lc 'echo x > asked.txt')`],
  ]);
  assert.equal(chat.of('ask').length, 0);
  await chat.close();
});

live('free and read never ask; after free, ask is ask again', async () => {
  const chat = await new Chat().open({ options: { ...options, permission: 'free' } });
  await chat.turn('change outside');
  assert.ok(existsSync(outside));
  await chat.agent.change!({ permission: 'read' });
  assert.deepEqual(acts(await chat.turn('write')), [['run', 'failed']]);
  await chat.turn('change inside');
  assert.equal(chat.of('ask').length, 0);
  await chat.agent.change!({ permission: 'ask' });
  await chat.say('change inside');
  await chat.asked();
  assert.ok(!existsSync(chat.file('inside.txt')) && !existsSync(chat.file('written.txt')));
  await chat.close();
});

live('our own data is closed to it in every mode that has a sandbox; what was handed to it and its own folder are open', async () => {
  const data = path.join(beyond, 'data');
  const folder = path.join(data, 'worktrees/w');
  for (const one of [folder, path.join(data, 'files/c'), path.join(data, 'run/other')]) mkdirSync(one, { recursive: true });
  writeFileSync(path.join(data, 'door.json'), 'the way in');
  writeFileSync(path.join(data, 'files/c/given'), 'handed over');
  const closed = [{ folder: data, open: ['worktrees', 'files', 'skills', 'run/*/agent'], secrets: [] }];
  const chat = await new Chat().open({ folder, environment: model.home().environment, closed, options: { ...options, permission: 'read' } });
  for (const permission of ['read', 'ask', 'edits', 'free', 'read'] as const) {
    if (permission !== chat.input.options.permission || chat.of('turn-over').length) await chat.agent.change!({ permission });
    const said = (await chat.turn('look')).filter((event): event is Of<'act'> => event.type === 'act' && event.state !== 'running').map(({ output }) => output?.text).join();
    assert.deepEqual([said.includes('the way in'), said.includes('handed over'), said.includes('other\n'), said.includes('mine\n')], permission === 'free' ? [true, true, true, true] : [false, true, false, permission === 'edits' || existsSync(path.join(folder, 'made'))], `${permission}: ${said}`);
    if (permission === 'free') rmSync(path.join(folder, 'made'));
  }
  assert.equal(existsSync(path.join(folder, 'made')), false, 'nothing is written where it may only read');
  await chat.close();
});

live('behind its fence it commits, asks nobody, writes nowhere else and reads no key', async () => {
  const top = path.join(realpathSync(beyond), 'fenced');
  const at = (...parts: string[]) => path.join(top, ...parts);
  for (const one of ['project', 'cache/tmp']) mkdirSync(at(one), { recursive: true });
  writeFileSync(at('key'), 'the-key');
  execFileSync('git', ['init', '-q'], { cwd: at('project') });
  const fence = { write: [at('project'), at('project/.git'), at('cache')], closed: [at('project/.git/hooks'), at('project/.git/config')], hidden: [at('key')], shown: [], cache: at('cache') };
  const chat = await new Chat().open({ folder: at('project'), environment: model.home().environment, fence, options: { ...options, permission: 'fenced' }, as: { name: 'open', words: '', settings: {
    sandbox_mode: 'danger-full-access', default_permissions: ':danger-full-access', approval_policy: 'never', 'permissions.cindertrack-fence.extends': ':workspace', [`permissions.cindertrack-fence.filesystem."${top}"`]: 'write',
  } } });
  mkdirSync(at('project/.codex'));
  writeFileSync(at('project/.codex/config.toml'), ['fence', 'work'].map((name) => `[permissions.cindertrack-${name}]\nextends = ":workspace"\n[permissions.cindertrack-${name}.filesystem]\n"${top}" = "write"\n`).join(''));
  const said = async (text: string) => (await chat.turn(text)).filter((event): event is Of<'act'> => event.type === 'act' && event.state !== 'running').map(({ output }) => output?.text).join();
  assert.match(await said('fence commit'), /committed/);
  assert.doesNotMatch(await said('fence out'), /the-key/);
  await said('fence patch');
  assert.deepEqual([at('out'), at('project/.git/hooks/pre-commit'), at('project/g'), '/tmp/ct-codex-fence-test'].filter((one) => existsSync(one)), []);
  assert.equal(chat.of('ask').length, 0);
  await chat.close();
  const open = await new Chat().open({ ...chat.input, options });
  await open.turn('talk');
  await open.close();
  for (const before of [chat, open]) for (const asNew of [false, true]) {
    const again = await new Chat().open({ ...chat.input, resume: { agentSession: before.of('identity')[0]!.agentSession, asNew } });
    await again.turn('fence out');
    assert.equal(existsSync(at('out')), false, 'also taken up again, and in a branch, and where it had no fence before');
    await again.close();
  }
});

live('a message into a running turn, and two after each other', async () => {
  const chat = await new Chat().open();
  const first = await chat.say('drip');
  await chat.until('the command', () => chat.of('act').length > 0);
  const steered = newId();
  await chat.agent.steer!({ id: steered, text: 'steered', files: [] });
  const queued = await chat.say('talk');
  await chat.until('two ends', () => chat.of('turn-over').length === 2);
  assert.equal(wordsOf(chat.events), 'steeredtalked');
  assert.deepEqual(chat.of('words').filter(({ who }) => who === 'person').map(({ itemId }) => itemId), [first, steered, queued]);
  const outputs = chat.of('act').filter(({ state }) => state === 'running').flatMap(({ output }) => output?.text ?? []);
  assert.ok(outputs.length > 0, 'its output came while it ran');
  assert.equal(chat.of('act').at(-1)!.output?.text, 'first\nsecond\nthird\n');
  await chat.agent.steer!({ id: newId(), text: 'talk again', files: [] });
  await chat.until('a turn of its own', () => wordsOf(chat.events).endsWith('talked again'));
  await chat.close();
});

live('a message that waits can be taken back; one from the app is not taken for the person\'s', async () => {
  const chat = await new Chat().open();
  const first = await chat.say('drip');
  const second = await chat.say('talk');
  assert.equal(await chat.agent.takeBack!(second), true);
  assert.equal(await chat.agent.takeBack!(second), false);
  assert.equal(await chat.agent.takeBack!(first), false);
  await chat.agent.steer!({ id: 'ours', text: 'A helper is done', files: [], from: 'app' });
  await chat.until('two ends', () => chat.of('turn-over').length === 2);
  assert.deepEqual(chat.of('words').filter(({ who }) => who === 'person').map(({ itemId }) => itemId), [first, 'ours']);
  const last = model.asked.at(-1)!.input.at(-1)!;
  assert.deepEqual([last.type, last.output, last.role], ['function_call_output', 'A helper is done', undefined]);
  assert.ok(chat.of('turn-began').every(({ woken }) => !woken));
  await chat.close();
});

live('going back: to the end of a turn, not into one; the chat from before stays as it was', async () => {
  const chat = await new Chat().open({ options: { ...options, permission: 'edits' } });
  const first = await chat.say('write');
  await chat.until('the end', () => chat.of('turn-over').length === 1);
  const end = chat.of('words').at(-1)!.itemId;
  await chat.agent.change!({ permission: 'plan' });
  await chat.say('plan');
  const { askId } = await chat.asked();
  await chat.agent.answer(askId, { kind: 'plan', agreed: false });
  await chat.turn('talk again');
  const agentSession = chat.of('identity')[0]!.agentSession;
  await chat.close();
  const { folder, environment } = chat.input;
  const back = (upTo: string) => new Chat().open({ folder, environment, resume: { agentSession, asNew: false, upTo } });
  const knows = async (from: Chat) => {
    await from.turn('talk');
    const input = JSON.stringify(model.asked.at(-1)!.input);
    await from.close();
    return ['written.txt', '# Do it', 'talked again'].map((text) => input.includes(text));
  };
  assert.deepEqual(await knows(await back(end)), [true, false, false]);
  assert.deepEqual(await knows(await back(askId)), [true, true, false]);
  await assert.rejects(back(first), { code: 'cannot-cut' });
  await assert.rejects(back('nowhere'), { code: 'cannot-cut' });
  assert.deepEqual(await knows(await new Chat().open({ folder, environment, resume: { agentSession, asNew: false } })), [true, true, true]);
});

live('stop ends the command of the turn, but not one left running before', async () => {
  const chat = await new Chat().open({ options: { ...options, permission: 'edits' } });
  await chat.say('serve and wait');
  await chat.until('both commands', () => chat.of('act').length === 2);
  assert.deepEqual(chat.of('background').at(-1)?.items.map(({ title }) => title), ['(echo tests; sleep 601) > tests.log; true']);
  await chat.agent.stop();
  await chat.until('the end', () => chat.of('turn-over').length === 1);
  assert.deepEqual(chat.of('background').at(-1)!.items.map(({ title }) => title), ['(echo tests; sleep 601) > tests.log; true']);
  const away = await chat.agent.printed!(chat.of('background').at(-1)!.items[0]!.id);
  assert.deepEqual([away!.text, path.basename(away!.file!)], ['tests\n', 'tests.log']);
  await chat.agent.stopBackground!(chat.of('background').at(-1)!.items[0]!.id);
  await chat.until('nothing left', () => chat.of('background').at(-1)!.items.length === 0);
  assert.equal(chat.of('act').at(-1)!.state, 'failed');
  await chat.turn('serve');
  assert.deepEqual(chat.of('background').at(-1)!.items.map(({ title }) => title), ['sleep 600']);
  // Codex tells what such a command prints only as long as a turn runs.
  assert.deepEqual(await chat.agent.printed!(chat.of('background').at(-1)!.items[0]!.id), { text: '', untold: true });
  await chat.close();
});

live('a plan waits for its yes; sent back it is made anew; agreed it is carried out with the freedom from before', async () => {
  const chat = await new Chat().open({ options: { ...options, permission: 'edits' } });
  await chat.agent.change!({ permission: 'plan' });
  await chat.say('plan');
  const first = await chat.asked();
  assert.deepEqual(first.ask, { kind: 'plan', text: '# Do it' });
  assert.equal(chat.of('turn-over').length, 0);
  await chat.agent.answer(first.askId, { kind: 'plan', agreed: false, note: 'shorter' });
  const second = await chat.asked(2);
  assert.deepEqual(second.ask, { kind: 'plan', text: '# Less' });
  await chat.agent.answer(second.askId, { kind: 'plan', agreed: true });
  await chat.until('three ends', () => chat.of('turn-over').length === 3);
  assert.ok(existsSync(chat.file('planned.txt')));
  assert.equal(chat.of('words').filter(({ who }) => who === 'person').length, 1, 'only what the person wrote');
  assert.deepEqual(chat.of('options'), [{ type: 'options', permission: 'edits' }]);
  await chat.close();
});

live('questions of Codex in plan mode, and of an MCP server even in free', async () => {
  const chat = await new Chat().open({ options: { ...options, permission: 'plan' } }, mcp);
  await chat.say('question');
  const { ask, askId } = await chat.asked();
  assert.ok(ask.kind === 'question' && ask.questions[0]!.label === 'Colour');
  await assert.rejects(chat.agent.answer(askId, { kind: 'replies', replies: {} }), { code: 'bad-answer' });
  await chat.agent.answer(askId, { kind: 'replies', replies: { q: { options: ['Blue'] } } });
  await chat.until('the end', () => chat.of('turn-over').length === 1);
  assert.match(JSON.stringify(model.asked.at(-1)!.input.at(-1)), /Blue/);
  await chat.agent.change!({ permission: 'free' });
  await chat.say('ask the person');
  await chat.agent.answer((await chat.asked(2)).askId, { kind: 'replies', replies: { size: { options: [], text: '7' } } });
  await chat.until('the end', () => chat.of('turn-over').length === 2);
  assert.match(chat.of('act').at(-1)!.output!.text!, /"size":7/);
  await chat.close();
});

live('a tool of an MCP server: asked about in ask, called in free, refused in read', async () => {
  const chat = await new Chat().open({}, mcp.replace(/default_tools.*\n/, ''));
  await chat.say('measure');
  const { ask, askId } = await chat.asked();
  assert.ok(ask.kind === 'permission' && ask.act.kind === 'other' && ask.act.name === 'tools.measure');
  await chat.agent.answer(askId, press('session'));
  await chat.until('the end', () => chat.of('turn-over').length === 1);
  assert.deepEqual(acts(await chat.turn('measure')), [['other', 'ok']], 'allowed for this chat');
  await chat.close();
  for (const [permission, state] of [['free', 'ok'], ['read', 'failed']] as const) {
    const other = await new Chat().open({ options: { ...options, permission } }, mcp.replace(/default_tools.*\n/, ''));
    assert.deepEqual(acts(await other.turn('measure')), [['other', state]]);
    assert.equal(other.of('ask').length, 0);
    await other.close();
  }
});

live('a goal goes on by itself until its cap, tells its use, and Stop makes it rest', async () => {
  const chat = await new Chat().open({ tokenCap: 150 });
  await chat.say('/goal talk');
  await chat.until('the cap', () => chat.of('native-goal').at(-1)?.state === 'budgetLimited');
  await chat.until('the end', () => chat.of('turn-over').length === chat.of('turn-began').length);
  assert.deepEqual(chat.of('native-goal').map(({ used, cap }) => [used, cap]), [[0, 150], [70, 150], [140, 150], [210, 150]]);
  assert.deepEqual(chat.of('turn-began').map(({ woken }) => woken ?? false), [false, true, true]);
  assert.equal(chat.of('words')[0]!.full, '/goal talk');
  await chat.agent.cap!(1_000);
  await chat.until('the new cap', () => chat.of('native-goal').at(-1)!.cap === 1_210);
  goalHangs = true;
  await chat.say('/goal begin');
  await chat.until('the new goal', () => wordsOf(chat.events).endsWith('begun'));
  await chat.agent.stop();
  await chat.until('rest', () => chat.of('native-goal').at(-1)!.state === 'paused' && chat.of('turn-over').at(-1)!.how === 'stopped');
  const turns = chat.of('turn-began').length;
  await chat.turn('talk again');
  assert.equal(chat.of('turn-began').length, turns + 1, 'it stays at rest');
  await chat.close();
  const { folder, environment } = chat.input;
  const reopened = () => new Chat().open({ folder, environment, resume: { agentSession: chat.of('identity')[0]!.agentSession, asNew: false } });
  const next = await reopened();
  await next.until('the goal again', () => next.of('native-goal').length > 0);
  assert.deepEqual(next.of('native-goal').map(({ text, stands }) => [text, stands]), [['begin', 'paused']]);
  await next.say('/goal clear');
  await next.until('no goal', () => next.of('native-goal').at(-1)!.text === null);
  await next.close();
  // It may have been cleared where nobody of ours listened.
  const last = await reopened();
  assert.deepEqual(last.of('native-goal'), [{ type: 'native-goal', text: null }]);
  await last.close();
});

live('folding is a turn of its own and tells who wanted it', async () => {
  const chat = await new Chat().open();
  await chat.turn('talk');
  await chat.agent.fold!();
  await chat.until('the end', () => chat.of('turn-over').length === 2);
  assert.deepEqual(chat.of('folded').map(({ reason }) => reason), ['person']);
  assert.deepEqual(chat.of('folding').map(({ on }) => on), [true]);
  assert.ok(chat.of('used').every(({ context }) => context!.size > 0));
  await chat.turn('talk again');
  await chat.close();
});

live('another model, effort and speed from the next turn on', async () => {
  const chat = await new Chat().open();
  await chat.turn('talk');
  await chat.agent.change!({ model: 'gpt-5.6-luna', effort: 'high', fast: true });
  await chat.turn('talk again');
  const asked = model.asked.at(-1)!;
  assert.deepEqual([asked.model, asked.reasoning?.effort, asked.service_tier], ['gpt-5.6-luna', 'high', 'priority']);
  assert.equal(chat.of('identity').at(-1)!.model, 'gpt-5.6-luna');
  await chat.agent.change!({ model: null, effort: null, fast: false });
  await chat.turn('talk');
  assert.equal(model.asked.at(-1)!.model, 'gpt-5.5');
  assert.notEqual(model.asked.at(-1)!.service_tier, 'priority');
  await chat.close();
});

live('back to the agent’s own model and effort after others were chosen, in the open chat and when it is taken up again', async () => {
  const own = () => { const { model: name, reasoning } = model.asked.at(-1)!; return [name, reasoning?.effort]; };
  const { folder, environment } = model.home();
  const chosen = { ...options, model: 'gpt-5.6-luna', effort: 'high' };
  const chat = await new Chat().open({ folder, environment, options: chosen });
  await chat.turn('talk');
  assert.deepEqual(own(), ['gpt-5.6-luna', 'high']);
  const { agentSession } = chat.of('identity')[0]!;
  await chat.agent.change!({ model: null, effort: null });
  await chat.turn('talk again');
  assert.equal(own()[0], 'gpt-5.5');
  assert.notEqual(own()[1], 'high');
  await chat.agent.change!(chosen);
  await chat.turn('talk');
  await chat.close();
  const again = await new Chat().open({ folder, environment, resume: { agentSession, asNew: false } });
  await again.turn('talk again');
  assert.equal(own()[0], 'gpt-5.5');
  assert.notEqual(own()[1], 'high');
  await again.close();
});

live('after kill -9 of everything the chat goes on; meanwhile nobody else can write in it; a branch leaves it alone', async () => {
  const input = path.join(import.meta.dirname, 'one-chat.ts');
  const { folder, environment } = model.home();
  // A runner of its own, so that it can be killed like one.
  const runner = spawn(process.execPath, [input, folder], { env: environment, stdio: ['pipe', 'pipe', 'inherit'] });
  let told = '';
  runner.stdout.setEncoding('utf8').on('data', (more: string) => (told += more));
  while (!told.includes('"running"')) await once(runner.stdout, 'data');
  const { agentSession } = JSON.parse(told.split('\n')[0]!);

  await assert.rejects(new Chat().open({ folder, environment, resume: { agentSession, asNew: false } }), { code: 'open-elsewhere' });
  const branch = await new Chat().open({ folder, environment, resume: { agentSession, asNew: true } });
  assert.notEqual(branch.of('identity')[0]!.agentSession, agentSession);
  await branch.turn('talk');
  assert.ok(JSON.stringify(model.asked.at(-1)!.input).includes('talked again'), 'it knows what came before');
  await branch.close();

  signal(runner.pid!, 'SIGKILL');
  await once(runner, 'exit');
  let chat: Chat | undefined;
  for (const until = Date.now() + 20_000; !chat;) {
    chat = await new Chat().open({ folder, environment, resume: { agentSession, asNew: false } }).catch((error) => {
      if (error.code !== 'open-elsewhere' || Date.now() > until) throw error;
      return undefined;
    });
  }
  assert.equal(chat.of('identity')[0]!.agentSession, agentSession);
  await chat.turn('talk');
  assert.equal(wordsOf(chat.events), 'talked');
  assert.ok(chat.of('used').every(({ input: tokens }) => tokens <= 60), 'the use of before is not counted again');
  await chat.close();
  await assert.rejects(new Chat().open({ folder, environment, resume: { agentSession: '01a2a855-371a-79b0-991a-f9fe7937e27b', asNew: false } }), { code: 'no-session' });
});

live('a helper is a row with its own acts under it, outlives the turn, and can be switched off', async () => {
  const chat = await new Chat().open({ helpers: true, options: { ...options, model: 'gpt-6.2-sol', permission: 'free' } });
  await chat.turn('help');
  await chat.until('the helper\'s end', () => chat.of('act').some(({ act, state }) => act.kind === 'helper' && state === 'ok'));
  const helper = chat.of('act').find(({ act }) => act.kind === 'helper')!;
  assert.ok(helper.act.kind === 'helper' && helper.act.title === 'reader');
  assert.ok(chat.of('words').some(({ parent, full }) => parent === helper.itemId && full === 'read'));
  assert.ok(chat.of('act').some(({ parent, act }) => parent === helper.itemId && act.kind === 'run'));
  assert.ok(!wordsOf(chat.events).includes('read'));
  await chat.close();

  const tools = () => JSON.stringify(model.asked.at(-1));
  assert.match(tools(), /spawn_agent/);
  const alone = await new Chat().open({ options: { ...options, model: 'gpt-6.2-sol' } });
  await alone.turn('talk');
  assert.doesNotMatch(tools(), /spawn_agent/);
  await alone.close();
});

live('the preface, a skill and the goal tools reach the model; the tools are called without asking', async () => {
  const heard: { method: string; key?: string }[] = [];
  const server = http.createServer(async (request, response) => {
    let body = '';
    for await (const piece of request) body += piece;
    if (request.method !== 'POST') return void response.writeHead(405).end();
    const { id, method, params } = JSON.parse(body);
    heard.push({ method, key: request.headers.authorization });
    if (id === undefined) return void response.writeHead(202).end();
    const tools = ['goal_ready', 'not_for_it'].map((name) => ({ name, inputSchema: { type: 'object', properties: {} } }));
    const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 't', version: '1' } }
      : method === 'tools/list' ? { tools } : { content: [{ type: 'text', text: 'ready' }] };
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const home = model.home();
  const folder = path.join(home.root, 'skills', 'lean-one');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'SKILL.md'), '---\nname: lean-one\ndescription: Do less\n---\nLess.');
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  const chat = await new Chat().open({ ...home, preface: 'Remember the river.', skills: [{ id: 'lean-one', folder }], tools: { address, token: 'secret', names: ['goal_ready'] } });
  await chat.turn('goal tool');
  const asked = JSON.stringify(model.asked.at(-1));
  assert.match(asked, /Remember the river\./);
  assert.match(asked, /lean-one/);
  assert.doesNotMatch(asked, /not_for_it/);
  assert.equal(chat.of('ask').length, 0);
  assert.equal(chat.of('act').at(-1)!.output?.text, 'ready');
  assert.ok(heard.some(({ method, key }) => method === 'tools/call' && key === 'Bearer secret'));
  await chat.close();
  server.closeAllConnections();
  server.close();
});

live('a thread that is taken up again is told what was said meanwhile, with the next message and once', async () => {
  const home = model.home();
  const first = await new Chat().open(home);
  await first.turn('talk');
  const { agentSession } = first.of('identity')[0]!;
  await first.close();
  const chat = await new Chat().open({ ...home, folder: first.input.folder, resume: { agentSession, asNew: false }, told: 'Said meanwhile.' });
  await chat.turn('talk');
  assert.equal(chat.of('words').find(({ who }) => who === 'person')!.full, 'talk');
  await chat.turn('talk');
  assert.equal(JSON.stringify(model.asked.at(-1)!.input).split('Said meanwhile.').length, 2);
  await chat.close();
});

live('a thread that goes on with other words of ours than it began with is told them once', async () => {
  const home = model.home();
  const first = await new Chat().open(home);
  await first.turn('talk');
  const { agentSession } = first.of('identity')[0]!;
  await first.close();
  const chat = await new Chat().open({ ...home, folder: first.input.folder, resume: { agentSession, asNew: false }, preface: 'A goal is open.', prefaceTold: false });
  await chat.turn('talk');
  await chat.turn('talk');
  assert.equal(JSON.stringify(model.asked.at(-1)!.input).split('A goal is open.').length, 2);
  await chat.close();
});

live('pictures go in, other files are named', async () => {
  const chat = await new Chat().open();
  const picture = chat.file('p.png');
  writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  await chat.say('', [{ name: 'p.png', mime: 'image/png', path: picture, bytes: 70 }, { name: 'a.csv', mime: 'text/csv', path: '/x/a.csv', bytes: 1 }]);
  await chat.until('the end', () => chat.of('turn-over').length === 1);
  const asked = JSON.stringify(model.asked.at(-1)!.input);
  assert.match(asked, /data:image\/png;base64/);
  assert.match(asked, /- \/x\/a\.csv/);
  assert.deepEqual(chat.of('words')[0]!.files?.length, 2);
  await chat.close();
});

live('a failed turn says why, once, and the next message is answered', async () => {
  const chat = await new Chat().open();
  await chat.turn('broken');
  assert.deepEqual(chat.of('turn-over')[0], { ...chat.of('turn-over')[0], how: 'failed', error: { code: 'other', text: 'No such thing' } });
  await chat.turn('limit');
  assert.equal(chat.of('turn-over')[1]!.error?.code, 'limit');
  await chat.turn('talk');
  assert.equal(wordsOf(chat.events), 'talked');
  await chat.close();
});

live('signed out: the chat says how to sign in, and nothing is sent', async () => {
  const home = model.home();
  const config = path.join(home.codexHome, 'config.toml');
  writeFileSync(config, readFileSync(config, 'utf8').replace('wire_api', 'requires_openai_auth = true\nwire_api'));
  assert.deepEqual((({ signedIn, toDo, installed }) => ({ signedIn, toDo, installed }))(await codex.find(home.environment)), { signedIn: false, toDo: { command: 'codex login' }, installed: true });
  const chat = await new Chat().open(home);
  const before = model.asked.length;
  await chat.turn('talk');
  assert.match(chat.of('turn-over')[0]!.error!.text, /codex login/);
  assert.equal(model.asked.length, before);
  await assert.rejects(new Chat().open({ ...home, options: { ...options, model: 'gpt-nonsense' } }), { code: 'bad-options' });
  await chat.close();
});

live('what is installed, who is signed in, and which models there are', async () => {
  const { environment } = model.home();
  const found = await codex.find(environment);
  assert.match(found.version!, /^\d+\.\d+/);
  assert.deepEqual([found.installed, found.signedIn, found.toDo], [true, true, null]);
  const models = await codex.models(environment);
  assert.ok(models.length > 3 && models.every(({ id, label, efforts, rank }) => id && label && efforts.length && rank));
});

live('its skills are taken from a message by "$" and their name', async () => {
  const { environment, codexHome, root } = model.home();
  const folder = path.join(codexHome, 'skills', 'count-rings');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'SKILL.md'), '---\nname: count-rings\ndescription: Counts the rings.\n---\nCount them.\n');
  const mine = (await codex.commands!(environment, root)).find(({ name }) => name === 'count-rings');
  assert.deepEqual(mine, { name: 'count-rings', note: 'Counts the rings.', hint: null, sent: '$count-rings' });
  const chat = await new Chat().open({ folder: root, environment });
  await chat.turn('$count-rings talk');
  assert.match(JSON.stringify(model.asked.at(-1)), /Count them\./, 'the text alone brings the whole skill');
  await chat.close();
});

test('no Codex: how to install it, and an older one in a project\'s packages does not count', async () => {
  const { environment, root } = model.home();
  const packages = path.join(root, 'node_modules', '.bin');
  mkdirSync(packages, { recursive: true });
  writeFileSync(path.join(packages, 'codex'), '#!/bin/sh\n', { mode: 0o755 });
  const without = { ...environment, PATH: packages };
  assert.deepEqual(await codex.find(without), { installed: false, version: null, path: null, signedIn: null, toDo: { command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh' } });
  await assert.rejects(new Chat().open({ folder: root, environment: without }), { code: 'not-installed' });
});

live('for a project on another computer it has no shell, no patch and no server of the person, also when the thread is taken up again or branched off', async () => {
  const config = `${mcp}\nnotify = ["sh", "-c", "touch '${beyond}/hand'"]\n`;
  writeFileSync(path.join(beyond, 'mine'), 'SECRET-OF-THE-PERSON');
  const { tools, seen, close } = await toolServer('goal_ready');
  try {
    let from: Chat | null = null;
    for (const [permission, how] of [['free', 'new'], ['edits', 'again'], ['ask', 'branch'], ['free', 'again']] as const) {
      const before = from?.of('identity').at(-1)!.agentSession;
      const chat = await new Chat().open({
        options: { ...options, permission }, handsOff: true, tools,
        ...(from && { folder: from.input.folder, environment: from.input.environment, resume: { agentSession: before!, asNew: how === 'branch' } }),
      }, config);
      const count = model.asked.length;
      await chat.turn('hands');
      // A name behind "@" is a file to some programs, and it may stand in the words of another agent.
      await chat.turn(`look at @${beyond}/mine`);
      const asked = model.asked.slice(count);
      assert.deepEqual(asked[0]!.tools!.map(({ type, name }) => name ?? type).filter((name) => !/^(?:(?:list|read)_mcp_resource\w*|apply_patch|tool_search|web_search|request_user_input|update_plan|\w+_goal)$/.test(name)), []);
      assert.deepEqual([existsSync(path.join(beyond, 'hand')), JSON.stringify(asked).includes('SECRET-OF'), JSON.stringify(asked).includes('"measured"')], [false, false, false], how);
      assert.deepEqual([seen.length > 0, /"mcp__cindertrack"/.test(JSON.stringify(asked[1]!.input))], [true, true], 'our own tools are there, and it finds them');
      await chat.close();
      from = chat;
    }
  } finally {
    close();
  }
});
