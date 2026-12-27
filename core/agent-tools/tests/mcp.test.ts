import assert from 'node:assert/strict';
import { test } from 'node:test';

import { served } from './server.ts';

const modern = '2026-07-28';
const meta = { 'io.modelcontextprotocol/protocolVersion': modern, 'io.modelcontextprotocol/clientCapabilities': {} };
const headersOf = (method: string, name?: string) => ({ 'mcp-protocol-version': modern, 'mcp-method': method, ...(name && { 'mcp-name': name }) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (answer: Response): Promise<any> => answer.json();

test('a client with a handshake begins, looks and calls, in every version there was', async (t) => {
  const { ask, post } = await served(t);
  for (const version of ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']) {
    const { result } = await json(await ask('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'x', version: '1' } }));
    assert.equal(result.protocolVersion, version);
    assert.equal(result.serverInfo.name, 'cindertrack');
    const told = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { 'mcp-protocol-version': version });
    assert.deepEqual([told.status, await told.text()], [202, '']);
    const list = await json(await ask('tools/list', {}, { 'mcp-protocol-version': version }));
    assert.deepEqual(list.result.tools.map(({ name }: { name: string }) => name), ['goal_open', 'goal_prove', 'goal_ask', 'goal_ready', 'helper_start']);
  }
  assert.deepEqual((await json(await ask('ping'))).result, {}, 'the first versions sent no header');
  for (const unknown of ['2024-01-01', modern, 5]) {
    const { result } = await json(await ask('initialize', { protocolVersion: unknown }));
    assert.equal(result.protocolVersion, '2025-11-25', 'the newest that has a handshake');
  }
});

test('a client without a handshake says its version with each request', async (t) => {
  const { ask, goals } = await served(t);
  const found = await json(await ask('server/discover', { _meta: meta }, headersOf('server/discover')));
  assert.ok(found.result.supportedVersions.includes(modern));
  assert.deepEqual([found.result.resultType, found.result.cacheScope, typeof found.result.ttlMs], ['complete', 'private', 'number']);
  const list = await json(await ask('tools/list', { _meta: meta }, headersOf('tools/list')));
  assert.deepEqual([list.result.resultType, list.result.tools.length, list.result.cacheScope], ['complete', 5, 'private']);
  const params = { name: 'goal_open', arguments: { title: 'Faster list', wish: 'x' }, _meta: meta };
  const opened = await json(await ask('tools/call', params, headersOf('tools/call', 'goal_open')));
  assert.deepEqual([opened.result.resultType, opened.result.isError, opened.result.content[0].type], ['complete', false, 'text']);
  assert.equal(goals.lines()[0]!.title, 'Faster list');
});

test('a request that contradicts itself is refused as the protocol says', async (t) => {
  const { ask, goals } = await served(t);
  const params = { name: 'goal_open', arguments: { title: 'x', wish: 'x' }, _meta: meta };
  const refused = async (method: string, its: unknown, headers: Record<string, string>) => {
    const answer = await ask(method, its, headers);
    return [answer.status, (await json(answer)).error.code];
  };
  assert.deepEqual(await refused('tools/call', params, headersOf('tools/call', 'goal_ready')), [400, -32020]);
  assert.deepEqual(await refused('tools/call', params, headersOf('tools/list')), [400, -32020]);
  assert.deepEqual(await refused('tools/call', params, { 'mcp-method': 'tools/call' }), [400, -32020]);
  assert.deepEqual(await refused('tools/list', {}, headersOf('tools/list')), [400, -32602]);
  assert.deepEqual(await refused('tools/list', { _meta: { ...meta, 'io.modelcontextprotocol/clientCapabilities': undefined } }, headersOf('tools/list')), [400, -32602]);
  assert.deepEqual(await refused('resources/list', { _meta: meta }, headersOf('resources/list')), [404, -32601]);
  assert.deepEqual(goals.lines(), []);

  for (const [its, headers] of [[{}, { 'mcp-protocol-version': '2031-01-01' }], [{ _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '2031-01-01' } }, {}]] as const) {
    const answer = await ask('tools/list', its, headers);
    const { error } = await json(answer);
    assert.deepEqual([answer.status, error.code, error.data.requested], [400, -32022, '2031-01-01']);
    assert.ok(error.data.supported.includes(modern));
  }
});

test('what cannot be read or done is an error in the protocol; what a tool refuses is an answer', async (t) => {
  const { ask, post } = await served(t);
  const code = async (answer: Response) => (await json(answer)).error.code;
  const broken = await post('{"jsonrpc":');
  assert.deepEqual([broken.status, await code(broken)], [400, -32700]);
  for (const body of ['5', 'null', '[]', '{}', '{"jsonrpc":"2.0","id":{},"method":"ping"}']) assert.equal(await code(await post(body)), -32600, body);
  assert.equal(await code(await ask('resources/list')), -32601);
  const unknown = await json(await ask('tools/call', { name: 'helper_wait', arguments: {} }));
  assert.equal(unknown.error.code, -32602);
  assert.equal(await code(await ask('tools/call')), -32602);
  const { result } = await json(await ask('tools/call', { name: 'goal_ready' }));
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /no goal/);
  assert.equal((await post({ jsonrpc: '2.0', id: 1, result: {} })).status, 202, 'an answer nobody asked for');
});

test('several messages at once, as one old version sends them', async (t) => {
  const { post } = await served(t);
  const answers = await json(await post([{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/x' }, { jsonrpc: '2.0', id: 'b', method: 'nothing' }]));
  assert.deepEqual(answers.map(({ id }: { id: string }) => id), ['a', 'b']);
  assert.equal((await post([{ jsonrpc: '2.0', method: 'notifications/x' }])).status, 202);
});

test('only the token opens the door', async (t) => {
  const { ask, token, goals } = await served(t);
  const open = { name: 'goal_open', arguments: { title: 'Mine', wish: 'x' } };
  for (const authorization of ['', 'Bearer', 'Bearer x', `Basic ${token}`, `Bearer ${token}x`, `Bearer x${token}`]) {
    const answer = await ask('tools/call', open, { authorization });
    assert.equal(answer.status, 401, authorization);
    assert.match(answer.headers.get('www-authenticate')!, /Bearer/);
  }
  assert.deepEqual(goals.lines(), []);
  assert.equal((await ask('ping', {}, { authorization: `bearer ${token}` })).status, 200);
});

test('web pages and other computers are kept out, and there is only POST', async (t) => {
  const { ask, address, token } = await served(t);
  assert.equal((await ask('ping', {}, { origin: 'http://localhost:3010' })).status, 403);
  assert.equal((await ask('ping', {}, { 'x-from': '192.168.1.9' })).status, 403);
  assert.equal((await ask('ping', {}, { 'x-host': 'mac.tail1234.ts.net' })).status, 403, 'the way a phone comes in ends at the same address');
  assert.equal((await ask('ping', {}, { 'x-host': 'localhost:3010' })).status, 200);
  assert.equal((await ask('ping', {}, { 'x-from': '::ffff:127.0.0.1' })).status, 200);
  for (const method of ['GET', 'DELETE']) {
    const answer = await fetch(address, { method, headers: { authorization: `Bearer ${token}` } });
    assert.deepEqual([answer.status, answer.headers.get('allow')], [405, 'POST']);
  }
});

test('a body of 5 MB is refused in words, with and without a token, and the next call goes through', async (t) => {
  const { ask, goals } = await served(t);
  const params = { name: 'goal_open', arguments: { title: 'x', wish: 'x'.repeat(5 * 1024 * 1024) } };
  const answer = await ask('tools/call', params);
  assert.equal(answer.status, 413);
  assert.match((await json(answer)).error.message, /1 MB/);
  assert.equal((await ask('tools/call', params, { authorization: 'Bearer x' })).status, 401);
  assert.deepEqual(goals.lines(), []);
  assert.equal((await ask('ping')).status, 200);
});

test('a long call answers in a stream that shows it is alive', async (t) => {
  const { ask, answers } = await served(t, { way: { level: 'balanced' }, beat: 1 });
  const waited = Promise.withResolvers<{ ok: boolean; text: string }>();
  answers.wait = waited.promise;
  const answer = await ask('tools/call', { name: 'helper_wait', _meta: { progressToken: 'p' } });
  assert.match(answer.headers.get('content-type')!, /text\/event-stream/);
  let text = '';
  for await (const part of answer.body!.pipeThrough(new TextDecoderStream())) {
    text += part;
    if (text.split('notifications/progress').length > 3) waited.resolve({ ok: true, text: 'fox ended' });
  }
  const messages = text.split('\n\n').filter((one) => one.startsWith('data: ')).map((one) => JSON.parse(one.slice(6)));
  const steps = messages.filter(({ method }) => method === 'notifications/progress').map(({ params }) => params);
  assert.ok(steps.every(({ progressToken }) => progressToken === 'p'));
  assert.ok(steps.every(({ progress }, at) => at === 0 || progress > steps[at - 1].progress), 'it has to grow');
  assert.equal(messages.at(-1).result.content[0].text, 'fox ended');
});

test('who did not ask for progress gets empty lines, and who takes no stream gets the answer at its end', async (t) => {
  const { ask, answers } = await served(t, { way: { level: 'balanced' }, beat: 1 });
  const waited = Promise.withResolvers<{ ok: boolean; text: string }>();
  answers.wait = waited.promise;
  const inOne = ask('tools/call', { name: 'helper_wait' }, { accept: 'application/json' });
  const answer = await ask('tools/call', { name: 'helper_wait' });
  waited.resolve({ ok: true, text: 'fox ended' });
  const text = await answer.text();
  assert.match(text, /^:/);
  assert.doesNotMatch(text, /progress/);
  assert.equal((await json(await inOne)).result.content[0].text, 'fox ended');
});

test('a client that hangs up is known to be gone', async (t) => {
  const { ask, answers, asked } = await served(t, { way: { level: 'balanced' }, beat: 1 });
  const over = Promise.withResolvers<{ ok: boolean; text: string }>();
  answers.wait = over.promise;
  const hangUp = new AbortController();
  const answer = await ask('tools/call', { name: 'helper_wait' }, {}, hangUp.signal);
  const { gone } = asked[0]!;
  assert.equal(gone!.aborted, false);
  hangUp.abort();
  await assert.rejects(answer.text());
  if (!gone!.aborted) await new Promise((resolve) => gone!.addEventListener('abort', resolve));
  over.resolve({ ok: true, text: 'nobody hears it' });
});

test('a picture goes along as a picture', async (t) => {
  const { desk, ask } = await served(t);
  desk.call = async () => ({ ok: true, text: 'Seen.', picture: { mime: 'image/jpeg', data: Buffer.from('jpeg') } });
  const { result } = (await (await ask('tools/call', { name: 'goal_ready' })).json()) as { result: { content: unknown } };
  assert.deepEqual(result.content, [{ type: 'text', text: 'Seen.' }, { type: 'image', data: Buffer.from('jpeg').toString('base64'), mimeType: 'image/jpeg' }]);
});
