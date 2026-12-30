import assert from 'node:assert/strict';
import { test } from 'node:test';

import { WaySchema, type Way } from '../../protocol/goals.ts';
import type { Workflow } from '../../protocol/workflows.ts';
import { levels } from '../goals/levels.ts';
import { changeWay, costs, helpersLeftOn, settingsOn, standard } from '../settings.ts';

/** The settings table as a map. */
function table() {
  const values = new Map<string, unknown>();
  return {
    get: (scope: string, name: string) => values.get(`${scope} ${name}`) ?? null,
    set: (scope: string, name: string, value: unknown) => void (value === null ? values.delete(`${scope} ${name}`) : values.set(`${scope} ${name}`, value)),
  };
}

const switchesOf = ({ wants, readFrom, skills, delegation, goals }: Way) => ({ wants, readFrom, skills, delegation, goals });

/** What most of these are about; a new person has nothing added. */
const saver: Way = { ...standard, ...levels.saver, level: 'saver' };

test('it begins with nothing added: helpers of any kind and number, no goals, no skills, nothing tried again', () => {
  assert.deepEqual(WaySchema.parse(standard), standard);
  assert.deepEqual([standard.level, standard.wants, standard.goals, standard.holds, Object.values(standard.skills).some(Boolean)], ['plain', [], false, false, false]);
  assert.deepEqual(standard.delegation, { how: 'any', providers: [], atOnce: null });
});

test('a level sets its switches and touches nothing else', () => {
  for (const level of ['balanced', 'thorough', 'saver', 'plain'] as const) {
    const { way, moved } = changeWay({ ...saver, tests: 'npm test' }, { level });
    assert.equal(way.level, level);
    assert.deepEqual(switchesOf(way), levels[level]);
    assert.equal(way.tests, 'npm test');
    assert.equal(moved, level === 'saver' || level === 'plain' ? null : 'delegation');
  }
});

test('"Nothing added" keeps its name with helpers or without, and leaves the screens as they were for the next level', () => {
  const plain = changeWay(saver, { level: 'plain' }).way;
  assert.deepEqual([plain.goals, plain.surfaces, plain.delegation.how, Object.values(plain.skills).some(Boolean)], [false, true, 'off', false]);
  const { way, moved } = changeWay(plain, { delegation: { ...plain.delegation, how: 'same' } });
  assert.deepEqual([way.level, way.goals, moved], ['plain', false, null]);
  assert.equal(changeWay(way, { level: 'plain' }).way.delegation.how, 'same', 'choosing it takes no helpers away');
  assert.deepEqual(switchesOf(changeWay(plain, { level: 'saver' }).way), levels.saver);
});

test('one switch by hand reads "Custom", and the level again when it is put back', () => {
  const byHand = changeWay(saver, { skills: { ...saver.skills, lean: false } }).way;
  assert.equal(byHand.level, 'own');
  assert.equal(changeWay(byHand, { skills: saver.skills }).way.level, 'saver');
  assert.equal(changeWay(saver, { tests: 'npm test' }).way.level, 'saver', 'no switch of a level');
});

test('a level with helpers keeps those that the person chose, and its name with them', () => {
  const chosen: Way['delegation'] = { how: 'chosen', providers: [{ adapter: 'pi', upTo: null }], atOnce: 2 };
  for (const level of ['balanced', 'thorough'] as const) {
    const { way } = changeWay(changeWay(saver, { delegation: chosen }).way, { level });
    assert.deepEqual([way.delegation, way.level], [chosen, level]);
  }
});

test('a level that wants another chat and delegation off cannot be together: choosing one moves the other, and it is said', () => {
  const thorough = changeWay(saver, { level: 'thorough' }).way;
  const off = { ...thorough.delegation, how: 'off' as const };
  for (const level of ['balanced', 'thorough'] as const) {
    const lowered = changeWay(changeWay(saver, { level }).way, { delegation: off });
    assert.deepEqual([lowered.way.level, lowered.moved], ['saver', 'level']);
    assert.deepEqual(switchesOf(lowered.way), levels.saver);
  }
  const raised = changeWay(saver, { wants: ['tests', 'read'] });
  assert.deepEqual([raised.way.delegation.how, raised.moved], ['same', 'delegation']);

  const byHand = changeWay(thorough, { skills: { ...thorough.skills, explain: true } }).way;
  const stripped = changeWay(byHand, { delegation: off });
  assert.deepEqual([stripped.way.wants, stripped.way.skills.explain, stripped.moved], [['tests'], true, 'wants']);
});

test('a project\'s setting wins over the general one and can be given back', () => {
  const settings = settingsOn(table());
  settings.change('all', { tests: 'make test', level: 'balanced' });
  assert.equal(settings.of('p1').tests, 'make test');
  settings.change('p1', { tests: null });
  settings.change('p1', { delegation: { ...settings.of('p1').delegation, how: 'off' } });
  assert.equal(settings.of('p1').tests, null, 'none is a setting too');
  assert.equal(settings.of('p1').level, 'saver');
  assert.equal(settings.of('p2').level, 'balanced');
  assert.deepEqual(settings.ownOf('p1').toSorted(), ['delegation', 'goals', 'level', 'readFrom', 'skills', 'tests', 'wants', 'workflow']);

  settings.change('all', { level: 'thorough', caps: { goal: 0.02, chat: null } });
  assert.equal(settings.of('p1').level, 'saver', 'the switches of a level stay together');
  assert.equal(settings.of('p1').caps.goal, 0.02, 'what is not its own follows');

  settings.giveBack('p1', 'tests');
  assert.equal(settings.of('p1').tests, 'make test');
  settings.giveBack('p1', 'wants');
  assert.deepEqual(settings.of('p1'), settings.of('p2'));
});

test('the switches of a chat stay as they were when it began', () => {
  const settings = settingsOn(table());
  settings.fix('c1', 'p1');
  settings.change('all', { level: 'thorough', tests: 'npm test' });
  assert.deepEqual([settings.ofChat('c1', 'p1').level, settings.ofChat('c1', 'p1').tests], ['plain', 'npm test']);
  assert.equal(settings.ofChat('c2', 'p1').level, 'thorough');
});

test('a goal of the person asks for tests at "Custom" too, and in that chat all else stays as they set it', () => {
  const settings = settingsOn(table());
  settings.change('all', { skills: { ...levels.plain.skills, 'try-it': true } });
  for (const chatId of ['c1', 'c2']) settings.fix(chatId, 'p1');
  const before = settings.ofChat('c1', 'p1');
  assert.deepEqual([before.level, before.wants], ['own', []]);
  for (const _ of ['once', 'twice']) settings.askForTests('c1', 'p1');
  assert.deepEqual(settings.ofChat('c1', 'p1'), { ...before, wants: ['tests'] });
  assert.deepEqual([settings.ofChat('c2', 'p1').wants, settings.of('p1').wants], [[], []], 'nowhere else');
  settings.change('all', { delegation: { ...standard.delegation, how: 'off' } });
  assert.equal(settings.helpersOf('c1', 'p1').how, 'off', 'who may help stays a matter of the project');
});

test('agents may draw unless it is switched off, for all or for one project, and a chat keeps what it began with', () => {
  const settings = settingsOn(table());
  assert.equal(settings.of('p1').surfaces, true);
  assert.deepEqual(settings.ownOf('p1'), []);
  settings.fix('c1', 'p1');
  settings.change('p1', { surfaces: false });
  assert.deepEqual([settings.of('p1').surfaces, settings.of('p2').surfaces, settings.ofChat('c1', 'p1').surfaces], [false, true, true]);
  assert.equal(settings.of('p1').level, 'plain', 'no switch of a level');
  settings.giveBack('p1', 'surfaces');
  assert.equal(settings.of('p1').surfaces, true);
});

test('what was kept before goals could be switched off keeps its level, and has them', () => {
  const rows = table();
  const { goals: _, ...before } = changeWay(standard, { level: 'thorough' }).way;
  rows.set('p1', 'way', before);
  rows.set('c1', 'way', before);
  const settings = settingsOn(rows);
  assert.deepEqual([settings.of('p1').level, settings.of('p1').goals, settings.ofChat('c1', 'p2').level], ['thorough', true, 'thorough']);
  assert.deepEqual(settings.ownOf('p2'), []);
});

test('"Nothing added" kept from before asks for no proof either', () => {
  const rows = table();
  rows.set('p1', 'way', { ...changeWay(standard, { level: 'plain' }).way, wants: ['tests'] });
  assert.deepEqual([settingsOn(rows).of('p1').level, settingsOn(rows).of('p1').wants], ['plain', []]);
});

test('a value nobody can read any more falls back alone', () => {
  const rows = table();
  rows.set('all', 'way', { tests: 'npm test', caps: 'many', level: 'extreme' });
  assert.deepEqual(settingsOn(rows).of('p1'), { ...standard, tests: 'npm test' });
});

test('costs come from the person\'s own goals and are absent before the third', () => {
  const goals = [0.01, 0.05, null].map((used) => ({ level: 'saver' as const, used }));
  assert.deepEqual(costs(goals), {});
  assert.deepEqual(costs([...goals, { level: 'saver', used: 0.03 }, { level: 'balanced', used: 0.1 }]), { saver: 0.03 });
});

test('helpers allowed for one chat are its own; how many at a time and who answers for them stays with the project', () => {
  const settings = settingsOn(table());
  settings.fix('chat', 'p');
  settings.allowHelpers('chat', 'p', { how: 'chosen', providers: [{ adapter: 'pi', upTo: null }], atOnce: 3 });
  const { delegation } = settings.of('p');
  settings.change('p', { delegation: { ...delegation, how: 'same', atOnce: 1, parentAllows: true } });
  assert.deepEqual(settings.helpersOf('chat', 'p'), { how: 'chosen', providers: [{ adapter: 'pi', upTo: null }], atOnce: 1, parentAllows: true });
  assert.equal(settings.helpersOf('other', 'p').how, 'same');
});

test('with delegation off, an agent whose helpers cannot be switched off is named', () => {
  const agent = (label: string, ownHelpers: 'none' | 'can-switch-off' | 'always-on') => ({ label, abilities: { ownHelpers } });
  const agents = [agent('A', 'always-on'), agent('B', 'can-switch-off'), agent('C', 'none')];
  assert.deepEqual(helpersLeftOn(saver, agents), ['A']);
  assert.deepEqual(helpersLeftOn(changeWay(saver, { level: 'balanced' }).way, agents), []);
  assert.deepEqual(helpersLeftOn(changeWay(saver, { level: 'plain' }).way, agents), [], 'there all of them may');
});

const checked: Workflow = { id: 'w', name: 'Mine', uses: ['lean'], steps: [{ kind: 'check', id: 'a', does: 'try', who: null, uses: [], fails: 'back', times: 3 }, { kind: 'land', id: 'b', how: null }] };

test('a workflow takes the place of a level: it brings goals and the skills it names, and helpers where it needs one', () => {
  const { way, moved } = changeWay(standard, { workflow: checked });
  assert.deepEqual([way.level, way.wants, way.goals, way.skills['try-it'], way.skills.explain, moved], ['own', [], true, true, false, null]);
  const off = changeWay(saver, { workflow: checked });
  assert.deepEqual([off.way.delegation.how, off.moved], ['same', 'delegation']);
  const without = changeWay(way, { delegation: { ...way.delegation, how: 'off' } });
  assert.deepEqual([without.way.workflow, without.way.level, without.moved], [null, 'saver', 'level']);
  const kept = changeWay(way, { skills: { ...way.skills, explain: true } }).way;
  assert.deepEqual([kept.workflow, changeWay(kept, { workflow: { ...checked, name: 'Other' } }).way.skills.explain], [checked, true], 'the same one, changed, keeps what was switched by hand');
  assert.deepEqual([changeWay(way, { level: 'balanced' }).way.workflow, changeWay(way, { level: 'balanced' }).way.level], [null, 'balanced']);
});

test('a chat keeps the workflow it began with, one of its own too; what was kept before there were any still counts', () => {
  const rows = table();
  const settings = settingsOn(rows);
  settings.change('p', { workflow: checked });
  settings.fix('chat', 'p');
  settings.fix('other', 'p', undefined, { ...checked, id: 'x', name: 'Its own' });
  settings.change('p', { level: 'saver' });
  assert.deepEqual([settings.ofChat('chat', 'p').workflow?.name, settings.ofChat('other', 'p').workflow?.name, settings.of('p').workflow], ['Mine', 'Its own', null]);
  settings.askForTests('chat', 'p');
  assert.deepEqual([settings.ofChat('chat', 'p').wants, settings.ofChat('chat', 'p').workflow?.name], [['tests'], 'Mine']);
  const { workflow: _, ...before } = saver;
  rows.set('q', 'way', before);
  assert.equal(settings.of('q').level, 'saver');
});
