import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { AgentEvent, Answer, Ask } from '../../../protocol/events.ts';
import { createAsks, visible } from '../asks.ts';

/** `taken`: behind a fence, with these commands taken out of it; null: no fence. */
function setUp({ isJudged = false, isBare = false, taken = null as string[] | Promise<string[]> | null } = {}) {
  const rowsOfProject: string[] = [];
  const events: AgentEvent[] = [];
  const asks = createAsks({ isFenced: () => taken !== null, takenOut: async () => taken!, tell: (event) => void events.push(event), isJudged: () => isJudged, isBare: () => isBare, folder: '/work', keeps: () => true, onProject: (rows) => void rowsOfProject.push(...rows), helperNamed: (id) => (id === 'h' ? 'Look around' : undefined) });
  const stop = new AbortController();
  const use = (tool: string, input: Record<string, unknown>, more: object = {}) => asks.canUseTool(tool, input, { signal: stop.signal, toolUseID: 't1', requestId: 'r1', ...more });
  const form = (request: object) => asks.onElicitation({ serverName: 'shop', message: 'Who?', ...request }, { signal: stop.signal, requestId: 'r1' });
  const asked = () => events.flatMap((event): Ask[] => (event.type === 'ask' ? [event.ask] : [])).at(-1)!;
  const choices = () => { const ask = asked(); return ask.kind === 'permission' ? ask.choices : []; };
  const answer = (answer: Answer) => asks.answer(events.flatMap((event) => (event.type === 'ask' ? [event.askId] : [])).at(-1)!, answer);
  return { events, asks, stop, use, form, asked, choices, answer, rowsOfProject };
}
const rules = { type: 'addRules' as const, rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow' as const, destination: 'localSettings' as const };
const mode = { type: 'setMode' as const, mode: 'acceptEdits' as const, destination: 'session' as const };

test('a command of several is allowed whole or not at all, and we keep that rule', async () => {
  const { use, choices, answer, events, asks, rowsOfProject } = setUp();
  const whole = { command: 'mkdir -p d3 && echo one >> d3/a.txt', description: 'Makes it' };
  const wide = { suggestions: [{ ...rules, rules: [{ toolName: 'Bash', ruleContent: 'mkdir:*' }, { toolName: 'Bash', ruleContent: 'echo:*' }] }] };
  const first = use('Bash', whole, wide);
  assert.deepEqual(choices().map(({ lasts, rule }) => [lasts, rule]), [['once', undefined], ['project', whole.command], ['once', undefined]]);
  const { id } = choices()[1]!;
  answer({ kind: 'choice', choiceId: id });
  assert.deepEqual([await first, rowsOfProject], [{ behavior: 'allow' }, []], 'Claude hears of no rule');
  assert.deepEqual(await use('Bash', { ...whole, description: 'Other words' }, wide), { behavior: 'allow' });
  const count = events.length;
  void use('Bash', { command: 'echo x > d3/d.txt' }, wide);
  assert.equal(events.length, count + 1, 'its first word is no rule');
  answer({ kind: 'choice', choiceId: 'no' });
  asks.forget(id);
  void use('Bash', whole, wide);
  assert.equal(events.at(-1)!.type, 'ask');
});

test('behind a fence a command asks only where it may stand outside, however it is written', async () => {
  const taken = ['docker:*', 'Bash(gh pr *)'];
  for (const command of ['make $X', 'git commit -m "$(date)"', 'for i in *.ts; do echo $i; done', 'x=$(date); echo {a,b} | wc', '{ echo a; }']) assert.deepEqual(await setUp({ taken }).use('Bash', { command }), { behavior: 'allow' }, command);
  assert.deepEqual(await setUp({ taken: [] }).use('Bash', { command: 'docker run x' }), { behavior: 'allow' });
  for (const command of ['docker run $X', 'do"ck"er run x', "$'\\x64ocker' run x", 'gh pr list', 'd{o,}cker run x', 'x=doc; ${x}ker run x', 'cd a && A=1 $x run', '/usr/bin/dock?r run x']) {
    const { use, asked, answer } = setUp({ taken });
    const waits = use('Bash', { command });
    await new Promise(setImmediate);
    assert.equal(asked().kind, 'permission', command);
    answer({ kind: 'choice', choiceId: 'no' });
    assert.equal((await waits)!.behavior, 'deny');
  }
});

test('behind a fence a command asks where a rule of the person wants to be asked', async () => {
  for (const reason of [{ decisionReasonType: 'rule' }, { decisionReason: 'It runs something', decisionReasonType: 'other', matchedAskRule: { source: 'userSettings', toolName: 'Bash', ruleContent: 'git push:*' } }]) {
    const { use, asked, answer } = setUp({ taken: [] });
    const waits = use('Bash', { command: 'git push' }, reason);
    await Promise.resolve();
    assert.equal(asked()?.kind, 'permission', JSON.stringify(reason));
    answer({ kind: 'choice', choiceId: 'no' });
    assert.equal((await waits)!.behavior, 'deny');
  }
  assert.deepEqual(await setUp({ taken: [] }).use('Bash', { command: 'make $X' }, { decisionReasonType: 'other' }), { behavior: 'allow' });
});

test('behind a fence a command asks when Claude does not say in time what may stand outside', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { use, asked } = setUp({ taken: new Promise<string[]>(() => {}) });
  void use('Bash', { command: 'ls' });
  t.mock.timers.tick(5_000);
  await new Promise(setImmediate);
  assert.equal(asked()?.kind, 'permission');
});

for (const name of ['goal_prove', 'terminal_run']) test(`a command for ${name} is let through to the core, which asks by itself; where a judge looks at it, its doubt reaches the person, for this once`, async () => {
  const prove = [`mcp__cindertrack__${name}`, { command: 'curl x' }] as const;
  const free = setUp();
  assert.deepEqual(await free.use(...prove), { behavior: 'allow' });
  assert.deepEqual(free.events, []);
  const judged = setUp({ isJudged: true });
  void judged.use(...prove, { suggestions: [{ ...rules, rules: [{ toolName: prove[0] }] }] });
  assert.ok(JSON.stringify(judged.asked()).includes('curl x'));
  assert.deepEqual(judged.choices().map(({ id }) => id), ['once', 'no']);
});

test('every field of a request is shown, and who asks', () => {
  const { use, asked, events } = setUp();
  void use('mcp__shop__buy', { what: 'tea', count: 2, to: { city: 'café' } }, { agentID: 'h', blockedPath: '/etc', mcpServer: { name: 'shop', source: 'project' } });
  assert.deepEqual(asked(), {
    kind: 'permission',
    act: { kind: 'other', name: 'mcp__shop__buy', input: { what: 'tea', count: 2, to: { city: 'café' } } },
    fields: [
      { name: 'what', value: 'tea' }, { name: 'count', value: '2' }, { name: 'to', value: '{\n  "city": "café"\n}' },
      { name: 'blockedPath', value: '/etc' }, { name: 'mcpServer', value: 'shop (project)' },
    ],
    choices: [{ id: 'once', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }],
    helper: 'Look around',
  });
  assert.equal(events[0]!.type === 'ask' && events[0]!.itemId, 't1');
});

test('a change is shown as it will stand in the file, and what goes when a file is written over', (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'asks-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = path.join(folder, 'a.txt');
  writeFileSync(file, Array.from({ length: 12 }, (_, at) => `line ${at + 1}`).join('\n'));
  const { use, asked } = setUp();
  const change = () => { const ask = asked(); return ask.kind === 'permission' && ask.act.kind === 'change' ? { ...ask.act.files[0]!, fields: ask.fields } : assert.fail(); };
  void use('Edit', { file_path: file, old_string: 'line 6\nline 7', new_string: 'line 6\n$& seven' }, {});
  assert.deepEqual(change(), {
    path: file, how: 'edit', added: 1, removed: 1, fields: [], diff: ['@@ -4 +4 @@', ' line 4', ' line 5', ' line 6', '-line 7', '+$& seven', ' line 8', ' line 9', ' line 10'].join('\n'),
  });
  void use('Edit', { file_path: file, old_string: 'line 1', new_string: 'row 1', replace_all: true }, {});
  assert.deepEqual([change().added, change().fields.map(({ name }) => name)], [4, ['replace_all']]);
  void use('Write', { file_path: file, content: 'line 1\nall new\n' }, {});
  assert.deepEqual([change().how, change().added, change().removed, change().fields], ['edit', 1, 11, []]);
  void use('Write', { file_path: path.join(folder, 'new.txt'), content: 'one\ntwo\n' }, {});
  assert.deepEqual([change().how, change().diff], ['new', '@@ -1 +1 @@\n+one\n+two']);
  // What stands there no more: Claude will be told so, and here its own words are shown.
  void use('Edit', { file_path: file, old_string: 'gone', new_string: 'x' }, {});
  assert.deepEqual([change().removed, change().added], [1, 1]);
});

test('what stands in the difference is not said a second time, unless the difference was cut', () => {
  const { use, asked } = setUp();
  const fields = () => (asked() as { fields: { name: string }[] }).fields.map(({ name }) => name);
  void use('Edit', { file_path: '/a', old_string: 'one', new_string: 'two', replace_all: true }, {});
  assert.deepEqual(fields(), ['replace_all']);
  void use('Edit', { file_path: '/a', old_string: 'one', new_string: 'two', replace_all: false }, {});
  assert.deepEqual(fields(), [], 'once is what an edit always is');
  void use('Write', { file_path: '/a', content: 'long '.repeat(20_000) }, {});
  assert.deepEqual(fields(), ['file_path', 'content']);
});

test('why it asks is shown, unless it says no more than that it asks', () => {
  const { use, asked } = setUp();
  const fields = () => (asked() as { fields: { name: string }[] }).fields.map(({ name }) => name);
  void use('Bash', { command: 'rm -r build' }, { decisionReason: 'It deletes files' });
  assert.deepEqual(fields(), ['command', 'decisionReason']);
  void use('Bash', { command: 'ls' }, { decisionReason: 'This command requires approval' });
  assert.deepEqual(fields(), ['command']);
});

test('"always" offers the rule as it would be written, hands it back with its place, and never a change of mode', async () => {
  const { use, choices, answer, events } = setUp();
  const result = use('Bash', { command: 'npm test' }, { suggestions: [rules, mode] });
  assert.deepEqual(choices().map(({ id, rule }) => [id, rule]), [['once', undefined], ['chat', 'Bash(npm test:*)'], ['project', 'Bash(npm test:*)'], ['always', 'Bash(npm test:*)'], ['no', undefined]]);
  answer({ kind: 'choice', choiceId: 'always' });
  assert.deepEqual(await result, { behavior: 'allow', updatedPermissions: [{ ...rules, destination: 'userSettings' }] });
  assert.deepEqual(events.at(-1), { type: 'ask-over', askId: 't1/r1', answer: { kind: 'choice', choiceId: 'always' } });
});

test('no "always" where a rule of the person or a missing check asks, and "no" first where a stray key would allow too much', () => {
  const offered = (more: object) => { const { use, choices } = setUp(); void use('Bash', { command: 'x' }, { suggestions: [rules], ...more }); return choices().map((choice) => choice.id); };
  const short = ['once', 'no'];
  assert.deepEqual(offered({ suppressAlwaysAllowRule: true }), short);
  assert.deepEqual(offered({ matchedAskRule: { source: 'userSettings', toolName: 'Bash' } }), short);
  assert.deepEqual(offered({ autoModeUnchecked: true }), short);
  assert.deepEqual(offered({ suggestions: [mode] }), short);
  assert.deepEqual(offered({ defaultToNo: true })[0], 'no');
});

test('a no carries its note to Claude; an answer that is none leaves the question open', async () => {
  const { use, answer, asks } = setUp();
  const result = use('Bash', { command: 'x' });
  assert.throws(() => answer({ kind: 'choice', choiceId: 'maybe' }), { code: 'wrong-answer' });
  answer({ kind: 'choice', choiceId: 'no', note: 'use pnpm' });
  assert.deepEqual(await result, { behavior: 'deny', message: 'The person said no to this call, and wrote: use pnpm' });
  assert.throws(() => asks.answer('t1/r1', { kind: 'choice', choiceId: 'once' }), { code: 'ask-gone' });
});

test('questions: several picks joined, own words beside them, and what was passed over left out', async () => {
  const { use, asked, answer } = setUp();
  const option = (label: string, preview?: string) => ({ label, description: `${label}!`, ...(preview && { preview }) });
  const input = { questions: [
    { question: 'Colours?', header: 'C', multiSelect: true, options: [option('Red'), option('Blue', 'PICTURE')] },
    { question: 'Size?', header: 'S', multiSelect: false, options: [option('Big')] },
    { question: 'Else?', header: 'E', multiSelect: false, options: [option('No')] },
  ] };
  const result = use('AskUserQuestion', input);
  const ask = asked();
  assert.ok(ask.kind === 'question');
  assert.deepEqual(ask.questions[0], { id: '0', text: 'Colours?', label: 'C', many: true, free: true, options: [{ id: '0', label: 'Red', note: 'Red!' }, { id: '1', label: 'Blue', note: 'Blue!\n\nPICTURE' }] });
  answer({ kind: 'replies', replies: { 0: { options: ['0', '1'], text: 'and green' }, 1: { options: [], text: 'tiny' } } });
  assert.deepEqual(await result, { behavior: 'allow', updatedInput: { ...input, answers: { 'Colours?': 'Red, Blue, and green', 'Size?': 'tiny' } } });
});

test('a plan is agreed to, or goes back with a note', async () => {
  const agreed = setUp();
  const yes = agreed.use('ExitPlanMode', { plan: '# Plan' });
  assert.deepEqual(agreed.asked(), { kind: 'plan', text: '# Plan' });
  agreed.answer({ kind: 'plan', agreed: true });
  assert.deepEqual(await yes, { behavior: 'allow' });
  const back = setUp();
  const no = back.use('ExitPlanMode', { plan: '# Plan' });
  back.answer({ kind: 'plan', agreed: false, note: 'shorter' });
  assert.deepEqual(await no, { behavior: 'deny', message: 'The person wants the plan changed: shorter' });
});

test('a stop takes the question away from everybody', async () => {
  const { use, stop, events, asks } = setUp();
  const result = use('Bash', { command: 'x' });
  stop.abort();
  assert.equal((await result)?.behavior, 'deny');
  assert.deepEqual(events.at(-1), { type: 'ask-over', askId: 't1/r1', answer: null });
  assert.throws(() => asks.answer('t1/r1', { kind: 'choice', choiceId: 'once' }), { code: 'ask-gone' });
  await use('Bash', { command: 'y' });
  assert.equal(events.length, 2, 'what comes after the stop is not asked');
});

test('a form of a server: sent with its values, declined, or cancelled when it is left alone', async () => {
  const requestedSchema = { type: 'object', properties: { 'na\u200Bme': { type: 'string' }, age: { type: 'integer' } } };
  const sent = setUp();
  const result = sent.form({ mode: 'form', requestedSchema });
  assert.deepEqual(sent.asked(), { kind: 'form', server: 'shop', text: 'Who?', schema: { type: 'object', properties: { 'na\\u{200B}me': { type: 'string' }, age: { type: 'integer' } } } });
  assert.throws(() => sent.answer({ kind: 'choice', choiceId: 'once' }), { code: 'wrong-answer' });
  sent.answer({ kind: 'form', sent: true, values: { 'na\\u{200B}me': 'Sam', age: 30 } });
  assert.deepEqual(await result, { action: 'accept', content: { 'na\u200Bme': 'Sam', age: 30 } });

  const declined = setUp();
  const no = declined.form({ mode: 'form', requestedSchema });
  declined.answer({ kind: 'form', sent: false });
  assert.deepEqual(await no, { action: 'decline' });

  const left = setUp();
  const nothing = left.form({ mode: 'form', requestedSchema });
  left.stop.abort();
  assert.deepEqual(await nothing, { action: 'cancel' });
});

test('an address of a server is shown whole, and opening it sends nothing', async () => {
  const { form, asked, answer } = setUp();
  const result = form({ mode: 'url', url: 'https://shop.example/pay?id=1' });
  assert.deepEqual(asked(), { kind: 'form', server: 'shop', text: 'Who?', address: 'https://shop.example/pay?id=1' });
  answer({ kind: 'form', sent: true, values: { a: 1 } });
  assert.deepEqual(await result, { action: 'accept' });
});

test('what hides or turns text round is written out; an emoji, a tab and a line stay', () => {
  assert.equal(visible('rm\u200B -rf \u202Etxt.exe'), 'rm\\u{200B} -rf \\u{202E}txt.exe');
  assert.equal(visible('a\rb\r\nc\td\u0000'), 'a\\u{D}b\r\nc\td\\u{0}');
  assert.equal(visible('👩‍👩‍👧 🏴󠁧󠁢󠁳󠁣󠁴󠁿 ☁️ café'), '👩‍👩‍👧 🏴󠁧󠁢󠁳󠁣󠁴󠁿 ☁️ café');
  assert.equal(visible('\u{E0041}'), '\\u{E0041}');
  assert.deepEqual(visible({ 'a\u200B': ['\u2066', 1, null] }), { 'a\\u{200B}': ['\\u{2066}', 1, null] });
});
