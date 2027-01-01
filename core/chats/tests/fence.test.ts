import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { fenceHere } from '../../../adapters/fence.ts';
import { newId } from '../../../protocol/ids.ts';
import { standsBeside } from '../beside.ts';
import { message, openWorld, until } from './world.ts';

const skip = fenceHere() === null && 'no fence can be made here';
const run = (command: string) => [{ type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, { step: 'run', command }, { type: 'turn-over', turnId: 't{n}', how: 'done' }] as const;
const fenced = { model: null, effort: null, permission: 'fenced', fast: false } as const;

test('a chat behind a fence works in its folder, asks nobody, and what the system refuses is a failed act and not the end of the turn', { skip }, async (t) => {
  const world = await openWorld(t, { inside: [...run('echo x > made')], outside: [...run('echo x > ../made')], keys: [...run('cat ../home/cindertrack.db ../home/*.key')] });
  const id = await world.begin('inside', { options: fenced });
  await world.turns(id, 1);
  assert.equal(fs.readFileSync(path.join(world.work, 'made'), 'utf8'), 'x\n');
  const { fence, told } = world.startOf(id);
  assert.ok(fence!.write.includes(fs.realpathSync(world.work)));
  assert.match(told!, /You work behind a fence\. You can write in /);

  await world.send(id, 'outside');
  await world.turns(id, 2);
  await world.send(id, 'keys');
  await world.turns(id, 3);
  assert.equal(fs.existsSync(path.join(world.root, 'made')), false);
  assert.deepEqual(world.of(id, 'act').map(({ body }) => body.state), ['ok', 'failed', 'failed']);
  assert.match(world.of(id, 'act')[1]!.body.output!.text!, /not permitted|Read-only/);
  assert.deepEqual(world.of(id, 'turn').map(({ body }) => body.how), ['done', 'done', 'done']);
  assert.equal(world.of(id, 'ask').length, 0);
});

test('a chat that changes into the fence or out of it gets another process with the same session, and is told once', { skip }, async (t) => {
  const world = await openWorld(t, { '*': [...run('echo x > ../made')] });
  const id = await world.begin('one', { options: { ...fenced, permission: 'free' } });
  await world.turns(id, 1);
  assert.equal(world.startOf(id).fence, undefined);
  fs.rmSync(path.join(world.root, 'made'));
  const [first, session] = [world.chat(id).runId, world.chat(id).agentSession];

  await world.act({ type: 'change', chatId: id, options: { permission: 'fenced' } });
  assert.equal(world.chat(id).runStale, true, 'the one that lives is not told that it has a fence');
  await world.send(id, 'two');
  await world.turns(id, 2);
  assert.notEqual(world.chat(id).runId, first);
  assert.equal(fs.existsSync(path.join(world.root, 'made')), false);
  assert.deepEqual(world.startOf(id).resume, { agentSession: session, asNew: false });
  assert.match(world.startOf(id).told!, /behind a fence/);

  await world.act({ type: 'change', chatId: id, options: { permission: 'free' } });
  await world.send(id, 'three');
  await world.turns(id, 3);
  assert.equal(fs.existsSync(path.join(world.root, 'made')), true);
  await world.act({ type: 'change', chatId: id, options: { permission: 'fenced' } });
  await world.send(id, 'four');
  await world.turns(id, 4);
  assert.equal(world.startOf(id).told, undefined, 'its session knows it');
});

test('a question beside a chat behind a fence stands behind it too, and may only read there, until it is a chat of its own', { skip }, async (t) => {
  const never = { step: 'await', command: 'fold' } as const;
  const world = await openWorld(t, {
    hang: [{ type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, { type: 'act', itemId: 'a{n}', act: { kind: 'run', command: 'x' }, state: 'running' }, never],
    look: [...run('cat seen')], write: [...run('echo x > made')], keys: [...run('cat ../home/cindertrack.db')],
  });
  fs.writeFileSync(path.join(world.work, 'seen'), 'here\n');
  const id = await world.begin('first', { options: fenced });
  await world.turns(id, 1);
  const ask = async (side: string, text: string) => {
    const before = world.of(side, 'act').filter(({ body }) => body.endedAt !== null).length;
    await world.act({ type: 'send', chatId: side, message: message(text), beside: true });
    const act = await until('the command is over', () => world.of(side, 'act').filter(({ body }) => body.endedAt !== null)[before]);
    return act.body.state;
  };
  const made = path.join(world.work, 'made');
  const begin = async () => {
    const side = newId();
    await world.act({ type: 'branch', chatId: id, itemId: null, newChatId: side, beside: true });
    // A page from before asks for that.
    await world.act({ type: 'change', chatId: side, options: { permission: 'read' } });
    assert.equal(world.chat(side).options.permission, 'fenced');
    assert.deepEqual([await ask(side, 'look'), await ask(side, 'write'), await ask(side, 'keys'), fs.existsSync(made)], ['ok', 'failed', 'failed', false]);
    return side;
  };
  const side = await begin();
  world.store.chats.add({ ...world.chat(side), id: 'helper', parentChatId: side });
  assert.deepEqual([standsBeside(world.store, 'helper'), standsBeside(world.store, id)], [true, false]);

  await world.act({ type: 'archive', chatId: side, archived: false });
  assert.equal(await ask(side, 'write'), 'ok');
  assert.match(world.startOf(side).told!, /behind a fence/, 'it is told that more is open to it');
  fs.rmSync(made);

  await world.send(id, 'hang');
  await until('it is at work', () => world.of(id, 'act').length === 1);
  await begin();
});
