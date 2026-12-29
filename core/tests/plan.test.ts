import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { test } from 'node:test';

import type { Adapter, Limit } from '../../adapters/contract.ts';
import { adapterOf } from '../../adapters/index.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { HouseSchema, PlanSchema } from '../../protocol/services.ts';
import { readMeter } from '../plan.ts';
import { version } from '../version.ts';
import { openHouse, until } from './house.ts';

process.env.CINDERTRACK_TEST_ADAPTERS = '1';

test('the newest word of each meter counts, one that has begun anew is empty, and a window hears of another number only', async (t) => {
  let now = 1_000;
  const house = await openHouse({ services: { now: () => now, adapters: { ids: () => ['scripted', 'pi'], of: adapterOf } } });
  t.after(() => house.close());
  const { token } = await house.pair();
  const plan = async () => PlanSchema.parse((await house.ask('/api/plan', { token })).body).agents;
  assert.deepEqual(await plan(), []);
  house.addChat('c');
  const page = house.connect(token, 'c');
  await until(() => page.chats.has('c'));

  const limits = (share: number, blocked = false): AgentEvent => ({ type: 'limits', limits: [{ id: 'five_hour', share, resetsAt: 5_000, blocked }, { id: 'seven_day_opus', share: 0.3, resetsAt: null, blocked: false }] });
  const hear = (event: AgentEvent) => {
    house.tell('c', event);
    if (event.type === 'limits') house.store.planReadings.add('scripted', event.limits, now);
    house.services.heard('c', event);
  };
  hear(limits(0.2));
  now = 2_000;
  hear(limits(0.5));
  hear(limits(0.5));
  await until(() => page.of('changed').length === 2);
  const [one] = await plan();
  assert.deepEqual([one!.adapter, one!.label, one!.held], ['scripted', 'Scripted', []]);
  assert.deepEqual(one!.meters, [
    { id: 'five_hour', span: '5h', only: null, share: 0.5, resetsAt: 5_000, blocked: false, at: 2_000 },
    { id: 'seven_day_opus', span: 'week', only: 'opus', share: 0.3, resetsAt: null, blocked: false, at: 2_000 },
  ]);

  hear(limits(1, true));
  house.store.chats.change('c', { goesOnAt: 6_000 });
  assert.deepEqual((await plan())[0]!.held, [{ chatId: 'c', until: 6_000 }]);
  house.store.chats.change('c', { goesOnAt: null, queueHeld: true });
  assert.deepEqual((await plan())[0]!.held, [{ chatId: 'c', until: 5_000 }], 'also one that does not go on by itself');
  const { limits: [short, week] } = limits(1, true) as { limits: Limit[] };
  house.store.chats.change('c', { limits: [short!, { ...week!, blocked: true }] });
  assert.deepEqual((await plan())[0]!.held, [{ chatId: 'c', until: null }], 'of two that hold it one ends nobody knows when');
  house.store.outbox.hold('c', 'person');
  assert.deepEqual((await plan())[0]!.held, [], 'what the person stopped, no limit holds');
  house.store.chats.change('c', { limits: [short!, week!], queueHeld: true });
  now = 5_500;
  const [later] = await plan();
  assert.deepEqual([later!.held, later!.meters[0]!.share, later!.meters[0]!.blocked, later!.meters[0]!.at], [[], 0, false, 2_000]);
  page.socket.close();
});

test('a provider is asked without a turn when somebody looks and what is known is old, one at a time, and rests longer after each refusal', async (t) => {
  const minute = 60_000;
  let now = 10 * 24 * 60 * minute;
  let running = 0;
  const asked: string[] = [];
  let answer: () => Limit[] = () => [{ id: '5h', share: 0.4, resetsAt: null, blocked: false }];
  const scripted = await adapterOf('scripted');
  const of = async (id: string): Promise<Adapter> => ({
    ...scripted, id, label: id.toUpperCase(),
    ...(id !== 'silent' && { async readLimits() {
      assert.equal(++running, 1, 'one after the other');
      asked.push(id);
      await new Promise((resolve) => setImmediate(resolve));
      running--;
      return { limits: answer(), ...(id === 'a' && { plan: 'A Max' }) };
    } }),
  });
  t.mock.method(console, 'error', () => {});
  const house = await openHouse({ services: { now: () => now, adapters: { ids: () => ['a', 'b', 'silent'], of } } });
  t.after(() => house.close());
  const { token } = await house.pair();
  const look = async () => PlanSchema.parse((await house.ask('/api/plan', { token })).body);
  const shares = async () => (await look()).agents.map(({ adapter, meters }) => [adapter, meters[0]!.share, meters[0]!.at]);
  await house.ask('/api/agents', { token });
  await until(() => house.services.agents.installed().length === 3);

  await look();
  await until(() => house.store.planReadings.newest('b').length === 1);
  assert.deepEqual(await shares(), [['a', 0.4, now], ['b', 0.4, now]]);
  assert.deepEqual((await look()).agents.map(({ plan }) => plan), ['A Max', undefined], 'the name of the plan, where it is told');
  assert.deepEqual((await look()).asked, [{ adapter: 'a', on: true, at: null, trouble: null }, { adapter: 'b', on: true, at: null, trouble: null }]);
  now += 4 * minute;
  await look();
  assert.deepEqual(asked, ['a', 'b'], 'fresh enough');

  // Refused: the number and its age stay, and it is left alone for five minutes, then for ten.
  answer = () => { throw new Error('too many requests\nand more'); };
  const before = now - 4 * minute;
  now += 2 * minute;
  await house.ask('/api/plan/b', { method: 'POST', token, body: { on: false } });
  await look();
  while ((await look()).asked![0]!.trouble !== 'too many requests');
  assert.deepEqual([await shares(), asked.length], [[['a', 0.4, before], ['b', 0.4, before]], 3], 'the one that was switched off is not asked');
  for (const [wait, count] of [[4, 3], [2, 4], [9, 4], [2, 5]] as const) {
    now += wait * minute;
    await look();
    await until(() => asked.length === count && running === 0);
  }

  // Nothing to say is no zero either.
  answer = () => [];
  now += 60 * minute;
  await look();
  await until(() => asked.length === 6 && running === 0);
  assert.deepEqual((await shares())[0], ['a', 0.4, before]);
  assert.equal((await look()).asked![1]!.on, false);
  assert.equal((await house.ask('/api/plan/silent', { method: 'POST', token, body: { on: true } })).status, 404);
});

test('a limit that the plan does not have any more is not shown, what was read of it stays, and a turn that tells of it brings it back', async (t) => {
  let now = 10 * 24 * 60 * 60_000;
  const limit = (id: string): Limit => ({ id, share: 0.1, resetsAt: null, blocked: false });
  const scripted = await adapterOf('scripted');
  let asked = 0;
  const readLimits = async () => ({ limits: asked++ === 0 ? [limit('five_hour'), limit('seven_day')] : [limit('seven_day')] });
  const house = await openHouse({ services: { now: () => now, adapters: { ids: () => ['a'], of: async () => ({ ...scripted, id: 'a', label: 'A', readLimits }) } } });
  t.after(() => house.close());
  const { token } = await house.pair();
  const spans = async () => PlanSchema.parse((await house.ask('/api/plan', { token })).body).agents.flatMap(({ meters }) => meters.map(({ span }) => span));
  await house.ask('/api/agents', { token });
  await until(() => house.services.agents.installed().length === 1);

  await spans();
  await until(() => house.store.planReadings.newest('a').length === 2);
  assert.deepEqual(await spans(), ['5h', 'week']);
  now += 6 * 60_000;
  await spans();
  await until(() => house.store.planReadings.newest('a').some(({ at }) => at === now));
  assert.deepEqual(await spans(), ['week']);
  assert.equal(house.store.planReadings.of('a', 'five_hour', 0).length, 1);
  now += 1_000;
  house.store.planReadings.add('a', [limit('five_hour')], now);
  assert.deepEqual(await spans(), ['5h', 'week']);
});

test('of an agent that is signed out nothing stands there: what it last said belongs to nobody here', async (t) => {
  const scripted = await adapterOf('scripted');
  const of = async (id: string): Promise<Adapter> => ({ ...scripted, id, label: id, find: async () => ({ installed: true, version: '1', path: null, signedIn: id !== 'out', toDo: null }) });
  const house = await openHouse({ services: { adapters: { ids: () => ['in', 'out'], of } } });
  t.after(() => house.close());
  const { token } = await house.pair();
  for (const id of ['in', 'out']) house.store.planReadings.add(id, [{ id: '5h', share: 0.4, resetsAt: null, blocked: false }], Date.now());
  await house.ask('/api/agents', { token });
  await until(() => house.services.agents.installed().length === 2);
  assert.deepEqual(PlanSchema.parse((await house.ask('/api/plan', { token })).body).agents.map(({ adapter }) => adapter), ['in']);
});

test('meters are read by their names', () => {
  assert.deepEqual(['5h', '7d', 'spark:7d', 'seven_day', 'overage'].map((id) => Object.values(readMeter(id))), [['5h', null], ['week', null], ['week', 'spark'], ['week', null], [null, null]]);
});

test('the house says what a page needs to begin', async (t) => {
  const house = await openHouse();
  t.after(() => house.close());
  const { id, token } = await house.pair('My phone');
  const get = async () => HouseSchema.parse((await house.ask('/api/house', { token })).body);
  const { computer, ...rest } = await get();
  assert.deepEqual(rest, { version, first: false, language: null, layout: 'inline', colours: 'computer', device: { id, name: 'My phone' }, guest: null, person: '', hasGit: true });
  assert.ok(computer.name && realpathSync(computer.home) === realpathSync(homedir()));
  await house.ask('/api/settings', { method: 'POST', token, body: { set: { layout: 'beside', language: 'vi' } } });
  assert.deepEqual([(await get()).layout, (await get()).language], ['beside', 'vi']);
});
