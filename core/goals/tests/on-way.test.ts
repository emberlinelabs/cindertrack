import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ProofKind } from '../../../protocol/goals.ts';
import { type Facts, wayThrough } from '../../../protocol/way-through.ts';
import { WorkflowSchema, type Check, type Condition, type Step, type StepAgent } from '../../../protocol/workflows.ts';
import { levels } from '../levels.ts';
import { agentsCalled, commandsOf, isTooMuch, kindsOf, type Seen, shownOf, standing, triesLeft, wantedOf } from '../on-way.ts';

const run = (id: string, command: string | null = null, more = {}): Check => ({ kind: 'run', id, command, fails: 'back', times: 3, ...more });
const check = (id: string, does: 'read' | 'try', who: string | null = null, uses: string[] = []): Check => ({ kind: 'check', id, does, who, uses, fails: 'back', times: 2 });
const land = (id: string, how: 'alone' | 'pull-request' | null = null): Step => ({ kind: 'land', id, how });
/** Small ones merge by themselves, delicate ones are read, tried and asked about, large ones are read. */
const steps: Step[] = [
  run('tests'),
  { kind: 'branch', id: 'fork', cases: [
    { id: 'risky', when: { kind: 'risky' }, steps: [check('read', 'read'), check('try', 'try', 'review', ['verify']), { kind: 'ask', id: 'sure', question: 'Go on?' }] },
    { id: 'large', when: { kind: 'large', lines: 200, files: 5 }, steps: [check('read-large', 'read')] },
    { id: 'else', when: null, steps: [land('small', 'alone')] },
  ] },
  land('end', 'pull-request'),
];
const facts = (path: string | null, lines = 3, more: Partial<Facts> = {}): Facts => ({ files: path === null ? null : [{ path, added: lines, removed: 0 }], hasFailed: false, said: {}, needsTests: false, ...more });
const ids = (some: Step[], its: Facts) => { const { checks, lands, decides } = wayThrough({ steps: some }, its); return [...checks.map(({ id }) => id), decides ? `? ${decides.command}` : lands?.id]; };

test('the first way that fits is taken, comes back behind the branch, and one may land on its own', () => {
  assert.deepEqual(ids(steps, facts('src/list.ts')), ['tests', 'small']);
  assert.deepEqual(ids(steps, facts('src/list.ts', 201)), ['tests', 'read-large', 'end']);
  assert.deepEqual(ids(steps, facts('src/auth/session.ts', 900)), ['tests', 'read', 'try', 'sure', 'end']);
  assert.deepEqual(ids(steps, facts(null)), ['tests', 'read', 'try', 'sure', 'end'], 'what nobody can tell counts as so');
});

test('files, an earlier failure and a command choose a way too; before the command has said, nobody knows the rest', () => {
  const by = (when: Condition): Step[] => [{ kind: 'branch', id: 'b', cases: [{ id: 'yes', when, steps: [run('more', 'npm run more')] }, { id: 'no', when: null, steps: [] }] }, land('end')];
  assert.deepEqual(ids(by({ kind: 'files', files: ['web/**'] }), facts('web/a/b.tsx')), ['more', 'end']);
  assert.deepEqual(ids(by({ kind: 'files', files: ['web/**'] }), facts('core/a.ts')), ['end']);
  assert.deepEqual(ids(by({ kind: 'failed' }), facts('a.ts', 3, { hasFailed: true })), ['more', 'end']);
  assert.deepEqual(ids(by({ kind: 'large-or-risky', lines: 200, files: 5 }), facts('src/login.ts')), ['more', 'end']);
  const asks = by({ kind: 'command', command: './urgent.sh' });
  assert.deepEqual(ids(asks, facts('a.ts')), ['? ./urgent.sh']);
  assert.deepEqual(ids(asks, facts('a.ts', 3, { said: { yes: true } })), ['more', 'end']);
  assert.deepEqual(ids(asks, facts('a.ts', 3, { said: { yes: false } })), ['end']);
});

test('a goal a person sets passes the tests, also where the workflow runs nothing', () => {
  assert.deepEqual(ids([land('end')], facts('a.ts', 3, { needsTests: true })), ['own-tests', 'end']);
  assert.deepEqual(ids(steps, facts('a.ts', 3, { needsTests: true })), ['tests', 'small'], 'not twice');
});

test('nothing merges by itself without tests: a way that runs none asks for those of the project', () => {
  assert.deepEqual(ids([check('read', 'read'), land('end', 'alone')], facts('a.ts')), ['own-tests', 'read', 'end']);
  assert.deepEqual(ids([check('read', 'read'), land('end', 'pull-request')], facts('a.ts')), ['read', 'end'], 'where a person presses it is theirs to say');
});

let at = 0;
const proof = (kind: ProofKind, ok: boolean, more: Partial<Seen['proofs'][number]> = {}) => ({ kind, ok, old: false, chatId: 'maker', at: ++at, ...more });
const one = (adapter: string, model: string | null = null, effort: string | null = null): StepAgent => ({ adapter, model, effort });
/** A preset has one agent of its own name, and "both" has two. The chat of an agent begins with its name. */
const seen = (proofs: Seen['proofs'], more: Partial<Seen> = {}): Seen => ({
  proofs, agreed: [], tests: null, teamOf: ({ who, agents }) => agents ?? (who === 'both' ? [one('cat'), one('dog', 'dog-l', 'high')] : who === null ? null : [one(who)]), isBy: (chatId, { adapter }) => chatId?.startsWith(`${adapter}-`) === true, ...more,
});
const states = (checks: Check[], its: Seen) => standing(checks, { steps: checks }, its).map(({ state }) => state);

test('each command is shown by itself, and the tests of the project are none that another step names', () => {
  const checks = [run('tests'), run('lint', 'npm run lint')];
  const lint = proof('tests', true, { command: 'npm run lint' });
  assert.deepEqual(states(checks, seen([])), ['open', 'open']);
  assert.deepEqual(states(checks, seen([lint])), ['open', 'done']);
  assert.deepEqual(states(checks, seen([proof('tests', true, { command: 'npm test' }), lint, proof('tests', false, { command: 'npm run lint' })])), ['done', 'failed'], 'the last word counts');
  assert.deepEqual(states(checks, seen([lint, proof('missing', false)])), ['done', 'done'], 'there are no tests, and that was said');
  assert.deepEqual(states([run('tests'), run('same', 'npm test')], seen([proof('tests', true, { command: 'npm test' })], { tests: 'npm test' })), ['done', 'done'], 'the project names the same one');
  assert.deepEqual(states(checks, seen([{ ...lint, old: true }])), ['open', 'open']);
  assert.deepEqual(states([run('lint', 'npm run lint', { fails: 'on' })], seen([proof('tests', false, { command: 'npm run lint' })])), ['done'], 'that it was run is enough');
});

test('a number counts for its own command and target only', () => {
  const measure: Check = { kind: 'measure', id: 'm', command: 'node bench.js', target: '< 500 ms', fails: 'back', times: 3 };
  assert.deepEqual(states([measure], seen([proof('measure', true, { command: 'node bench.js', target: '< 900 ms' })])), ['open']);
  assert.deepEqual(states([measure], seen([proof('measure', true, { command: 'node bench.js', target: '< 500 ms' })])), ['done']);
});

test('what failed and may go on anyway is nothing to wait for, but the page does not call it proven', () => {
  const its = [run('lint', 'npm run lint', { fails: 'on' })];
  const shown = (ok: boolean) => shownOf(standing(its, { steps: its }, seen([proof('tests', ok, { command: 'npm run lint' })])), { lands: null, decides: null }).map(({ state, goesOn }) => [state, goesOn]);
  assert.deepEqual([shown(false), shown(true)], [[['failed', true]], [['done', undefined]]]);
});

test('two that read need two agents, and one that is named is not stood in for', () => {
  const both = [check('any', 'read'), check('named', 'read', 'review')];
  assert.deepEqual(states(both, seen([proof('read', true, { chatId: 'review-chat' })])), ['open', 'done']);
  assert.deepEqual(states(both, seen([proof('read', true, { chatId: 'other' })])), ['done', 'open']);
  assert.deepEqual(states(both, seen([proof('read', true, { chatId: 'other' }), proof('read', true, { chatId: 'review-chat' })])), ['done', 'done']);
  assert.deepEqual(states([check('any', 'read')], seen([proof('read', false, { chatId: 'one' }), proof('read', true, { chatId: 'two' })])), ['failed'], 'faults of one are not outvoted');
  assert.deepEqual(states([{ kind: 'ask', id: 'sure', question: '?' }], seen([], { agreed: ['sure'] })), ['done']);
});

test('where several are named, by a preset or one by one, each of them has to show it, and the maker hears who is missing', () => {
  const [cat, dog, dog2] = ['cat-1', 'dog-1', 'dog-2'].map((chatId) => (ok: boolean) => proof('read', ok, { chatId })) as [Read, Read, Read];
  type Read = (ok: boolean) => ReturnType<typeof proof>;
  for (const its of [check('both', 'read', 'both'), { ...check('own', 'read'), agents: [one('cat'), one('dog', 'dog-l', 'high')] } as Check]) {
    const by = (...proofs: Seen['proofs']) => standing([its], { steps: [its] }, seen(proofs))[0]!;
    assert.deepEqual([by(), by(cat(true)), by(cat(true), dog(true)), by(cat(true), dog(false)), by(dog(true), dog2(true))].map(({ state }) => state), ['open', 'open', 'done', 'failed', 'open'], its.id);
    const [half] = shownOf([by(cat(true))], { lands: null, decides: null });
    assert.deepEqual([half!.shown, half!.of, shownOf([by()], { lands: null, decides: null })[0]!.shown], [1, 2, 0]);
    const way = { ...levels.thorough, workflow: { id: 'w', name: 'Mine', uses: [], steps: [its] } };
    assert.match(wantedOf([by()], null, way), /Have 2 helpers read it: helper_start with role "reader" and name "(both|check-1)"\. That one call begins all of them/);
    assert.match(wantedOf([by(cat(true))], null, way), /2 helpers have to read it, and 1 of them have shown it.*helper_start with role "reader" and provider "dog", model "dog-l", effort "high"\./);
  }
  const twice = { ...check('twins', 'read'), agents: [one('cat'), one('cat')] } as Check;
  assert.deepEqual([states([twice], seen([cat(true)])), states([twice], seen([cat(true), proof('read', true, { chatId: 'cat-2' })]))], [['open'], ['done']], 'two of the same are two chats');
});

test('a helper called by the name of a step begins as all its agents, and steps are counted wherever they lie', () => {
  const own = (id: string, ...agents: StepAgent[]): Step => ({ ...check(id, 'read'), agents }) as Step;
  const its = { steps: [check('any', 'read'), { kind: 'branch', id: 'b', cases: [{ id: 'x', when: { kind: 'risky' }, steps: [own('first', one('cat'))] }, { id: 'y', when: null, steps: [] }] }, own('last', one('dog'), one('cat')), land('end')] as Step[] };
  assert.deepEqual(['check-1', 'check-2', 'check-3', undefined].map((name) => agentsCalled(its, name)?.map(({ adapter }) => adapter)), [['cat'], ['dog', 'cat'], undefined, undefined]);
  assert.equal(agentsCalled(null, 'check-1'), undefined);
});

test('a trial that has to show pictures counts only with one, unless it found faults, and its page says that it wants them', () => {
  const tried = { ...check('try', 'try'), pictures: true } as Check;
  const picture = { name: 'a.png', mime: 'image/png', path: '/files/a.png', bytes: 1 };
  const by = (ok: boolean, more = {}) => states([tried], seen([proof('tried', ok, { chatId: 'other', ...more })]));
  assert.deepEqual([by(true), by(true, { pictures: [] }), by(true, { pictures: [picture] }), by(false)], [['open'], ['open'], ['done'], ['failed']]);
  assert.deepEqual(states([check('try', 'try')], seen([proof('tried', true, { chatId: 'other' })])), ['done'], 'where none are wanted');
  assert.deepEqual(shownOf(standing([tried, check('any', 'try')], { steps: [tried] }, seen([])), { lands: null, decides: null }).map(({ pictures }) => pictures), [true, undefined]);
  assert.match(wantedOf([tried], null, levels.thorough), /role "breaker"\. It has to show pictures; if it says that none can be taken, ask the person with goal_ask\./);
});

test('the person is asked after one failure more than they allow, and failures count from their last word', () => {
  const checks = [run('lint', 'npm run lint', { times: 2 })];
  const reds = [1, 2, 3].map(() => proof('tests', false, { command: 'npm run lint' }));
  const over = (some: typeof reds, since = 0, its = checks) => isTooMuch(some.at(-1)!, standing(its, { steps: its }, seen(some)), { steps: its }, seen(some), since)?.id ?? null;
  assert.equal(over(reds.slice(0, 2)), null);
  assert.equal(over(reds), 'lint');
  assert.equal(over(reds, reds[1]!.at), null);
  assert.equal(over(reds.slice(0, 1), 0, [run('lint', 'npm run lint', { fails: 'ask' })]), 'lint');
  assert.equal(over(reds, 0, [run('lint', 'npm run lint', { fails: 'on' })]), null);
});

test('several who find faults in the same change are one failure, not one each', () => {
  const its = { ...check('own', 'read'), agents: [one('cat'), one('dog')] } as Check;
  const reds = ['cat-1', 'dog-1', 'cat-2'].map((chatId) => proof('read', false, { chatId }));
  const left = (some: typeof reds) => triesLeft(some.at(-1)!, its, { steps: [its] }, seen(some), 0);
  assert.deepEqual([left(reds.slice(0, 1)), left(reds.slice(0, 2)), left(reds)], [2, 2, 1]);
});

test('the maker is told what is open in its order, as far as a question to the person', () => {
  const { checks, decides, lands } = wayThrough({ steps }, facts('src/auth.ts'));
  const said = wantedOf(checks, decides, levels.thorough);
  assert.match(said, /1\. Run the tests with goal_prove.*\n2\. Have a helper read it: helper_start with role "reader"\.\n3\. Have a helper try it: helper_start with role "breaker" and name "review", and tell it to use verify\.\nThen call goal_ready: CinderTrack asks the person/);
  assert.match(wantedOf([checks[1]!], null, levels.saver), /ask the person for one with goal_ask/, 'where helpers are off');
  assert.equal(wantedOf([], null, levels.saver), 'Call goal_ready.');
  assert.deepEqual(kindsOf(checks), ['tests', 'read', 'tried']);
  assert.deepEqual(shownOf(standing(checks, { steps }, seen([])), { lands, decides }).map(({ kind, text, how }) => text ?? how ?? kind), ['run', 'check', 'review', 'Go on?', 'pull-request']);
});

test('where others write the code, whoever plans and each of them has a model that was chosen', () => {
  const faults = (agent: StepAgent | undefined, builders: StepAgent[]) => WorkflowSchema.safeParse({ id: 'w', name: 'Mine', uses: [], agent, builders, steps: [land('end')] }).error?.issues.map(({ path }) => path[0]) ?? [];
  const named = one('cat', 'cat-l');
  assert.deepEqual(faults(named, [named, one('dog', 'dog-s')]), []);
  assert.deepEqual(faults(undefined, [named]), ['agent']);
  assert.deepEqual(faults(one('cat'), [named]), ['agent']);
  assert.deepEqual(faults(named, [named, one('dog')]), ['builders']);
  assert.deepEqual(faults(named, []), ['builders']);
  const its = { steps: [], builders: [{ adapter: 'cat', model: 'cat-l', effort: null }, { adapter: 'dog', model: 'dog-s', effort: null }] };
  assert.deepEqual(['worker-1', 'worker-2', 'worker-3'].map((name) => agentsCalled(its, name)?.map(({ adapter }) => adapter)), [['cat'], ['dog'], undefined]);
});

test('only what makes sense is a workflow', () => {
  const said = (some: Step[]) => WorkflowSchema.safeParse({ id: 'w', name: 'Mine', uses: [], steps: some }).error?.issues[0]?.message ?? 'fine';
  const fork = (inside: Step[], id = 'b'): Step => ({ kind: 'branch', id, cases: [{ id: `${id}1`, when: { kind: 'risky' }, steps: inside }, { id: `${id}2`, when: null, steps: [] }] });
  assert.equal(said(steps), 'fine');
  assert.equal(said([run('a')]), 'the last step has to land');
  assert.equal(said([fork([land('x'), run('a')]), land('end')]), 'nothing comes after a landing');
  assert.equal(said([fork([fork([], 'c')]), land('end')]), 'fine');
  assert.match(said([fork([fork([fork([], 'd')], 'c')]), land('end')]), /at most 2 deep/);
  assert.equal(said([run('a'), run('a'), land('end')]), 'two steps have the same id');
  assert.match(said([{ kind: 'branch', id: 'b', cases: [{ id: 'x', when: null, steps: [] }, { id: 'y', when: { kind: 'risky' }, steps: [] }] }, land('end')]), /has no condition/);
  assert.match(said([{ kind: 'measure', id: 'm', command: 'x', target: 'fast', fails: 'back', times: 3 }, land('end')]), /no target/);
  assert.deepEqual([...commandsOf({ steps: [run('a', 'one'), fork([run('c', 'two'), run('d')])] })], ['one', 'two']);
});
