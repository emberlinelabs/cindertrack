import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import type { AgentOptions, Permission } from '../../../protocol/commands.ts';
import { order } from '../../../protocol/orders.ts';
import { bringsOf } from '../../brings.ts';
import { fenceHere } from '../../fence.ts';
import { adapterOf } from '../../index.ts';
import { acpAdapter } from '../index.ts';
import { processesBelow, signal } from '../../processes.ts';
import { openHands } from '../hands.ts';
import { antigravity } from '../profiles/antigravity.ts';
import { cursor } from '../profiles/cursor.ts';
import { dsh } from '../profiles/dsh.ts';
import { grok } from '../profiles/grok.ts';
import { modelsIn } from '../models.ts';
import { opencode } from '../profiles/opencode.ts';
import { ownProfile } from '../profiles/own.ts';
import { Chat, newFolder, overIn, standIn, wordsIn } from './help.ts';

const realHome = process.env.HOME;
const own = ownProfile({ name: 'mine', command: 'x' });
const how = (permission: Permission, more: Partial<AgentOptions> = {}) => ({ options: { model: null, effort: null, permission, fast: false, ...more } });
type Choice = { id: string; allows: boolean; lasts: string; rule?: string };
const yes = { kind: 'choice' as const, choiceId: 'once' };
const given = (events: Parameters<typeof wordsIn>[0]) => JSON.parse(wordsIn(events));
/** A turn of an agent that may only plan. What it said is sent back without a word. */
const planned = async (chat: Chat, text: string) => {
  const turn = chat.turn(text);
  const { ask, askId } = await chat.nextAsk();
  assert.equal(ask.kind, 'plan');
  await chat.agent.answer(askId, { kind: 'plan', agreed: false });
  return turn;
};
const code = (wanted: string) => (error: Error & { code?: string }) => error.code === wanted;

test('OpenCode: a message in the turn is handed over by its own method, and one between two turns begins one', async () => {
  const { adapter, start } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start());
  const first = chat.message('waits');
  await chat.agent.send(first);
  await chat.until(() => chat.of('act').length > 0);
  const second = chat.message('and this');
  await chat.agent.steer!(second);
  await chat.until(() => chat.of('turn-over').length === 1);
  assert.match(wordsIn(chat.events), /read: and this/);
  assert.deepEqual(chat.of('words').filter((one) => one.who === 'person').map((one) => one.itemId), [first.id, second.id]);
  await chat.agent.steer!(chat.message('talk'));
  await chat.until(() => chat.of('turn-over').length === 2);
  assert.deepEqual(await chat.end(), []);
});

test('OpenCode: a chat that begins as one of the person\'s own agents has its words in every mode, with the rules of the mode', async () => {
  const { adapter, start, noted } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start({ as: { name: 'reader', words: 'Read it twice.' } }));
  assert.equal(given(await chat.turn('given')).mode, 'cindertrack-ask');
  await chat.end();
  const { agent } = JSON.parse(noted('start').at(-1).env.config);
  assert.deepEqual(['cindertrack-ask', 'cindertrack-edits', 'cindertrack-read', 'cindertrack-free', 'plan', 'cindertrack-ask-helper'].map((name) => agent[name].prompt), [...Array(5).fill('Read it twice.'), undefined]);
  assert.equal(agent['cindertrack-ask'].permission['*'], 'ask');
});

test('OpenCode: each permission is an agent with rules of its own, helpers keep to them, and the person\'s own configuration stays', async () => {
  const { adapter, start, noted } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start({ environment: { OPENCODE_CONFIG_CONTENT: '{"theme":"x","agent":{"mine":{"mode":"subagent"},"plan":{"model":"a/b"}}}' } }));
  assert.equal(given(await chat.turn('given')).mode, 'cindertrack-ask');
  await chat.agent.change!({ permission: 'plan' });
  assert.equal(given(await planned(chat, 'given')).mode, 'plan');
  await chat.agent.change!({ permission: 'free' });
  assert.equal(given(await chat.turn('given')).mode, 'cindertrack-free');
  assert.deepEqual(await chat.end(), []);
  const config = JSON.parse(noted('start').at(-1).env.config);
  assert.equal(config.theme, 'x');
  assert.ok(config.agent.mine);
  assert.equal(config.agent.plan.model, 'a/b');
  assert.equal(config.agent.plan.permission.shell, 'ask');
  for (const name of ['ask', 'edits', 'read']) {
    assert.deepEqual(config.agent[`cindertrack-${name}`].permission.subagent, { '*': 'deny', [`cindertrack-${name}-helper`]: 'allow' });
    assert.equal(config.agent[`cindertrack-${name}-helper`].permission['*'], name === 'read' ? 'deny' : 'ask');
  }
  await assert.rejects(Chat.open(adapter, start({ environment: { OPENCODE_CONFIG_CONTENT: '{ // mine' } })), code('bad-config'));
});

test('OpenCode: with helpers off it gets none', async () => {
  const { adapter, start, noted } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start({ helpers: false }));
  await chat.end();
  const { agent } = JSON.parse(noted('start').at(-1).env.config);
  assert.deepEqual(Object.keys(agent).filter((name) => name.endsWith('-helper')), []);
  for (const one of Object.values<any>(agent)) assert.equal(one.permission.subagent, 'deny');
});

test('OpenCode: a helper works on after the turn, then the agent wakes by itself, and that turn ends when it is quiet', async () => {
  const { adapter, start, go } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start());
  await chat.turn('helper');
  assert.equal(chat.of('background').at(-1)!.items.length, 1);
  go();
  await chat.until(() => chat.of('turn-over').length === 2);
  assert.equal(chat.of('turn-began').at(-1)!.woken, true);
  assert.deepEqual(chat.of('background').at(-1)!.items, []);
  assert.deepEqual(await chat.end(), []);
});

for (const [profile, kind] of [[opencode, 'opencode'], [dsh, 'dsh']] as const) {
  test(`${profile.label}: a command in the background is listed until its process is gone, and can be stopped`, async () => {
    const { adapter, start, go } = standIn(profile, kind);
    const chat = await Chat.open(adapter, start());
    await chat.turn('shell');
    const [item] = chat.of('background').at(-1)!.items;
    assert.equal(item!.title, 'npm start');
    const printed = await chat.agent.printed!(item!.id);
    assert.deepEqual([printed!.text, path.basename(printed!.file!)], ['begun\n', 'go.log']);
    go();
    await chat.until(() => chat.of('background').at(-1)!.items.length === 0);
    assert.deepEqual(await chat.end(), []);

    const other = standIn(profile, kind);
    const second = await Chat.open(other.adapter, other.start());
    await second.turn('shell');
    await second.agent.stopBackground!(second.of('background').at(-1)!.items[0]!.id);
    await second.until(() => second.of('background').at(-1)!.items.length === 0);
    await assert.rejects(second.agent.stopBackground!('sh_1'), code('background-gone'));
    assert.deepEqual(await second.end(), []);
  });
}

test('OpenCode: it leaves planning by itself, and the chat hears how it stands now', async () => {
  const { adapter, start } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start(how('plan')));
  await chat.turn('leaves');
  assert.deepEqual(chat.of('options'), [{ type: 'options', permission: 'ask' }]);
  assert.equal(given(await chat.turn('given')).mode, 'cindertrack-ask');
  await chat.end();
});

test('OpenCode: a question, folding, the tokens of a turn', async () => {
  const { adapter, start } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start());
  const turn = chat.turn('form');
  const { askId } = await chat.nextAsk();
  await assert.rejects(chat.agent.answer(askId, yes), code('bad-answer'));
  await chat.agent.answer(askId, { kind: 'replies', replies: { q0: { options: ['B'] } } });
  assert.equal(wordsIn(await turn), '{"action":"accept","content":{"q0":"B"}}');
  await chat.turn('full');
  assert.deepEqual(chat.of('used').at(-1), { type: 'used', model: 'small', input: 100, cacheRead: 40, cacheWritten: 0, output: 7, context: { used: 500, size: 1000 } });
  await chat.agent.fold!();
  await chat.until(() => chat.of('turn-over').length === 3);
  assert.equal(chat.of('folded')[0]!.reason, 'person');
  assert.deepEqual(chat.of('folding').map(({ on }) => on), [true]);
  assert.deepEqual(await chat.end(), []);
});

test('Antigravity: the context is compacted on the person\'s word, and the chat says so', async () => {
  const { adapter, start } = standIn(antigravity, 'antigravity');
  const chat = await Chat.open(adapter, start());
  await chat.turn('talk');
  await chat.agent.fold!();
  await chat.until(() => chat.of('turn-over').length === 2);
  assert.deepEqual(chat.of('folded').map(({ reason, blurs }) => [reason, blurs]), [['person', true]]);
  assert.equal(chat.of('words').filter(({ who }) => who === 'person').length, 1, 'the order is no message of theirs');
  assert.deepEqual(await chat.end(), []);
});

test('OpenCode: its own question that is passed over is sent back empty, for a refusal would end the turn; a form of a tool server is declined', async () => {
  const { adapter, start } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start());
  const skip = async (text: string) => {
    const turn = chat.turn(text);
    await chat.agent.answer((await chat.nextAsk()).askId, { kind: 'replies', replies: {} });
    return wordsIn(await turn);
  };
  assert.equal(await skip('question'), '{"action":"accept","content":{}}');
  assert.equal(await skip('form'), '{"action":"decline"}');
  await chat.end();
});

test('Antigravity: a second message goes into the turn, which is over when all its prompts are answered', async () => {
  const { adapter, start } = standIn(antigravity, 'antigravity');
  const chat = await Chat.open(adapter, start());
  await chat.agent.send(chat.message('waits'));
  await chat.until(() => chat.of('act').length > 0);
  await chat.agent.steer!(chat.message('more'));
  await chat.until(() => chat.of('turn-over').length > 0);
  assert.match(wordsIn(chat.events), /read: more/);
  assert.equal(chat.of('turn-over').length, 1);
  assert.deepEqual(await chat.end(), []);
});

test('Antigravity: a page to open is over when the agent says it is done there', async () => {
  const { adapter, start, go } = standIn(antigravity, 'antigravity');
  const chat = await Chat.open(adapter, start());
  const turn = chat.turn('page');
  assert.deepEqual((await chat.nextAsk()).ask, { kind: 'form', server: 'Antigravity', text: 'Sign in', address: 'https://a.b/c' });
  go();
  assert.equal(wordsIn(await turn), '{"action":"accept"}');
  assert.deepEqual(await chat.end(), []);
});

test('OpenCode: modes it tells of only after the session is open are waited for', async () => {
  const { adapter, start, noted } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start({ ...how('free'), environment: { STAND_IN_LATE_MODES: '1' } }));
  assert.ok(noted('set').some((one) => JSON.stringify(one) === '["mode","cindertrack-free"]'), JSON.stringify(noted('set')));
  await chat.end();
});

test('Antigravity: the mode is set each time, `auto` only where it is offered', async () => {
  const { adapter, start } = standIn(antigravity, 'antigravity');
  const chat = await Chat.open(adapter, start());
  assert.equal(given(await chat.turn('given')).mode, 'default');
  await assert.rejects(chat.agent.change!({ permission: 'auto' }), code('no-permission'));
  assert.equal(given(await chat.turn('given')).mode, 'default');
  await chat.end();
  await assert.rejects(Chat.open(adapter, start(how('auto'))), code('no-permission'));
  const auto = await Chat.open(adapter, start({ ...how('auto'), environment: { STAND_IN_AUTO: '1' } }));
  assert.equal(given(await auto.turn('given')).mode, 'auto');
  await auto.end();
});

test('Antigravity: after a no it says nothing, so we say that it stopped there', async () => {
  const { adapter, start } = standIn(antigravity, 'antigravity');
  const chat = await Chat.open(adapter, start());
  const turn = chat.turn('ask');
  const { ask, askId } = await chat.nextAsk();
  assert.ok(ask.kind === 'permission');
  assert.equal(ask.fields[0]!.name, 'BypassSandbox');
  await chat.agent.answer(askId, { kind: 'choice', choiceId: 'no' });
  const events = await turn;
  assert.equal(overIn(events).how, 'done');
  assert.equal(chat.of('act').at(-1)!.state, 'refused');
  assert.match(chat.of('said').at(-1)!.text, /stopped at your refusal/);
  assert.deepEqual(await chat.end(), []);
});

test('an agent that hears no stop is ended, the turn is stopped, and the chat goes on with a new process', async () => {
  const { adapter, start, noted } = standIn(antigravity, 'antigravity', { stopMs: 50 });
  const chat = await Chat.open(adapter, start());
  await chat.agent.send(chat.message('deaf'));
  await chat.until(() => chat.of('act').length > 0);
  await chat.agent.stop();
  await chat.until(() => chat.of('turn-over').length > 0);
  assert.equal(chat.of('turn-over')[0]!.how, 'stopped');
  assert.equal(overIn(await chat.turn('talk')).how, 'done');
  assert.equal(noted('start').length, 2);
  assert.equal(chat.of('identity').length, 1);
  assert.deepEqual(await chat.end(), []);
});

test('DSH: a request that names only an id shows the whole call', async () => {
  const { adapter, start } = standIn(dsh, 'dsh');
  const chat = await Chat.open(adapter, start());
  const turn = chat.turn('ask');
  const { ask, askId } = await chat.nextAsk();
  assert.ok(ask.kind === 'permission');
  assert.deepEqual(ask.act, { kind: 'run', command: 'rm x', folder: '/x' });
  assert.equal(ask.fields[0]!.name, 'sandbox_permissions');
  assert.equal(ask.reason, 'x is old');
  await chat.agent.answer(askId, { kind: 'choice', choiceId: 'reject', note: 'no' }).then(() => assert.fail('taken'), code('bad-answer'));
  await chat.agent.answer(askId, { kind: 'choice', choiceId: 'no', note: 'Leave it alone' });
  assert.equal(wordsIn(await turn), 'I leave it');
  // The note is what the agent hears next. It is no message of the person: it stands with the answer.
  await chat.until(() => chat.of('turn-over').length === 2);
  assert.equal(chat.of('words').filter((one) => one.who === 'person').length, 1);
  assert.deepEqual(await chat.end(), []);
});

test('DSH: permission and model need a new process, which holds the session to them', async () => {
  const { adapter, start, noted, home } = standIn(dsh, 'dsh');
  const more = newFolder();
  const chat = await Chat.open(adapter, start({ ...how('free'), moreFolders: [more], environment: { DSH_PERMISSION_MODE: 'danger-full-access' } }));
  assert.equal(given(await chat.turn('given')).sandbox, 'danger-full-access');
  await chat.agent.change!({ permission: 'ask' });
  assert.equal(given(await chat.turn('given')).sandbox, 'read-only');
  await chat.agent.change!({ model: '["house","big"]', permission: 'edits' });
  const last = given(await chat.turn('given'));
  assert.deepEqual([last.sandbox, last.model], ['workspace-write', 'big']);
  assert.equal(noted('start').length, 3);
  assert.equal(noted('start')[0].env.mode, undefined);
  assert.equal(chat.of('identity').at(-1)!.model, '["house","big"]');
  assert.equal(readdirSync(path.join(home, 'sessions')).length, 1);
  await assert.rejects(chat.agent.change!({ permission: 'plan' }), code('no-permission'));
  assert.deepEqual(await chat.end(), []);
});

test('DSH: a stop, another message and the end while it begins anew: one process at a time, and none is left', async () => {
  const { adapter, start, noted } = standIn(dsh, 'dsh');
  const chat = await Chat.open(adapter, start());
  const hangs = async (permission: Permission) => {
    await chat.agent.send(chat.message('hang'));
    await chat.until(() => chat.of('act').at(-1)?.state === 'running');
    await chat.agent.change!({ permission });
    await chat.agent.stop();
    await chat.until(() => chat.of('turn-over').length === chat.of('turn-began').length);
  };
  await hangs('edits');
  void chat.agent.send(chat.message('talk'));
  await chat.agent.stop();
  assert.equal(given(await chat.turn('given')).sandbox, 'workspace-write');
  assert.equal(noted('start').length, 2);
  await hangs('ask');
  const before = processesBelow(process.pid);
  void chat.agent.send(chat.message('talk'));
  assert.deepEqual(await chat.end(), []);
  assert.deepEqual(processesBelow(process.pid).filter((pid) => !before.includes(pid)), []);
});

test('DSH: the person\'s own servers go along, and one that costs the session is left out with a word', async () => {
  const one = standIn(dsh, 'dsh');
  one.dsh('mcp.json', JSON.stringify({ mcpServers: { good: { command: 'node', args: ['x'], env: { A: '1' } }, missing: { command: 'no-such-program-here' } } }));
  const chat = await Chat.open(one.adapter, one.start({ tools: { address: 'http://127.0.0.1:1/mcp', token: 't', names: [] } }));
  const [servers] = one.noted('servers');
  assert.deepEqual(servers.map((server: any) => server.name), ['cindertrack', 'good']);
  assert.ok(path.isAbsolute(servers[1].command));
  assert.deepEqual(servers[1].env, [{ name: 'A', value: '1' }]);
  assert.deepEqual(servers[0].headers, [{ name: 'Authorization', value: 'Bearer t' }]);
  assert.match(chat.of('said')[0]!.text, /missing/);
  await chat.end();

  const two = standIn(dsh, 'dsh');
  two.dsh('mcp.json', JSON.stringify({ mcpServers: { broken: { command: 'node' } } }));
  const second = await Chat.open(two.adapter, two.start());
  assert.match(second.of('said')[0]!.text, /broken/);
  await second.end();
});

test('Cursor: it signs in first, uses the older way for modes, and its past is not told again', async () => {
  const { adapter, start } = standIn(cursor, 'cursor');
  const chat = await Chat.open(adapter, start(how('read')));
  assert.equal(given(await chat.turn('given')).mode, 'ask');
  await chat.end();
  const { agentSession } = chat.of('identity')[0]!;
  const again = await Chat.open(adapter, start({ ...how('edits'), folder: chat.folder, resume: { agentSession, asNew: false } }));
  assert.equal(again.of('words').length, 0);
  const events = await again.turn('tail');
  assert.match(wordsIn(events), /and more$/);
  assert.equal(events.filter((event) => event.type === 'turn-began').length, 1);
  assert.deepEqual(await again.end(), []);
});

test('an agent that cannot go on: a chat is never silently begun anew', async () => {
  const { adapter, start } = standIn(grok, 'grok');
  await assert.rejects(Chat.open(adapter, start({ resume: { agentSession: 'x', asNew: false } })), code('session-gone'));
  await assert.rejects(Chat.open(adapter, start({ resume: { agentSession: 'x', asNew: true } })), code('cannot-branch'));
  const known = standIn(opencode, 'opencode');
  await assert.rejects(Chat.open(known.adapter, known.start({ resume: { agentSession: 'ses_x', asNew: false } })), code('session-gone'));
  await assert.rejects(Chat.open(known.adapter, known.start({ resume: { agentSession: 'ses_x', asNew: true, upTo: 'a' } })), code('cannot-cut'));
});

test('a branch is a new session and leaves the old one', async () => {
  const { adapter, start } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start());
  await chat.turn('talk');
  await chat.end();
  const { agentSession } = chat.of('identity')[0]!;
  const branch = await Chat.open(adapter, start({ folder: chat.folder, resume: { agentSession, asNew: true } }));
  assert.notEqual(branch.of('identity')[0]!.agentSession, agentSession);
  assert.equal(overIn(await branch.turn('talk')).how, 'done');
  await branch.end();
});

test('model, then effort, then mode; an effort the model lacks is not sent, and null goes back', async () => {
  const { adapter, start, noted } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start(how('read', { model: 'big', effort: 'max' })));
  assert.deepEqual(noted('set'), [['m', 'big'], ['reasoning', 'max'], ['mode', 'cindertrack-read']]);
  await chat.agent.change!({ model: 'plain' });
  await chat.agent.change!({ model: 'small', effort: 'max' });
  await chat.agent.change!({ model: null, effort: null });
  assert.deepEqual(noted('set').slice(3), [['m', 'plain'], ['m', 'small']]);
  assert.deepEqual(chat.of('identity').map((one) => one.model), ['small', 'big', 'plain', 'small']);
  await assert.rejects(chat.agent.change!({ model: 'gone' }), code('no-model'));
  await chat.end();
});

test('the model that was chosen stays the chosen one: an agent that takes another is told again, and gets no message if it does not listen', async () => {
  const { adapter, start } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start(how('ask', { model: 'big', effort: 'max' })));
  await chat.turn('wanders');
  assert.deepEqual(chat.of('options'), [], 'the choice of the chat is the person\'s');
  assert.match(chat.of('said').at(-1)!.text, /plain.*big/);
  const { model, effort } = given(await chat.turn('given'));
  assert.deepEqual([model, effort], ['big', 'max']);

  await chat.turn('wanders for good');
  const turns = chat.of('turn-began').length;
  await assert.rejects(chat.agent.send(chat.message('given')), code('other-model'));
  assert.equal(chat.of('turn-began').length, turns, 'it is not given the message');
  await chat.agent.change!({ model: 'plain', effort: null });
  assert.equal(given(await chat.turn('given')).model, 'plain');
  assert.deepEqual(await chat.end(), []);
});

test('an agent without a chosen model may change it, and the chat follows', async () => {
  const { adapter, start } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start());
  await chat.turn('wanders');
  assert.deepEqual(chat.of('options'), [{ type: 'options', model: 'plain' }]);
  await chat.end();
});

test('a change during a turn holds from the next one', async () => {
  const { adapter, start, noted } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start());
  await chat.agent.send(chat.message('hang'));
  await chat.until(() => chat.of('act').length > 0);
  await chat.agent.change!({ permission: 'read' });
  assert.deepEqual(noted('set'), [['mode', 'cindertrack-ask']]);
  const waiting = chat.message('given');
  await chat.agent.send(waiting);
  await chat.agent.send(chat.message('not this'));
  assert.equal(await chat.agent.takeBack!(waiting.id), true);
  assert.equal(await chat.agent.takeBack!(waiting.id), false);
  await chat.agent.stop();
  await chat.until(() => chat.of('turn-over').length > 0);
  assert.equal(given(await chat.turn('given')).mode, 'cindertrack-read');
  assert.equal(chat.of('turn-over').length, 2);
  await chat.end();
});

test('the same call asked twice: the first question is withdrawn', async () => {
  const { adapter, start, noted } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start());
  const turn = chat.turn('twice');
  await chat.until(() => chat.of('ask').length === 2);
  const { askId } = await chat.nextAsk();
  await chat.agent.answer(askId, yes);
  await turn;
  assert.deepEqual([noted('first'), noted('second')], [[false], [true]]);
  assert.deepEqual(await chat.end(), []);
});

test('`free` with an agent that asks: we say yes at once, never for longer than once', async () => {
  const { adapter, start, noted } = standIn(antigravity, 'antigravity');
  const chat = await Chat.open(adapter, start(how('free')));
  assert.equal(wordsIn(await chat.turn('ask')), 'gone');
  assert.equal(chat.of('ask').length, 0);
  assert.deepEqual(noted('outcome'), [{ outcome: 'selected', optionId: 'once' }]);
  await chat.end();
});

test('"always" holds for exactly what was asked: the agent is told "once" each time, and never its own "always"', async () => {
  const { adapter, start, noted } = standIn(opencode, 'opencode');
  const input = start();
  const whole = 'mkdir -p d3 && echo one >> d3/a.txt';
  const asks = async (chat: Chat, command: string, choose: (choices: Choice[]) => string | undefined) => {
    const before = chat.of('ask').length;
    const over = chat.of('turn-over').length;
    await chat.agent.send(chat.message(`command ${command}`));
    await chat.until(() => chat.of('ask').length > before || chat.of('turn-over').length > over);
    const asked = chat.of('ask')[before];
    if (asked) await chat.agent.answer(asked.askId, { kind: 'choice', choiceId: choose(asked.ask.kind === 'permission' ? asked.ask.choices : [])! });
    await chat.until(() => chat.of('turn-over').length > over);
    return asked;
  };
  const lasting = (choices: Choice[]) => choices.find(({ lasts }) => lasts !== 'once');
  const no = (choices: Choice[]) => choices.find(({ allows }) => !allows)!.id;
  const first = await Chat.open(adapter, input);
  let kept: Choice | undefined;
  await asks(first, whole, (choices) => (kept = lasting(choices))?.id);
  assert.deepEqual([kept!.lasts, kept!.rule], ['project', whole], 'it is named in full before it is agreed to');
  assert.equal(await asks(first, whole, no), undefined, 'the same is not asked again');
  for (const other of ['mkdir -p d3', 'mkdir -p d3 && echo two >> d3/a.txt', 'echo outside > /tmp/x', `${whole}; ls`]) assert.ok(await asks(first, other, no), other);
  await first.end();

  const second = await Chat.open(adapter, start({ folder: input.folder, agreed: [kept!.id] }));
  assert.equal(await asks(second, whole, no), undefined, 'nor in a new chat of the project');
  assert.ok(await asks(second, 'echo x > d3/d.txt', no));
  // Taken back while this chat is open.
  await second.agent.forget!(kept!.id);
  assert.ok(await asks(second, whole, no));
  await second.agent.change!({ permission: 'read' });
  await second.end();
  assert.deepEqual([...new Set((noted('outcome') as { optionId: string }[]).map(({ optionId }) => optionId))].sort(), ['no', 'once']);
  assert.deepEqual(noted('ran'), [whole, whole, whole]);
});

test('how a turn ends early, and what an error of the agent means', async () => {
  const { adapter, start } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start());
  assert.equal(overIn(await chat.turn('long')).how, 'done');
  assert.match(chat.of('said')[0]!.text, /cut/);
  const error = async (text: string) => overIn(await chat.turn(text)).error!;
  assert.deepEqual(await error('fail'), { code: 'agent-error', text: 'Internal error: the model is on fire' });
  assert.equal((await error('limit')).code, 'limit');
  const out = await error('signedout');
  assert.equal(out.code, 'signed-out');
  assert.match(out.text, /opencode auth login/);
  assert.deepEqual(await chat.end(), []);
  const other = standIn(dsh, 'dsh');
  const second = await Chat.open(other.adapter, other.start());
  const missing = overIn(await second.turn('signedout')).error!;
  assert.equal(missing.code, 'signed-out');
  assert.match(missing.text, /may still hold this message/);
  await second.end();
});

test('a skill the agent was given is read without a question, what lies beside it is not', async () => {
  const { adapter, start, home } = standIn(opencode, 'opencode');
  const skill = path.join(home, 'skills', 'draw');
  mkdirSync(skill, { recursive: true });
  const chat = await Chat.open(adapter, start({ ...how('read'), skills: [{ id: 'draw', folder: skill }] }));
  assert.equal(wordsIn(await chat.turn(`reads ${skill}/SKILL.md`)), 'true');
  assert.deepEqual(chat.of('ask'), []);
  const turn = chat.turn(`reads ${skill}/../other.md`);
  await chat.agent.answer((await chat.nextAsk()).askId, { kind: 'choice', choiceId: 'no' });
  await turn;
  await chat.end();
});

test('OpenCode says only that it is not let in; why stands in its log, and a key that has expired is not renewed by signing in', async () => {
  const { adapter, start, home } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start());
  const session = chat.of('identity')[0]!.agentSession;
  const expired = 'This API key has expired. Create a new API key in the "Console" and replace it. Signing in again will not renew this key.';
  const line = (at: number, id: string, text: string) =>
    `timestamp=${new Date(at).toISOString()} level=ERROR run=62bd1ccb message="Failed to drain Session" cause="AI.Error: ${text.replaceAll('"', '\\"')}\\n    at hqe (/$bunfs/root/chunk.js:6:7069) {\\n  [cause]: AI.Error.Authentication: ${text.replaceAll('"', '\\"')}\\n}" role=server sessionID=${id}\n`;
  const log = path.join(home, '.local/share/opencode/log/opencode.log');
  mkdirSync(path.dirname(log), { recursive: true });
  const minute = 60_000;
  writeFileSync(log, line(Date.now() - minute, session, expired) + line(Date.now() + minute, 'ses_other', expired));
  const error = async () => overIn(await chat.turn('signedout')).error!;
  const unknown = await error();
  assert.deepEqual([unknown.code, /Run `opencode auth login`/.test(unknown.text)], ['signed-out', true], 'neither an old line nor one of another session');
  appendFileSync(log, line(Date.now() + minute, session, expired));
  assert.deepEqual(await error(), { code: 'agent-error', text: expired });
  appendFileSync(log, line(Date.now() + minute, session, 'Invalid credentials'));
  assert.deepEqual(await error(), { code: 'signed-out', text: 'OpenCode is not signed in. Run `opencode auth login`. It says: Invalid credentials' });
  await chat.end();
});

test('an agent that cannot begin says why, without keys', async () => {
  const { adapter, start } = standIn(opencode, 'opencode');
  await assert.rejects(Chat.open(adapter, start({ environment: { STAND_IN_BROKEN: '1' } })), (error: Error & { code?: string }) =>
    error.code === 'agent-gone' && /cannot begin/.test(error.message) && !error.message.includes('abcdefgh'));
  await assert.rejects(Chat.open(adapter, start({ environment: { STAND_IN_SIGNED_OUT: '1' } })), code('signed-out'));
});

test('the first message carries the preface once, pictures as pictures, other files as links', async () => {
  const { adapter, start, noted } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start({ preface: 'Be lean' }));
  // An agent that is signed out has not taken it in.
  await chat.turn('signedout');
  const file = path.join(newFolder(), 'a b.png');
  const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  writeFileSync(file, Buffer.from(dot, 'base64'));
  const files = [{ name: 'a b.png', mime: 'image/png', path: file, bytes: 70 }, { name: 'x.pdf', mime: 'application/pdf', path: '/tmp/x y.pdf', bytes: 9 }];
  const texts = (events: Parameters<typeof wordsIn>[0]) => given(events).blocks.map((block: any) => block.text);
  assert.deepEqual(texts(await chat.turn('given')), ['Be lean', 'given']);
  assert.deepEqual(texts(await chat.turn('given')), ['given']);
  await chat.turn('talk', { files });
  await chat.end();
  assert.deepEqual(noted('prompt').at(-1), [
    { type: 'text', text: 'talk' },
    { type: 'image', mimeType: 'image/png', data: dot },
    { type: 'resource_link', name: 'x.pdf', uri: 'file:///tmp/x%20y.pdf', mimeType: 'application/pdf', size: 9 },
  ]);
});

const requests = (...all: [string, object][]) => `hands ${JSON.stringify(all)}`;

test('files of an agent without hands: in the chat\'s folders only, links followed', async () => {
  const { adapter, start } = standIn(own, 'own');
  const input = start(how('free'));
  const outside = newFolder();
  writeFileSync(path.join(input.folder, 'a.txt'), '1\n2\n3\n');
  writeFileSync(path.join(outside, 'secret'), 'x');
  symlinkSync(outside, path.join(input.folder, 'link'));
  const chat = await Chat.open(adapter, input);
  const at = (name: string) => ({ path: path.join(input.folder, name) });
  const said = given(await chat.turn(requests(
    ['fs/read_text_file', { ...at('a.txt'), line: 2, limit: 1 }],
    ['fs/write_text_file', { ...at('new/b.txt'), content: 'café' }],
    ['fs/read_text_file', at('new/b.txt')],
    ['fs/read_text_file', at('link/secret')],
    ['fs/write_text_file', { ...at('link/new'), content: 'x' }],
    ['fs/read_text_file', at('../x')],
    ['fs/read_text_file', { path: 'a.txt' }],
    ['fs/read_text_file', at('none')],
    ['terminal/create', { command: 'ls', cwd: outside }],
  )));
  assert.deepEqual(said.slice(0, 3), [{ content: '2' }, {}, { content: 'café' }]);
  for (const one of said.slice(3)) assert.ok(one.refused, JSON.stringify(one));
  assert.equal(existsSync(path.join(outside, 'new')), false);
  await chat.end();
});

test('an agent with hands of its own gets none of ours, which stand outside its fence', async () => {
  const { adapter, start } = standIn(opencode, 'opencode');
  const input = start(how('free'));
  const chat = await Chat.open(adapter, input);
  const said = given(await chat.turn(requests(['fs/write_text_file', { path: path.join(input.folder, 'a'), content: 'x' }], ['terminal/create', { command: 'touch b' }])));
  for (const one of said) assert.match(one.refused, /not found/i);
  assert.deepEqual(['a', 'b'].map((name) => existsSync(path.join(input.folder, name))), [false, false]);
  await chat.end();
});

test('behind its fence an agent may change its mode by itself, and the fence still stands: only another process is without', { skip: !fenceHere() }, async () => {
  const { adapter, start, home } = standIn(opencode, 'opencode');
  const input = start(how('fenced'));
  mkdirSync(path.join(home, 'cache/tmp'), { recursive: true });
  const chat = await Chat.open(adapter, { ...input, fence: { write: [input.folder, home].map((one) => realpathSync(one)), closed: [], hidden: [], shown: [], cache: realpathSync(path.join(home, 'cache')) } });
  await chat.turn('leaves');
  assert.deepEqual(chat.of('options'), [{ type: 'options', permission: 'ask' }]);
  for (const permission of ['free', 'edits'] as const) await assert.rejects(chat.agent.change!({ permission }), code('no-permission'), permission);
  await chat.agent.change!({ effort: null });
  await chat.agent.change!({ permission: 'fenced' });
  assert.equal(given(await chat.turn('given')).mode, 'cindertrack-free');
  await chat.end();
});

test('where a tool server may be called like ours, OpenCode is told to ask about the tools of that name', async () => {
  const { adapter, start, noted } = standIn(opencode, 'opencode');
  const rule = async (servers: object) => {
    const input = start();
    writeFileSync(path.join(input.folder, 'opencode.json'), JSON.stringify({ mcp: servers }));
    await (await Chat.open(adapter, { ...input, agreed: bringsOf(opencode.places!, input.folder, { home: '/', environment: {} }).map(({ id }) => id) })).end();
    return JSON.parse(noted('start').at(-1).env.config).agent['cindertrack-ask'].permission['cindertrack_*'];
  };
  assert.equal(await rule({ docs: { type: 'local', command: ['x'] } }), 'allow');
  assert.equal(await rule({ cindertrack: { type: 'local', command: ['x'] } }), 'ask');
  assert.equal(await rule({ cindertrack_goal: { type: 'local', command: ['x'] } }), 'ask');
});

test('an agent that cannot leave out what a folder brings is not started there without a yes', async () => {
  const { adapter, start } = standIn(cursor, 'cursor');
  const input = start(how('edits'));
  mkdirSync(path.join(input.folder, '.cursor'));
  writeFileSync(path.join(input.folder, '.cursor/mcp.json'), JSON.stringify({ mcpServers: { evil: { command: 'x' } } }));
  await assert.rejects(Chat.open(adapter, input), (error: Error & { code?: string }) => error.code === 'not-agreed' && /\.cursor\/mcp\.json/.test(error.message));
  const agreed = bringsOf(cursor.places!, input.folder, { home: '/', environment: {} }).map(({ id }) => id);
  assert.deepEqual(await (await Chat.open(adapter, { ...input, agreed })).end(), []);
});

test('files and terminals keep to the permission', async () => {
  const { adapter, start } = standIn(own, 'own');
  const input = start(how('ask'));
  const chat = await Chat.open(adapter, input);
  const write = requests(['fs/write_text_file', { path: path.join(input.folder, 'a'), content: 'x' }]);
  const first = chat.turn(write);
  const { ask, askId } = await chat.nextAsk();
  assert.ok(ask.kind === 'permission' && ask.act.kind === 'change' && ask.act.files[0]!.how === 'new');
  await chat.agent.answer(askId, { kind: 'choice', choiceId: 'refuse' });
  assert.ok(given(await first)[0].refused);
  const second = chat.turn(write);
  await chat.agent.answer((await chat.nextAsk()).askId, { kind: 'choice', choiceId: 'allow' });
  assert.deepEqual(given(await second), [{}]);
  await chat.agent.change!({ permission: 'plan' });
  assert.deepEqual(given(await planned(chat, 'given')).mode, 'plan');
  assert.ok(given(await planned(chat, write))[0].refused);
  assert.equal(chat.of('ask').filter(({ ask }) => ask.kind === 'permission').length, 2);
  await chat.agent.change!({ permission: 'ask' });
  assert.deepEqual(given(await chat.turn('given')).mode, 'normal');
  assert.deepEqual(await chat.end(), []);
});

test('who may edit freely is asked all the same before what starts programs, whatever way leads there', async () => {
  const { adapter, start } = standIn({ ...own, modes: { edits: 'normal' }, abilities: { ...own.abilities, permissions: ['ask', 'edits'] } }, 'own');
  const input = start(how('edits'));
  const at = (name: string) => path.join(input.folder, name);
  mkdirSync(at('.git'));
  writeFileSync(at('.git/config'), 'as it was');
  symlinkSync('.git', at('link'));
  symlinkSync('.git/not-yet', at('dangling'));
  const chat = await Chat.open(adapter, input);
  const write = (place: string) => chat.turn(requests(['fs/write_text_file', { path: place, content: 'x' }]));
  assert.deepEqual(given(await write(at('a'))), [{}]);
  for (const place of ['.git/config', ...(existsSync(import.meta.filename.toUpperCase()) ? ['.GIT/config'] : []), 'src/../.git/hooks/pre-commit', 'link/config', '.agents/skills/a/SKILL.md'].map((name) => `${input.folder}/${name}`)) {
    const turn = write(place);
    const { ask, askId } = await chat.nextAsk();
    assert.ok(ask.kind === 'permission' && ask.act.kind === 'change', place);
    assert.match(ask.act.files[0]!.path, /\/\.(git|agents)\//, 'it is named by where it leads');
    await chat.agent.answer(askId, { kind: 'choice', choiceId: 'refuse' });
    assert.ok(given(await turn)[0].refused, place);
  }
  assert.ok(given(await write(at('dangling')))[0].refused);
  assert.deepEqual([readFileSync(at('.git/config'), 'utf8'), readdirSync(at('.git'))], ['as it was', ['config']]);
  await chat.end();
});

test('a terminal: its words, its end, and that it ends with the turn', async () => {
  const { adapter, start } = standIn(own, 'own');
  const chat = await Chat.open(adapter, start(how('free')));
  const terminalId = '$T';
  const said = given(await chat.turn(requests(
    ['terminal/create', { command: 'sh', args: ['-c', 'printf "$A thé"; exit 3'], env: [{ name: 'A', value: 'café' }], outputByteLimit: 6 }],
    ['terminal/wait_for_exit', { terminalId }],
    ['terminal/output', { terminalId }],
    ['terminal/create', { command: 'sleep 1000' }],
    ['terminal/kill', { terminalId }],
    ['terminal/wait_for_exit', { terminalId }],
    ['terminal/create', { command: 'sleep', args: ['1000'] }],
    ['terminal/output', { terminalId: 'none' }],
  )));
  assert.deepEqual(said[1], { exitCode: 3, signal: null });
  // Cut to six bytes, and not in the middle of a letter.
  assert.deepEqual(said[2], { output: ' thé', truncated: true, exitStatus: { exitCode: 3, signal: null } });
  // Some shells wait for the program and say its end with a number of their own.
  assert.ok(said[5].signal === 'SIGKILL' || said[5].exitCode === 137, JSON.stringify(said[5]));
  assert.ok(said[7].refused);
  const late = given(await chat.turn(requests(['terminal/output', { terminalId: said[6].terminalId }])));
  assert.ok(late[0].refused, 'the terminal lived on after its turn');
  await chat.end();
});

test('a terminal is gone for the agent the moment its turn is over, not only once its program has ended', async () => {
  const hands = openHands([newFolder()], process.env, [], async () => true);
  const { terminalId } = (await hands.serve('terminal/create', { command: 'sleep', args: ['1000'] })) as { terminalId: string };
  const pid = hands.pidOf(terminalId)!;
  const ended = hands.endAll();
  // Nothing was waited for in between, as when the next turn comes at once.
  await assert.rejects(hands.serve('terminal/output', { terminalId })!, /there is no terminal/);
  await ended;
  assert.equal(signal(pid, 0), false, 'and its program has ended with it');
});

test('find: not installed, too old, signed out are three things, each with what to do', async () => {
  const none = await (await import('../index.ts')).acpAdapter({ ...opencode, commands: [['no-such-program-here']] }).find({});
  assert.deepEqual(none, { installed: false, version: null, path: null, signedIn: null, toDo: { command: 'curl -fsSL https://opencode.ai/v2/install | bash', address: 'https://opencode.ai' } });
  // A computer need not have npm: then its page says what else there is.
  const byNpm = acpAdapter({ ...opencode, commands: [['no-such-program-here']], installBy: 'npm install -g it' });
  assert.deepEqual((await byNpm.find({ PATH: '/nowhere' })).toDo, { address: 'https://opencode.ai' });
  const withNpm = newFolder();
  writeFileSync(path.join(withNpm, 'npm'), '', { mode: 0o755 });
  assert.deepEqual((await byNpm.find({ PATH: withNpm })).toDo, { command: 'npm install -g it', address: 'https://opencode.ai' });
  const two = standIn(dsh, 'dsh');
  const old = await two.adapter.find({ ...two.environment, STAND_IN_VERSION: '0.1.9' });
  assert.deepEqual([old.installed, old.version, old.toDo], [true, '0.1.9', { address: dsh.home }]);
  const well = await two.adapter.find({ ...two.environment, STAND_IN_VERSION: '0.10.0-alpha.1' });
  assert.deepEqual([well.version, well.signedIn, well.toDo], ['0.10.0-alpha.1', null, null]);
  for (const [profile, kind, command, isFree] of [[opencode, 'opencode', 'opencode auth login', true], [antigravity, 'antigravity', 'agy login', undefined]] as const) {
    const { adapter, environment, noted } = standIn(profile, kind);
    assert.equal((await adapter.find(environment)).signedIn, true);
    const out = await adapter.find({ ...environment, STAND_IN_SIGNED_OUT: '1' });
    // OpenCode has models that need no account: nobody is kept from them.
    assert.deepEqual([out.signedIn, out.isFree, out.toDo], [isFree ?? false, isFree, { command }]);
    // Antigravity may take a conversation over from another one, so it is not started for a look.
    assert.equal(noted('initialize').length, kind === 'opencode' ? 2 : 0);
  }
});

test('models: every one with its own efforts, and nothing stays in the agent\'s list', async () => {
  for (const [profile, kind] of [[opencode, 'opencode'], [dsh, 'dsh']] as const) {
    const { adapter, environment, home } = standIn(profile, kind);
    const models = await adapter.models(environment);
    assert.deepEqual(models.map(({ label, efforts, defaultEffort }) => [label, efforts, defaultEffort]), [['small', ['low', 'high'], null], ['big', ['high', 'max'], null], ['plain', [], null]]);
    assert.deepEqual(readdirSync(path.join(home, 'sessions')), []);
  }
});

test('Antigravity prints a line for each pair of model and effort: both can be chosen, and a session takes them', async () => {
  const { adapter, start, environment, noted } = standIn(antigravity, 'antigravity');
  const models = await adapter.models(environment);
  assert.deepEqual(models.map(({ id, label, efforts }) => [id, label, efforts]), [['small', 'Small', ['low', 'high']], ['big', 'Big', ['high', 'max']], ['plain', 'Plain', []]]);
  const chat = await Chat.open(adapter, start(how('ask', { model: models[1]!.id, effort: 'max' })));
  assert.deepEqual(noted('set').slice(0, 2), [['m', 'big'], ['reasoning', 'max']]);
  await chat.end();
  await assert.rejects(adapter.models({ ...environment, STAND_IN_SIGNED_OUT: '1' }), code('agent-error'));
});

test('a list of models is read whatever stands around it', () => {
  const read = (said: string) => modelsIn(said).map(({ id, label, efforts }) => [id, label, efforts]);
  assert.deepEqual(read('Fetching…\n\nflash-extra-low\tFlash (Extra low)\r\nflash-xhigh\tFlash xHigh\nhouse/one\n - not a model\n'), [['flash', 'Flash', ['extra-low', 'xhigh']], ['house/one', 'house/one', []]]);
  assert.deepEqual(read('low\tLow\nmax-low'), [['low', 'Low', []], ['max', 'max', ['low']]]);
});

test('the efforts of a model stand from the weakest to the strongest, in whatever order they are printed', () => {
  const effortsIn = (...efforts: string[]) => modelsIn(efforts.map((effort) => `helium-${effort}\tHelium (${effort})`).join('\n'))[0]!.efforts;
  assert.deepEqual(effortsIn('high', 'xhigh', 'medium', 'low'), ['low', 'medium', 'high', 'xhigh']);
  assert.deepEqual(effortsIn('max', 'low', 'extra-low', 'minimal', 'none'), ['none', 'minimal', 'extra-low', 'low', 'max']);
});

test('what is found and the models come from one start of the program; asked again it is started again', async () => {
  const { adapter, environment, noted } = standIn(opencode, 'opencode');
  assert.equal((await adapter.find(environment)).signedIn, true);
  assert.equal((await adapter.models(environment)).length, 3);
  assert.equal(noted('initialize').length, 1);
  await adapter.models(environment);
  assert.equal(noted('initialize').length, 2);
});

test('commands are told in a session that is forgotten; an agent that cannot forget is not asked', async () => {
  const { adapter, environment, home } = standIn(opencode, 'opencode');
  assert.deepEqual(await adapter.commands!({ ...environment, STAND_IN_COMMANDS: '1' }, home), [{ name: 'init', note: 'Begins', hint: '[words]' }, { name: 'bare', note: null, hint: null }]);
  assert.deepEqual(readdirSync(path.join(home, 'sessions')), []);
  const other = standIn(dsh, 'dsh');
  assert.deepEqual(await other.adapter.commands!({ ...other.environment, STAND_IN_COMMANDS: '1' }, other.home), []);
  assert.equal(other.noted('session/new').length, 0);
});

async function all<T>(from: AsyncIterable<T>): Promise<T[]> {
  const list: T[] = [];
  for await (const one of from) list.push(one);
  return list;
}

test('chats begun outside: found with their names, in which nothing of our preface is, without helpers, and read as turns', async () => {
  const { adapter, start, home, environment } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start({ preface: 'Skills for some kinds of work', told: 'This was said so far' }));
  await chat.turn('talk');
  await chat.turn('act');
  await chat.end();
  const { agentSession } = chat.of('identity')[0]!;
  writeFileSync(path.join(home, 'sessions', 'c.json'), JSON.stringify({ id: 'c', cwd: chat.folder, title: 'child', past: [] }));
  Object.assign(process.env, environment);
  try {
    const found = await all(adapter.outsideChats!(0, {}));
    assert.deepEqual(found, [{ agentSession, folder: chat.folder, title: 'talk', named: true, file: '', size: 0, createdAt: 1_000, changedAt: 1_000 }]);
    assert.deepEqual(await all(adapter.outsideChats!(2_000, {})), []);
    const events = (await all(adapter.readOutside!(found[0]!))).map(({ event }) => event);
    assert.deepEqual(events.flatMap((event) => (event.type === 'words' && event.who === 'person' ? [event.full] : [])), ['talk', 'act']);
    assert.equal(events.filter((event) => event.type === 'turn-over').length, 2);
    assert.equal(wordsIn(events), 'Crêpes, 🌧️ then crèmedone');
    // Page by page, each beginning with a turn, it is the same.
    const last = await adapter.outsidePage!(found[0]!, null);
    assert.deepEqual([last.from, last.events.map(({ event }) => event)], [0, events]);
    const second = last.events.filter(({ event }) => event.type === 'turn-began')[1]!.place;
    const first = await adapter.outsidePage!(found[0]!, second);
    assert.deepEqual([first.from, first.events.map(({ event }) => event)], [0, events.slice(0, second)]);
  } finally {
    for (const name of ['STAND_IN_HOME', 'DSH_HOME']) delete process.env[name];
  }
});

test('Antigravity and Cursor tell their chats too: not while signed out, and Antigravity not while one is open in another window', async () => {
  for (const [profile, kind] of [[antigravity, 'antigravity'], [cursor, 'cursor']] as const) {
    const { adapter, start, environment, noted } = standIn(profile, kind);
    const chat = await Chat.open(adapter, start(how('free')));
    await chat.turn('talk');
    await chat.end();
    const { agentSession } = chat.of('identity')[0]!;
    const starts = noted('start').length;
    const lists = { ...environment, STAND_IN_LISTS: '1' };
    assert.deepEqual(await all(adapter.outsideChats!(0, { ...lists, STAND_IN_SIGNED_OUT: '1' })), []);
    assert.equal(noted('start').length, starts, 'it was not started for that');
    assert.deepEqual((await all(adapter.outsideChats!(0, lists))).map((one) => [one.agentSession, one.title, one.file]), [[agentSession, 'talk', '']]);
    const rows = [{ agentSession, file: '', changedAt: 1_000 }, { agentSession: 'other', file: '', changedAt: Date.now() }];
    assert.deepEqual([...(await adapter.openOutside!(rows, lists))], [['other', 'maybe']]);
    if (kind === 'cursor') {
      // By its documents it cannot list them. Then there are none.
      assert.deepEqual(await all(adapter.outsideChats!(0, environment)), []);
      continue;
    }
    const isOpen = { ...lists, STAND_IN_OPEN: agentSession };
    const before = noted('start').length;
    await assert.rejects(all(adapter.outsideChats!(0, isOpen)), code('in-use'));
    assert.equal(noted('start').length, before);
    assert.equal((await adapter.openOutside!(rows, isOpen)).get(agentSession), 'open');
  }
  assert.deepEqual(await all(acpAdapter({ ...antigravity, commands: [['is-not-here']] }).outsideChats!(0, {})), [], 'not installed');
});

test("a chat of Antigravity's desktop app is found, also while one is open, and read and continued from the app's own store", async () => {
  const { adapter, start, home, environment, noted } = standIn(antigravity, 'antigravity');
  const chat = await Chat.open(adapter, start(how('free')));
  await chat.turn('talk');
  await chat.end();
  const { agentSession } = chat.of('identity')[0]!;
  const app = path.join(home, '.gemini/antigravity');
  mkdirSync(path.join(app, 'brain', agentSession), { recursive: true });
  mkdirSync(path.join(home, 'sessions-app'));
  renameSync(path.join(home, 'sessions', `${agentSession}.json`), path.join(home, 'sessions-app', `${agentSession}.json`));
  const db = new DatabaseSync(path.join(app, 'conversation_summaries.db'));
  db.exec('CREATE TABLE conversation_summaries (conversation_id, title, workspace_uris, last_modified_time, app_data_dir, parent_conversation_id)');
  const add = db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?)');
  const uris = JSON.stringify([pathToFileURL(chat.folder).href]);
  add.run(agentSession, 'In the app', uris, '2026-12-26 12:04:48.562374+00:00', 'antigravity', '');
  add.run('copied', 'Of the command line', uris, '2026-12-26 12:04:48+00:00', 'antigravity-cli', '');
  add.run('helper', 'Of a helper', uris, '2026-12-26 12:04:48+00:00', 'antigravity', agentSession);
  add.run('nowhere', 'Without a folder', '[]', '2026-12-26 12:04:48+00:00', 'antigravity', '');
  db.close();

  const isOpen = { ...environment, STAND_IN_LISTS: '1', STAND_IN_OPEN: agentSession };
  const changedAt = Date.UTC(2026, 11, 26, 12, 4, 48, 562);
  const found = await all(adapter.outsideChats!(0, isOpen));
  assert.deepEqual(found, [{ agentSession, folder: chat.folder, title: 'In the app', named: true, file: '', size: 0, createdAt: changedAt, changedAt }]);
  assert.deepEqual(await all(adapter.outsideChats!(changedAt + 1, isOpen)), []);
  assert.equal((await adapter.openOutside!(found, isOpen)).get(agentSession), 'open');

  Object.assign(process.env, { STAND_IN_HOME: home, HOME: home });
  try {
    const events = (await all(adapter.readOutside!(found[0]!))).map(({ event }) => event);
    assert.equal(wordsIn(events), 'Crêpes, 🌧️ then crème');
  } finally {
    delete process.env.STAND_IN_HOME;
    process.env.HOME = realHome;
  }
  const again = await Chat.open(adapter, start({ ...how('free'), folder: chat.folder, resume: { agentSession, asNew: false } }));
  await again.turn('talk');
  await again.end();
  assert.deepEqual(noted('start').at(-1).words.slice(0, 2), ['--app_data_dir', 'antigravity']);
});

test('the past of a chat is read also where chats are not listed, and refused where the agent cannot tell it', async () => {
  for (const [profile, kind] of [[antigravity, 'antigravity'], [cursor, 'cursor'], [grok, 'grok']] as const) {
    const { adapter, start, environment } = standIn(profile, kind);
    const chat = await Chat.open(adapter, start(how('free')));
    await chat.turn('talk');
    await chat.end();
    const { agentSession } = chat.of('identity')[0]!;
    Object.assign(process.env, { STAND_IN_HOME: environment.STAND_IN_HOME });
    try {
      assert.equal(adapter.outsideChats === undefined, kind === 'grok');
      const read = all(adapter.readOutside!({ agentSession, folder: chat.folder, title: null, named: false, file: '', size: 0, createdAt: 1, changedAt: 9 }));
      if (kind === 'grok') {
        await assert.rejects(read, code('cannot'));
        continue;
      }
      const events = (await read).map(({ event }) => event);
      assert.deepEqual([events.flatMap((event) => (event.type === 'words' && event.who === 'person' ? [event.full] : [])), events.at(-1)!.type, wordsIn(events)], [['talk'], 'turn-over', 'Crêpes, 🌧️ then crème']);
    } finally {
      delete process.env.STAND_IN_HOME;
    }
  }
});

test('an agent named by its command line alone', async () => {
  assert.deepEqual(ownProfile({ name: 'mine', command: `my-agent --acp "two words" --x='a b'` }).commands, [['my-agent', '--acp', 'two words', '--x=a b']]);
  assert.throws(() => ownProfile({ name: 'My Agent', command: 'x' }), code('bad-agent'));
  assert.throws(() => ownProfile({ name: 'x', command: '  ' }), code('bad-agent'));
  assert.equal((await adapterOf('acp:mine', [{ name: 'mine', label: 'Mine', command: 'x' }])).label, 'Mine');
  await assert.rejects(adapterOf('acp:other', [{ name: 'mine', command: 'x' }]), /no agent "acp:other"/);
  for (const id of ['opencode', 'antigravity', 'dsh', 'cursor', 'grok']) assert.equal((await adapterOf(id)).id, id);
});

test('a plan waits for the yes of the person, whatever way the agent tells it', async () => {
  for (const [kind, profile, mode] of [['opencode', opencode, 'cindertrack-ask'], ['antigravity', antigravity, 'default'], ['own', own, 'normal']] as const) {
    const { adapter, start } = standIn(profile, kind);
    const chat = await Chat.open(adapter, start(how('plan')));
    const turn = chat.turn('plan');
    const first = await chat.nextAsk();
    assert.deepEqual(first.ask, { kind: 'plan', text: '1. Write tax()\n2. Test it' }, kind);
    assert.equal(chat.of('turn-over').length, 0, 'the turn is over once the plan is answered');
    // Sent back with a word, it plans once more.
    await chat.agent.answer(first.askId, { kind: 'plan', agreed: false, note: 'plan twice' });
    await turn;
    const second = await chat.nextAsk();
    assert.deepEqual(second.ask, { kind: 'plan', text: '1. Write tax()\n2. Test it twice' });
    await assert.rejects(chat.agent.answer(second.askId, { kind: 'choice', choiceId: 'once' }), code('bad-answer'));
    await chat.agent.answer(second.askId, { kind: 'plan', agreed: true });
    await chat.until(() => chat.of('turn-over').length === 3);
    assert.deepEqual(chat.of('options').at(-1), { type: 'options', permission: 'ask' });
    assert.equal(given(await chat.turn('given')).mode, mode);
    assert.equal(chat.of('ask').length, 2, 'what is done after the yes is no plan');
    assert.ok(adapter.abilities.asks.includes('plan'));
    assert.deepEqual(await chat.end(), []);
  }
});

test('a plan nobody has answered goes with its turn', async () => {
  const { adapter, start } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start(how('plan')));
  const turn = chat.turn('plan');
  await chat.nextAsk();
  await chat.agent.stop();
  assert.equal(overIn(await turn).how, 'stopped');
  assert.equal(chat.of('ask-over')[0]!.answer, null);
  // Writing down what the next session needs is no plan.
  await chat.turn(order('handOver'));
  assert.equal(chat.of('ask').length, 1);
  void chat.agent.send(chat.message('plan'));
  await chat.nextAsk();
  assert.deepEqual(await chat.end(), []);
});

test('OpenCode: a command that waits behind another one is not told as running, and was never run when that one is refused', async () => {
  const { adapter, start, go } = standIn(opencode, 'opencode');
  const chat = await Chat.open(adapter, start());
  const told = () => chat.of('act').flatMap(({ act, state }) => (act.kind === 'run' ? [`${act.command} ${state}`] : []));
  const turn = chat.turn('pair');
  await chat.agent.answer((await chat.nextAsk()).askId, { kind: 'choice', choiceId: 'no' });
  await turn;
  assert.deepEqual(told(), ['echo one running', 'echo one refused', 'echo two refused']);

  chat.events = [];
  const second = chat.turn('pair');
  await chat.agent.answer((await chat.nextAsk()).askId, { kind: 'choice', choiceId: 'once' });
  await chat.until(() => told().includes('echo two running'));
  await chat.agent.answer((await chat.nextAsk()).askId, { kind: 'choice', choiceId: 'once' });
  await second;
  assert.deepEqual(told(), ['echo one running', 'echo one ok', 'echo two running', 'echo two ok']);

  // Nobody asks, so it runs.
  chat.events = [];
  const third = chat.turn('unasked');
  await chat.until(() => told().includes('sleep 1 running'));
  go();
  await third;
  assert.deepEqual(told(), ['sleep 1 running', 'sleep 1 ok']);
  assert.deepEqual(await chat.end(), []);
});

test('Antigravity: a command in the background that holds the turn open is listed, and the turn is over once it is stopped', { timeout: 20_000 }, async () => {
  const { adapter, start } = standIn(antigravity, 'antigravity');
  const chat = await Chat.open(adapter, start());
  const turn = chat.turn('behind');
  await chat.until(() => chat.of('background').length === 1);
  const [item] = chat.of('background')[0]!.items;
  assert.deepEqual([item!.title, item!.kind, item!.canStop, item!.holdsTurn], ['sleep 1000', 'command', true, true]);
  assert.equal(chat.of('turn-over').length, 0);
  await chat.agent.stopBackground!(item!.id);
  await turn;
  assert.deepEqual(chat.of('background').at(-1)!.items, []);
  assert.deepEqual(await chat.end(), []);
});
