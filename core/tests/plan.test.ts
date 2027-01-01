import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { test } from 'node:test';

import type { Adapter, Limit, PlanSaid } from '../../adapters/contract.ts';
import { adapterOf } from '../../adapters/index.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { HouseSchema, PlanSchema } from '../../protocol/services.ts';
import { readMeter } from '../plan.ts';
import { planHistoryOf } from '../stats/plan-history.ts';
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

test('where the provider says that the month has no limit, what the chats here used is held against the credits the person names', async (t) => {
  const [minute, day] = [60_000, 24 * 60 * 60_000];
  let now = Date.UTC(2027, 0, 20, 12);
  const february = Date.UTC(2027, 1, 1);
  const open: PlanSaid = { limits: [], plan: 'A Enterprise', noMonth: true };
  const named = (share: number, resetsAt: number): PlanSaid => ({ limits: [{ id: '30d', share, resetsAt, blocked: false }], plan: 'A Pro' });
  let said: PlanSaid = named(0.9, february);
  let asked = 0;
  const scripted = await adapterOf('scripted');
  const of = async (id: string): Promise<Adapter> => ({
    ...scripted, id, label: id.toUpperCase(), ...(id === 'a' ? { credit: 0.01, readLimits: async () => { asked++; return said; } } : { readLimits: async () => ({ limits: [] }) }),
  });
  t.mock.method(console, 'error', () => {});
  const house = await openHouse({ services: { now: () => now, adapters: { ids: () => ['a', 'b'], of } } });
  t.after(() => house.close());
  const { token } = await house.pair();
  const look = async () => PlanSchema.parse((await house.ask('/api/plan', { token })).body);
  const creditsOf = async () => (await look()).asked![0]!.credits;
  const metersOf = async () => (await look()).agents.flatMap(({ meters }) => meters.map(({ id, share }) => [id, share]));
  const name = async (credits: number | null, id = 'a') => (await house.ask(`/api/plan/${id}`, { method: 'POST', token, body: { credits } })).status;
  const historyOf = () => house.store.planReadings.of('a', 'month', 0).map(({ at, share }) => [at, share]);
  /** What the provider says from now on, once it was asked again. */
  const answer = async (next: PlanSaid) => {
    said = next;
    now += 6 * minute;
    const before = asked;
    await look();
    await until(() => asked > before);
    await look();
  };
  let seq = 0;
  const turn = (at: number, price: number | undefined, more = {}) => {
    const turnId = `t${seq}`;
    const events: AgentEvent[] = [{ type: 'turn-began', turnId }, { type: 'used', model: 'm', input: 10, cacheRead: 0, cacheWritten: 0, output: 1, ...(price !== undefined && { price }), ...more }, { type: 'turn-over', turnId, how: 'done' }];
    house.store.foldEvents('c', 0, events.map((event) => ({ seq: ++seq, at, event })));
    house.services.heard('c', events.at(-1)!);
  };
  await house.ask('/api/agents', { token });
  await until(() => house.services.agents.installed().length === 2);
  house.addChat('c', { adapter: 'a' });
  turn(Date.UTC(2026, 11, 31, 23), 50);
  turn(Date.UTC(2027, 0, 2), 1);
  turn(Date.UTC(2027, 0, 10), 1.5);
  turn(Date.UTC(2027, 0, 11), 9, { byKey: true });
  // Nobody told its price, and no list of ours stands in for that.
  turn(Date.UTC(2027, 0, 12), undefined, { model: 'claude-opus-5-6', input: 1_000_000 });

  await answer(said);
  assert.deepEqual([await metersOf(), await creditsOf()], [[['30d', 0.9]], undefined], 'the provider names a limit itself');
  await answer({ limits: [] });
  assert.deepEqual([await metersOf(), await creditsOf()], [[['30d', 0.9]], undefined], 'to say nothing is not to say that there is none');
  // Another account is signed in now, and a turn has just told of the week.
  house.store.planReadings.add('a', [{ id: '7d', share: 0.9, resetsAt: february, blocked: false }], now);
  await answer(open);
  assert.deepEqual([await metersOf(), await creditsOf()], [[], { month: null, used: 250 }]);
  assert.deepEqual([await name(5, 'b'), await name(0), await name(1.5)], [409, 400, 400]);

  assert.equal(await name(1_000), 200);
  const { plan, meters: [month] } = (await look()).agents[0]!;
  assert.deepEqual([plan, month], ['A Enterprise', { id: 'month', span: 'month', only: null, share: 0.25, resetsAt: february, blocked: false, at: now }]);
  assert.deepEqual(historyOf(), [[Date.UTC(2027, 0, 2), 0.1], [Date.UTC(2027, 0, 10), 0.25], [Date.UTC(2027, 0, 12), 0.25], [now, 0.25]], 'the month as it went, from its first day');
  now += day;
  turn(now, 2.5);
  await until(() => historyOf().at(-1)![1] === 0.5);
  now += 1;
  await name(2_000);
  assert.deepEqual(historyOf().map(([, share]) => share), [0.05, 0.125, 0.125, 0.25, 0.25], 'another number is no meter that was set back');
  now += 1;
  await name(100);
  assert.deepEqual((await look()).agents[0]!.meters.map(({ share, blocked }) => [share, blocked]), [[1, false]], 'more than all of it holds nobody up: the provider decides');

  // The next month begins with nothing, and the one before stays as it was.
  now = february + day;
  assert.deepEqual(await metersOf(), [['month', 0]]);
  turn(now, 0.1);
  await until(() => historyOf().at(-1)![1] === 0.1);
  await name(200);
  assert.deepEqual([historyOf().some(([at]) => at! < february), await metersOf()], [true, [['month', 0.05]]]);

  // A limit of the provider counts, with what was used elsewhere, from the turn on that tells of it. There is one month in all that is drawn.
  const drawn = async () => (await planHistoryOf(house.store, 'a', now)).meters.filter(({ span }) => span === 'month').map(({ id }) => id);
  const march = Date.UTC(2027, 2, 1);
  assert.deepEqual(await drawn(), ['month'], 'not the one of the account before, too');
  now += 1;
  house.store.planReadings.add('a', named(0.7, march).limits, now);
  const before = historyOf();
  now += 1;
  turn(now, 0.1);
  await look();
  assert.deepEqual([await metersOf(), await creditsOf(), await drawn(), historyOf()], [[['30d', 0.7]], undefined, ['30d'], before]);
  // Also once that month is over and the provider has not said anew how it is.
  said = { limits: [] };
  now = march + 60 * minute;
  assert.deepEqual([await metersOf(), await creditsOf()], [[['30d', 0]], undefined]);
  turn(now, 0.3);
  // Nor is it ours to reckon where the provider tells of a week alone.
  await answer({ limits: [{ id: '7d', share: 0.1, resetsAt: march + 7 * day, blocked: false }] });
  assert.deepEqual([await metersOf(), await creditsOf()], [[['7d', 0.1]], undefined]);
  await answer(open);
  assert.deepEqual([await metersOf(), await drawn(), historyOf().slice(before.length)], [[['month', 0.15]], ['month'], [[march + 60 * minute, 0.15], [now, 0.15]]], 'and the other way round, from its first day, with the months before');

  await name(null);
  assert.deepEqual([await metersOf(), await creditsOf(), historyOf()], [[], { month: null, used: 30 }, []]);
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
