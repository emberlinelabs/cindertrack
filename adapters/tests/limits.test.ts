import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';

import { antigravityLimits, keyOfGo, readAntigravity, readOpenCodeGo } from '../acp/limits.ts';
import { costOf, limitsIn, planIn } from '../claude/limits.ts';
import { limitsOf } from '../codex/limits.ts';

const at = Date.parse('2027-01-02T03:04:05Z');
const iso = '2027-01-02T03:04:05Z';

test('Claude: windows and models by the ids a turn has, exact where it says so; a key that pays, another shape, or none of it: nothing', () => {
  assert.deepEqual(limitsIn({
    rate_limits_available: true,
    rate_limits: {
      five_hour: { utilization: 12, utilization_precise: 12.4, resets_at: iso }, seven_day: { utilization: 100, utilization_precise: 99.9, resets_at: iso }, seven_day_opus: { utilization: null, resets_at: null }, seven_day_oauth_apps: { utilization: 3, resets_at: null },
      model_scoped: [{ display_name: 'Fable', utilization: 50, resets_at: null }], extra_usage: { utilization: 4 },
    },
  }), [
    { id: 'five_hour', share: 0.124, resetsAt: at, blocked: false }, { id: 'seven_day', share: 1, resetsAt: at, blocked: true }, { id: 'seven_day_fable', share: 0.5, resetsAt: null, blocked: false },
  ]);
  assert.deepEqual([{ subscription_type: 'max' }, { subscription_type: null }, { subscription_type: 'later' }, null].map(planIn), ['Claude Max', undefined, undefined, undefined]);
  for (const other of [undefined, null, 7, {}, { rate_limits: null }, { rate_limits: { five_hour: 'soon' } }]) assert.deepEqual(limitsIn(other), []);
});

test('Claude: what a session has cost is asked without a look through old transcripts, and an SDK that cannot say it is no failure', async () => {
  const asked: unknown[] = [];
  const query = (answer: unknown) => ({ async usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(how: unknown) { asked.push(how); return answer; } }) as never;
  assert.equal(await costOf(query({ session: { total_cost_usd: 1.25 } })), 1.25);
  assert.deepEqual(asked, [{ skipBehaviors: true }]);
  for (const other of [undefined, null, {}, { session: { total_cost_usd: '1' } }]) assert.equal(await costOf(query(other)), null);
  assert.equal(await costOf({} as never), null, 'the call is gone from the SDK');
});

test('Codex: by the names its turns use, one set for each limit it has', async () => {
  const asked: unknown[] = [];
  const answer = (rateLimits: unknown, rateLimitsByLimitId: unknown = null) => limitsOf({ request: async (method: string) => { asked.push(method); return { rateLimits, rateLimitsByLimitId }; } } as never);
  const window = (usedPercent: number, windowDurationMins: number | null) => ({ usedPercent, windowDurationMins, resetsAt: at / 1000 });
  const main = { limitId: 'codex', primary: window(20, 300), secondary: window(100, 10_080) };
  const known = [{ id: '5h', share: 0.2, resetsAt: at, blocked: false }, { id: '7d', share: 1, resetsAt: at, blocked: true }];
  assert.deepEqual((await answer(main)).limits, known);
  assert.deepEqual((await answer({ ...main, planType: 'plus' }, { codex: main, spark: { primary: window(5, 10_080), secondary: null } })), { plan: 'ChatGPT Plus', limits: [...known, { id: 'spark:7d', share: 0.05, resetsAt: at, blocked: false }] });
  assert.deepEqual((await answer({ primary: window(5, null), secondary: null, planType: 'unknown' })), { limits: [], plan: undefined });
  assert.equal(asked[0], 'account/rateLimits/read');
  await assert.rejects(answer(undefined), 'what is no answer is a failure, never a zero');
});

test('Antigravity: what is left, turned round; none left is said by a time alone; the year 1970 is no time', () => {
  const buckets = [
    { id: 'a', window: '5h', remaining_fraction: 0.25, reset_time: iso }, { id: 'weekly', window: '', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
    { id: 'c', window: 'monthly', reset_time: iso }, { id: 'd', window: '5h', reset_time: '1970-01-01T00:00:00Z' }, { id: 'e', window: '5h' }, { id: 'odd', window: 'moon', remaining_fraction: 0, reset_time: null },
  ];
  assert.deepEqual(antigravityLimits(JSON.stringify({ status: 'ok', command: { data: { groups: [{ name: 'Gemini', buckets }] } } })), [
    { id: 'Gemini:5h', share: 0.75, resetsAt: at, blocked: false }, { id: 'Gemini:7d', share: 0, resetsAt: null, blocked: false },
    { id: 'Gemini:30d', share: 1, resetsAt: at, blocked: true }, { id: 'Gemini: odd', share: 1, resetsAt: null, blocked: true },
  ]);
  assert.throws(() => antigravityLimits('{"status":"signed out"}'));
  assert.throws(() => antigravityLimits('Please sign in'));
});

function home(t: TestContext): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-limits-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(path.join(folder, '.local/share/opencode'), { recursive: true });
  return folder;
}

test('Antigravity\'s program is asked without its log and its updates; one that fails is a failure', async (t) => {
  const folder = home(t);
  const program = path.join(folder, 'agy');
  const write = (body: string) => { writeFileSync(program, `#!/bin/sh\n${body}\n`); chmodSync(program, 0o755); };
  const environment = { PATH: `${folder}:/bin:/usr/bin`, HOME: folder };
  assert.deepEqual(await readAntigravity({ PATH: '/nowhere' }), { limits: [] }, 'not here');
  write('echo "{\\"command\\":{\\"data\\":{\\"groups\\":[{\\"name\\":\\"$* $AGY_CLI_DISABLE_AUTO_UPDATE\\",\\"buckets\\":[{\\"id\\":\\"5h\\",\\"remaining_fraction\\":1}]}]}}}"');
  assert.deepEqual((await readAntigravity(environment)).limits.map(({ id }) => id), ['--log-file /dev/null usage --json true:5h']);
  write('echo secret-words >&2; exit 3');
  await assert.rejects(readAntigravity(environment), { message: 'agy ended with 3' });
});

test('OpenCode Go: its own key, from either place it keeps it; the one that is switched off is none', (t) => {
  const folder = home(t);
  const data = path.join(folder, '.local/share/opencode');
  assert.equal(keyOfGo({ HOME: folder }), null);
  writeFileSync(path.join(data, 'auth.json'), JSON.stringify({ openai: { type: 'api', key: 'other' }, 'opencode-go': { type: 'api', key: 'older' } }));
  assert.equal(keyOfGo({ HOME: folder }), 'older');
  const db = new DatabaseSync(path.join(data, 'opencode.db'));
  t.after(() => db.close());
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE session (id TEXT)');
  assert.equal(keyOfGo({ HOME: folder }), 'older', 'a database of before version 2');
  db.exec(`CREATE TABLE credential (integration_id TEXT, active INTEGER, value TEXT); INSERT INTO credential VALUES ('opencode-go', 0, '{"key":"off"}'), ('openai', 1, '{"key":"other"}')`);
  assert.equal(keyOfGo({ HOME: folder }), null);
  db.exec(`INSERT INTO credential VALUES ('opencode-go', 1, '{"type":"key","key":"mine"}')`);
  assert.equal(keyOfGo({ HOME: folder }), 'mine');
  assert.equal(keyOfGo({ HOME: '/nowhere', XDG_DATA_HOME: path.join(folder, '.local/share') }), 'mine');
});

test('OpenCode Go: asked with the key, never sent on to another address, and no failure says it', async (t) => {
  const folder = home(t);
  writeFileSync(path.join(folder, '.local/share/opencode/auth.json'), JSON.stringify({ 'opencode-go': { key: 'the-secret-key' } }));
  const heard: IncomingMessage[] = [];
  let answer = { status: 200, headers: {}, body: JSON.stringify({ usage: { rolling: { percent: 30, resetsAt: iso }, weekly: { percent: 100, resetsAt: at }, monthly: null } }) };
  const server = createServer((request, response) => { heard.push(request); response.writeHead(answer.status, answer.headers).end(answer.body); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/usage`;
  const read = () => readOpenCodeGo({ HOME: folder }, address);
  assert.deepEqual(await read(), { limits: [{ id: '5h', share: 0.3, resetsAt: at, blocked: false }, { id: '7d', share: 1, resetsAt: at, blocked: true }], plan: 'OpenCode Go' });
  assert.deepEqual([heard[0]!.headers.authorization, heard[0]!.headers['user-agent']], ['Bearer the-secret-key', 'CinderTrack']);

  answer = { status: 302, headers: { location: `${address}/other` }, body: '' };
  await assert.rejects(read(), (error: Error) => !error.message.includes('the-secret-key') && /could not be reached/.test(error.message));
  assert.equal(heard.length, 2, 'the redirect was not followed');
  answer = { status: 401, headers: {}, body: 'the-secret-key is wrong' };
  await assert.rejects(read(), { message: 'opencode.ai answered with 401' });
  answer = { status: 200, headers: {}, body: '<html>' };
  await assert.rejects(read(), { message: 'opencode.ai answered with something unknown' });
  assert.deepEqual(await readOpenCodeGo({ HOME: '/nowhere' }, address), { limits: [] }, 'who has no such plan is not asked about');
  assert.equal(heard.length, 4);
});
