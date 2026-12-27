import assert from 'node:assert/strict';
import { closeSync, mkdirSync, openSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';

import type { AgentEvent } from '../../../protocol/events.ts';
import { acpAdapter } from '../index.ts';
import { dsh } from '../profiles/dsh.ts';
import { newFolder } from './help.ts';

const session = '019a0000-0000-7000-8000-000000000001';
const header = (version = 4) => ({ type: 'session', version, id: session, createdAt: 1, cwd: '/w', isSeeded: false, delegationDepth: 0 });
let seq = 0;
const line = (type: string, data: object, more: object = {}) => ({ type, seq: ++seq, time: 1000 * seq, data, ...more });
const added = { surfaceOp: 'append' };
const text = (one: string) => ({ type: 'text', text: one });
const person = (words: string, kind = 'user', surfaceOp: unknown = 'append') => line('user/message', { role: 'user', id: `u${seq}`, source: { kind }, content: [text(words)] }, { surfaceOp });
const says = (...content: object[]) => line('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', id: `m${seq}`, content } }, added);
const call = (callId: string, name: string, input: string) => line('tool/call', { turn: 1, step: 1, callId, name, arguments: input });
const result = (callId: string, words: string, isError = false) => line('tool/result', { message: { role: 'tool', toolCallId: callId, content: [text(words)], isError } }, added);
const over = (reason: object) => line('turn/end', { turn: 1, reason });
const pack = (lines: object[]) => zstdCompressSync(lines.map((one) => `${JSON.stringify(one)}\n`).join(''));

/** Writes the files of the session and reads it as the app does. */
async function read(files: Record<string, Buffer | string>): Promise<{ at: number; event: AgentEvent }[]> {
  const home = newFolder();
  const folder = path.join(home, 'sessions/--w--', session);
  mkdirSync(folder, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) writeFileSync(path.join(folder, name), bytes);
  const before = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    const found = [];
    for await (const { at, event } of acpAdapter(dsh).readOutside!({ agentSession: session, folder: '/w', title: null, named: false, file: '', size: 0, createdAt: 1, changedAt: 9 })) found.push({ at, event });
    return found;
  } finally {
    if (before === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = before;
  }
}
async function all<T>(from: AsyncIterable<T>): Promise<T[]> {
  const list: T[] = [];
  for await (const one of from) list.push(one);
  return list;
}
const short = ({ event }: { event: AgentEvent }): string[] => {
  if (event.type === 'words') return [`${event.who}: ${event.full ?? event.add}`];
  if (event.type === 'thought') return [`thinks: ${event.add}`];
  if (event.type === 'act') return event.state === 'running' ? [] : [`${event.act.kind} ${event.state}: ${event.output?.text}`];
  return event.type === 'turn-over' ? [`over: ${event.how}${event.error ? ` (${event.error.text})` : ''}`] : [];
};

test('a DSH session is read from its log: words, thoughts, acts and ends, and no notes to the model', async () => {
  const course = await read({
    // Written in packs, as DSH does; an older form of the same session lies beside it.
    'session.v3.jsonl.zstd': pack([header(3)]),
    'session.v4.jsonl.zstd': Buffer.concat([
      pack([header(), line('turn/start', { turn: 1 }), person('Count them'), person('You are in /w', 'runtime-context'), line('something/new', {})]),
      pack([says({ type: 'reasoning', text: 'Hm' }, { type: 'tool-call', id: 'c1', name: 'bash', arguments: '{}' }), call('c1', 'bash', '{"command":"ls"}'), result('c1', 'a b'), call('c2', 'read', 'no json'), result('c2', 'gone', true)]),
      pack([says(text('Two')), over({ kind: 'completed' }), person('A shorter past', 'user', { op: 'replace', startSeq: 1, endSeq: 5 }), person('More'), over({ kind: 'error', error: { message: 'no answer' } })]),
      pack([person('Enough'), over({ kind: 'aborted', reason: {} })]),
    ]),
  });
  assert.deepEqual(course.flatMap(short), [
    'person: Count them', 'thinks: Hm', 'run ok: a b', 'other failed: gone', 'agent: Two', 'over: done', 'person: More', 'over: failed (no answer)', 'person: Enough', 'over: stopped',
  ]);
  assert.ok(course.every(({ at }) => at >= 1000 && at % 1000 === 0), 'each has its own time');
});

test('a log that breaks off ends as stopped; an older form and no log are said', async () => {
  const whole = Buffer.concat([pack([header(), person('One')]), pack([says(text('x'.repeat(50)))])]);
  assert.deepEqual((await read({ 'session.v4.jsonl.zstd': whole.subarray(0, whole.length - 6) })).flatMap(short).filter((one) => !one.includes('xx')), ['person: One', 'over: stopped']);
  assert.deepEqual((await read({ 'session.v4.jsonl': `${JSON.stringify(header())}\n${JSON.stringify(person('Two'))}\n{"type"` })).flatMap(short), ['person: Two', 'over: stopped']);
  await assert.rejects(read({ 'session.v2.jsonl.zstd': pack([header(2)]) }), { code: 'cannot' });
  await assert.rejects(read({}), { code: 'gone' });
});

test('the chats of DSH are found by their logs: with the name it gave, or the first words; no helpers and nothing empty', async () => {
  const home = newFolder();
  const id = (n: number) => `session-${n}`;
  const put = (n: number, more: object, lines: object[], name = 'session.v4.jsonl.zstd') => {
    const folder = path.join(home, 'sessions', n === 4 ? '_no-cwd' : '--w--', id(n));
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'session.lock'), '');
    writeFileSync(path.join(folder, name), pack([{ ...header(), id: id(n), ...more }, ...lines]));
    return path.join(folder, name);
  };
  const named = (title: string, kind: string) => line('session/title', { title, source: { kind } });
  put(1, {}, [person('Old')], 'session.v3.jsonl.zstd');
  const file = put(1, { createdAt: 5 }, [person('You are in /w', 'runtime-context'), person('  Count them  '), named('Count', 'fallback'), named('Counting stars', 'provider')]);
  put(2, {}, [person('Hello'), named('Hello', 'fallback')]);
  put(3, { delegationDepth: 1 }, [person('look')]);
  put(4, { cwd: undefined }, [person('nowhere')]);
  put(5, {}, [person('You are in /w', 'runtime-context')]);
  const { outsideChats, outsideFolders, openOutside } = acpAdapter(dsh);
  const environment = { DSH_HOME: home };
  const found = (await all(outsideChats!(0, environment))).sort((a, b) => a.agentSession.localeCompare(b.agentSession));
  assert.deepEqual(found.map(({ agentSession, title, named: isNamed }) => [agentSession, title, isNamed]), [[id(1), 'Counting stars', true], [id(2), 'Hello', false]]);
  assert.deepEqual([found[0]!.file, found[0]!.folder, found[0]!.createdAt, found[0]!.size], [file, '/w', 5, statSync(file).size]);
  assert.deepEqual(await all(outsideChats!(Date.now() + 60_000, environment)), []);
  assert.deepEqual(outsideFolders!(environment), [path.join(home, 'sessions')]);
  assert.equal((await openOutside!(found, environment)).get(id(1)), 'maybe');
  // Whoever writes in it holds its lock.
  const lock = openSync(path.join(path.dirname(file), 'session.lock'), 'r');
  assert.equal((await openOutside!(found, environment)).get(id(1)), 'open');
  closeSync(lock);
});

test('the permission in the log of DSH counts more than ours: another one is refused', async () => {
  const home = newFolder();
  const folder = path.join(home, 'sessions/--w--', session);
  mkdirSync(folder, { recursive: true });
  const put = (...lines: object[]) => writeFileSync(path.join(folder, 'session.v4.jsonl.zstd'), pack([header(), ...lines]));
  const keeps = (permission: 'ask' | 'edits' | 'free' | 'read') => dsh.keepsOther!(session, { model: null, effort: null, fast: false, permission }, { DSH_HOME: home });
  put(person('Hi'));
  assert.deepEqual([await keeps('ask'), await keeps('free')], [null, null], 'one of ours has nothing there');
  put(line('sandbox/mode', { mode: 'danger-full-access' }), line('approval/policy', { policy: 'never' }), line('sandbox/mode', { mode: 'workspace-write' }), line('approval/policy', { policy: 'ask' }));
  assert.deepEqual([await keeps('edits'), await keeps('ask'), await keeps('read')], [null, 'workspace-write, ask', 'workspace-write, ask']);
  put(line('sandbox/mode', { mode: 'danger-full-access' }));
  assert.equal(await keeps('ask'), 'danger-full-access, ask');
});
