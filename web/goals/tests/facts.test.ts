import { expect, test } from 'vitest';
import type { Stands } from '../../../protocol/events.ts';
import { goalsOfChat, knownOf, proofsShown, testsIn, uncheckedOf } from '../facts.ts';
import { goal, goalLine, proof, turn } from './help.ts';

test('the goals of a chat: needs you by longest waiting, to review, working, done; none of another chat', () => {
  const groups = goalsOfChat(
    [
      goalLine('done', { state: 'done', changedAt: 9 }),
      goalLine('dropped', { state: 'dropped', changedAt: 8 }),
      goalLine('asks-late', { state: 'needs-you', changedAt: 7 }),
      goalLine('works', { changedAt: 6 }),
      goalLine('asks-long', { state: 'needs-you', changedAt: 2 }),
      goalLine('lands', { state: 'landing', changedAt: 5 }),
      goalLine('ready', { state: 'ready', changedAt: 3 }),
      goalLine('other', { leadChatId: 'd' }),
    ],
    'c',
  );
  expect(groups.map(({ name, goals }) => [name, goals.map(({ id }) => id)])).toEqual([
    ['needsYou', ['asks-long', 'asks-late']],
    ['ready', ['ready', 'lands']],
    ['working', ['works']],
    ['done', ['done', 'dropped']],
  ]);
  expect(goalsOfChat([], 'c')).toEqual([]);
});

test("an agent's own goal stands with what is worked on, or with what is done once it is reached, also alone", () => {
  const its = (stands: Stands, goals = [goalLine('works'), goalLine('ready', { state: 'ready' })]) =>
    goalsOfChat(goals, 'c', undefined, { text: 'Win', stands }).map(({ name, goals, own }) => [name, goals.length, own?.text]);
  for (const stands of ['at-work', 'paused', 'stuck', 'unknown'] as const) expect(its(stands), stands).toEqual([['ready', 1, undefined], ['working', 1, 'Win']]);
  expect(its('reached')).toEqual([['ready', 1, undefined], ['working', 1, undefined], ['done', 0, 'Win']]);
  expect(its('paused', [])).toEqual([['working', 0, 'Win']]);
});

test('what is known in one line', () => {
  const said = (known: Parameters<typeof goalLine>[1]) => knownOf(goalLine('g', { state: 'ready', ...known }));
  expect(said({ known: [{ kind: 'measure', ok: true, value: '16.4' }, { kind: 'tests', ok: true }, { kind: 'tried', ok: true }] })).toBe('measured 16.4, tests pass, an agent tried to break it');
  expect(said({ known: [{ kind: 'tests', ok: true }] })).toBe('tests pass, no agent has reviewed it');
  expect(said({ known: [{ kind: 'missing', ok: false }] })).toBe('no tests, no agent has reviewed it');
  expect(said({ known: [] }), 'the person wanted to see it as it is').toBe('tests have not run, no agent has reviewed it');
  expect(said({ known: [{ kind: 'tests', ok: false }] })).toBe('tests fail, no agent has reviewed it');
  expect(knownOf(goalLine('g', { known: [{ kind: 'tests', ok: true }] })), 'while it works nobody is expected to have read it').toBe('tests pass');
});

test('the number of tests is read from what the runner printed, or not said', () => {
  expect(testsIn('ℹ tests 12558\nℹ pass 12558\nℹ fail 0')).toBe(12558);
  expect(testsIn('# pass 7\n# fail 0')).toBe(7);
  expect(testsIn(' Test Files  3 passed (3)\n      Tests  1 skipped | 29 passed (30)')).toBe(29);
  expect(testsIn('Tests:       2 skipped, 1,204 passed, 1206 total')).toBe(1204);
  expect(testsIn('===== 41 passed, 2 warnings in 0.12s =====')).toBe(41);
  expect(testsIn('test result: ok. 5 passed; 0 failed;\ntest result: ok. 3 passed; 0 failed;'), 'several sums cannot be told apart from parts').toBe(null);
  expect(testsIn('ok   example.com/a  0.2s')).toBe(null);
});

test('proofs of this round, the last of each; a measure says what it was before', () => {
  const shown = proofsShown(
    goal('g', {
      round: 2,
      proofs: [
        proof('measure', { id: 'first', ok: false, command: 'm', value: '33', target: '< 17 ms', at: 1 }),
        proof('tests', { id: 'old-tests', at: 2 }),
        proof('measure', { id: 'red', round: 2, ok: false, command: 'm', value: '18', target: '< 17 ms', at: 3 }),
        proof('tests', { id: 'tests', round: 2, command: 't', text: 'ℹ pass 12558', at: 4 }),
        proof('measure', { id: 'green', round: 2, command: 'm', value: '16.4', target: '< 17 ms', at: 5 }),
        proof('measure', { id: 'other', round: 2, command: 'n', value: '3', at: 6 }),
        proof('tried', { id: 'broke', round: 2, chatId: 'b', found: 3, fixed: 3, at: 7 }),
        proof('missing', { id: 'missing', round: 2, ok: false, text: 'Not tried on a real iPhone', at: 8 }),
      ],
      turns: [turn('c'), turn('b', { role: 'breaker', model: 'Sonnet 5.6' })],
    }),
    ({ model }) => model!,
  );
  expect(shown.map(({ proof: { id }, name, before }) => [id, name, before])).toEqual([
    ['green', '16.4 ms, needs under 17 ms', '33 ms'],
    ['other', 'Measured 3', undefined],
    ['tests', '12,558 tests passed', undefined],
    ['broke', 'Sonnet 5.6 tried to break it: 3 faults, all fixed', undefined],
  ]);
});

test('a measure stands as it was printed, and says how to print it when it can be read in two ways', () => {
  const said = (value: string, target: string, ok = true) => proofsShown(goal('g', { proofs: [proof('measure', { command: 'm', ok, value, target })] }), () => '')[0]!.name;
  expect(said('1,600', '< 2000 ms')).toBe('1,600 ms, needs under 2000 ms');
  expect(said('1650', '<= 1700ms')).toBe('1650 ms, needs at most 1700ms');
  expect(said('1200', '>= 1000 req/s')).toBe('1200 req/s, needs at least 1000 req/s');
  expect(said('18', '< 17 ms', false)).toBe('18 ms, needs under 17 ms');
  expect(said('12,000', '< 17 ms', false)).toMatch(/^12,000 ms, needs under 17 ms\. .*with digits only/);
  expect(said('12 s', '< 17 ms', false)).toMatch(/^12 s, needs under 17 ms\. .*unit of the target/);
});

test('what was not checked: in the words of the agent, and what the core itself sees missing', () => {
  const said = (more: Parameters<typeof goal>[1]) => uncheckedOf(goal('g', { state: 'ready', ...more }));
  const words = proof('missing', { ok: false, text: 'Not tried on a real iPhone' });
  expect(said({ proofs: [proof('tests'), proof('tried'), words] })).toEqual(['Not tried on a real iPhone']);
  expect(said({ proofs: [proof('tests')] })).toEqual(['Not tried in the running app', 'No agent has reviewed it']);
  expect(said({ proofs: [proof('missing', { ok: false, text: 'Nothing to run' })] })).toEqual([
    'No tests', 'Nothing to run', 'Not tried in the running app', 'No agent has reviewed it',
  ]);
  expect(said({ state: 'working', missing: ['tests', 'read'] }), 'work in progress is no list of faults').toEqual(['Tests have not run', 'No agent has reviewed it']);
  expect(said({ round: 2, proofs: [words, proof('tests', { round: 2 }), proof('read', { round: 2 }), proof('tried', { round: 2 })] })).toEqual([]);
});
