import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';

import { all, freshHome, listed, ofType, paged, seen, writeLines } from '../../tests/outside-help.ts';
import { codex } from '../index.ts';

const cwd = '/work/app';
const idOf = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const fileOf = (home: string, n = 1) => path.join(home, '.codex/sessions/2026/12/01', `rollout-2026-12-01T08-00-00-${idOf(n)}.jsonl`);

/** Writes lines as Codex does. */
function writer(n = 1, meta: object = {}) {
  let clock = Date.parse('2026-12-01T08:00:00Z');
  let turn = '';
  let count = 0;
  const lines: Record<string, any>[] = [];
  const line = (type: string, payload: object) => void lines.push({ timestamp: new Date((clock += 1000)).toISOString(), type, payload });
  line('session_meta', { id: idOf(n), timestamp: '2026-12-01T08:00:00Z', cwd, originator: 'codex-tui', source: 'cli', base_instructions: { text: 'x'.repeat(100_000) }, ...meta });
  const news = (type: string, more: object = {}) => line('event_msg', { type, ...more });
  const item = (type: string, more: object) => news('item_completed', { thread_id: idOf(n), turn_id: turn, item: { type, id: `i${++count}`, ...more } });
  return {
    lines, line, news, item,
    began: (id: string) => news('task_started', { turn_id: (turn = id) }),
    over: () => news('task_complete', { turn_id: turn }),
    person: (text: string) => item('UserMessage', { content: [{ type: 'text', text }] }),
    says: (text: string) => item('AgentMessage', { content: [{ type: 'Text', text }], phase: 'final_answer' }),
  };
}
function talk(n = 1, meta: object = {}, text = 'Hello') {
  const w = writer(n, meta);
  w.began('t1');
  w.person(text);
  w.says('Hi.');
  w.over();
  return w;
}
const pack = (file: string) => {
  writeFileSync(`${file}.zst`, zstdCompressSync(readFileSync(file)));
  rmSync(file);
};

test('chats are found, packed ones too, by the last name Codex gave or by their first words', async (t) => {
  const home = freshHome(t);
  assert.deepEqual(await listed(codex, home), []);
  assert.deepEqual(readdirSync(home), [], 'nothing was made by looking');
  const file = writeLines(fileOf(home, 1), talk(1, {}, '  Sort the shelf ').lines);
  pack(writeLines(fileOf(home, 2), talk(2).lines));
  writeLines(path.join(home, '.codex/session_index.jsonl'), [{ id: idOf(2), thread_name: 'Old' }, { id: idOf(2), thread_name: 'New' }]);
  const [one, two] = (await listed(codex, home)).sort((a, b) => a.agentSession.localeCompare(b.agentSession));
  assert.deepEqual(one, {
    agentSession: idOf(1), folder: cwd, title: 'Sort the shelf', named: false, file, size: statSync(file).size,
    createdAt: Date.parse('2026-12-01T08:00:00Z'), changedAt: statSync(file).mtimeMs,
  });
  assert.deepEqual([two!.title, two!.named], ['New', true]);
  assert.deepEqual(seen(await all(codex.readOutside!(two!))), ['person: Hello', 'agent: Hi.', 'done']);
});

test('checks, helpers, runs of a program and empty sessions are not listed; of two endings one is', async (t) => {
  const home = freshHome(t);
  writeLines(fileOf(home, 1), talk(1, { source: { subagent: { other: 'guardian' } }, thread_source: 'guardian_review' }).lines);
  writeLines(fileOf(home, 2), talk(2, { source: { subagent: 'review' }, thread_source: 'subagent' }).lines);
  writeLines(fileOf(home, 3), talk(3, { source: 'exec' }).lines);
  writeLines(fileOf(home, 4), writer(4).lines);
  const both = writeLines(fileOf(home, 5), talk(5).lines);
  writeFileSync(`${both}.zst`, zstdCompressSync(readFileSync(both)));
  const put = writeLines(fileOf(home, 6), talk(6).lines);
  mkdirSync(path.join(home, '.codex/archived_sessions'));
  renameSync(put, path.join(home, '.codex/archived_sessions', path.basename(put)));
  assert.deepEqual((await listed(codex, home)).map(({ file }) => file), [both]);
});

test('a new name in the index alone counts as a change', async (t) => {
  const home = freshHome(t);
  for (const n of [1, 2]) {
    const file = writeLines(fileOf(home, n), talk(n).lines);
    utimesSync(file, 1, 1);
  }
  const later = Date.now() + 60_000;
  const index = writeLines(path.join(home, '.codex/session_index.jsonl'), [{ id: idOf(2), thread_name: 'Named' }]);
  assert.deepEqual(await listed(codex, home, later), []);
  utimesSync(index, later / 1000 + 1, later / 1000 + 1);
  assert.deepEqual((await listed(codex, home, later)).map(({ title }) => title), ['Named']);
});

test('items of the file tell the same as those of a living chat', async (t) => {
  const home = freshHome(t);
  const w = writer();
  w.line('turn_context', { model: 'gpt-x' });
  w.began('t1');
  w.line('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'what programs put around it' }] });
  w.person('Do it');
  w.item('Reasoning', { summary_text: ['Hm'], raw_content: [] });
  w.item('CommandExecution', { command: ['/bin/zsh', '-lc', `echo 'a b'`], cwd, status: 'completed', aggregated_output: 'a b\n', exit_code: 0 });
  w.item('CommandExecution', { command: ['/bin/zsh', '-lc', 'false'], cwd, status: 'failed', aggregated_output: '', exit_code: 1 });
  w.item('FileChange', { status: 'completed', changes: { '/work/app/new': { type: 'add', content: 'one\ntwo\n' }, '/work/app/old': { type: 'update', unified_diff: '@@ -1 +1 @@\n-a\n+b\n', move_path: '/work/app/moved' } } });
  w.item('Extension', { kind: 'web.search', query: 'shelves', action: { type: 'search', query: 'shelves' } });
  w.item('Extension', { kind: 'web.search', query: '', action: { type: 'openPage', url: 'https://a.example' } });
  w.item('McpToolCall', { server: 'files', tool: 'look', arguments: { a: 1 }, status: 'completed', result: { content: [{ type: 'text', text: 'seen' }] } });
  w.item('ContextCompaction', {});
  w.news('token_count', { info: { total_token_usage: { total_tokens: 90 }, last_token_usage: { input_tokens: 50, cached_input_tokens: 30, output_tokens: 10, total_tokens: 60 }, model_context_window: 1000 } });
  w.says('Did it.');
  w.over();
  w.began('t2');
  w.person('Stop at once');
  w.news('turn_aborted', { turn_id: 't2', reason: 'interrupted' });
  w.began('t3');
  w.person('Fail');
  w.news('error', { message: 'No more', codex_error_info: 'usage_limit_exceeded' });
  w.over();
  w.began('t4');
  w.person('Cut off');
  w.began('t5');
  w.person('Go on');
  w.says('Yes.');
  w.over();
  writeLines(fileOf(home), w.lines);
  const [chat] = await listed(codex, home);
  const events = await all(codex.readOutside!(chat!));
  assert.deepEqual(seen(events), [
    'person: Do it', 'thought', 'run ok', 'run failed', 'change ok', 'search ok', 'fetch ok', 'other ok', 'folded', 'agent: Did it.', 'done',
    'person: Stop at once', 'stopped', 'person: Fail', 'failed', 'person: Cut off', 'lost', 'person: Go on', 'agent: Yes.', 'done',
  ]);
  const acts = ofType(events, 'act').map(({ act }) => act);
  assert.deepEqual(acts[0], { kind: 'run', command: `echo 'a b'`, folder: cwd });
  assert.deepEqual(acts[2]!.kind === 'change' && acts[2]!.files.map(({ how, path: place, added, removed }) => [how, place, added, removed]), [['new', '/work/app/new', 2, 0], ['move', '/work/app/moved', 1, 1]]);
  assert.deepEqual(ofType(events, 'used'), [{ type: 'used', model: 'gpt-x', input: 20, cacheRead: 30, cacheWritten: 0, output: 10, context: { used: 60, size: 1000 } }]);
  assert.equal(ofType(events, 'turn-over')[2]!.error!.text, 'No more');
});

test('pictures of the person are shown from the bytes in the file; one whose file is gone and that stands nowhere is named', async (t) => {
  const home = freshHome(t);
  const w = writer();
  const data = (bytes: string) => `data:image/png;base64,${bytes}`;
  const sent = (...addresses: string[]) => w.line('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'x' }, ...addresses.map((image_url) => ({ type: 'input_image', image_url }))] });
  w.began('t1');
  sent(data('AAAA'), data('BBBB'));
  w.item('UserMessage', { content: [{ type: 'text', text: 'Look' }, { type: 'image', image_url: data('AAAA') }, { type: 'local_image', path: '/gone/b.png' }] });
  w.over();
  w.began('t2');
  w.item('UserMessage', { content: [{ type: 'text', text: 'And this' }, { type: 'local_image', path: '/gone/c.png' }] });
  w.over();
  w.began('t3');
  sent(data('CCCC'));
  w.news('user_message', { message: 'Long ago', images: [], local_images: ['/gone/d.png'] });
  w.over();
  writeLines(fileOf(home), w.lines);
  const [chat] = await listed(codex, home);
  const words = ofType(await all(codex.readOutside!(chat!)), 'words');
  assert.deepEqual(words.map(({ full, files = [] }) => [full, files.map((file) => file.path)]), [
    ['Look', [data('AAAA'), data('BBBB')]], ['And this\n[image]', []], ['Long ago', [data('CCCC')]],
  ]);
});

test('a chat of ours is found by its id, also a run of a program, one put away in the archive and one without a word', async (t) => {
  const home = freshHome(t);
  const ask = (n: number) => codex.outsideChat!(idOf(n), { HOME: home });
  writeLines(fileOf(home, 1), talk(1, { source: 'exec' }).lines);
  writeLines(path.join(home, '.codex/archived_sessions', path.basename(fileOf(home, 2))), talk(2).lines);
  writeLines(fileOf(home, 3), writer(3).lines);
  assert.deepEqual([(await ask(1))?.title, (await ask(2))?.title, (await ask(3))?.agentSession, await ask(4)], ['Hello', 'Hello', idOf(3), null]);
  assert.deepEqual(await listed(codex, home), []);
});

test('turns that were taken back are not shown, and pages put together are the whole chat', async (t) => {
  const home = freshHome(t);
  const w = writer();
  for (let turn = 0; turn < 40; turn++) {
    w.began(`t${turn}`);
    w.person(`Question ${turn}`);
    for (let step = 0; step < 4; step++) w.item('CommandExecution', { command: ['sh', '-c', 'x'], cwd, status: 'completed', aggregated_output: 'x', exit_code: 0 });
    w.says(`Answer ${turn}`);
    w.over();
    if (turn === 20) w.news('thread_rolled_back', { num_turns: 2 });
  }
  const file = writeLines(fileOf(home), w.lines);
  const [plain] = await listed(codex, home);
  const whole = await all(codex.readOutside!(plain!));
  const asked = seen(whole).filter((line) => line.startsWith('person'));
  assert.deepEqual([asked.length, asked.includes('person: Question 18'), asked.includes('person: Question 19'), asked.includes('person: Question 20')], [38, true, false, false]);
  const pages = await paged(codex, plain!);
  assert.ok(pages.length > 3);
  assert.deepEqual(pages.flat(), whole);
  // Codex has packed it since the list was made.
  pack(file);
  assert.deepEqual((await paged(codex, plain!)).flat(), whole);
});

test('a file that just grew may be open; one that rests is not', async (t) => {
  const home = freshHome(t);
  const files = [1, 2].map((n) => writeLines(fileOf(home, n), talk(n).lines));
  utimesSync(files[1]!, 1, 1);
  const chats = await listed(codex, home);
  assert.deepEqual(await codex.openOutside!(chats, { HOME: home }), new Map([[idOf(1), 'maybe']]));
  appendFileSync(files[1]!, '\n');
  assert.equal((await codex.openOutside!(chats, { HOME: home })).size, 2);
});
