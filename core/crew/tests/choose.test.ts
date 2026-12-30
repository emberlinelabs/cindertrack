import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Permission } from '../../../protocol/commands.ts';
import type { Agent, Preset } from '../../../protocol/services.ts';
import { canBegin, choose, hasPlace, modeFor, type Order } from '../choose.ts';

test('a provider has a limit of its own within that of all, where providers are chosen', () => {
  const delegation = { how: 'chosen' as const, providers: [{ adapter: 'cat', upTo: null, atOnce: 1 }, { adapter: 'dog', upTo: null }], atOnce: 3 };
  assert.ok(hasPlace(delegation, 'cat', ['dog', 'dog']));
  assert.ok(!hasPlace(delegation, 'cat', ['cat']));
  assert.ok(hasPlace(delegation, 'dog', ['cat', 'dog']));
  assert.ok(!hasPlace(delegation, 'dog', ['cat', 'dog', 'dog']));
  assert.ok(hasPlace({ ...delegation, how: 'same' }, 'cat', ['cat']), 'with one provider the one number counts');
});

const model = (id: string, rank: number, efforts = ['low', 'high']) => ({ id, label: id.toUpperCase(), efforts, defaultEffort: null, fast: false, context: null, rank });
const all: Permission[] = ['ask', 'edits', 'auto', 'free', 'read', 'plan'];
function agent(id: string, part: Partial<Agent> = {}, permissions = all): Agent {
  const start = { model: null, effort: null, permission: 'ask', fast: false } as const;
  const abilities = { permissions } as Agent['abilities'];
  return { id, label: id === 'cat' ? 'Cat' : 'Dog', state: 'known', installed: true, signedIn: true, toDo: null, models: [model(`${id}-s`, 1), model(`${id}-m`, 2), model(`${id}-l`, 3)], start, abilities, ...part } as Agent;
}
const parent = { adapter: 'cat', permission: 'edits' as Permission };
const same = { how: 'same' as const, providers: [], atOnce: 3 };
const chosen = { how: 'chosen' as const, providers: [{ adapter: 'cat', upTo: null }, { adapter: 'dog', upTo: 'dog-m' }], atOnce: 3 };
const pick = (part: Partial<Order> = {}) => choose({ delegation: same, parent, agents: [agent('cat'), agent('dog')], wish: {}, isCheck: false, ...part });

test('a preset can begin where each of its agents would be begun, and nowhere else', () => {
  const preset = (part: Partial<Preset>): Preset => ({ id: 'p', name: 'Reader', note: '', adapter: 'dog', model: 'dog-m', effort: null, permission: 'ask', ...part });
  const can = (part: Partial<Preset>, order: Partial<Order> = {}) => canBegin(preset(part), { delegation: chosen, parent, agents: [agent('cat'), agent('dog')], isCheck: false, ...order });
  assert.ok(can({}));
  assert.ok(can({ others: [{ adapter: 'cat', model: null, effort: null, permission: 'read' }] }));
  assert.ok(!can({ model: 'dog-l' }), 'dearer than the person allows');
  assert.ok(!can({ adapter: 'cat', model: 'cat-l', others: [{ adapter: 'dog', model: 'dog-l', effort: null, permission: 'ask' }] }), 'one that may not holds up all');
  assert.ok(!can({}, { delegation: same }), 'an agent the person would be asked for');
  assert.ok(!can({ model: null, effort: 'max' }), 'an effort its own model does not have');
  assert.ok(!can({}, { agents: [agent('cat'), agent('dog', { signedIn: false })] }));
  const noPlan = [agent('cat'), agent('dog', {}, ['ask', 'edits'])];
  assert.ok(can({}, { agents: noPlan }));
  assert.ok(!can({}, { agents: noPlan, parent: { ...parent, permission: 'plan' } }), 'no mode as narrow as that of its parent');
});

test('same provider only: another provider is refused with the allowed ones named', () => {
  assert.equal(pick().adapter, 'cat');
  assert.equal(pick({ wish: { provider: 'Cat' } }).adapter, 'cat');
  assert.throws(() => pick({ wish: { provider: 'dog' } }), /"dog" is not allowed.*Allowed: cat\./);
  assert.throws(() => pick({ wish: { provider: 'fish' } }), /"fish" is not allowed.*Allowed: cat\./);
  assert.throws(() => pick({ delegation: chosen, wish: { provider: 'fish' } }), /Allowed: cat, dog \(up to dog-m\)\./);
});

test('any provider: one that is named does it, and without a name its own kind, for a check too', () => {
  const any = { ...same, how: 'any' as const };
  assert.equal(pick({ delegation: any, wish: { provider: 'Dog', model: 'dog-l' } }).adapter, 'dog');
  assert.equal(pick({ delegation: any }).adapter, 'cat');
  assert.equal(pick({ delegation: any, isCheck: true }).adapter, 'cat');
  assert.throws(() => pick({ delegation: any, wish: { provider: 'fish' } }), /no agent "fish"/);
});

test('a model dearer than the cap is refused, with the allowed ones named', () => {
  const wish = (name?: string) => ({ provider: 'dog', ...(name && { model: name }) });
  assert.equal(pick({ delegation: chosen, wish: wish('dog-s') }).options.model, 'dog-s');
  assert.equal(pick({ delegation: chosen, wish: wish('DOG-M') }).options.model, 'dog-m', 'by its label too');
  assert.throws(() => pick({ delegation: chosen, wish: wish('dog-l') }), /"dog-l" is dearer.*Allowed: dog-s, dog-m\./);
  assert.throws(() => pick({ delegation: chosen, wish: wish('dog-xl') }), /no model "dog-xl".*Allowed: dog-s, dog-m\./);
  assert.equal(pick({ delegation: chosen, wish: { model: 'cat-l' } }).options.model, 'cat-l', 'without a cap any will do');
});

test('a model goes by its full name too, and the cap holds for that as well', () => {
  const full = { models: [model('dog-s', 1), model('dog-m', 2), model('dog-l', 3)].map((one) => ({ ...one, runsAs: `maker-${one.id}-5` })) };
  const wish = (name: string) => pick({ delegation: chosen, agents: [agent('cat'), agent('dog', full)], wish: { provider: 'dog', model: name, effort: 'high' } }).options;
  assert.deepEqual([wish('Maker-dog-m-5').model, wish('maker-dog-m-5').effort], ['dog-m', 'high']);
  assert.throws(() => wish('maker-dog-l-5'), /is dearer/);
  assert.throws(() => wish('maker-dog-m-4'), /no model "maker-dog-m-4"/);
});

test('without a model named the default is taken, and under a cap never one that nobody can judge', () => {
  assert.equal(pick().options.model, null);
  const starts = (its: string) => pick({ delegation: chosen, wish: { provider: 'dog' }, agents: [agent('cat'), agent('dog', { start: { model: its, effort: 'high', permission: 'ask', fast: true } })] }).options;
  assert.deepEqual([starts('dog-s').model, starts('dog-s').effort, starts('dog-s').fast], ['dog-s', 'high', false]);
  assert.deepEqual([starts('dog-l').model, starts('dog-l').effort], ['dog-m', null]);
  assert.equal(pick({ delegation: chosen, wish: { provider: 'dog' } }).options.model, 'dog-m', 'its own default may be dearer');
});

test('a list of models that cannot be read holds up nothing but what a cap cannot judge', () => {
  const agents = [agent('cat', { models: [] }), agent('dog', { models: [] })];
  assert.equal(pick({ agents, wish: { model: 'cat-9', effort: 'huge' } }).options.model, 'cat-9');
  assert.equal(pick({ agents, delegation: chosen, wish: { provider: 'dog' } }).options.model, 'dog-m');
  assert.throws(() => pick({ agents, delegation: chosen, wish: { provider: 'dog', model: 'dog-s' } }), /Allowed: dog-m\./);
  const gone = { ...chosen, providers: [{ adapter: 'dog', upTo: 'dog-old' }] };
  assert.throws(() => pick({ delegation: gone, wish: { provider: 'dog' } }), /"dog-old".*not there any more/);
});

test('a helper of the same model takes the effort of the chat it works for, unless one is named or it is another model', () => {
  const its = (part: Partial<Order> = {}, effort: string | null = 'high') => pick({ parent: { ...parent, model: 'cat-m', effort }, agents: [agent('cat', { start: { model: 'cat-m', effort: 'low', permission: 'ask', fast: false } }), agent('dog')], ...part }).options.effort;
  assert.deepEqual([its(), its({}, null), its({ wish: { effort: 'low' } }), its({ wish: { model: 'cat-s' } }), its({ delegation: chosen, wish: { provider: 'dog' } })], ['high', 'low', 'low', null, null]);
  assert.equal(its({}, 'gone'), 'low', 'one it does not have any more');
  const climbing = agent('cat', { start: { model: 'cat-m', effort: 'low', climbs: ['low', 'high'], permission: 'ask', fast: false } });
  assert.equal(pick({ parent: { ...parent, model: 'cat-m', effort: 'low', climbs: ['low', 'high'] }, agents: [climbing] }).options.effort, 'high', 'where a goal stands on its way up is no choice of the person');
  const byItself = agent('cat', { start: { model: null, effort: null, permission: 'ask', fast: false } });
  assert.equal(pick({ parent: { ...parent, model: null, effort: 'high' }, agents: [byItself] }).options.effort, 'high', 'the model an agent takes by itself');
});

test('an effort the model lacks is refused, with those it has', () => {
  assert.equal(pick({ wish: { model: 'cat-s', effort: 'high' } }).options.effort, 'high');
  assert.throws(() => pick({ wish: { model: 'cat-s', effort: 'max' } }), /no effort "max".*low, high/);
  assert.throws(() => pick({ wish: { effort: 'max' } }), /low, high/);
});

test('who is not there or not signed in is refused with what to do', () => {
  assert.throws(() => pick({ agents: [agent('cat', { installed: false })] }), /Cat is not installed/);
  assert.throws(() => pick({ agents: [agent('cat', { signedIn: false, toDo: { command: 'cat login' } })] }), /not signed in.*cat login/);
});

test('a mode is never wider than that of the parent, and without a fitting one nothing begins', () => {
  assert.equal(pick().options.permission, 'edits');
  assert.equal(modeFor('auto', ['ask', 'edits', 'free']), 'edits');
  assert.equal(modeFor('plan', ['read', 'free']), 'read');
  assert.equal(modeFor('read', ['ask', 'free']), null);
  assert.throws(() => pick({ parent: { adapter: 'cat', permission: 'plan' }, agents: [agent('cat', {}, ['ask', 'free'])] }), /only plans or reads/);
});

test('a check is done by another provider where that is allowed, else by a fresh chat of the same', () => {
  assert.equal(pick({ isCheck: true }).adapter, 'cat');
  assert.equal(pick({ isCheck: true, delegation: chosen }).adapter, 'dog');
  assert.equal(pick({ isCheck: true, delegation: chosen, agents: [agent('cat'), agent('dog', { signedIn: false })] }).adapter, 'cat');
  assert.equal(pick({ isCheck: true, delegation: chosen, wish: { provider: 'cat' } }).adapter, 'cat');
  assert.equal(pick({ delegation: { ...chosen, providers: [{ adapter: 'dog', upTo: null }] } }).adapter, 'dog', 'the own provider is not among the chosen ones');
});

test('without a limit of all together there is always a place, and one provider can still be held to a few', () => {
  const many = Array.from({ length: 20 }, () => 'dog');
  assert.ok(hasPlace({ how: 'any', providers: [], atOnce: null }, 'dog', many));
  assert.ok(!hasPlace({ how: 'chosen', providers: [{ adapter: 'dog', upTo: null, atOnce: 2 }], atOnce: null }, 'dog', many));
});
