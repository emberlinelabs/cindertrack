import assert from 'node:assert/strict';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { StartInputSchema } from '../../../protocol/commands.ts';
import type { Way } from '../../../protocol/goals.ts';
import { farId } from '../../../protocol/machines.ts';
import { fillShelf, shelfOf } from '../../skills/shelf.ts';
import { startsWith } from '../start.ts';
import { deskWorld } from './help.ts';

function world(t: TestContext, way?: Partial<Way>) {
  const all = deskWorld(t, way);
  const shelf = shelfOf(path.join(all.folder, '../data'));
  fillShelf(shelf);
  return { ...all, shelf, start: startsWith({ ...all, shelf, wantsLook: () => true }) };
}

test('who has the browser is asked to look at a changed page only where the person switched that on', (t) => {
  const { store, settings, shelf, desk } = world(t);
  const tools = (chatId: string) => [...desk.tools(chatId), { name: 'page_open', inputSchema: {} }];
  const preface = (looks: boolean, wantsLook = true) => {
    store.settings.set('p', 'moreTools', { looks });
    return startsWith({ store, settings, shelf, desk: { ...desk, tools: tools as typeof desk.tools }, wantsLook: () => wantsLook })('maker', { tools: 'mcp', skills: 'per-chat' }).preface!;
  };
  assert.doesNotMatch(preface(false), /look at it before you end/);
  assert.match(preface(true), /look at it before you end your turn/);
  assert.doesNotMatch(preface(true, false), /look at it before you end/, 'the folder says no itself');
});

test('an agent with tools and skills of its own gets both, and only three sentences before them', (t) => {
  const { start, shelf } = world(t);
  const its = start('maker', { tools: 'mcp', skills: 'per-chat' });
  assert.deepEqual(its.skills, [{ id: 'lean', folder: path.join(shelf.ours, 'lean') }, { id: 'land', folder: path.join(shelf.ours, 'land') }]);
  assert.deepEqual(its.offers.map(({ name }) => name), ['goal_open', 'goal_prove', 'goal_ask', 'goal_ready', 'helper_start']);
  assert.equal(its.helpers, false);
  assert.match(its.preface!, /^Open a goal when .*\n\nBefore you ask a person to choose between things that can be seen, show them as Markdown pictures in the same message\.\n\nIf you cannot do .* ask before you do it another way\.$/);
  for (const [name, value] of Object.entries(its)) assert.ok(StartInputSchema.shape[name as keyof typeof its].safeParse(value).success, name);
});

test('agents may name themselves only where the person said so', (t) => {
  const { start, store } = world(t);
  const may = () => start('maker', { tools: 'mcp', skills: 'per-chat' }).creditLines;
  assert.equal(may(), false);
  store.settings.set('all', 'credit-lines', true);
  assert.equal(may(), true);
  store.settings.set('p', 'credit-lines', false);
  assert.equal(may(), false);
});

test('an agent without either gets the commands and the skills as words', (t) => {
  const { start } = world(t);
  const its = start('maker', { tools: 'command', skills: 'as-text' });
  assert.deepEqual(its.skills.map(({ id }) => id), ['lean', 'land'], 'where they lie, for it may be sent there');
  assert.match(its.preface!, /cindertrack goal prove --kind/);
  assert.match(its.preface!, /A landing that got stuck/);
  assert.equal(its.preface!.split('Open a goal when').length, 2, 'said once');
});

test('in a project over ssh it has no shell of its own, and nobody tells it of commands there', (t) => {
  const { store, settings, start } = world(t, { level: 'balanced' });
  const [projectId, id] = [farId('studiostudio', 'p'), farId('studiostudio', 'maker')];
  store.projects.add({ ...store.projects.list()[0]!, id: projectId, path: '/nowhere' });
  settings.change(projectId, { delegation: settings.of('p').delegation });
  store.chats.add({ ...store.chats.get('maker')!, id, projectId });
  const its = start(id, { tools: 'command', skills: 'as-text' });
  assert.deepEqual(its.offers.map(({ name }) => name), ['helper_start', 'helper_wait', 'helper_look']);
  assert.doesNotMatch(its.preface ?? '', /In your shell|Open a goal/);
});

test('what is off leaves no word anywhere, but for the way to ask for helpers', (t) => {
  for (const abilities of [{ tools: 'mcp', skills: 'per-chat' }, { tools: 'command', skills: 'as-text' }] as const) {
    const { start, desk, settings } = world(t);
    const { lean, ...rest } = settings.of('p').skills;
    settings.change('p', { skills: { ...rest, lean: false } });
    const { helpers, ...its } = start('maker', abilities);
    assert.equal(helpers, false);
    const all = JSON.stringify([its, desk.tools('maker')]);
    assert.doesNotMatch(all, /helper.(wait|look)|have a helper|--role/i);
    assert.doesNotMatch(all, /\blean\b|smallest change|try-it|read-again/i);
    assert.ok(lean);
  }
});

test('with delegation on the helper tools are there, but not for a helper', (t) => {
  const { start, addChat } = world(t, { level: 'balanced' });
  const parent = start('maker', { tools: 'mcp', skills: 'per-chat' });
  assert.deepEqual([parent.helpers, parent.layers, parent.offers.length], [true, 3, 7]);
  addChat('fox', 'free', 'maker');
  const fox = start('fox', { tools: 'mcp', skills: 'per-chat' });
  assert.deepEqual([fox.helpers, fox.offers.map(({ name }) => name)], [false, ['goal_prove']]);
  assert.doesNotMatch(fox.preface!, /Open a goal/);
});

test('with "Nothing added" an agent begins as it comes: no skill, its own helpers, no word but of commands in its shell, and with delegation off only the way to ask for others', (t) => {
  for (const abilities of [{ tools: 'mcp', skills: 'per-chat' }, { tools: 'command', skills: 'as-text' }] as const) {
    const { start } = world(t, { level: 'plain' });
    const { offers, skills, preface, helpers } = start('maker', abilities);
    assert.deepEqual([offers.map(({ name }) => name), skills, helpers], [['helper_start'], [], true]);
    if (abilities.tools === 'mcp') assert.equal(preface, '');
    else assert.match(preface!, /^In your shell you have these commands of CinderTrack:\n\n.*The person may be asked first/s);
  }
});

test('screens have a switch of their own: their tools and their skill come together at every level, and with a goal opened there', async (t) => {
  const { start, goals } = world(t, { level: 'plain', surfaces: true });
  const its = () => {
    const { offers, skills, preface } = start('maker', { tools: 'mcp', skills: 'per-chat' });
    return { screens: offers.filter(({ name }) => name.startsWith('surface_')).length, skills: skills.map(({ id }) => id), preface };
  };
  assert.deepEqual(its(), { screens: 3, skills: ['draw'], preface: '' });
  await goals.open({ chatId: 'maker', title: 'T', wish: 'do it' });
  const { preface, ...rest } = its();
  assert.deepEqual(rest, { screens: 3, skills: ['draw'] });
  assert.match(preface!, /as Markdown pictures in the same message\. .* on a screen of your own: read the skill draw/);
});

test('a session that begins while a goal waits for the person hears how it ends', async (t) => {
  const { start, goals } = world(t, {});
  const { id } = await goals.open({ chatId: 'maker', title: 'T', wish: 'do it' });
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  await goals.ready(id, 'maker');
  const { preface } = start('maker', { tools: 'mcp', skills: 'per-chat' });
  assert.match(preface!, /The goal "T" is ready, and waits for the person\. .*call goal_ready: that ends it/);
  assert.doesNotMatch(preface!, /A goal is open/);
});

test('a goal that a person or a program opens there is worked on with the tools for it, by a helper that checks it too', async (t) => {
  const { start, goals, addChat } = world(t, { level: 'plain' });
  const goal = await goals.open({ chatId: 'maker', title: 'T', wish: 'do it' });
  const its = start('maker', { tools: 'mcp', skills: 'per-chat' });
  assert.deepEqual(its.offers.map(({ name }) => name), ['goal_open', 'goal_prove', 'goal_ask', 'goal_ready', 'helper_start']);
  assert.match(its.preface!, /A goal is open: "T"/);
  addChat('fox', 'free', 'maker');
  const names = () => start('fox', { tools: 'mcp', skills: 'per-chat' }).offers.map(({ name }) => name);
  assert.deepEqual(names(), []);
  goals.join(goal.id, 'fox', 'reader');
  assert.deepEqual(names(), ['goal_prove']);
});
