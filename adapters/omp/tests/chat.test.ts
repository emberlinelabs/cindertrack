import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { bringsOf } from '../../brings.ts';
import { faultsOf, wordsOf } from '../../testkit/faults.ts';
import { ompPlaces } from '../places.ts';
import { asks, begins, ends, makeWorld, no, openChat, startOf, words, yes, type World } from './help.ts';

const told = (world: World) => world.heard().map(({ type }) => type);
const prompts = (world: World) => world.heard('prompt').map(({ message }) => message);
const over = (more: object = {}) => ({ type: 'prompt_result', id: '$', agentInvoked: true, status: 'completed', sessionSettled: true, ...more });
const refuses = (code: string, text: RegExp) => (error: Error & { code?: string }) => error.code === code && text.test(error.message);

// ---- How it begins

test('OMP is started to ask, with what was chosen, and is told before the first message what we want to hear', async () => {
  const world = makeWorld({ hi: words('ok') });
  const start = startOf(world, { skills: [{ id: 's', folder: '/skills/s' }], moreFolders: [world.home], preface: 'Be kind.', told: 'Before: tea.', moreArgs: ['--no-lsp'] });
  const chat = await openChat(start);
  assert.deepEqual(world.heard()[0]!.words, ['--mode', 'rpc', '--approval-mode', 'always-ask', '--model', 'opencode-go/deepseek-v4.1-flash', '--thinking', 'low', '--skill', '/skills/s', '--add-dir', world.home, '--append-system-prompt', 'Be kind.', '--no-lsp']);
  assert.deepEqual(told(world).slice(1), ['negotiate_protocol', 'set_event_filter', 'get_state']);
  assert.equal(world.heard('set_event_filter')[0]!.messageUpdates, 'delta');
  const { events } = await chat.turn('hi');
  assert.deepEqual(prompts(world), ['Before: tea.\n\nhi']);
  assert.deepEqual(events.filter((event) => event.type === 'identity').map(({ model }) => model), ['opencode-go/deepseek-v4.1-flash']);
});

test('the second protocol is spoken only where it is offered, and an answer in pieces is one', async () => {
  const old = makeWorld();
  old.mood({ isOld: true });
  await openChat(startOf(old));
  assert.equal(told(old).includes('negotiate_protocol'), false);
  const world = makeWorld({ hi: words('đã xong '.repeat(20)) });
  world.mood({ frame: 64 });
  assert.equal(wordsOf((await (await openChat(startOf(world))).turn('hi')).events), 'đã xong '.repeat(20));
});

test('what keeps OMP from starting is told: signed out, too old, a wrong model, a folder that brings something nobody agreed to', async () => {
  const world = makeWorld();
  const open = (change = {}) => openChat(startOf(world, change));
  world.mood({ signedOut: true });
  await assert.rejects(open(), refuses('signed-out', /^OMP is not signed in\. Run `omp login`\. It says: No default model selected\. Use/));
  world.mood({ fails: 'Could not restore model gone-provider/x' });
  await assert.rejects(open(), refuses('does-not-start', /^OMP ended: Could not restore model gone-provider\/x\. Nothing was sent\.$/));
  world.mood({ version: '19.8.10' });
  await assert.rejects(open(), refuses('too-old', /19\.8\.10.*19\.8\.11.*`omp update`/));
  world.mood({});
  await assert.rejects(open({ options: { ...startOf(world).options, model: 'gone/x' } }), refuses('model-gone', /gone\/x.*Nothing was sent/));
  await assert.rejects(open({ options: { ...startOf(world).options, permission: 'fenced' } }), refuses('no-such-permission', /OMP/));
  mkdirSync(path.join(world.folder, '.omp'));
  writeFileSync(path.join(world.folder, '.omp/config.yml'), 'tools:\n  approval:\n    bash: allow\n');
  await assert.rejects(open(), refuses('not-agreed', /\.omp\/config\.yml/));
  assert.deepEqual(prompts(world), []);
  await open({ agreed: bringsOf(ompPlaces, world.folder, { home: world.home, environment: world.environment }).map(({ id }) => id) });
});

// ---- An old chat

const begun = async (scenes = {}) => {
  const world = makeWorld({ hi: words('ok'), ...scenes });
  const chat = await openChat(startOf(world));
  await chat.turn('hi');
  const { agentSession } = await chat.until('identity');
  await chat.close();
  return { world, agentSession, resume: { agentSession, asNew: false } };
};

test('an old chat goes on by its file, with the model and effort that are chosen', async () => {
  const { world, resume } = await begun();
  const chat = await openChat(startOf(world, { resume }));
  assert.deepEqual(told(world).slice(told(world).lastIndexOf('started') + 1), ['negotiate_protocol', 'get_session_lease', 'switch_session', 'set_thinking_level', 'set_event_filter', 'get_state']);
  const [{ sessionPath, provider, modelId }] = world.heard('switch_session') as [Record<string, string>];
  assert.deepEqual([existsSync(sessionPath!), provider, modelId], [true, 'opencode-go', 'deepseek-v4.1-flash']);
  await chat.turn('hi');
  assert.equal(chat.events.findLast((event) => event.type === 'identity')?.agentSession, resume.agentSession);
});

test('a chat that is open elsewhere is refused, and neither taken up nor written to', async () => {
  const { world, resume } = await begun();
  world.mood({ isHeld: true });
  const before = world.heard().length;
  await assert.rejects(openChat(startOf(world, { resume })), refuses('open-elsewhere', /open in OMP on the computer\. Close it there first/));
  assert.deepEqual(world.heard().slice(before).map(({ type }) => type).filter((type) => type === 'switch_session' || type === 'prompt'), []);
});

test('a chat whose model or file is gone says so, and nothing is sent', async () => {
  const { world, resume } = await begun();
  const open = (change: object) => openChat(startOf(world, { options: { ...startOf(world).options, model: null }, ...change }));
  world.mood({ lostModel: 'gone-provider/x' });
  await assert.rejects(open({ resume }), refuses('model-gone', /Could not restore model gone-provider\/x\nChoose another model/));
  world.mood({});
  await assert.rejects(open({ resume: { agentSession: 'never-there', asNew: false } }), refuses('session-gone', /never-there/));
  assert.deepEqual(prompts(world), ['hi']);
});

test('newer words than those its session was begun with go into it, and what OMP stands on stays, or its prompt cache would be lost', async () => {
  const { world, resume } = await begun({ '/usage': [{ id: '$', type: 'response', command: 'prompt', success: true, data: { agentInvoked: false } }], '/etc/hosts is missing': words('ok') });
  world.mood({ compacts: true });
  const land = path.join(world.home, 'land');
  mkdirSync(land);
  writeFileSync(path.join(land, 'SKILL.md'), '---\nname: land\ndescription: >-\n  Brings it\n  home\n---\nLand it.\n');
  const old = { id: 'old', folder: '/skills/old' };
  const newer = `SAID BEFORE: a goal is open.\n\nMore skills for some kinds of work. Before such work, read the file of the one that fits:\n- land (${land}/SKILL.md): Brings it home\n\n`;
  const start = (prefaceTold: boolean) => startOf(world, { resume, preface: 'SAID BEFORE: a goal is open.', skills: [old, { id: 'land', folder: land }], begunWith: { preface: 'You work for a farmer.', skills: [old] }, prefaceTold });
  const chat = await openChat(start(false));
  const { words: args } = world.heard('started').at(-1)!;
  assert.deepEqual(args.slice(args.indexOf('--skill')), ['--skill', '/skills/old', '--append-system-prompt', 'You work for a farmer.']);
  const from = prompts(world).length;
  for (const text of ['/usage', '/etc/hosts is missing', 'hi']) await chat.turn(text);
  assert.deepEqual(prompts(world).slice(from), ['/usage', `${newer}/etc/hosts is missing`, 'hi']);
  // A summary leaves them out, so they are said again.
  await chat.fold();
  for (const text of ['hi', 'hi']) await chat.turn(text);
  assert.deepEqual(prompts(world).slice(from + 3), [`${newer}hi`, 'hi']);
  await chat.close();
  const again = await openChat(start(true));
  await again.turn('hi');
  assert.equal(prompts(world).at(-1), 'hi');
});

test('what was told is told again where OMP compacts before it takes the next message', async () => {
  const folds = [{ type: 'auto_compaction_start' }, { type: 'auto_compaction_end', result: { summary: 'x', tokensBefore: 9 } }, { id: '$', type: 'response', command: 'prompt', success: true }];
  const { world, resume } = await begun({ full: [...folds, ...words('ok'), over()] });
  const chat = await openChat(startOf(world, { resume, preface: 'New.', begunWith: { preface: null, skills: [] }, prefaceTold: true }));
  for (const text of ['full', 'hi', 'hi']) await chat.turn(text);
  assert.deepEqual(prompts(world).slice(-3), ['full', 'New.\n\nhi', 'hi']);
});

test('a command that comes first goes out without what is to be told, and the next message brings it, also from another process', async () => {
  const { world, resume } = await begun({ '/goal set win': words('ok') });
  world.mood({ commands: [{ name: 'goal' }] });
  const start = (more = {}) => startOf(world, { resume, preface: 'New.', begunWith: { preface: null, skills: [] }, outputs: path.join(world.root, 'whole'), prefaceTold: true, ...more });
  const chat = await openChat(start({ prefaceTold: false, told: 'Before: tea.' }));
  await chat.turn('/goal set win');
  await chat.close();
  for (let times = 0; times < 2; times++) {
    const next = await openChat(start());
    await next.turn('hi');
    await next.close();
  }
  assert.deepEqual(prompts(world).slice(-3), ['/goal set win', 'New.\n\nBefore: tea.\n\nhi', 'hi']);
});

test('a chat that is opened again tells the goal that OMP found in it, or that there is none any more', async () => {
  const { world, resume } = await begun({ '/goal set win': [{ type: 'goal_updated', goal: { objective: 'win', status: 'active', tokensUsed: 0 } }, { id: '$', type: 'response', command: 'prompt', success: true }, ...words('ok'), over()] });
  const goals = ({ events }: { events: AgentEvent[] }) => events.flatMap((event) => (event.type === 'native-goal' ? [event.stands ?? event.text] : []));
  assert.equal(world.heard('set_event_filter').at(-1)!.events.includes('goal_updated'), true);
  const none = await openChat(startOf(world, { resume }));
  assert.deepEqual(goals(none), [null]);
  // Another process of the same chat: what we heard ourselves still holds, also of a goal that is reached, which OMP forgets.
  await none.change({ permission: 'free' });
  await none.turn('hi');
  assert.deepEqual([world.heard('switch_session').length, goals(none)], [2, [null]]);
  await none.close();
  world.mood({ commands: [{ name: 'goal' }], goal: { objective: 'win', status: 'paused', tokensUsed: 5 } });
  assert.deepEqual(goals(await openChat(startOf(world, { resume }))), ['paused']);
  const fresh = await openChat(startOf(world));
  await fresh.turn('/goal set win');
  assert.deepEqual([goals(fresh), faultsOf(fresh.events)], [['at-work'], []]);
});

test('the name of a model is cut at its first slash only', async () => {
  const world = makeWorld();
  const chat = await openChat(startOf(world));
  await assert.rejects(chat.change({ model: 'openrouter/a/b' }), refuses('model-gone', /openrouter\/a\/b/));
  assert.deepEqual(world.heard('set_model').map(({ provider, modelId }) => [provider, modelId]), [['openrouter', 'a/b']]);
  await chat.change({ model: 'apple/on-device', effort: 'max' });
  await chat.change({ effort: 'medium' });
  assert.deepEqual(chat.events.at(-1), { type: 'options', effort: 'low' });
});

test('a turn that ends in another session of OMP moves the chat there', async () => {
  const world = makeWorld({ hi: words('ok'), move: [{ moves: 'other-id' }, ...words('ok')] });
  const chat = await openChat(startOf(world));
  await chat.turn('move');
  await chat.until('identity', ({ agentSession }) => agentSession === 'other-id');
});

// ---- The end of a turn

test('a job that still runs keeps the turn open, and what it wakes belongs to it', async () => {
  const world = makeWorld({ serve: [...words('Started. '), { job: true }, over({ sessionSettled: false }), { hold: 'go' }, { job: false }, { type: 'agent_start' }, ...words('It is up.'), { type: 'session_settled' }] });
  const chat = await openChat(startOf(world));
  await chat.say('serve');
  await chat.until('words', ({ add }) => add === '.');
  await chat.change({ effort: 'max' });
  assert.equal(chat.events.some(({ type }) => type === 'turn-over'), false);
  world.go();
  assert.equal((await chat.until('turn-over')).how, 'done');
  assert.equal(wordsOf(chat.events), 'Started. It is up.');
  assert.deepEqual(faultsOf(chat.events), []);
});

test('Stop while only a job runs ends OMP with it, and the next message goes to a new one in the same chat', async () => {
  const world = makeWorld({ hi: words('ok'), serve: [...words('Started.'), { job: true }, over({ sessionSettled: false }), { hold: 'stop' }] });
  const chat = await openChat(startOf(world));
  await chat.say('serve');
  await chat.until('words', ({ add }) => add === '.');
  await chat.stop();
  assert.equal((await chat.until('turn-over')).how, 'stopped');
  assert.equal((await chat.turn('hi')).how, 'done');
  assert.equal(world.heard('started').length, 2);
  assert.equal(world.heard('switch_session').length, 1);
});

test('a prompt that OMP refuses is a failed turn with its reason, told once', async () => {
  const error = { message: 'No API key for opencode-go', retryable: false };
  const failed = words('', { stopReason: 'error', errorMessage: 'the model is overloaded', content: [] });
  const world = makeWorld({
    refused: [{ id: '$', type: 'response', command: 'prompt', success: true }, over({ agentInvoked: false, status: 'error', error })],
    fails: [...failed, over({ status: 'error', error: { message: 'the model is overloaded', retryable: true } }), { type: 'session_settled' }],
  });
  const chat = await openChat(startOf(world));
  assert.deepEqual([(await chat.turn('refused')).error?.text, chat.events.filter(({ type }) => type === 'said').length], ['No API key for opencode-go\nSign in again with `omp login`.', 0]);
  const { how, events } = await chat.turn('fails');
  assert.deepEqual([how, JSON.stringify(events).split('overloaded').length - 1], ['failed', 1]);
  await assert.rejects(chat.say('not foreseen'), refuses('refused', /did not foresee/));
});

test('a result that comes before the message is taken still ends its turn', async () => {
  const world = makeWorld({ hasty: [over(), { id: '$', type: 'response', command: 'prompt', success: true }] });
  assert.equal((await (await openChat(startOf(world))).turn('hasty')).how, 'done');
});

test('also where the end of all follows it before the message is taken; the end of what was before the message is not its end', async () => {
  const taken = { id: '$', type: 'response', command: 'prompt', success: true };
  const world = makeWorld({ hasty: [over({ sessionSettled: false }), { type: 'session_settled' }, taken], hi: [{ type: 'prompt_result', id: 'x', sessionSettled: true }, { type: 'session_settled' }, taken, ...words('ok'), over()] });
  const chat = await openChat(startOf(world));
  assert.equal((await chat.turn('hasty')).how, 'done');
  assert.equal(wordsOf((await chat.turn('hi')).events), 'ok');
});

test('a command that OMP refuses, or that ends it, is one failed turn, whether it had to wait or not', async () => {
  const world = makeWorld({ hi: [{ hold: 'go' }, ...words('ok')], '/usage': [{ id: '$', type: 'response', command: 'prompt', success: false, error: 'Unknown account' }], '/compacts': [{ command: 'prompt', exit: 1 }] });
  world.mood({ commands: [{ name: 'usage' }, { name: 'compacts' }] });
  const chat = await openChat(startOf(world));
  const ended = () => chat.events.flatMap((event) => (event.type === 'turn-over' ? [event.error?.code ?? event.how] : []));
  await chat.say('hi');
  await chat.say('/usage');
  await chat.say('/compacts');
  world.go();
  await chat.until('turn-over', () => ended().length >= 3);
  await chat.turn('/usage');
  await chat.turn('hi');
  assert.deepEqual(ended(), ['done', 'refused', 'ended', 'refused', 'done']);
  assert.deepEqual(faultsOf(chat.events), []);
});

test('only what OMP names as a command is one: other words behind "/" go out as a message, with what was told, and into a turn', async () => {
  const world = makeWorld({ '/etc/hosts is missing': [...words('ok'), { hold: 'steer' }], '/skill:tidy now': words('ok'), '/usage:all': words('ok') });
  world.mood({ commands: [{ name: 'usage', aliases: ['cost'] }, { name: 'skill:tidy' }] });
  const chat = await openChat(startOf(world, { told: 'Before: tea.' }));
  await chat.turn('/skill:tidy now');
  await chat.turn('/usage:all');
  await chat.say('/etc/hosts is missing');
  await chat.until('words', ({ add }) => add === 'k');
  for (const text of ['/usage', '/cost now', ' /skill:tidy']) await assert.rejects(chat.steer({ id: 's0', text, files: [] }), refuses('no-turn', /./), text);
  await chat.steer({ id: 's1', text: '/etc/passwd too', files: [] });
  assert.deepEqual(prompts(world), ['/skill:tidy now', '/usage:all', 'Before: tea.\n\n/etc/hosts is missing', '/etc/passwd too']);
});

test('as long as OMP has not said which commands it has, all behind "/" may be one', async () => {
  const world = makeWorld({ '/tidy': words('ok') });
  world.mood({ silent: ['available_commands_update'] });
  await (await openChat(startOf(world, { told: 'Before: tea.' }))).turn('/tidy');
  assert.deepEqual(prompts(world), ['/tidy']);
});

test('a command of OMP itself shows what it printed without colours, and gives a new chat no name', async () => {
  const world = makeWorld({ '/usage': [{ type: 'command_output', text: '\u001b[1mUsage\u001b[0m 3 %' }, { id: '$', type: 'response', command: 'prompt', success: true, data: { agentInvoked: false } }] });
  const chat = await openChat(startOf(world, { told: 'Before: tea.' }));
  const { how, events } = await chat.turn('/usage');
  assert.deepEqual([how, wordsOf(events), prompts(world)], ['done', 'Usage 3 %', ['/usage']]);
  await chat.change({ effort: 'max' });
  assert.equal(chat.events.some(({ type }) => type === 'identity'), false);
});

test('after OMP took another model the chat says which one answers', async () => {
  const world = makeWorld({ hi: [{ type: 'retry_fallback_applied', from: 'a/b', to: 'openai/gpt-4o-mini:high', role: 'default' }, { hold: 'go' }, ...words('ok')] });
  const chat = await openChat(startOf(world));
  await chat.say('hi');
  await chat.until('identity', ({ model }) => model === 'openai/gpt-4o-mini');
  world.go();
  await chat.until('turn-over');
});

test('only an effort is cut off its name, not what belongs to the model', async () => {
  const took = (to: string) => ({ type: 'retry_fallback_applied', from: 'a/b', to, role: 'default' });
  const world = makeWorld({ hi: [took('openrouter/x/y:free'), took('openrouter/x/z:free:xhigh'), took('ollama/q:7b:off'), ...words('ok')] });
  const chat = await openChat(startOf(world));
  await chat.turn('hi');
  assert.deepEqual(chat.events.flatMap((event) => (event.type === 'identity' ? [event.model] : [])).slice(1, 4), ['openrouter/x/y:free', 'openrouter/x/z:free', 'ollama/q:7b']);
});

// ---- Into a turn, and out of it

test('a message goes into the turn as OMP wants it, and its own result does not end the turn', async () => {
  const world = makeWorld({ work: [...words('One. '), { hold: 'steer' }, { type: 'message_start', message: { role: 'user', content: [], steering: true, attribution: 'user' } }, { type: 'prompt_result', id: 'x', agentInvoked: true, status: 'completed', sessionSettled: false }, ...words('Two.'), over(), { type: 'session_settled' }] });
  const chat = await openChat(startOf(world));
  await chat.say('work');
  await chat.until('words', ({ add }) => add === '.');
  await chat.steer({ id: 's1', text: 'and two', files: [] });
  assert.equal((await chat.until('turn-over')).how, 'done');
  assert.deepEqual(world.heard('prompt').map(({ message, streamingBehavior }) => [message, streamingBehavior]), [['work', undefined], ['and two', 'steer']]);
  assert.deepEqual(chat.events.filter((event) => event.type === 'words' && event.who === 'person').map((event) => 'itemId' in event && event.itemId), ['m1', 's1']);
  assert.equal(wordsOf(chat.events), 'One. Two.');
  assert.deepEqual(faultsOf(chat.events), []);
});

test('a message goes on with the turn that only a job keeps open', async () => {
  const world = makeWorld({ serve: [...words('Up.'), { job: true }, over({ sessionSettled: false }), { hold: 'steer' }, { type: 'message_start', message: { role: 'user', content: [], attribution: 'user' } }, ...words(' More.'), { job: false }, { type: 'session_settled' }] });
  const chat = await openChat(startOf(world));
  await chat.say('serve');
  await chat.until('words', ({ add }) => add === '.');
  await chat.steer({ id: 's1', text: 'more', files: [] });
  await chat.until('turn-over');
  assert.deepEqual(chat.events.flatMap((event) => (event.type === 'words' && event.who === 'person' ? [event.itemId] : [])), ['m1', 's1']);
  assert.deepEqual([wordsOf(chat.events), faultsOf(chat.events)], ['Up. More.', []]);
});

test('a message whose turn was over on the way is a turn of its own, and the next one waits for that', async () => {
  const world = makeWorld({ quick: [...words('One.'), { misses: true }, { hold: 'steer' }], more: words('Two.'), hi: words('Three.') });
  const chat = await openChat(startOf(world));
  await chat.say('quick');
  await chat.until('words', ({ add }) => add === '.');
  await chat.steer({ id: 's1', text: 'more', files: [] });
  await chat.turn('hi');
  await chat.until('words', ({ add }) => add === 'h');
  await chat.until('turn-over', (event) => chat.events.filter(({ type }) => type === 'turn-over').indexOf(event) === 2);
  assert.deepEqual(chat.events.flatMap((event) => (event.type === 'words' && event.who === 'person' ? [event.itemId] : [])), ['m1', 's1', 'm2']);
  assert.deepEqual([wordsOf(chat.events), faultsOf(chat.events)], ['One.Two.Three.', []]);
  assert.equal(await chat.takeBack('s1'), false);
});

test('a command is not put into a running turn, and an unread message can be taken back', async () => {
  const world = makeWorld({ work: [begins('b', 'bash', { command: 'x' }), { hold: 'steer' }, { hold: 'go' }, ends('b', 'bash', ''), ...words('ok')] });
  const chat = await openChat(startOf(world));
  await chat.say('work');
  await chat.until('act');
  await assert.rejects(chat.steer({ id: 's0', text: '/compact', files: [] }), refuses('no-turn', /./));
  await chat.steer({ id: 's1', text: 'wait', files: [] });
  assert.equal(await chat.takeBack('s1'), true);
  assert.equal(await chat.takeBack('m1'), false);
  assert.deepEqual(world.heard('remove_queued_message').map(({ message, queue }) => [message, queue]), [['wait', 'steering']]);
  world.go();
  await chat.until('turn-over');
  assert.equal(chat.events.some((event) => event.type === 'words' && event.itemId === 's1'), false);
});

test('Stop takes back what was not read, and is no failure', async () => {
  const world = makeWorld({ work: [begins('b', 'bash', { command: 'x' }), { hold: 'steer' }, { hold: 'stop' }], hi: words('ok') });
  const chat = await openChat(startOf(world));
  await chat.say('work');
  await chat.until('act');
  await chat.steer({ id: 's1', text: 'wait', files: [] });
  await chat.stop();
  assert.deepEqual(await chat.until('turn-over'), { type: 'turn-over', turnId: (await chat.until('turn-began')).turnId, how: 'stopped' });
  assert.equal(world.heard('abort_and_restore_queue').length, 1);
  assert.equal(await chat.takeBack('s1'), true);
  assert.equal((await chat.turn('hi')).how, 'done');
  assert.equal(world.heard('started').length, 1);
});

test('an OMP that does not answer Stop is ended', async (t) => {
  const world = makeWorld({ work: [begins('b', 'bash', { command: 'x' }), { hold: 'stop' }] });
  world.mood({ silent: ['abort_and_restore_queue'] });
  const chat = await openChat(startOf(world));
  await chat.say('work');
  await chat.until('act');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stopped = chat.stop();
  t.mock.timers.tick(10_000);
  t.mock.timers.reset();
  await stopped;
  assert.equal((await chat.until('turn-over')).how, 'stopped');
});

test('compacting waits for its end and shows it, and says why there was nothing to compact', async () => {
  const world = makeWorld({ hi: words('ok') });
  world.mood({ compacts: true });
  const chat = await openChat(startOf(world));
  await chat.fold('the fruit');
  assert.deepEqual(world.heard('compact').map(({ customInstructions }) => customInstructions), ['the fruit']);
  assert.equal((await chat.until('folded')).summary, 'It was about fruit.');
  world.mood({});
  const small = await openChat(startOf(world));
  await assert.rejects(small.fold(), /Nothing to compact/);
  // Typed as a message it is the same.
  assert.deepEqual([(await small.turn('/compact the fruit')).how, prompts(world)], ['done', []]);
  assert.equal(small.events.some((event) => event.type === 'said' && /Nothing to compact/.test(event.text)), true);
});

// ---- Questions

const run = begins('b', 'bash', { command: 'rm x' });
const after = [ends('b', 'bash', 'ok'), ...words('ok')];
const answers = (world: World) => world.heard('extension_ui_response').map(({ value, cancelled }) => value ?? (cancelled && 'cancelled'));

test('yes and no are said as OMP spells them, never for the whole session, and what was refused reads so', async () => {
  const world = makeWorld({ run: [run, asks('b', 'bash', ['Command: rm x']), ...after] });
  const chat = await openChat(startOf(world));
  for (const answer of [yes, no]) {
    const from = chat.events.length;
    await chat.say('run');
    const { askId, itemId, ask } = await chat.until('ask', (event) => chat.events.indexOf(event) >= from);
    const act = chat.events.findLast((event) => event.type === 'act')!;
    assert.deepEqual([itemId, ask.kind === 'permission' && ask.act, ask.kind === 'permission' && ask.reason], [act.itemId, { kind: 'run', command: 'rm x' }, undefined]);
    await chat.answer(askId, answer);
    await chat.until('turn-over', (event) => chat.events.indexOf(event) >= from);
  }
  assert.deepEqual(answers(world), ['Approve', 'Deny']);
  assert.deepEqual(chat.events.flatMap((event) => (event.type === 'act' && event.state !== 'running' ? [event.state] : [])), ['ok', 'refused']);
});

/** What the person is shown for this call and this question of OMP. */
async function cardOf(tool: string, input: object, question: string, more: object = {}) {
  const world = makeWorld({ go: [begins('c', tool, input), asks('c', tool, question.split('\n'), more), ends('c', tool, 'ok'), ...words('ok')] });
  const chat = await openChat(startOf(world));
  await chat.say('go');
  const { askId, ask } = await chat.until('ask');
  await chat.answer(askId, yes);
  await chat.until('turn-over');
  assert.equal(ask.kind, 'permission');
  const { act, reason, fields } = ask as Extract<typeof ask, { kind: 'permission' }>;
  return { act, reason, fields: fields.map(({ name, value }) => [name, value]), folder: world.folder };
}

test('where the question names something else than the call, the card shows what OMP is about to do, and its words', async () => {
  const write = { path: 'e.txt', content: 'x' };
  const other = await cardOf('write', write, 'Path: src/a.ts\nContent:\nx');
  assert.deepEqual(other, { act: { kind: 'change', files: [{ path: path.join(other.folder, 'src/a.ts'), how: 'edit' }] }, reason: 'Path: src/a.ts', fields: [['content', 'x']], folder: other.folder });
  const text = await cardOf('write', write, 'Path: e.txt\nContent:\ny\nz');
  assert.deepEqual([text.act, text.reason, text.fields], [{ kind: 'change', files: [{ path: path.join(text.folder, 'e.txt'), how: 'edit' }] }, 'Path: e.txt', [['content', 'y\nz']]]);
  const run = await cardOf('bash', { command: 'ls', timeout: 5 }, 'Command: rm x');
  assert.deepEqual([run.act, run.reason, run.fields], [{ kind: 'run', command: 'rm x' }, 'Command: rm x', [['timeout', '5']]]);
  // One that may be read in two ways is no file here, and only the words of OMP say it.
  const odd = await cardOf('write', write, 'Path: ok.txt\n/../../.zshrc\nContent:\nx');
  assert.deepEqual([odd.act, odd.reason, odd.fields], [{ kind: 'other', name: 'write', input: { details: 'Path: ok.txt\n/../../.zshrc\nContent:\nx' } }, 'Path: ok.txt\n/../../.zshrc', [['content', 'x']]]);
});

test('where OMP lists the parts of a command, the whole line stays on the card', async () => {
  const command = 'ls && rm -rf x';
  const question = 'Command:\n  ✓ ls (allowed: ls)\n  ? rm -rf x (requires approval)';
  const { act, reason, fields } = await cardOf('bash', { command, timeout: 5 }, question);
  assert.deepEqual([act.kind, reason, fields], ['other', question, [['timeout', '5'], ['command', command]]]);
});

test('of a tool whose call is not held against the question the card has both, unless the question says no more than the card', async () => {
  const input = { path: 'a', options: { deep: true } };
  const says = (given: object) => `Arguments:\n${JSON.stringify(given, null, 2)}`;
  const origin = 'Origin: MCP server tool';
  for (const [tool, question, reason] of [
    ['mcp__x_drop', `${origin}\n${says({ ...input, path: 'b' })}`, `${origin}\n${says({ ...input, path: 'b' })}`], ['mcp__x_drop', `${origin}\n${says(input)}`, undefined], ['mcp__x_drop', origin, undefined],
    ['eval', 'Language: python\nCode:\nrm()', 'Language: python\nCode:\nrm()'], ['todo', says(input), undefined], ['todo', '', undefined],
  ] as const) {
    const card = await cardOf(tool, input, question);
    assert.deepEqual([card.act, card.reason, card.fields], [{ kind: 'other', name: tool, input }, reason, [['path', 'a'], ['options', '{"deep":true}']]], question);
  }
});

test('a patch that nobody here can read is shown whole, under the files that OMP reads in it', async () => {
  const input = ' @@:open e.txt\n+x';
  const { act, reason, fields, folder } = await cardOf('edit', { input }, 'File: e.txt\nMove: e.txt → f.txt');
  const [from, to] = ['e.txt', 'f.txt'].map((name) => path.join(folder, name));
  assert.deepEqual([act, reason, fields], [{ kind: 'change', files: [{ path: from, how: 'edit' }, { path: to, from, how: 'move' }] }, 'File: e.txt\nMove: e.txt → f.txt', [['input', input]]]);
});

test('where both say the same the card is that of the call, without the words of the question', async () => {
  const text = 'a\tb\n'.repeat(900);
  const write = await cardOf('write', { path: 'e.txt', content: text }, `Path: e.txt\nContent:\n${text.slice(0, 2000)}[…1600ch elided…]`);
  assert.deepEqual([write.reason, write.fields, write.act.kind === 'change' && write.act.files.map(({ path: file, how, added }) => [file, how, added])], [undefined, [], [[path.join(write.folder, 'e.txt'), 'new', 900]]]);
  const edit = await cardOf('edit', { input: '@@:open e.txt\n@@:find\nx' }, 'File: e.txt');
  assert.deepEqual([edit.act, edit.reason], [{ kind: 'change', files: [{ path: path.join(edit.folder, 'e.txt'), how: 'edit' }] }, undefined]);
  const command = `echo ${'a'.repeat(3000)}`;
  const run = await cardOf('bash', { command }, `Command: ${command.slice(0, 2000)}[…1005ch elided…]`);
  assert.deepEqual([run.act, run.reason], [{ kind: 'run', command }, undefined]);
  // On which OMP insists: its reason stands there, and the call as it is.
  const forced = await cardOf('bash', { command: 'rm x' }, 'Reason: Critical\npattern\nCommand: rm x', { isForced: true });
  assert.deepEqual([forced.act, forced.reason], [{ kind: 'run', command: 'rm x' }, 'Reason: Critical\npattern\nCommand: rm x']);
});

test('a word with an answer reaches the model before the answer', async () => {
  const world = makeWorld({ run: [run, { ...asks('b', 'bash', []), goesOn: true }, { hold: 'steer' }, { hold: 'answer' }, ...after] });
  const chat = await openChat(startOf(world));
  await chat.say('run');
  await chat.answer((await chat.until('ask')).askId, { kind: 'choice', choiceId: 'no', note: '/tmp is enough' });
  await chat.until('turn-over');
  assert.deepEqual(world.heard().filter(({ type, streamingBehavior }) => type === 'extension_ui_response' || streamingBehavior).map(({ message, value }) => message ?? value), ['> /tmp is enough', 'Deny']);
});

test('a tool of a server that a command calls is asked about by its own name, on the row of that command, which goes on until its end', async () => {
  const world = makeWorld();
  const chat = await openChat(startOf(world));
  await chat.say('play nested');
  const { askId, itemId, ask } = await chat.until('ask');
  const bash = await chat.until('act');
  assert.deepEqual([itemId, ask.kind === 'permission' && ask.act], [bash.itemId, { kind: 'other', name: 'mcp__plug_harbour_read_chat', input: {} }]);
  await chat.answer(askId, yes);
  await chat.until('turn-over');
  assert.deepEqual(faultsOf(chat.events), []);
  assert.equal(chat.events.findLast((event) => event.type === 'act' && event.itemId === itemId && event.state === 'ok') !== undefined, true);
});

test('it can be answered after that command has gone to the background, and a no is a no', async () => {
  const gone = { ...ends('b', 'bash', '[backgrounded]', { async: { state: 'running', jobId: 'j' } }) };
  const back = { type: 'tool_execution_update', toolCallId: 'b', toolName: 'bash', args: {}, partialResult: { content: [{ type: 'text', text: 'denied' }], details: { async: { state: 'failed', jobId: 'j' } } } };
  const world = makeWorld({ run: [run, { ...asks('b:cmd:0', 'mcp__x', ['Origin: MCP server tool'], { parentToolCallId: 'b' }), goesOn: true }, gone, begins('w', 'wait', {}), { hold: 'answer' }, back, ends('w', 'wait', 'over'), ...words('ok')] });
  const chat = await openChat(startOf(world));
  await chat.say('run');
  await chat.until('act', ({ act }) => act.kind === 'other' && act.name === 'wait');
  await chat.answer((await chat.until('ask')).askId, no);
  await chat.until('turn-over');
  assert.deepEqual(answers(world), ['Deny']);
  assert.deepEqual(faultsOf(chat.events), []);
});

test('with the permission for edits a file of the project is changed unasked, a command is asked about', async () => {
  const world = makeWorld({
    write: [begins('w', 'write', { path: 'e.txt', content: 'x' }), asks('w', 'write', ['Path: e.txt', 'Content:', 'x']), ends('w', 'write', 'ok'), begins('f', 'write', { path: '.mcp.json', content: '{}' }), asks('f', 'write', ['Path: .mcp.json', 'Content:', '{}']), ends('f', 'write', 'ok'), ...words('ok')],
  });
  const chat = await openChat(startOf(world, { options: { ...startOf(world).options, permission: 'edits' } }));
  await chat.say('write');
  const { askId, ask } = await chat.until('ask');
  assert.deepEqual([answers(world), ask.kind === 'permission' && ask.act.kind === 'change' && ask.act.files[0]!.path], [['Approve'], path.join(world.folder, '.mcp.json')]);
  await chat.answer(askId, yes);
  await chat.until('turn-over');
});

test('with every permission a question on which OMP insists is shown, with its reason', async () => {
  const world = makeWorld({ run: [run, asks('b', 'bash', ['Reason: Critical pattern detected', 'Command: rm x'], { isForced: true }), ...after] });
  const chat = await openChat(startOf(world, { options: { ...startOf(world).options, permission: 'free' } }));
  assert.deepEqual(world.heard()[0]!.words.slice(2, 4), ['--approval-mode', 'yolo']);
  await chat.say('run');
  const { askId, ask } = await chat.until('ask');
  assert.equal(ask.kind === 'permission' && ask.reason, 'Reason: Critical pattern detected\nCommand: rm x');
  await chat.answer(askId, yes);
  await chat.until('turn-over');
});

test('a file of CinderTrack itself is refused without a question', async () => {
  const closed = path.join(makeWorld().root, 'keys');
  const world = makeWorld({ write: [begins('w', 'write', { path: `${closed}/a`, content: 'x' }), asks('w', 'write', [`Path: ${closed}/a`]), ends('w', 'write', 'no'), ...words('ok')] });
  const chat = await openChat(startOf(world, { closed: [{ folder: closed, open: [], secrets: [] }] }));
  await chat.turn('write');
  assert.deepEqual([answers(world), chat.events.some(({ type }) => type === 'ask')], [['Deny'], false]);
});

test('also in a folder that contains them, with every permission, where only the question names the file', async () => {
  const world = makeWorld({
    write: [
      begins('w', 'write', { path: 'e.txt', content: 'x' }), asks('w', 'write', ['Path: .cindertrack/door.json', 'Content:', 'x']), ends('w', 'write', 'no'),
      begins('e', 'edit', { input: 'nobody here can read it' }), asks('e', 'edit', ['File: e.txt', 'File: [.cindertrack/door.json#1A2B]']), ends('e', 'edit', 'no'),
      asks('b:cmd:0', 'write', ['Path: e.txt', '/../.cindertrack/door.json', 'Content:', 'x'], { parentToolCallId: 'b' }), ...words('ok'),
    ],
  });
  const closed = [{ folder: path.join(world.folder, '.cindertrack'), open: ['files'], secrets: [] }];
  for (const permission of ['ask', 'edits', 'free'] as const) {
    const before = answers(world).length;
    const chat = await openChat(startOf(world, { closed, options: { ...startOf(world).options, permission } }));
    const { events } = await Promise.race([chat.turn('write'), chat.until('ask').then(() => ({ events: chat.events }))]);
    assert.deepEqual([answers(world).slice(before), events.some(({ type }) => type === 'ask')], [['Deny', 'Deny', 'Deny'], false], permission);
  }
});

test('what OMP still asks after Stop is a no, whatever the permission', async () => {
  for (const permission of ['ask', 'edits', 'free'] as const) {
    const world = makeWorld({ work: [begins('w', 'write', { path: 'e.txt', content: 'x' }), { hold: 'stop' }] });
    world.mood({ late: [asks('w', 'write', ['Path: e.txt', 'Content:', 'x'])] });
    const chat = await openChat(startOf(world, { options: { ...startOf(world).options, permission } }));
    await chat.say('work');
    await chat.until('act');
    await chat.stop();
    await chat.until('turn-over');
    await chat.close();
    assert.deepEqual([answers(world), chat.events.some(({ type }) => type === 'ask')], [['Deny'], false], permission);
  }
});

test('a question that OMP withdraws leaves the screen, one of an extension is shown, and one of a kind nobody knows is turned down', async () => {
  const dialog = (id: string, more: object) => ({ type: 'extension_ui_request', id, ...more });
  const world = makeWorld({
    run: [
      dialog('n', { method: 'setWidget', widgetKey: 'x' }), dialog('f', { method: 'form', html: '<form>' }), { hold: 'answer' },
      { ...dialog('s', { method: 'select', title: 'Which?', options: ['Tea', 'Coffee'] }) }, { ...dialog('t', { method: 'confirm', title: 'Sure?' }) }, { hold: 'go' }, dialog('c', { method: 'cancel', targetId: 't' }), ...words('ok'),
    ],
  });
  const chat = await openChat(startOf(world));
  await chat.say('run');
  const { askId } = await chat.until('ask');
  await chat.answer(askId, { kind: 'replies', replies: { dialog: { options: ['1'] } } });
  const second = await chat.until('ask', (event) => event.askId !== askId);
  world.go();
  await chat.until('ask-over', (event) => event.askId === second.askId && event.answer === null);
  await chat.until('turn-over');
  assert.deepEqual(world.heard('extension_ui_response').map(({ id, value, cancelled }) => [id, value ?? cancelled]), [['f', true], ['s', 'Coffee']]);
});

// ---- A permission that changes in an open chat

test('a permission that changes holds at once where it can, and else from the next message on, in a new process', async () => {
  const world = makeWorld({ run: [run, asks('b', 'bash', []), ...after], hang: [begins('h', 'bash', { command: 'y' }), { hold: 'go' }, ends('h', 'bash', ''), ...words('ok')] });
  const chat = await openChat(startOf(world));
  await chat.say('hang');
  await chat.until('act');
  await chat.change({ permission: 'free' });
  world.go();
  await chat.until('turn-over');
  assert.equal((await chat.turn('run')).how, 'done');
  assert.deepEqual(world.heard('started').map(({ words }) => words[3]), ['always-ask', 'yolo']);
  assert.equal(world.heard('switch_session').length, 1);
  assert.deepEqual(chat.events.filter((event) => event.type === 'ask' || event.type === 'said'), []);

  await chat.change({ permission: 'ask' });
  await chat.say('run');
  await chat.answer((await chat.until('ask')).askId, yes);
  assert.deepEqual(world.heard('started').map(({ words }) => words[3]), ['always-ask', 'yolo', 'always-ask']);
});

test('a permission that is taken away in a turn says that this turn goes on without it', async () => {
  const world = makeWorld({ hang: [begins('h', 'bash', { command: 'y' }), { hold: 'go' }, ends('h', 'bash', ''), ...words('ok')] });
  const chat = await openChat(startOf(world, { options: { ...startOf(world).options, permission: 'free' } }));
  await chat.say('hang');
  await chat.until('act');
  await chat.change({ permission: 'ask' });
  assert.match((await chat.until('said')).text, /until the next message/);
  world.go();
  await chat.until('turn-over');
});
