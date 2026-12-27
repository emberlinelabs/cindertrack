// A whole chat with the real `claude`, on a stand-in for its provider: no account is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { claude } from '../../../adapters/claude/index.ts';
import { openWorld as openClaude } from '../../../adapters/claude/tests/world.ts';
import { newId } from '../../../protocol/ids.ts';
import { readLog } from '../../../runner/log.ts';
import { plug } from '../../../runner/tests/help.ts';
import { message, openWorld, options, until } from './world.ts';

const { environment, standIn } = await openClaude();

test('a chat begun in Claude\'s own program is taken over: it goes on with its session, and hears our words once', async (t) => {
  const theirs = await openWorld(t, {}, { environment: () => environment, timing: { restMs: 100 } });
  const begun = await theirs.begin('say: Elsewhere', { adapter: 'claude' });
  await theirs.turns(begun, 1);
  await until('its runner has gone to rest', () => theirs.runs().length === 0);

  const news: string[] = [];
  const w = await openWorld(t, {}, { environment: () => environment, outsideOf: [claude], timing: { restMs: 100 } });
  w.core.services.onNews((topics) => news.push(...topics));
  w.store.projects.add({ id: 'theirs', name: 'T', path: theirs.work, missing: false });
  await w.core.outside.look();
  const [line] = await w.core.outside.list('theirs');
  assert.deepEqual([line!.adapter, line!.id, news.includes('outside')], ['claude', theirs.chat(begun).agentSession, true]);

  const chatId = newId();
  const order = { type: 'take-over', adapter: 'claude', id: line!.id, chatId, projectId: 'theirs', options } as const;
  await assert.rejects(w.act({ ...order, projectId: 'nobody' }), { code: 'no-project' });
  await w.act(order);
  await w.act(order);
  await assert.rejects(w.act({ ...order, chatId: newId() }), { code: 'taken-over' });
  assert.deepEqual([w.said(chatId), w.runs()], [['> say: Elsewhere', 'Elsewhere'], []]);

  for (const [text, count] of [['One', 2], ['Two', 3]] as const) {
    await w.send(chatId, `say: ${text}`);
    await w.turns(chatId, count);
    await until('its runner has gone to rest', () => w.runs().length === 0);
  }
  const last = JSON.stringify(standIn.asked.at(-1)!.body.messages);
  assert.match(last, /Elsewhere/, 'it remembers what was said over there');
  // Once from the core it was begun in, which stands for Claude's own program here, and once from ours: not with each of our two runners.
  assert.equal(last.match(/Before you ask a person to choose/g)?.length, 2);
});

test('Claude in the core: words, a permission over a restart, its tools, a steered message, Stop, and back', async (t) => {
  const w = await openWorld(t, {}, { environment: () => environment });

  const chatId = await w.begin('say: Hello there', { adapter: 'claude' });
  await w.turns(chatId, 1);
  assert.deepEqual(w.said(chatId), ['> say: Hello there', 'Hello there']);
  const warmFor = w.chat(chatId).warmUntil! - w.of(chatId, 'turn')[0]!.body.endedAt!;
  assert.ok(warmFor > 55 * 60_000 && warmFor <= 60 * 60_000, `warm for an hour, as the replies say: ${warmFor}`);
  assert.ok(standIn.asked.some(({ tools }) => tools.some((name) => name.endsWith('goal_open'))), 'it has the tools of CinderTrack');

  await w.send(chatId, 'run: echo hi > here.txt\nsay: Done');
  const ask = await until('a permission', () => w.of(chatId, 'ask').find(({ body }) => body.state === 'open'));
  assert.equal(w.line(chatId).state, 'asking');
  await w.restart();
  assert.equal(w.line(chatId).state, 'asking', 'the question lives through a restart');
  const allows = ask.body.ask.kind === 'permission' ? ask.body.ask.choices.find((choice) => choice.allows)! : assert.fail();
  await w.act({ type: 'answer', chatId, askId: ask.body.askId, answer: { kind: 'choice', choiceId: allows.id } });
  await w.turns(chatId, 2);
  assert.deepEqual([w.of(chatId, 'act').at(-1)!.body.state, w.said(chatId).at(-1)], ['ok', 'Done']);

  await w.send(chatId, `call: mcp__cindertrack__goal_open {"title":"Quick","wish":"Fast"}\nsay: Opened`);
  await w.turns(chatId, 3);
  assert.deepEqual([w.core.goals.lines().map(({ title }) => title), w.said(chatId).at(-1)], [['Quick'], 'Opened']);

  const { pidOf } = w;
  const pid = await pidOf(chatId);
  await w.send(chatId, 'hang');
  await until('it speaks', () => w.chat(chatId).turnId);
  await w.act({ type: 'steer', chatId, message: message('say: not read') });
  await w.send(chatId, 'say: later', 'the-later-one');
  await until('it is given', () => w.store.outbox.toTell(chatId).length === 0);
  await w.act({ type: 'stop', chatId });
  await until('it is stopped', () => w.of(chatId, 'turn').at(-1)!.body.how === 'stopped');
  await until('what it did not read is back', () => w.line(chatId).queue.length === 2 && !w.store.outbox.hasGiven(chatId));
  assert.deepEqual([w.line(chatId).queue.map(({ text }) => text), w.line(chatId).queueHeld], [['say: not read', 'say: later'], true]);
  await w.act({ type: 'queue-go-on', chatId });
  await w.turns(chatId, 6);
  assert.deepEqual(w.said(chatId).slice(-4), ['> say: not read', 'not read', '> say: later', 'later']);
  assert.equal(await pidOf(chatId), pid, 'one runner all the time');

  const { agentSession } = w.chat(chatId);
  await w.act({ type: 'go-back', chatId, itemId: 'the-later-one', files: false });
  await w.send(chatId, 'say: another way');
  await w.turns(chatId, 6);
  assert.deepEqual(w.said(chatId).slice(-3), ['not read', '> say: another way', 'another way']);
  assert.notEqual(w.chat(chatId).agentSession, agentSession);
  const last = JSON.stringify(standIn.asked.at(-1)!.body.messages);
  assert.ok(last.includes('not read') && !last.includes('say: later'), 'it remembers what stands above, and nothing else');
  assert.equal(w.of(chatId, 'said').filter(({ body }) => body.level === 'warning').length, 0);
});

test('Claude that starts while there is no core has its tools all the same, and a call waits for the next core', async (t) => {
  const w = await openWorld(t, {}, { environment: () => environment });

  const chatId = await w.begin('say: Hello there', { adapter: 'claude', options: { ...options, permission: 'free' } });
  const folder = await until('a runner', () => w.runs().map((name) => path.join(w.home, 'run', name)).find((one) => fs.existsSync(path.join(one, 'sock'))));
  await w.restart(async () => {
    const line = await plug(folder);
    line.attach(0);
    line.say({ type: 'do', id: 'open', command: { type: 'change', options: {} } });
    await until('Claude is there', () => line.answers().length > 0);
    line.socket.destroy();
  });
  await w.turns(chatId, 1);
  assert.ok(standIn.asked.at(-1)!.tools.some((name) => name.endsWith('goal_open')), 'it has the tools of CinderTrack');

  const go = path.join(w.root, 'go');
  await w.send(chatId, `run: until [ -e '${go}' ]; do sleep 0.05; done\ncall: mcp__cindertrack__goal_open {"title":"Quick","wish":"Fast"}\nsay: Opened`);
  await until('it waits', () => w.of(chatId, 'act').some(({ body }) => body.state === 'running'));
  await w.restart(async () => {
    fs.writeFileSync(go, '');
    await until('it calls', () => [...readLog(folder, 0)].some((line) => 'seq' in line && line.event.type === 'act' && JSON.stringify(line.event.act).includes('goal_open')));
  });
  await w.turns(chatId, 2);
  assert.deepEqual([w.core.goals.lines().map(({ title }) => title), w.said(chatId).at(-1)], [['Quick'], 'Opened']);
});
