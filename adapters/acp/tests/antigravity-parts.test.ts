import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { gateOf } from '../antigravity/gate.ts';
import { calledIn, isCut, personIn, resultOf, startOf } from '../antigravity/steps.ts';
import { transcriptOf, type Line } from '../antigravity/transcript.ts';
import { follow, newCourse } from '../events.ts';
import { antigravity } from '../profiles/antigravity.ts';
import { newFolder } from './help.ts';

const line = (step_index: number, type: string, more: object = {}): Line => ({ step_index, type, source: 'MODEL', status: 'DONE', ...more });
const written = (...lines: Line[]) => lines.map((one) => `${JSON.stringify(one)}\n`).join('');

test('only what is written after the terminal opened is read, each line once and whole', () => {
  const file = path.join(newFolder(), 'transcript.jsonl');
  writeFileSync(file, written(line(0, 'USER_INPUT', { content: 'old' })));
  const transcript = transcriptOf(file);
  appendFileSync(file, `${written(line(1, 'PLANNER_RESPONSE', { content: 'crème' }))}{"step_index":2,"type":"GEN`);
  assert.deepEqual(transcript.read().map(({ content }) => content), ['crème']);
  appendFileSync(file, 'ERIC","content":"x"}\nno json\n');
  assert.deepEqual([transcript.read().map(({ step_index }) => step_index), transcript.read()], [[2], []]);
});

test('a text that is cut in the log comes from the whole one, and without that the cut one is there', () => {
  const folder = newFolder();
  const file = path.join(folder, 'transcript.jsonl');
  const transcript = transcriptOf(file);
  const cut = (step: number) => line(step, 'PLANNER_RESPONSE', { content: 'be<cut>', truncated_fields: ['content'] });
  writeFileSync(path.join(folder, 'transcript_full.jsonl'), written(line(1, 'PLANNER_RESPONSE', { content: 'other' }), line(2, 'PLANNER_RESPONSE', { content: 'beginning and end' })));
  writeFileSync(file, written(cut(2), cut(3)));
  assert.deepEqual(transcript.read().map(({ content }) => content), ['beginning and end', 'be<cut>']);
});

test('the words of the person are what they wrote, without what the program puts around them', () => {
  const wrapped = (words: string) => line(1, 'USER_INPUT', { content: `<USER_REQUEST>\n${words}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: x\n</ADDITIONAL_METADATA>` });
  assert.deepEqual([personIn(wrapped('one\n\ntwo'), false), personIn(wrapped('/plan a song'), true), personIn(wrapped('/plan a song'), false), personIn(line(1, 'USER_INPUT', { content: 'bare' }), false)], ['one\n\ntwo', 'a song', '/plan a song', 'bare']);
});

test('a turn was cut where its last step was stopped or refused', () => {
  assert.deepEqual([undefined, line(1, 'GENERIC', { status: 'CANCELED' }), line(1, 'GENERIC', { status: 'ERROR', error: 'user denied permission to run command:\nls' }), line(1, 'PLANNER_RESPONSE', { status: 'ERROR', error: 'context canceled by user' }), line(1, 'GENERIC', { status: 'ERROR', error: 'exit 1' }), line(1, 'PLANNER_RESPONSE')].map(isCut), [false, true, true, true, false, false]);
});

/** What the chat is told of a call and its result. */
function told(input: Parameters<typeof calledIn>[0], result?: Line) {
  const call = calledIn(input)!;
  let [course, events] = follow(newCourse('r'), { type: 'begin' }, antigravity);
  for (const update of [startOf(call, () => null), ...(result ? [resultOf(call.id, result)] : [])]) {
    const [next, more] = follow(course, { type: 'update', update, at: 1 }, antigravity);
    course = next;
    events = [...events, ...more];
  }
  return events.flatMap((event) => (event.type === 'act' ? [[event.act, event.state, event.output]] : []));
}

test('a command is one act, with its output and how it ended', () => {
  const acts = told({ id: 'c', name: 'run_command', args: { CommandLine: 'ls', toolSummary: 'look' } }, line(2, 'GENERIC', { exit_code: 3, content: 'Created At: 1\nCompleted At: 2\nout' }));
  assert.deepEqual(acts, [[{ kind: 'run', command: 'ls' }, 'running', undefined], [{ kind: 'run', command: 'ls' }, 'ok', { text: 'out', exitCode: 3 }]]);
  assert.deepEqual(told({ id: 'c', name: 'manage_task', args: { Action: 'x' } }, line(2, 'GENERIC', { status: 'INVALID', error: 'no such task' })).at(-1)!.slice(1), ['failed', { text: 'no such task' }]);
});

test('a file that is new is told as new, and of one that is there what goes and what comes', () => {
  const files = (name: string, args: object, before: string | null) => startOf(calledIn({ id: 'c', name, args })!, () => before);
  assert.deepEqual(files('write_file', { Path: '/x/a', Content: 'x' }, null).content, [{ type: 'diff', path: '/x/a', newText: 'x' }]);
  assert.deepEqual(files('write_file', { Path: '/x/a', Content: 'x' }, 'old').content, [{ type: 'diff', path: '/x/a', oldText: 'old', newText: 'x' }]);
  assert.deepEqual(files('edit_file', { Path: '/x/a', Edits: [{ Target: 'b', Replacement: 'c' }, { Target: 'd', Replacement: '' }] }, 'abd').content, [{ type: 'diff', path: '/x/a', oldText: 'b', newText: 'c' }, { type: 'diff', path: '/x/a', oldText: 'd', newText: '' }]);
});

test('our own tools go by the name they have without the terminal, whichever way they are called', () => {
  const names = [{ name: 'mcp_cindertrack_cindertrack_goal_look', args: { id: 'g' } }, { name: 'call_mcp_tool', args: { ServerName: 'cindertrack_cindertrack', ToolName: 'goal_look', Arguments: { id: 'g' } } }, { name: 'call_mcp_tool', args: { ServerName: 'maps', ToolName: 'find', Arguments: '{"id":"g"}' } }];
  assert.deepEqual(names.map((one) => calledIn({ id: 'c', ...one })).map((call) => [call!.name, call!.input]), [['mcp_cindertrack_goal_look', { id: 'g' }], ['mcp_cindertrack_goal_look', { id: 'g' }], ['mcp_maps_find', { id: 'g' }]]);
  assert.deepEqual([calledIn(undefined), calledIn({ name: 'x' })], [null, null]);
});

test('one call at a time may ask, and the next one waits until that is settled', async () => {
  const gate = gateOf();
  const passed: string[] = [];
  const enter = (id: string, gone = new AbortController().signal) => gate.enter(id, gone).then((isIn) => passed.push(`${id} ${isIn}`));
  const gone = new AbortController();
  const all = [enter('a'), enter('b'), enter('c', gone.signal), enter('d')];
  await all[0];
  assert.deepEqual([passed, gate.now], [['a true'], 'a']);
  gate.settle('b');
  gone.abort();
  await all[2];
  gate.settle('a');
  await all[1];
  assert.deepEqual([passed, gate.now], [['a true', 'c false', 'b true'], 'b']);
  gate.clear();
  await all[3];
  assert.deepEqual([passed.at(-1), gate.now], ['d false', null]);
});

test('while the box is at work nobody passes the gate, for its keys would choose in a question', async () => {
  const gate = gateOf();
  let isIn = false;
  await gate.alone(async () => {
    void gate.enter('a', new AbortController().signal).then(() => (isIn = true));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(isIn, false);
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(isIn, true);
});
