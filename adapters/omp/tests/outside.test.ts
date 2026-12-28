import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { all, freshHome, listed, ofType, paged, seen, writeLines } from '../../tests/outside-help.ts';
import { pi } from '../../pi/index.ts';
import { omp } from '../index.ts';

type Row = Record<string, any>;
const recorded: Row[] = readFileSync(path.join(import.meta.dirname, 'recordings/session.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const id = '01a2a16c-2b73-7671-9a02-a4a43c90d46d';
const inFolder = (folder: string, session = id) => path.join(folder, 'sessions/-app', `2026-12-23T05-42-30-515Z_${session}.jsonl`);
const fileOf = (home: string, session = id) => inFolder(path.join(home, '.omp/agent'), session);

/** A chat of these entries, each behind the one before it. */
function chatOf(session: string, entries: Row[], title: string | null = ''): Row[] {
  const at = '2026-12-23T05:42:30.515Z';
  const head = { type: 'session', version: 3, id: session, timestamp: at, cwd: '/work/app' };
  return [...(title === null ? [] : [{ type: 'title', v: 1, title }]), head, ...entries.map((entry, index) => ({ id: `e${index}`, parentId: index > 0 ? `e${index - 1}` : null, timestamp: at, ...entry }))];
}
const says = (role: string, content: unknown, more: Row = {}) => ({ type: 'message', message: { role, content, ...(role === 'assistant' && { provider: 'house', model: 'small', stopReason: 'stop' }), ...more } });
const read = async (home: string, session = 's1') => {
  const chat = await omp.outsideChat!(session, { HOME: home });
  return all(omp.readOutside!(chat!));
};

test('a real chat: the prompt, the read, the edit with its old and new text, the answer and its model', async (t) => {
  const home = freshHome(t);
  writeLines(fileOf(home), recorded);
  const [chat, ...others] = await listed(omp, home);
  assert.deepEqual(others, []);
  assert.deepEqual([chat!.agentSession, chat!.folder, chat!.title, chat!.named], [id, '/scratch/cwd', 'Read e.txt, then use the edit tool to change beta to gamma in e.txt. Then say done.', false]);
  const events = await all(omp.readOutside!(chat!));
  assert.deepEqual(seen(events), [`person: ${chat!.title}`, 'thought', 'read ok', 'change ok', 'agent: Done. Verified `e.txt` now reads alpha/gamma.', 'done']);
  assert.deepEqual(ofType(events, 'act').at(-1)!.act, { kind: 'change', files: [{ path: '/scratch/cwd/e.txt', how: 'edit', diff: '@@ -1,2 +1,2 @@\n alpha\n-beta\n+gamma\n', added: 1, removed: 1 }] });
  assert.equal(ofType(events, 'used')[0]!.model, 'opencode-go/deepseek-v4.1-flash');
  assert.deepEqual((await paged(omp, chat!)).flat(), events);
});

test('the title that OMP gave a chat is its name', async (t) => {
  const home = freshHome(t);
  writeLines(fileOf(home, 's1'), chatOf('s1', [says('user', 'Sort it')], 'Sorting'));
  assert.deepEqual((await listed(omp, home)).map(({ title, named }) => [title, named]), [['Sorting', true]]);
});

test('a skill that the person called is their message, one that OMP took by itself is not, nor what an agent wrote', async (t) => {
  const home = freshHome(t);
  const skill = (details: Row, more: Row = {}) => ({ type: 'custom_message', customType: 'skill-prompt', content: 'the whole skill', details, ...more });
  writeLines(fileOf(home, 's1'), chatOf('s1', [
    skill({ name: 'tidy', path: '/x' }), skill({ name: 'tidy', args: 'the shelf' }, { attribution: 'user' }), says('assistant', [{ type: 'text', text: 'Tidy.' }]),
    skill({ name: 'tidy', prompt: '/skill:tidy again' }, { attribution: 'user' }), says('user', 'A result came', { attribution: 'agent' }), says('user', 'Go on', { synthetic: true }), says('assistant', [{ type: 'text', text: 'Again.' }]),
    skill({ name: 'tidy', args: null, prompt: null }, { attribution: 'user' }), says('assistant', [{ type: 'text', text: 'All.' }]),
  ]));
  assert.equal((await listed(omp, home))[0]!.title, '/skill:tidy the shelf');
  assert.deepEqual(seen(await read(home)), ['person: /skill:tidy the shelf', 'agent: Tidy.', 'done', 'person: /skill:tidy again', 'agent: Again.', 'done', 'person: /skill:tidy', 'agent: All.', 'done']);
});

test('a picture from the terminal is shown; one whose file is gone, was changed or has no such name leaves the message standing', async (t) => {
  const home = freshHome(t);
  const bytes = Buffer.from('\x89PNG a picture');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const blobs = path.join(home, '.omp/agent/blobs');
  mkdirSync(blobs, { recursive: true });
  writeFileSync(path.join(blobs, hash), bytes);
  writeFileSync(path.join(blobs, 'b'.repeat(64)), 'something else');
  writeFileSync(path.join(home, '.omp/agent/secret'), 'x');
  // Whoever opens a pipe to read waits until somebody writes into it.
  execFileSync('mkfifo', [path.join(blobs, 'c'.repeat(64))]);
  mkdirSync(path.join(blobs, 'd'.repeat(64)));
  const picture = (data: string) => ({ type: 'image', mimeType: 'image/png', data });
  const message = (text: string, data: string) => [says('user', [{ type: 'text', text }, picture(data)]), says('assistant', [{ type: 'text', text: 'ok' }])];
  writeLines(fileOf(home, 's1'), chatOf('s1', [
    ...message('There', `blob:sha256:${hash}`), ...message('Gone', `blob:sha256:${'a'.repeat(64)}`), ...message('Changed', `blob:sha256:${'b'.repeat(64)}`), ...message('Odd', 'blob:sha256:../secret'),
    ...message('Pipe', `blob:sha256:${'c'.repeat(64)}`), ...message('Folder', `blob:sha256:${'d'.repeat(64)}`), ...message('Small', bytes.toString('base64')),
  ]));
  const events = await read(home);
  assert.deepEqual(seen(events).filter((line) => line.startsWith('person')), ['person: There\n[image/png]', 'person: Gone', 'person: Changed', 'person: Odd', 'person: Pipe', 'person: Folder', 'person: Small\n[image/png]']);
  assert.equal(ofType(events, 'words')[0]!.files![0]!.path, `data:image/png;base64,${bytes.toString('base64')}`);
});

test('the files of its helpers are no chats, also where all lie in one folder', async (t) => {
  const home = freshHome(t);
  const flat = path.join(home, 'flat');
  const parent = path.join(flat, '2026-12-23T05-42-30-515Z_s1.jsonl');
  writeLines(parent, chatOf('s1', [says('user', 'Go')]));
  writeLines(path.join(parent.replace('.jsonl', ''), 'Worker.jsonl'), chatOf('s2', [says('user', 'Help')]));
  writeLines(path.join(flat, 'Other.jsonl'), chatOf('s3', [says('user', 'Help')]));
  const found = await all(omp.outsideChats!(0, { HOME: home, PI_CODING_AGENT_SESSION_DIR: flat }));
  assert.deepEqual(found.map(({ agentSession }) => agentSession), ['s1']);
});

test('where Pi and OMP share one folder each chat is that of the one who wrote it, and an older OMP is known where they do not', async (t) => {
  const home = freshHome(t);
  const shared = path.join(home, 'shared');
  writeLines(inFolder(shared, 'of-omp'), chatOf('of-omp', [says('user', 'O')]));
  writeLines(inFolder(shared, 'of-pi'), chatOf('of-pi', [says('user', 'P')], null));
  const environment = { HOME: home, PI_CODING_AGENT_DIR: shared };
  const ids = async (adapter: typeof omp) => (await all(adapter.outsideChats!(0, environment))).map(({ agentSession }) => agentSession);
  assert.deepEqual([await ids(omp), await ids(pi)], [['of-omp'], ['of-pi']]);
  writeLines(fileOf(home, 'older'), chatOf('older', [says('user', 'Old')], null));
  assert.deepEqual((await listed(omp, home)).map(({ agentSession }) => agentSession), ['older']);
});

test('where the variable of the folder has a "~" in it, which only Pi takes for the home, the chats of Pi there are not those of OMP', async (t) => {
  const home = freshHome(t);
  writeLines(inFolder(path.join(home, 'shared'), 'of-pi'), chatOf('of-pi', [says('user', 'P')], null));
  for (const environment of [{ PI_CODING_AGENT_DIR: '~/shared' }, { PI_CODING_AGENT_SESSION_DIR: '~/shared/sessions' }]) assert.deepEqual(await all(omp.outsideChats!(0, { HOME: home, ...environment })), []);
});
