import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { SettingsChangedSchema, SettingsSchema, SettingsWishSchema, type SettingsWish } from '../../protocol/services.ts';
import type { Workflow } from '../../protocol/workflows.ts';
import { scriptedAdapter } from '../../adapters/testkit/scripted.ts';
import { goOnSetting } from '../chats/queue.ts';
import { table } from '../setting-table.ts';
import { settingsOn } from '../settings.ts';
import { openHouse, until, type House } from './house.ts';

let house: House;
let token: string;
before(async () => {
  const stubborn = { ...scriptedAdapter(), id: 'stubborn', label: 'Stubborn' };
  stubborn.abilities = { ...stubborn.abilities, ownHelpers: 'always-on' };
  house = await openHouse({ services: { adapters: { ids: () => ['stubborn'], of: async () => stubborn } } });
  ({ token } = await house.pair());
});
after(() => house.close());

const get = async (project?: string) => SettingsSchema.parse((await house.ask(`/api/settings${project ? `?project=${project}` : ''}`, { token })).body);
const send = (body: SettingsWish) => house.ask('/api/settings', { method: 'POST', token, body });
const change = async (body: SettingsWish) => SettingsChangedSchema.parse((await send(body)).body);

test('a new person begins with the first of every setting, and what a new person has fits its own shape', async () => {
  const { values, own, all, first, perProject } = await get();
  assert.deepEqual([own, all], [[], null]);
  assert.deepEqual(values, first);
  assert.deepEqual([values.level, values.delegation.how, values.layout, values.colours, values['text-size'], values['font-app'], values.goOnAfterLimit], ['plain', 'any', 'inline', 'computer', 'normal', '', false]);
  assert.ok(perProject.includes('tests') && !perProject.includes('layout'));
});

test('what a core on another computer tells is read also where it is older than the switch for goals; a change names only what it changes', async () => {
  const told = (await house.ask('/api/settings?project=p', { token })).body;
  for (const part of [told.values, told.all, told.first]) for (const name of ['goals', 'agentsBrowser', 'agentsLook', 'agentsSimulator', 'notesAhead']) delete part?.[name];
  const read = SettingsSchema.parse(told);
  assert.deepEqual([read.values.goals, read.first.goals], [true, true]);
  assert.deepEqual([read.values.agentsBrowser, read.values.agentsLook, read.values.agentsSimulator, read.values.notesAhead], [false, false, false, false]);
  assert.deepEqual(SettingsWishSchema.parse({ set: { language: 'vi' } }).set, { language: 'vi' });
});

test('every setting is kept and given back, by the name the rest of the core reads', async () => {
  const other = {
    layout: 'beside', colours: 'night', palette: 'jade', startScene: 'forge', 'text-size': 'large', 'font-app': 'Inter', 'font-talk': 'New York', 'font-code': 'mono-1', language: 'vi', ringsHidden: true,
    sendWith: 'mod-enter', thoughts: false, goOnAfterLimit: false, agentsReadShells: true, helpersOnStop: 'leave', checkMinutes: 7, tests: 'npm test', caps: { goal: 0.02, chat: 0.08 }, usageAtFoot: ['codex', 'claude'],
  } satisfies SettingsWish['set'];
  const { values, own, moved } = await change({ set: other });
  for (const [name, value] of Object.entries(other)) assert.deepEqual(values[name as keyof typeof other], value, name);
  assert.deepEqual([[...own].sort(), moved], [Object.keys(other).sort(), null]);
  const row = (name: string) => house.store.settings.get('all', name);
  assert.deepEqual([row('push-manner'), row(goOnSetting), row('agents-read-shells'), row('checkMinutes')], [{ language: 'vi', hidden: true }, false, true, 7]);
  assert.deepEqual((await house.ask('/api/push', { token })).body.language, 'vi');

  await change({ giveBack: ['language'] });
  assert.deepEqual([(await get()).values.language, (await get()).values.ringsHidden], [null, true], 'one half of a row leaves the other');
  const { hidden, language } = (await house.ask('/api/push', { token })).body;
  assert.deepEqual([hidden, language], [true, 'en']);
  const back = await change({ giveBack: own });
  assert.deepEqual([back.values, back.own], [back.first, []]);
});

test('at the foot of the list stand three providers at most, each once', async () => {
  for (const usageAtFoot of [['a', 'b', 'c', 'd'], ['a', 'a'], 'codex']) assert.equal((await house.ask('/api/settings', { method: 'POST', token, body: { set: { usageAtFoot } } })).status, 400);
  assert.deepEqual([(await get()).values.usageAtFoot, (await change({ set: { usageAtFoot: [] } })).values.usageAtFoot, (await change({ giveBack: ['usageAtFoot'] })).values.usageAtFoot], ['chat', [], 'chat']);
});

test("a project's own wins and can be given back; a level sets its switches, one by hand reads as its own, and what moved is said", async () => {
  const thorough = await change({ project: 'p', set: { level: 'thorough' } });
  assert.deepEqual([thorough.values.wants, thorough.values.delegation.how, thorough.moved, thorough.all!.level], [['tests', 'read', 'tried'], 'any', null, 'plain']);
  assert.equal((await get()).values.level, 'plain');
  assert.equal((await change({ project: 'p', set: { skills: { ...thorough.values.skills, explain: true } } })).values.level, 'own');
  assert.equal((await change({ project: 'p', set: { checkMinutes: 3 } })).values.checkMinutes, 3);
  const { own, values } = await change({ project: 'p', giveBack: ['level', 'checkMinutes'] });
  assert.deepEqual([own, values.level], [[], 'plain']);
});

test('agents get the browser and the simulator in all projects, but in one that has its own way', async () => {
  // As the switch in a project left it, before there was one for all.
  house.store.settings.set('p', 'moreTools', { browser: false, looks: true });
  const { moreOf } = settingsOn(house.store.settings);
  await change({ set: { agentsBrowser: true, agentsSimulator: true } });
  assert.deepEqual([moreOf('p'), moreOf('another')], [{ browser: false, simulator: true, looks: true }, { browser: true, simulator: true, looks: false }]);
  const { own, values, all } = await get('p');
  assert.deepEqual([own, values.agentsBrowser, all!.agentsBrowser], [['agentsBrowser', 'agentsLook'], false, true]);

  await change({ project: 'p', giveBack: ['agentsBrowser'] });
  assert.deepEqual(moreOf('p'), { browser: true, simulator: true, looks: true });
  await change({ project: 'p', giveBack: ['agentsLook'] });
  await change({ giveBack: ['agentsBrowser', 'agentsSimulator'] });
  assert.deepEqual([house.store.settings.get('p', 'moreTools'), house.store.settings.get('all', 'moreTools')], [null, null]);
});

test('goals that are not over follow a new way of landing, but not while they land, nor one that was given its own', async () => {
  const { store } = house;
  house.addChat('land');
  const land = (await get()).values.landing;
  const add = (id: string, more: object) => store.goals.add({
    id, projectId: 'p', leadChatId: 'land', title: id, wish: id, state: 'ready', round: 1, question: null, capShare: null, usedShare: null, land, folder: '/tmp', branch: null,
    base: null, cutFrom: null, createdAt: 1, changedAt: 1, endedAt: null, ...more,
  });
  add('waits', {});
  add('lands', { state: 'landing' });
  add('over', { state: 'done', endedAt: 2 });
  add('own', { land: { ...land, how: 'pull-request' } });
  add('ordered', {});
  store.settings.set('ordered', 'byKey', 'k');
  // Its workflow says that it merges by itself: a push was never part of that.
  add('alone', {});
  store.settings.set('alone', 'onWay', { round: 1, agreed: [], said: {}, since: 0, lands: 'alone' });
  add('as the project', {});
  store.settings.set('as the project', 'onWay', { round: 1, agreed: [], said: {}, since: 0, lands: 'project' });
  await change({ set: { landing: { ...land, how: 'merge-push' } } });
  const ways = () => ['waits', 'lands', 'over', 'own', 'ordered', 'alone', 'as the project'].map((id) => store.goals.get(id)!.land.how);
  assert.deepEqual(ways(), ['merge-push', 'merge', 'merge', 'pull-request', 'merge', 'merge', 'merge-push']);
  await change({ giveBack: ['landing'] });
  assert.equal(ways()[0], 'merge');
});

const alone = (read: boolean) => ({ how: 'merge', into: null, after: null, alone: { read, lines: 200, files: 5, never: ['package.json'] } });
test('what cannot be together, belongs to no project or is no setting is refused with the reason, and nothing of it is kept', async () => {
  const refused: [unknown, string][] = [
    [{ set: { layout: 'beside', level: 'thorough', delegation: { how: 'off', providers: [], atOnce: 1 } } }, 'cannot-together'],
    [{ set: { layout: 'beside', delegation: { how: 'chosen', providers: [], atOnce: 1 } } }, 'cannot-together'],
    [{ set: { layout: 'beside', caps: { goal: 0.5, chat: 0.1 } } }, 'cannot-together'],
    [{ set: { layout: 'beside', caps: { goal: 8, chat: null } } }, 'cannot-together'],
    [{ set: { layout: 'beside', wants: ['missing'] } }, 'cannot-together'],
    [{ set: { layout: 'beside', level: 'own' } }, 'cannot-together'],
    [{ project: 'p', set: { layout: 'beside' } }, 'everywhere'],
    [{ set: { layout: 'beside', landing: alone(false) } }, 'project-alone'],
    [{ project: 'p', set: { landing: alone(true) } }, 'cannot-together'],
    [{ project: 'p', set: { wants: [], landing: alone(false) } }, 'cannot-together'],
    [{ project: 'p', giveBack: ['layout'] }, 'everywhere'],
    [{ project: 'nobody', set: { tests: 'x' } }, 'not-found'],
    [{ set: { layout: 'other' } }, 'not-understood'],
    [{ set: { 'font-app': 'x'.repeat(81) } }, 'not-understood'],
    [{ giveBack: ['colour'] }, 'not-understood'],
    [{ set: { landing: { how: 'merge', into: '..//bad branch??', after: null } } }, 'bad-branch'],
  ];
  for (const [body, code] of refused) {
    const { status, body: said } = await send(body as SettingsWish);
    assert.ok(status >= 400 && said.error.text.length > 10);
    assert.equal(said.error.code, code, JSON.stringify(body));
  }
  assert.deepEqual((await get()).own, []);
  assert.equal((await house.ask('/api/settings?project=nobody', { token })).status, 404);
});

test('other windows hear of a change at once', async () => {
  house.addChat('c');
  const page = house.connect(token, 'c');
  await until(() => page.chats.has('c'));
  await change({ set: { colours: 'day' } });
  await until(() => page.of('changed').some(({ topics }) => topics.includes('settings')));
  page.socket.close();
});

test("skills say what they cost and whose they are; an older version's nonsense falls back", async () => {
  mkdirSync(path.join(house.folder, '.agents/skills/verify'), { recursive: true });
  writeFileSync(path.join(house.folder, '.agents/skills/verify/SKILL.md'), 'x'.repeat(4000));
  const [ours, theirs] = [(await get()).skills, (await get('p')).skills];
  const tryIt = (skills: typeof ours) => skills.find(({ id }) => id === 'try-it')!;
  assert.equal(ours.length, 5);
  assert.ok(ours.every(({ tokens, replacedBy }) => tokens > 100 && tokens < 3000 && replacedBy === null));
  assert.deepEqual(tryIt(theirs), { id: 'try-it', tokens: 1000, replacedBy: '.agents/skills/verify', edited: false });
  const words = '/api/settings/skills/try-it';
  await house.ask(words, { method: 'POST', token, body: { version: (await house.ask(words, { token })).body.version, text: 'Mine.' } });
  assert.deepEqual([tryIt((await get('p')).skills).edited, tryIt((await get('p')).skills).replacedBy], [true, '.agents/skills/verify'], 'the own words can be given back there too');
  house.store.settings.set('all', 'colours', 'purple');
  assert.equal((await get()).values.colours, table.colours.first);
});

test('an agent whose own helpers cannot be switched off is named while delegation is off', async () => {
  while ((await house.ask('/api/agents', { token })).body.agents[0].state === 'looking');
  await change({ set: { level: 'saver' } });
  assert.deepEqual((await get()).helpersLeftOn, ['Stubborn']);
  await change({ set: { delegation: { how: 'same', providers: [], atOnce: 2 } } });
  assert.deepEqual((await get()).helpersLeftOn, []);
});

test('a workflow is chosen by what is kept of it, changes wherever it is used, and where it is taken away tests are still asked for', async () => {
  const its = (name: string, id = 'w1') => ({ id, name, uses: [], steps: [{ kind: 'run' as const, id: 'a', command: 'npm run lint' }, { kind: 'land' as const, id: 'b', how: null }] });
  const chosen = await change({ project: 'p', set: { workflow: its('Stale') } }).catch(() => null);
  assert.equal(chosen, null, 'nobody has made it');
  await change({ set: { workflows: [its('Mine')] } });
  const { values, all } = await change({ project: 'p', set: { workflow: its('Stale') } });
  assert.deepEqual([values.workflow?.name, values.level, all!.workflow], ['Mine', 'own', null]);
  await change({ set: { workflows: [its('Renamed'), its('Other', 'w2')] } });
  assert.equal((await get('p')).values.workflow?.name, 'Renamed');
  assert.equal((await send({ set: { workflows: [its('One'), its('one', 'w2')] } })).status, 409);
  assert.equal((await send({ set: { workflows: [{ ...its('One'), steps: [] }] } })).status, 400);
  await change({ set: { workflows: [] } });
  const left = (await get('p')).values;
  assert.deepEqual([left.workflow, left.level, left.wants], [null, 'saver', ['tests']]);
  await change({ project: 'p', giveBack: ['level'] });
});

test('a workflow that comes back after it was taken away is used again where it was, but not where something else was chosen since', async () => {
  const its = { id: 'w1', name: 'Mine', uses: [], steps: [{ kind: 'land' as const, id: 'b', how: null }] };
  const [here, everywhere] = [async () => (await get('p')).values, async () => (await get()).values];
  await change({ set: { workflows: [its] } });
  await change({ set: { workflow: its } });
  await change({ project: 'p', set: { workflow: its } });
  const before = [await everywhere(), await here()];
  await change({ set: { workflows: [] } });
  await change({ set: { workflows: [its] } });
  assert.deepEqual([await everywhere(), await here()], before);

  await change({ set: { workflows: [] } });
  await change({ project: 'p', set: { level: 'thorough' } });
  await change({ set: { workflows: [its] } });
  assert.deepEqual([(await everywhere()).workflow?.id, (await here()).level, (await here()).workflow], ['w1', 'thorough', null]);
  await change({ project: 'p', giveBack: ['level'] });
  await change({ set: { workflows: [] }, giveBack: ['level'] });
});

test('a workflow that has another agent look switches helpers on where it is used, and says so; without one tests are asked for again', async () => {
  const its = (...more: object[]) => ({ id: 'w1', name: 'Mine', uses: [], steps: [...more, { kind: 'land', id: 'b', how: null }] }) as Workflow;
  await change({ set: { workflows: [its()] } });
  await change({ project: 'p', set: { workflow: its(), delegation: { how: 'off', providers: [], atOnce: 1 } } });
  const { moved } = await change({ set: { workflows: [its({ kind: 'check', id: 'a', does: 'read', who: null, uses: [], fails: 'back', times: 2 })] } });
  assert.deepEqual([moved, (await get('p')).values.delegation.how], ['delegation', 'same']);
  const { values } = await change({ project: 'p', set: { workflow: null } });
  assert.deepEqual([values.workflow, values.level, values.wants], [null, 'saver', ['tests']]);
  await change({ project: 'p', giveBack: ['level', 'delegation'] });
  await change({ set: { workflows: [] } });
});
