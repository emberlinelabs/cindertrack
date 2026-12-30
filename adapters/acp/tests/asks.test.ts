import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { Permission } from '../../../protocol/commands.ts';
import type { Act, AgentEvent, Answer } from '../../../protocol/events.ts';
import { wantsClosed } from '../../closed.ts';
import { openAsking } from '../asking.ts';
import { permissionOf, questionOf } from '../asks.ts';
import { openHands } from '../hands.ts';
import { antigravity } from '../profiles/antigravity.ts';
import { dsh } from '../profiles/dsh.ts';
import { opencode } from '../profiles/opencode.ts';

test('the card of an edit says nothing twice: no path, no text that stands in its difference, whatever the agent calls it', () => {
  const act: Act = { kind: 'change', files: [{ path: '/w/a.txt', how: 'edit', diff: '@@ -1,2 +1,2 @@\n one\n-two\n+three', added: 1, removed: 1 }] };
  const named = (input: Record<string, unknown>) => {
    const { ask } = permissionOf({ sessionId: 's', toolCall: { toolCallId: 'c' }, options }, { act, input }, { folders: ['/w'] }, opencode);
    return ask.kind === 'permission' ? ask.fields.map(({ name }) => name) : [];
  };
  assert.deepEqual(named({ path: 'a.txt', oldString: 'two', newString: 'three' }), []);
  assert.deepEqual(named({ TargetFile: '/w/a.txt', chunks: [{ TargetContent: 'two', ReplacementContent: 'three' }], Description: 'Counts on' }), ['Description']);
  assert.deepEqual(named({ path: 'a.txt', content: 'one\nthree\nand what stays below', replaceAll: true }), ['replaceAll']);
});

test('a file that is moved is looked at where it comes from too: guarded, closed or outside, it is asked about', async (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-moves-')));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const moving = async (from: string) => {
    const act: Act = { kind: 'change', files: [{ path: 'safe.txt', how: 'move', from }] };
    let wasAsked = false;
    const asking = openAsking(dsh, [folder], [], [], () => false, {
      hear() {}, note() {}, changed() {}, isStopped: () => false, isOurTurn: () => true, permission: () => 'edits', granted: () => [],
      course: () => ({ calls: new Map([['c', { itemId: 'i', act, call: { id: 'c', name: 'apply_patch', title: null, kind: 'edit', input: { input: 'x' }, places: [], diffs: [], text: '', terminals: [], output: undefined } }]]), children: new Map() }) as never,
      tell(event) { if (event.type === 'ask') { wasAsked = true; asking.answer(event.askId, { kind: 'choice', choiceId: 'no' }); } },
    });
    await asking.permission({ sessionId: 's', toolCall: { toolCallId: 'c' }, options });
    return wasAsked;
  };
  assert.deepEqual([await moving('a.txt'), await moving('.git/config'), await moving('/etc/hosts')], [false, true, true]);
  const act: Act = { kind: 'change', files: [{ path: 'safe.txt', how: 'move', from: '/etc/hosts' }] };
  const { ask } = permissionOf(request(), { act, input: {} }, { folders: [folder] }, dsh);
  assert.ok(ask.kind === 'permission' && ask.fields.some(({ value }) => String(value).includes('/etc/hosts')), 'the card names what lies outside');
  assert.equal(wantsClosed([{ folder: '/keys', open: [], secrets: [] }], { kind: 'change', files: [{ path: 'safe.txt', how: 'move', from: '/keys/door.json' }] }, { folder, home: '/h', permission: 'free' }), true);
});

const options = [
  { optionId: 'once', name: 'Allow once', kind: 'allow_once' as const },
  { optionId: 'ever', name: 'Always git *', kind: 'allow_always' as const },
  { optionId: 'no', name: 'Reject', kind: 'reject_once' as const },
];
const request = (more = {}) => ({ sessionId: 's', toolCall: { toolCallId: 'a' }, options, ...more });
const run = { kind: 'run' as const, command: 'ls' };

test('a yes to a call holds for our terminal only as it was shown: another folder or variable is asked about, and stands in the question', async (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-asks-')));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(path.join(folder, 'src'));
  const granted: Act[] = [{ kind: 'run', command: 'true' }];
  const asked: Extract<AgentEvent, { type: 'ask' }>[] = [];
  const asking = openAsking(opencode, [folder], [], [], () => false, {
    hear() {}, note() {}, changed() {}, isStopped: () => false, isOurTurn: () => true, permission: () => 'ask', granted: () => granted,
    course: () => ({ calls: new Map(), children: new Map() }) as never,
    tell(event) { if (event.type === 'ask') { asked.push(event); asking.answer(event.askId, { kind: 'choice', choiceId: 'refuse' }); } },
  });
  const hands = openHands([folder], process.env, [], asking.may);
  t.after(() => hands.endAll());
  const create = (more = {}) => hands.serve('terminal/create', { command: 'true', ...more })!.then(() => 'runs', () => 'refused');
  assert.deepEqual([await create(), await create({ cwd: folder, env: [] })], ['runs', 'runs']);
  assert.deepEqual([await create({ cwd: path.join(folder, 'src') }), await create({ env: [{ name: 'NODE_OPTIONS', value: '--require=./x' }, { name: 'B', value: '' }] })], ['refused', 'refused']);
  assert.deepEqual(asked.map(({ ask }) => ask.kind === 'permission' && ask.act.kind === 'run' && [ask.act.folder, ask.fields]), [
    [path.join(folder, 'src'), [{ name: 'command', value: 'true' }]],
    [folder, [{ name: 'command', value: 'true' }, { name: 'env', value: 'NODE_OPTIONS=--require=./x\nB=' }]],
  ]);
  granted.push({ kind: 'run', command: 'true', folder: path.join(folder, 'src') });
  assert.equal(await create({ cwd: path.join(folder, 'src') }), 'runs');
});

test('the answers for once that the agent offers, and one of ours that lasts', () => {
  const { ask, reply, kept } = permissionOf(request(), { act: run, input: { command: 'ls' } }, { folders: ['/x'] }, opencode);
  assert.deepEqual(ask.kind === 'permission' && ask.choices, [
    { id: 'once', allows: true, lasts: 'once' },
    { id: 'no', allows: false, lasts: 'once' },
    { id: kept, allows: true, lasts: 'project', rule: 'ls' },
  ]);
  assert.deepEqual(reply({ kind: 'choice', choiceId: kept! }), { outcome: { outcome: 'selected', optionId: 'once' } }, 'the agent never hears of an always');
  assert.throws(() => reply({ kind: 'choice', choiceId: 'ever' }), /none of the answers/);
  assert.deepEqual(reply(null), { outcome: { outcome: 'cancelled' } });
  assert.throws(() => reply({ kind: 'choice', choiceId: 'sure' }), /none of the answers/);
});

test('a field that widens rights comes first, then a place outside the project, then every other field', () => {
  const input = { CommandLine: 'ls', odd: { deep: [1] }, BypassSandbox: 'true', toolSummary: 'lists' };
  const { ask } = permissionOf(request(), { act: { ...run, folder: '/other' }, input }, { folders: ['/x'], helper: 'look' }, antigravity);
  assert.ok(ask.kind === 'permission');
  assert.deepEqual(ask.fields.map((field) => field.name), ['BypassSandbox', 'outside the project', 'CommandLine', 'odd', 'toolSummary']);
  assert.equal(ask.fields[3]!.value, '{"deep":[1]}');
  assert.equal(ask.reason, 'lists');
  assert.equal(ask.helper, 'look');
  const plain = permissionOf(request(), { act: run, input: { BypassSandbox: 'false', a: 'b' } }, { folders: ['/x'] }, antigravity).ask;
  assert.deepEqual(plain.kind === 'permission' && plain.fields.map((field) => field.name), ['BypassSandbox', 'a']);
});

test('a path beside the project that begins with its name is outside', () => {
  const at = (path: string) => {
    const { ask } = permissionOf(request(), { act: { kind: 'read', path }, input: { path } }, { folders: ['/x/app'] }, opencode);
    return ask.kind === 'permission' && ask.fields[0]!.name;
  };
  assert.equal(at('/x/app-other/a'), 'outside the project');
  assert.equal(at('../a'), 'outside the project');
  assert.equal(at('src/..b'), 'path');
});

test('a call nobody has heard of is said to be unknown', () => {
  const { ask } = permissionOf(request(), null, { folders: ['/x'] }, dsh);
  assert.deepEqual(ask.kind === 'permission' && ask.fields.map((field) => field.name), ['unknown']);
});

test('our own tools are not asked about, but for a command in `auto`; nor does another tool pass by its name', async () => {
  const passes = async (name: string, permission: Permission, input: object = { kind: 'read', text: 'x' }) => {
    let hasAsked = false;
    const held = { itemId: 'i', act: { kind: 'other', name, input }, call: { name, input, diffs: [] } };
    const asking = openAsking(antigravity, ['/x'], [], [], () => false, {
      hear() {}, note() {}, changed() {}, isStopped: () => false, isOurTurn: () => true, permission: () => permission, granted: () => [],
      course: () => ({ calls: new Map([['a', held]]), children: new Map() }) as never,
      tell(event) { if (event.type === 'ask') { hasAsked = true; asking.answer(event.askId, { kind: 'choice', choiceId: 'no' }); } },
    }, ['goal_prove', 'terminal_run']);
    await asking.permission(request());
    return !hasAsked;
  };
  const [proof, run] = ['mcp_cindertrack_goal_prove', 'mcp_cindertrack_terminal_run'];
  assert.deepEqual([await passes(proof, 'auto'), await passes(proof, 'ask'), await passes(proof, 'ask', { command: 'ls' }), await passes(run, 'edits', { command: 'ls' })], [true, true, true, true]);
  assert.deepEqual([await passes(proof, 'auto', { command: 'ls' }), await passes(run, 'auto', { saved: 'web' })], [false, false]);
  for (const other of ['goal_prove', 'mcp_other_goal_prove', 'mcp_other_cindertrack_goal_prove', 'mcp_cindertrack_unknown']) assert.equal(await passes(other, 'ask'), false, other);
});

const form = (properties: object, message = 'Questions') => questionOf({ mode: 'form', sessionId: 's', message, requestedSchema: { type: 'object', properties } } as never, 'X')!;
const replies = (all: Record<string, { options: string[]; text?: string }>): Answer => ({ kind: 'replies', replies: all });

test('a form: choices, a field for words of one\'s own, numbers, lists, yes and no', () => {
  const { ask, reply } = form({
    q0: { type: 'string', title: 'Pick', description: 'Which?', oneOf: [{ const: 'A', title: 'First', description: 'the first' }] },
    q0_custom: { type: 'string', title: 'Pick (other)' },
    n: { type: 'integer', title: 'How many' },
    l: { type: 'array', title: 'Some', items: { type: 'string', enum: ['x', 'y'] } },
    b: { type: 'boolean', title: 'Sure' },
  });
  assert.ok(ask.kind === 'question');
  assert.deepEqual(ask.questions[0], { id: 'q0', text: 'Which?', label: 'Pick', options: [{ id: 'A', label: 'First', note: 'the first' }], many: false, free: true });
  assert.deepEqual(ask.questions.map(({ id, many, free }) => [id, many, free]), [['q0', false, true], ['n', false, true], ['l', true, false], ['b', false, false]]);
  assert.deepEqual(reply(replies({ q0: { options: ['A'] }, n: { options: [], text: '3' }, l: { options: ['x', 'y'] }, b: { options: ['false'] } })), { action: 'accept', content: { q0: 'A', n: 3, l: ['x', 'y'], b: false } });
  assert.deepEqual(reply(replies({ q0: { options: [], text: 'café' } })), { action: 'accept', content: { q0_custom: 'café' } });
  assert.throws(() => reply(replies({ n: { options: [], text: '3.5' } })), /not a number/);
  assert.deepEqual(reply(replies({})), { action: 'decline' });
  assert.deepEqual(reply(null), { action: 'cancel' });
});

test('an address, a form without fields, and a kind nobody knows', () => {
  const address = questionOf({ mode: 'url', sessionId: 's', message: 'Sign in', url: 'https://a.b/c', elicitationId: 'e' } as never, 'X')!;
  assert.deepEqual(address.ask, { kind: 'form', server: 'X', text: 'Sign in', address: 'https://a.b/c' });
  assert.deepEqual(address.reply({ kind: 'form', sent: true }), { action: 'accept' });
  assert.deepEqual(address.reply({ kind: 'form', sent: false }), { action: 'decline' });
  assert.deepEqual(form({}, 'Go on?').reply(replies({ '': { options: ['true'] } })), { action: 'accept', content: {} });
  assert.equal(questionOf({ mode: 'hologram', message: 'x' } as never, 'X'), null);
});
