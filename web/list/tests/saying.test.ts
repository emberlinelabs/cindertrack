import { expect, test } from 'vitest';
import type { Ask } from '../../../protocol/events.ts';
import type { ChatLine, HelperLine } from '../../../protocol/wire.ts';
import { chatLine } from '../../live/tests/help.ts';
import { askSaying, helperSaying, sayingOf, type Facts } from '../saying.ts';

const none: Facts = { heat: 'older', goals: { asking: 0, ready: 0, working: 0 }, helpersAsking: 0, helpersWorking: 0 };
const say = (chat: Partial<ChatLine>, facts: Partial<Facts> = {}, ask?: Ask) => {
  const saying = sayingOf(chatLine('a', chat), { ...none, ...facts }, ask);
  return saying && `${saying.before}${saying.code === undefined ? '' : `\`${saying.code}\``}${saying.words ?? ''}${saying.after ?? ''}`;
};
const wants = (act: Extract<Ask, { kind: 'permission' }>['act']): Ask => ({ kind: 'permission', act, fields: [], choices: [] });
const run = wants({ kind: 'run', command: 'git  push\n--force' });

test('what presses most is said, and only that', () => {
  const goals = { asking: 1, ready: 2, working: 1 };
  expect(say({ state: 'asking' }, { goals }, run)).toBe('run `git push --force`?');
  expect(say({ state: 'asking' })).toBe('waits for your answer');
  expect(say({}, { goals })).toBe('1 for you, 2 to review');
  expect(say({ state: 'working' }, { goals })).toBe('1 for you, running');
  expect(say({ state: 'working' }, { goals: { ...goals, question: 'Which picture?' } })).toBe('asks: Which picture?');
  expect(say({}, { goals: { ...goals, asking: 2, question: 'Which picture?' } })).toBe('2 for you: Which picture?');
  expect(sayingOf(chatLine('a'), { ...none, goals }, undefined, null)!.before).toBe('limit reached');
  expect(say({}, { helpersAsking: 1 })).toBe('waits for subagents');
  expect(say({ state: 'working', doing: { kind: 'change', text: '/a/b/metrics.ts' } })).toBe('edits `metrics.ts`');
  expect(say({ state: 'working', doing: { kind: 'other', text: 'mcp__cindertrack__helper_wait' } })).toBe('waiting for subagents');
  const folds = { kind: 'fold', text: '', since: 1 } as const;
  expect(say({ state: 'working', doing: folds })).toBe('compacting context…');
  expect(say({ doing: folds }), 'also between two turns').toBe('compacting context…');
  expect(say({ state: 'asking' }, {}, wants({ kind: 'other', name: 'cindertrack.helper_start', input: {} }))).toBe('wants to use a tool: calling a subagent');
  expect(say({ state: 'working' }, { goals: { ...goals, asking: 0 } }), 'a goal at work hides nothing').toBe('thinking');
  expect(say({ state: 'working', writing: true }, { goals: { ...goals, asking: 0 } })).toBe('answering');
  expect(say({ state: 'working' })).toBe('thinking');
  expect(say({ state: 'working', writing: true })).toBe('answering');
  expect(say({}, { goals: { asking: 0, ready: 2, working: 0 } })).toBe('2 to review');
  expect(say({}, { goals: { asking: 0, ready: 0, working: 1, left: 1 } })).toBe('the agent stopped before it was done');
  expect(say({ unread: true }, { heat: 'unseen' })).toBe('has a new answer');
  expect(say({ unread: true, note: 'waits for Sam to read it' }, { heat: 'unseen' })).toBe('waits for Sam to read it');
  expect(say({ state: 'working', note: 'waits for Sam to read it' })).toBe('thinking');
  expect(say({ state: 'lost' })).toBe('was cut off');
  expect(say({})).toBeNull();
});

test('a turn and mere background work are told apart', () => {
  const item = { id: '1', kind: 'command' as const, title: 'npm run dev', since: 1, canStop: true };
  expect(say({ background: [item] })).toBe('in the background: `npm run dev`');
  expect(say({ background: [item, { ...item, id: '2' }] })).toBe('2 tasks in the background');
  expect(say({ background: [item, { ...item, id: '2', kind: 'helper' }] }, { helpersWorking: 2 })).toBe('waits for subagents');
  const goals = { asking: 0, ready: 1, working: 0 };
  expect(say({}, { goals, helpersWorking: 1 }), 'why it waits for the person comes first').toBe('1 to review');
  expect(say({ background: [item] }, { goals })).toBe('1 to review');
});

test('an agent that has a message and has not begun is about to, whatever stood there before', () => {
  const begins = { isBeginning: true } as const;
  expect(say(begins)).toBe('about to begin');
  expect(say({ ...begins, state: 'lost', note: 'Half of it' })).toBe('about to begin');
  expect(say({ note: 'Half of it' })).toBe('Half of it');
  const background = [{ id: 'b', kind: 'command' as const, title: 'npm run dev', since: 1, canStop: true }];
  for (const more of [{}, { background }]) {
    expect(say({ ...begins, ...more })).toBe('about to begin');
    expect(helperSaying(chatLine('a', { ...begins, ...more, helper: { state: 'ended', how: 'done' } as HelperLine }), undefined)!.before).toBe('about to begin');
  }
});

test('a chat whose helpers are folded says who is at work for it, before what it does itself', () => {
  const crew = { count: 4, asking: 0, working: 0, waiting: 0, wrong: 0, unseen: 0 };
  const works = { state: 'working', doing: { kind: 'run', text: 'npm test' } } as const;
  expect(say(works, { crew: { ...crew, working: 1, only: 'Read the\nsidebar again' } })).toBe('Read the sidebar again');
  expect(say(works, { crew: { ...crew, working: 2 } })).toBe('2 subagents at work');
  expect(say(works, { crew: { ...crew, working: 2, waiting: 1 } })).toBe('2 subagents at work, 1 in line');
  expect(say({}, { crew: { ...crew, waiting: 2 } })).toBe('2 subagents in line');
  expect(say(works, { crew: { ...crew, asking: 1, working: 1 } })).toBe('1 for you');
  expect(say({ state: 'asking' }, { crew: { ...crew, working: 2 } }, run)).toBe('run `git push --force`?');
  expect(say(works, { crew: { ...crew, wrong: 1 } })).toBe('runs `npm test`');
  expect(say({}, { crew: { ...crew, wrong: 1 } })).toBe('1 failed');
  expect(say({}, { crew: { ...crew, unseen: 1 } })).toBe('1 unseen');
  expect(say({}, { crew })).toBeNull();
});

test('a helper says what it does or how it stands', () => {
  const its = { state: 'running', place: null, beganAt: 1, asks: null, endedAt: null, how: null, name: 'h', goalId: null, role: null } as const;
  const says = (helper: Partial<HelperLine>, more: Partial<ChatLine> = {}) => helperSaying(chatLine('h', { parentChatId: 'a', helper: { ...its, ...helper }, ...more }), undefined)?.before;
  expect(says({ state: 'waiting', place: 2 })).toBe('in line, number 2');
  expect(says({})).toBe('about to begin');
  const background = [{ id: '1', kind: 'command' as const, title: 'npm run dev', since: 1, canStop: true }];
  expect(says({}, { background })).toBe('in the background: ');
  expect(says({ state: 'ended', how: 'done' }, { background }), 'it glows, so it says why').toBe('in the background: ');
  expect(says({}, { state: 'working', doing: { kind: 'read', text: 'a.ts' } })).toBe('reads ');
  expect(says({ asks: 'parent' }, { state: 'asking' })).toBe('asking its parent agent');
  expect(says({ asks: 'person' }, { state: 'asking' })).toBe('waits for your answer');
  expect(says({ state: 'ended', how: 'failed' })).toBe('failed');
  expect(says({ state: 'ended', how: 'done' })).toBeUndefined();
});

test('a question, a plan, a form and every act have their words', () => {
  expect(askSaying({ kind: 'plan', text: 'x' }).before).toBe('has a plan for you');
  expect(askSaying({ kind: 'question', questions: [{ id: '1', text: 'Red or blue?', options: [], many: false, free: true }] })).toEqual({ before: 'asks: ', words: 'Red or blue?', asks: true });
  expect(askSaying(wants({ kind: 'other', name: 'Deploy', input: {} }))).toMatchObject({ before: 'use ', code: 'Deploy' });
  expect(askSaying(wants({ kind: 'plan', steps: [] }))).toEqual({ before: 'change its plan?', asks: true });
  expect(askSaying(run, true)).toEqual({ before: 'wants to run a command', asks: true });
});

test('only what asks the person is told as a question, not what waits to be looked at or goes on beside it', () => {
  const asks = (chat: Partial<ChatLine>, facts: Partial<Facts> = {}) => sayingOf(chatLine('a', chat), { ...none, ...facts }, undefined)?.asks;
  const goals = { asking: 0, ready: 1, working: 0 };
  expect(asks({ state: 'asking' })).toBe(true);
  expect(asks({}, { goals: { ...goals, asking: 1 } })).toBe(true);
  expect(asks({}, { goals })).toBeUndefined();
  expect(asks({ state: 'working', doing: { kind: 'run', text: 'npm test' } }, { goals })).toBeUndefined();
});

test('whatever is asked, it is said in one line', () => {
  const asks = (text: string): Ask => ({ kind: 'question', questions: [{ id: '1', text, options: [], many: false, free: true }] });
  const lines = 'May I run this check?\n\n\tnpm test\r\n  -- --all\u2028now';
  const one = 'May I run this check? npm test -- --all now';
  expect(askSaying(asks(lines)).words).toBe(one);
  expect(askSaying({ kind: 'form', server: 's', text: lines }).words).toBe(one);
  expect(say({}, { goals: { asking: 1, ready: 0, working: 0, question: lines } })).toBe(`asks: ${one}`);
  expect(say({}, { goals: { asking: 2, ready: 0, working: 0, question: lines } })).toContain(one);
  expect(askSaying(asks('word\n'.repeat(1000))).words).not.toMatch(/\s\s|[\n\t]/);
});
