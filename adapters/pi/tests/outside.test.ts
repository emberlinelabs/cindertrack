import assert from 'node:assert/strict';
import { statSync, utimesSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { all, freshHome, listed, ofType, paged, seen, writeLines } from '../../tests/outside-help.ts';
import { pi } from '../index.ts';

const cwd = '/work/app';
const fileOf = (home: string, id = 's1') => path.join(home, '.pi/agent/sessions/--work-app--', `2026-12-01T08-00-00-000Z_${id}.jsonl`);

/** Writes entries as Pi does: each knows the one before it. */
function writer(id = 's1') {
  let clock = Date.parse('2026-12-01T08:00:00Z');
  let parentId: string | null = null;
  let count = 0;
  const lines: Record<string, any>[] = [{ type: 'session', version: 3, id, timestamp: new Date(clock).toISOString(), cwd }];
  const entry = (type: string, more: object) => {
    const own = `e${++count}`;
    lines.push({ type, id: own, parentId, timestamp: new Date((clock += 1000)).toISOString(), ...more });
    return (parentId = own);
  };
  const message = (role: string, content: object[], more: object = {}) => entry('message', { message: { role, content, ...more } });
  const answers = (content: object[], stopReason: string, more: object = {}) =>
    message('assistant', content, { provider: 'house', model: 'small', stopReason, usage: { input: 3, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 8 }, ...more });
  return {
    lines, entry, message, answers,
    goTo: (to: string) => void (parentId = to),
    person: (text: string, more: object[] = []) => message('user', [{ type: 'text', text }, ...more]),
    says: (text: string, more: object = {}) => answers([{ type: 'text', text }], 'stop', more),
    calls: (...calls: [string, string, object][]) => answers(calls.map(([callId, name, args]) => ({ type: 'toolCall', id: callId, name, arguments: args })), 'toolUse'),
    result: (toolCallId: string, toolName: string, text: string, more: object = {}) => message('toolResult', [{ type: 'text', text }], { toolCallId, toolName, isError: false, ...more }),
  };
}

test('a chat is found by its first line; the last name on its living branch counts, an empty one takes it away', async (t) => {
  const home = freshHome(t);
  assert.deepEqual(await listed(pi, home), []);
  writeLines(fileOf(home, 'silent'), writer('silent').lines);
  const w = writer();
  w.person('Sort the shelf');
  const answer = w.says('Sorted.');
  const file = writeLines(fileOf(home), w.lines);
  assert.deepEqual(await listed(pi, home), [{
    agentSession: 's1', folder: cwd, title: 'Sort the shelf', named: false, file, size: statSync(file).size,
    createdAt: Date.parse('2026-12-01T08:00:00Z'), changedAt: statSync(file).mtimeMs,
  }]);
  const title = async () => {
    writeLines(file, w.lines);
    const [chat] = await listed(pi, home);
    return [chat!.title, chat!.named];
  };
  w.entry('session_info', { name: 'Shelf' });
  assert.deepEqual(await title(), ['Shelf', true]);
  w.goTo(answer);
  w.person('Another way');
  assert.deepEqual(await title(), ['Sort the shelf', false]);
  w.entry('session_info', { name: 'Way' });
  assert.deepEqual(await title(), ['Way', true]);
  w.entry('session_info', { name: '' });
  assert.deepEqual(await title(), ['Sort the shelf', false]);
});

test('entries tell the same as a living chat, and a message within a turn begins no other', async (t) => {
  const home = freshHome(t);
  const w = writer();
  w.entry('model_change', { provider: 'house', modelId: 'small' });
  w.message('system', [{ type: 'text', text: 'rules' }]);
  w.person('Do it');
  w.answers([{ type: 'thinking', thinking: 'Hm' }, { type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'ls' } }, { type: 'toolCall', id: 'c2', name: 'write', arguments: { path: 'new', content: 'one\n' } }], 'toolUse');
  w.result('c1', 'bash', 'a\nb');
  w.result('c2', 'write', 'written');
  w.person('and quickly');
  w.calls(['c3', 'edit', { path: 'a', edits: [{ oldText: 'a', newText: 'b' }] }], ['c4', 'bash', { command: 'false' }]);
  w.result('c3', 'edit', 'edited', { details: { patch: '--- a\n+++ a\n@@ -1 +1 @@\n-a\n+b\n' } });
  w.result('c4', 'bash', 'Command exited with code 1', { isError: true });
  w.says('Did it.');
  w.entry('compaction', { summary: 'So far', firstKeptEntryId: 'e3', tokensBefore: 9 });
  w.person('What is this?\n\n[Image: original 9x9, displayed at 9x9.]', [{ type: 'image', mimeType: 'image/png', data: 'AAAA' }]);
  w.answers([], 'error', { errorMessage: 'overloaded' });
  w.person('Again');
  w.answers([{ type: 'text', text: 'We' }], 'aborted');
  w.person('Go on');
  w.calls(['c5', 'bash', { command: 'sleep 9' }]);
  const file = writeLines(fileOf(home), w.lines);
  utimesSync(file, 1, 1);
  const [chat] = await listed(pi, home);
  const events = await all(pi.readOutside!(chat!));
  assert.deepEqual(seen(events), [
    'person: Do it', 'thought', 'run ok', 'change ok', 'person: and quickly', 'change ok', 'run failed', 'agent: Did it.', 'folded', 'done',
    'person: What is this?\n[image/png]', 'failed', 'person: Again', 'agent: We', 'stopped', 'person: Go on', 'run failed', 'lost',
  ]);
  const changes = ofType(events, 'act').filter((act) => act.state === 'ok').flatMap(({ act }) => (act.kind === 'change' ? act.files : []));
  assert.deepEqual(changes.map(({ path: place, how, diff }) => [place, how, diff]), [['/work/app/new', 'new', '@@ -0,0 +1,1 @@\n+one\n'], ['/work/app/a', 'edit', '@@ -1 +1 @@\n-a\n+b\n']]);
  assert.equal(ofType(events, 'used')[0]!.model, 'house/small');
});

test('only the branch of the last entry is shown, and pages put together are the whole chat', async (t) => {
  const home = freshHome(t);
  const w = writer();
  let kept = '';
  for (let turn = 0; turn < 40; turn++) {
    w.person(`Question ${turn}`);
    for (let step = 0; step < 3; step++) {
      w.calls(['same', 'bash', { command: `echo ${step}` }], ['other', 'read', { path: 'a' }]);
      w.result('same', 'bash', 'x');
      w.result('other', 'read', 'y');
    }
    if (turn === 20) w.goTo(kept);
    kept = w.says(`Answer ${turn}`);
  }
  writeLines(fileOf(home), w.lines);
  const [chat] = await listed(pi, home);
  const whole = await all(pi.readOutside!(chat!));
  assert.deepEqual([seen(whole).includes('person: Question 19'), seen(whole).includes('person: Question 20'), seen(whole).includes('agent: Answer 20')], [true, false, true]);
  const pages = await paged(pi, chat!);
  assert.ok(pages.length > 3);
  assert.deepEqual(pages.flat(), whole);
  assert.deepEqual(await pi.openOutside!([chat!], { HOME: home }), new Map([['s1', 'maybe']]));
});
