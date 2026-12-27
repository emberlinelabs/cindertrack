import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { fenceHere } from '../../../adapters/fence.ts';
import { openWorld } from './world.ts';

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
