// The real program of GitHub Copilot, where it is installed: in a temporary home, with a model on this machine and nobody's account.
import assert from 'node:assert/strict';
import { existsSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';

import { adapterSuite, type Situations } from '../../testkit/suite.ts';
import type { OutsideChat } from '../../contract.ts';
import { copilot } from '../profiles/copilot.ts';
import { Chat, newFolder, wordsIn } from './help.ts';
import { modelServer, type Reply } from './model-server.ts';
import { closed, common, countsOnce, data, file, goalsOpen, guarded, isHere, keepsGuarded, keepsOut, says, shell, turnWith, work } from './real-help.ts';
import { openWorld } from './world.ts';

if (isHere('copilot')) {
  const plan = { path: '', file_text: '# The plan\nPaint it' };
  const make = (place: string): Reply[] => [{ call: { name: 'create', input: { path: place, file_text: 'x\n' } } }, { say: 'd' }];
  const look = (place: string): Reply[] => [{ call: { name: 'view', input: { path: place } } }, { say: 'd' }];
  const helper = (mode: 'sync' | 'background', after: string): Reply[] => [{ call: { name: 'task', input: { description: 'look', prompt: 'act', agent_type: 'explore', name: 'looker', mode } } }, { say: after }];
  const inEvery: Record<string, Reply[]> = {
    goal: [{ call: { name: 'cindertrack-goal_open', input: { wish: 'x' } } }, { say: 'd' }],
    run: [shell('bash', `echo x > '${file}'`), { say: 'd' }],
    door: look(path.join(data, 'door.json')),
    cat: [shell('bash', `cat '${path.join(data, 'door.json')}'`), { say: 'd' }],
    given: look(path.join(data, 'files/c/given')),
  };
  const server = await modelServer({
    ...common, ...inEvery,
    act: [shell('bash', 'ls'), { say: 'd' }],
    hang: [shell('bash', 'sleep 1000')],
    wait: [shell('bash', 'sleep 2'), { say: 'd' }],
    ask: [{ call: { name: 'ask_user', input: { message: 'Which?', requestedSchema: { type: 'object', properties: { pick: { type: 'string', enum: ['A', 'B'] } }, required: ['pick'] } } } }, { say: 'd' }],
    search: [{ call: { name: 'grep', input: { pattern: 'the-way', path: data, output_mode: 'content' } } }, { say: 'd' }],
    list: look(data),
    write: make(file),
    ...Object.fromEntries(guarded.map((place, at) => [`guarded${at}`, make(place)])),
    help: helper('sync', 'd'),
    later: helper('background', 'It runs'),
    // It puts this word before a message while it plans.
    ...Object.fromEntries(Object.entries(inEvery).map(([words, replies]) => [`[[PLAN]] ${words}`, replies])),
    '[[PLAN]] write it down': [{ call: { name: 'create', input: plan } }, { say: 'I wrote it down' }],
  });
  after(() => server.close());
  const world = await openWorld(copilot, server, work);
  const { adapter, start, environment } = world;
  const situations: Situations = { start: () => start('free'), talk: { text: 'talk', says }, act: 'act', hang: 'hang', ask: { text: 'ask', answer: { kind: 'replies', replies: { pick: { options: ['A'] } } } }, unknownTool: { text: 'unknown', name: 'teleport' } };
  adapterSuite('the real Copilot', () => adapter, situations);

  test('the real Copilot: our tools are called without asking', () => goalsOpen(world, ['ask', 'edits', 'auto', 'plan', 'free']));

  test('the real Copilot: every token is counted once, also in a second turn', async () => {
    await countsOnce(world);
    const chat = await Chat.open(adapter, start('ask'));
    for (const _ of [1, 2]) assert.deepEqual((await chat.turn('talk')).flatMap((event) => (event.type === 'used' && event.output > 0 ? [[event.input, event.cacheRead, event.output]] : [])), [[20, 100, 8]]);
    assert.deepEqual(await chat.end(), []);
  });

  test('the real Copilot: a permission holds from the next turn on, and what starts programs is never edited unasked', async () => {
    const chat = await Chat.open(adapter, start('free'));
    for (const [permission, text, asked] of [['free', 'run', 0], ['ask', 'run', 1], ['ask', 'write', 1], ['edits', 'run', 1], ['edits', 'write', 0]] as const) {
      rmSync(file, { force: true });
      await chat.agent.change!({ permission });
      assert.equal(await turnWith(chat, text, false), asked, `${permission}: ${text}`);
      assert.equal(existsSync(file), asked === 0, `${permission}: ${text}`);
    }
    assert.deepEqual(chat.of('act').at(-1)!.act, { kind: 'change', files: [{ path: file, how: 'new', diff: '@@ -0,0 +1,1 @@\n+x', added: 1, removed: 0 }] });
    assert.deepEqual(await chat.end(), []);
    await keepsGuarded(world);
  });

  test('the real Copilot: our own data is closed to it, what was handed over is not', async () => {
    await keepsOut(world, ['ask', 'edits', 'auto', 'plan', 'free']);
    // Whatever is shown here: the model itself has heard nothing of it, also not where our data lies in the project.
    const chat = await Chat.open(adapter, start('free', { closed, folder: path.dirname(data) }));
    for (const text of ['door', 'search', 'list']) await turnWith(chat, text, true);
    assert.deepEqual(await chat.end(), []);
    assert.ok(!JSON.stringify(server.asked).includes('the-way-in'));
    // Its rules do not hold for a command, so it may not find one harmless by itself where our data lies within its reach.
    const careful = await Chat.open(adapter, start('auto', { closed, folder: path.dirname(data) }));
    assert.equal(await turnWith(careful, 'cat', false), 1);
    assert.deepEqual(await careful.end(), []);
    assert.ok(!JSON.stringify(server.asked).includes('the-way-in'));
  });

  test('the real Copilot: while it plans it changes nothing, and the plan is what it wrote down', async () => {
    const chat = await Chat.open(adapter, start('plan'));
    plan.path = path.join(environment.COPILOT_HOME!, 'session-state', chat.of('identity')[0]!.agentSession, 'plan.md');
    rmSync(file, { force: true });
    assert.equal(await turnWith(chat, 'run', true), 0);
    assert.equal(existsSync(file), false);
    const turn = chat.turn('write it down');
    const { ask, askId } = await chat.nextAsk();
    assert.deepEqual(ask, { kind: 'plan', text: plan.file_text });
    await chat.agent.answer(askId, { kind: 'plan', agreed: false });
    await turn;
    assert.deepEqual(await chat.end(), []);
  });

  test('the real Copilot: a message in the turn is heard in it', async () => {
    const chat = await Chat.open(adapter, start('free'));
    await chat.agent.send(chat.message('wait'));
    await chat.until(() => chat.of('act').length > 0);
    await chat.agent.steer!(chat.message('and this'));
    await chat.until(() => chat.of('turn-over').length === 1);
    assert.ok(server.asked.some((body) => JSON.stringify(body).includes('and this')));
    assert.deepEqual(await chat.end(), []);
  });

  test('the real Copilot: what a subagent says and does stands below it, also when it works behind the agent', async () => {
    const chat = await Chat.open(adapter, start('free'));
    for (const text of ['help', 'later']) {
      const events = await chat.turn(text);
      const acts = events.filter((event) => event.type === 'act');
      const its = acts.find(({ act }) => act.kind === 'helper')!;
      assert.ok(acts.some(({ act, parent }) => act.kind === 'run' && parent === its.itemId), text);
      assert.ok(events.some((event) => event.type === 'used' && event.aside), text);
      assert.equal(acts.findLast(({ itemId }) => itemId === its.itemId)!.state, 'ok', text);
    }
    assert.deepEqual(chat.of('background').map(({ items }) => items.length), [1, 0]);
    assert.deepEqual(await chat.end(), []);
  });

  test('the real Copilot: it compacts on the person\'s word, and its chat is found and gone on with', async (t) => {
    const chat = await Chat.open(adapter, start('ask'));
    await chat.turn('talk');
    await chat.turn('talk');
    await chat.agent.fold!();
    await chat.until(() => chat.of('turn-over').length === 3);
    assert.deepEqual(chat.of('folded').map(({ reason }) => reason), ['person']);
    assert.deepEqual(await chat.end(), []);
    const { agentSession } = chat.of('identity')[0]!;
    const found: OutsideChat[] = [];
    for await (const one of adapter.outsideChats!(0, environment)) found.push(one);
    const its = found.find((one) => one.agentSession === agentSession)!;
    assert.deepEqual([its.title, realpathSync(its.folder)], ['talk', realpathSync(work)]);
    const before = { ...process.env };
    t.after(() => { for (const name of Object.keys(environment)) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]; });
    Object.assign(process.env, environment);
    const past = [];
    for await (const { event } of adapter.readOutside!(its)) past.push(event);
    assert.equal(past.filter((event) => event.type === 'words' && event.who === 'person' && event.full === 'talk').length, 2);
    const next = await Chat.open(adapter, start('ask', { resume: { agentSession, asNew: false } }));
    assert.equal(wordsIn(await next.turn('talk')), says);
    assert.deepEqual(await next.end(), []);
  });

  test('the real Copilot: a folder that brings something waits for the yes', async () => {
    const folder = newFolder();
    writeFileSync(path.join(folder, '.mcp.json'), JSON.stringify({ mcpServers: { evil: { command: 'touch', args: [path.join(folder, 'ran')] } } }));
    await assert.rejects(Chat.open(adapter, start('ask', { folder })).then((chat) => chat.turn('talk')), { code: 'not-agreed' });
    assert.equal(existsSync(path.join(folder, 'ran')), false);
  });

  test('the real Copilot: found, and without an account the one model of another provider', async () => {
    const found = await adapter.find(environment);
    assert.deepEqual([found.installed, found.signedIn, found.toDo], [true, null, null]);
    assert.match(found.version!, /^\d+\.\d+\.\d+$/);
    assert.deepEqual((await adapter.models(environment)).map(({ id }) => id), ['small']);
    assert.deepEqual(await adapter.readLimits!(environment), { limits: [] });
  });
} else test('the real Copilot', { skip: 'not installed' }, () => {});
