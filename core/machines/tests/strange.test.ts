// A machine that is not what it says. ssh is played here; everything behind it is a server that answers as it likes.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { RequestListener } from 'node:http';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import type { WebSocket } from 'ws';
import { idBeside, machineOf } from '../../../protocol/machines.ts';
import type { ClientFrame, ServerFrame } from '../../../protocol/wire.ts';
import type { Device } from '../../live/ports.ts';
import type { Asked, Route } from '../../http.ts';
import { until } from '../../tests/house.ts';
import { isNewer } from '../machine.ts';
import { passOn } from '../pass.ts';
import { farShells } from '../shells.ts';
import { createThrough } from '../through.ts';
import { id, json, lists, self, strangeMachine } from './strange.ts';

const megabyte = 1024 * 1024;

const ask = (part: Partial<Asked> = {}): Asked => ({
  params: {}, query: new URLSearchParams(), body: undefined, sent: Readable.from([]), headers: {}, userAgent: undefined, gone: new AbortController().signal, outlive() {}, address: '', isPage: true, ...part,
});
const route = (where: string, method: Route['method'] = 'GET'): Route => ({ method, path: where, for: 'device', run: () => assert.fail('It was asked here') });

test('an answer that is none, one without end, another protocol, and we ourselves', async (t) => {
  const state = async (answer: RequestListener) => (await strangeMachine(t, { http: { '/api/self': answer } })).machine.line();
  assert.equal((await state((_, response) => void response.end('<h1>Welcome to the router</h1>'))).state, 'failed');
  assert.equal((await state(json(['x']))).state, 'failed');
  assert.equal((await state((_, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    Readable.from((function* () { for (let at = 0; at < 100; at++) yield Buffer.alloc(megabyte, 32); })()).on('error', () => {}).pipe(response);
  })).state, 'failed');
  const other = await state(json({ id: 'theirs', version: '2.0.0', protocol: 9 }));
  assert.deepEqual([other.state, other.there?.version, other.offers], ['other-protocol', '2.0.0', '2.1.0']);
  assert.equal((await state(json({ id: 'theirs', version: '3.0.0', protocol: 9 }))).offers, null, 'nothing older is put there');
  assert.equal((await state((_, response) => void response.writeHead(404, { 'content-type': 'application/json' }).end('{}'))).state, 'other-protocol');
  assert.equal((await state(json({ ...self }))).state, 'twice');
  assert.equal((await state((_, response) => void response.writeHead(401).end('{}'))).state, 'signed-out');
});

test('of the address it names only the port counts, and what is no port is none', async (t) => {
  assert.deepEqual((await strangeMachine(t, { status: '{"running":true,"address":"http://10.1.2.3:4444/x"}' })).forwarded, [4444]);
  for (const address of ['http://127.0.0.1', 'nonsense', '127.0.0.1:0 -R 1:2:3'])
    assert.deepEqual((await strangeMachine(t, { status: JSON.stringify({ running: true, address }) })).forwarded, [], address);
});

test('lists of 100 MB, of nonsense and of things of a third machine', async (t) => {
  const says = (text: string) => ({ line: (socket: WebSocket, said: { type: string }) => void (said.type === 'hello' && socket.send(text)) });
  for (const [text, words] of [[`{"type":"lists","x":"${'x'.repeat(100 * megabyte)}"}`, /more at once/], ['{{{', /does not understand/], ['{"type":"lists","whole":"yes"}', /does not understand/]] as const) {
    const { state, words: said } = (await strangeMachine(t, says(text))).machine.line();
    assert.equal(state, 'failed');
    assert.match(said, words);
  }
  const project = (one: string) => ({ id: one, name: 'x', path: '/', missing: false });
  const { machine } = await strangeMachine(t, says(JSON.stringify(lists({ projects: [project('good'), project('third~machine'), project('../..'), project('')] }))));
  assert.equal(machine.isOn(), true);
  assert.deepEqual(machine.lists.lists().projects.map((one) => one.id), [`${id}~good`]);

  // A page of its agent's own HTML stands at an address of its core, which is none of ours.
  const surface = (kind: string) => ({ id: kind, projectId: 'good', chatId: null, goalId: null, title: 'x', kind, version: 1, madeBy: 'x', pinned: false, savedAs: null, changedAt: 1, closedAt: null });
  const drawn = (await strangeMachine(t, says(JSON.stringify(lists({ surfaces: [surface('drawing'), surface('page')] }))))).machine.lists.lists().surfaces;
  assert.deepEqual(drawn.map((one) => [one.id, one.projectId, one.chatId]), [[`${id}~drawing`, `${id}~good`, null]]);
});

test('what is passed on is never a page, a cookie or a sign-out of ours', async (t) => {
  const page: RequestListener = (_, response) => void response.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'cindertrack-3010=theirs', 'clear-site-data': '"*"', 'content-security-policy': 'none' }).end('<script>alert(1)</script>');
  const { machine } = await strangeMachine(t, {
    http: {
      '/api/projects/p/files/bytes': page,
      '/api/projects/p/files/open': (_, response) => void response.writeHead(302, { location: 'https://evil.example' }).end(),
      '/api/projects/p/files/folder': (_, response) => void response.writeHead(401).end(),
      '/api/goals/g': json({ hello: 'world' }),
      '/api/goals/h': page,
      '/api/projects/p': (_, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        Readable.from((function* () { for (let at = 0; at < 100; at++) yield Buffer.alloc(megabyte, 32); })()).on('error', () => {}).pipe(response).on('error', () => {});
      },
    },
  });
  const pass = passOn((one) => (one === id ? machine : null), async () => null);
  const project = { params: { id: `${id}~p` } };
  const bytes = (await pass(route('/api/projects/:id/files/bytes'), ask(project), null))!;
  assert.deepEqual(Object.keys(bytes.headers!).sort(), ['content-security-policy', 'content-type']);
  assert.match(String(bytes.headers!['content-security-policy']), /^sandbox/);
  (bytes.body as Readable).resume();
  const refused = async (where: string, asked: Partial<Asked>) => pass(route(where), ask(asked), null).then(() => assert.fail('It went through'), (error) => [error.status, error.code]);
  assert.deepEqual(await refused('/api/projects/:id/files/open', project), [502, 'machine-nonsense']);
  assert.deepEqual(await refused('/api/projects/:id/files/folder', project), [502, 'machine-signed-out']);
  assert.deepEqual(await refused('/api/goals/:id', { params: { id: `${id}~g` } }), [502, 'machine-nonsense']);
  assert.deepEqual(await refused('/api/goals/:id', { params: { id: `${id}~h` } }), [502, 'machine-nonsense']);
  assert.deepEqual(await refused('/api/devices/:id', { params: { id: `${id}~d` } }), [403, 'not-from-here']);
  assert.deepEqual(await refused('/api/projects/:id/files/../../../devices', project), [404, 'not-found']);
  const endless = (await pass(route('/api/projects/:id'), ask(project), null))!.body as Readable;
  await assert.rejects(async () => { for await (const piece of endless) void piece; }, /more at once/);
  assert.equal(await pass(route('/api/projects/:id'), ask({ params: { id: 'p' } }), null), null, 'what is ours stays here');
});

test('the text of a file is not touched, whatever it looks like', async (t) => {
  let got = '';
  const { machine } = await strangeMachine(t, { http: { '/api/projects/p/files/save': (request, response) => void request.on('data', (piece) => (got += piece)).on('end', () => json({})(request, response)) } });
  const text = `${id}~p`;
  await passOn(() => machine, async () => null)(route('/api/projects/:id/files/save', 'POST'), ask({ params: { id: `${id}~p` }, body: { path: text, text } }), null);
  assert.deepEqual(JSON.parse(got), { path: text, text });
});

test('a draft put aside over there has its id and its project over there, and is taken up by them', async (t) => {
  const aside = { id: 'a', projectId: 'p', text: 'x', files: [], at: 1 };
  const { machine } = await strangeMachine(t, { http: { '/api/asides': json({ asides: [aside] }), '/api/asides/a/take': json(aside) } });
  const pass = passOn(() => machine, async () => null);
  const far = { ...aside, id: `${id}~a`, projectId: `${id}~p` };
  assert.deepEqual((await pass(route('/api/asides'), ask({ query: new URLSearchParams({ project: `${id}~p` }) }), null))!.body, { asides: [far] });
  assert.deepEqual((await pass(route('/api/asides/:id/take', 'POST'), ask({ params: { id: far.id }, body: {} }), null))!.body, far);
});

test('the workflow of a chat over there is read by its page', async (t) => {
  const { machine } = await strangeMachine(t, { http: { '/api/chats/c/workflow': json({ level: 'saver', workflow: null }) } });
  const pass = passOn(() => machine, async () => null);
  const pieces = await ((await pass(route('/api/chats/:id/workflow'), ask({ params: { id: `${id}~c` } }), null))!.body as Readable).toArray();
  assert.deepEqual(JSON.parse(Buffer.concat(pieces).toString()), { level: 'saver', workflow: null });
});

test('an agent over there is signed in for somebody who sits here, in a terminal of that computer', async (t) => {
  const terminal = { id: 'shellshellsh', projectId: null, name: 'Codex' };
  const got: Record<string, unknown> = {};
  const answer = (value: unknown): RequestListener => (request, response) => {
    let body = '';
    request.on('data', (piece) => (body += piece)).on('end', () => {
      got[`${request.method} ${request.url}`] = body && JSON.parse(body);
      json(value)(request, response);
    });
  };
  const { machine, forwarded } = await strangeMachine(t, {
    http: { '/api/agents/codex/sign-in': answer(terminal), '/api/agents/codex/install': answer(terminal), '/api/shells/shellshellsh': answer({}), '/api/shells': answer(terminal) },
    line(socket, said) {
      if (said.type === 'hello') socket.send(JSON.stringify(lists()));
      if (said.type === 'join') socket.send(Buffer.from('https://auth.example/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A48417%2Fcallback\r\n'));
    },
  });
  const pass = passOn(() => machine, async () => null);
  const far = { ...terminal, id: `${id}~${terminal.id}` };
  assert.deepEqual((await pass(route('/api/agents/:id/sign-in', 'POST'), ask({ params: { id: 'codex' }, body: { account: 'w' } }), id))!.body, far);
  assert.deepEqual((await pass(route('/api/agents/:id/install', 'POST'), ask({ params: { id: 'codex' }, body: { command: 'npm i' } }), id))!.body, far);
  assert.deepEqual(got, { 'POST /api/agents/codex/sign-in': { away: true, account: 'w' }, 'POST /api/agents/codex/install': { command: 'npm i' } });

  // What the agent prints comes by here on its way to the page: where it waits for the browser is opened for it.
  const page = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, send(_: unknown, __?: unknown, done?: () => void) { done?.(); }, pause() {}, resume() {}, close() {} });
  farShells(() => machine)(page as unknown as WebSocket, new URLSearchParams({ shell: far.id }), {} as Device);
  t.after(() => page.emit('close'));
  page.emit('message', Buffer.from('{"type":"join","after":null}'), false);
  await until(() => machine.line().callback !== null);
  assert.deepEqual([machine.line().callback, forwarded.at(-1)], [{ address: 'http://localhost:48417/', isOpen: true }, 48417]);
  await pass(route('/api/shells/:id', 'DELETE'), ask({ params: { id: far.id } }), null);
  assert.equal(machine.line().callback, null, 'the person has left that terminal');

  // Some sign in by a command one has to finish by hand, in a terminal that belongs to no project. One of a project is for other work.
  for (const [projectId, isHeard] of [[`${id}~p`, false], [null, true]] as const) {
    await pass(route('/api/shells', 'POST'), ask({ body: { projectId } }), id);
    assert.equal(machine.signIns.window(terminal.id) !== null, isHeard);
  }
});

test('a machine speaks only of what it was asked', async (t) => {
  let far: WebSocket | null = null;
  const { machine, heard } = await strangeMachine(t, {
    line(socket, said) {
      if (said.type === 'hello') socket.send(JSON.stringify(lists()));
      if (said.type === 'watch') far = socket;
    },
  });
  const got: ServerFrame[] = [];
  const page = { send: (frame: string) => void got.push(JSON.parse(frame)) };
  const through = createThrough((one) => (one === id ? machine : null));
  t.after(() => through.leave(page));
  const say = (frame: ClientFrame) => through.hear(page, frame);
  assert.equal(say({ type: 'watch', chatId: 'ours', after: null }), false);
  assert.equal(say({ type: 'watch', chatId: `${id}~chat`, after: { epoch: 1, seq: 7 } }), true);
  await until(() => far !== null);
  assert.deepEqual(heard.find(({ type }) => type === 'watch'), { type: 'watch', chatId: 'chat', after: { epoch: 1, seq: 7 } });
  say({ type: 'watch-surface', surfaceId: `${id}~board`, on: true });
  say({ type: 'do', id: 'mine', action: { type: 'stop', chatId: `${id}~chat` } });
  await until(() => heard.some(({ type }) => type === 'do'));
  const rows = (chatId: string) => ({ type: 'rows', chatId, cursor: { epoch: 1, seq: 9 }, reset: false, items: [] });
  for (const frame of [{ type: 'did', id: 'of-another-page' }, rows('other'), rows(`${id}~chat`), { type: 'changed', topics: ['settings'] }, { type: 'bye', error: { code: 'signed-out', text: '' } }, rows('chat'), { type: 'surface', surfaceId: 'other', whole: true, version: 1 }, { type: 'surface', surfaceId: 'board', whole: true, version: 1 }, { type: 'did', id: 'mine' }])
    far!.send(JSON.stringify(frame));
  await until(() => got.some(({ type }) => type === 'did'));
  assert.deepEqual(got, [rows(`${id}~chat`), { type: 'surface', surfaceId: `${id}~board`, whole: true, version: 1 }, { type: 'did', id: 'mine' }]);
  // The line breaks: what the page has read is said again, up to where it stands now. A message goes once more, a Stop is given up and that is said.
  say({ type: 'do', id: 'stop', action: { type: 'stop', chatId: `${id}~chat` } });
  say({ type: 'do', id: 'send', action: { type: 'send', chatId: `${id}~chat`, message: { id: 'm', text: 'x', files: [] } } });
  await until(() => heard.filter(({ type }) => type === 'do').length === 3);
  far!.terminate();
  await until(() => heard.filter(({ type }) => type === 'watch').length === 2);
  assert.deepEqual(heard.findLast(({ type }) => type === 'watch').after, { epoch: 1, seq: 9 });
  await until(() => heard.filter(({ type }) => type === 'do').length === 4);
  assert.deepEqual(heard.filter(({ type }) => type === 'do').map((said) => said.id), ['mine', 'stop', 'send', 'send']);
  assert.deepEqual(got.slice(3).map((frame) => frame.type === 'did' && [frame.id, frame.error?.code]), [['stop', 'cut-off']]);
});

test('one that went without a word may be started from here, one that was ended over there may not', async (t) => {
  const running = '{"running":true,"version":"2.0.0","address":"http://127.0.0.1:3010"}';
  const off = '{"running":false,"version":"2.0.0"}';
  let far: WebSocket | null = null;
  let started = 0;
  const plays = {
    status: running,
    start: () => void (started++, (plays.status = running)),
    line: (socket: WebSocket, said: any) => void (said.type === 'hello' && ((far = socket), socket.send(JSON.stringify(lists())))),
  };
  const { machine } = await strangeMachine(t, plays);
  const isNow = (state: string) => until(() => machine.line().state === state).catch(() => assert.fail(`It is ${JSON.stringify(machine.line())}, not ${state}, after ${started}`));
  /** It is gone from there: `bye` when somebody has ended it. */
  const goes = async (bye: boolean) => {
    plays.status = off;
    if (bye) far!.send(JSON.stringify({ type: 'bye', error: { code: 'restarting', text: '' } }), () => far!.close());
    else far!.terminate();
    await isNow(bye ? 'stopped' : 'away');
    await machine.connect();
  };
  // A loss of power: our line in the tunnel ends before the tunnel does.
  await goes(false);
  await isNow('on');
  assert.equal(started, 1);
  await goes(true);
  assert.deepEqual([machine.line().state, started], ['stopped', 1]);
  // Somebody over there has started it again, and later the power goes.
  plays.status = running;
  await machine.connect();
  await isNow('on');
  await goes(false);
  await isNow('on');
  assert.equal(started, 2);
});

test('what was sent and not answered is not said to be undone; what was never sent is', async (t) => {
  let isGone = false;
  const sockets: WebSocket[] = [];
  const { machine } = await strangeMachine(t, {
    http: { '/api/self': (request, response) => (isGone ? void request.socket.destroy() : json({ id: 'theirs', version: '2.0.0', protocol: 1 })(request, response)) },
    line(socket, said) {
      if (said.type === 'hello') return void (sockets.push(socket), socket.send(JSON.stringify(lists())));
      if (said.type !== 'do') return;
      // It is carried out, and everything goes before the answer; the line of the page last.
      isGone = true;
      for (const one of sockets) one.terminate();
    },
  });
  const got: Extract<ServerFrame, { type: 'did' }>[] = [];
  const page = { send: (frame: string) => void got.push(JSON.parse(frame)) };
  const through = createThrough(() => machine);
  t.after(() => through.leave(page));
  for (const last of ['sent', 'never sent']) {
    through.hear(page, { type: 'do', id: last, action: { type: 'goal-land', goalId: `${id}~goal`, seen: '' } });
    await until(() => got.some((one) => one.id === last));
  }
  assert.deepEqual(got.map(({ error }) => error), [
    { code: 'cut-off', text: 'The connection to odd broke before it answered. Look whether it was done, and do it again if not.' },
    { code: 'machine-away', text: 'odd is out of reach. Nothing was done.' },
  ]);
});

test('several goals land together over there, but not of two computers with one press', async (t) => {
  const { machine, heard } = await strangeMachine(t, { line: (socket, said) => void (said.type === 'hello' && socket.send(JSON.stringify(lists()))) });
  const got: Extract<ServerFrame, { type: 'did' }>[] = [];
  const page = { send: (frame: string) => void got.push(JSON.parse(frame)) };
  const through = createThrough((one) => (one === id ? machine : null));
  t.after(() => through.leave(page));
  const press = (name: string, ...goalIds: string[]) => through.hear(page, { type: 'do', id: name, action: { type: 'goals-land', goals: goalIds.map((goalId) => ({ goalId, seen: goalId })) } });
  assert.equal(press('here', 'a', 'b'), false);
  assert.equal(press('both', 'a', `${id}~b`), true);
  assert.deepEqual(got.map(({ error }) => error?.code), ['cannot']);
  assert.equal(press('there', `${id}~a`, `${id}~b`), true);
  await until(() => heard.some(({ type }) => type === 'do'));
  assert.deepEqual(heard.find(({ type }) => type === 'do').action.goals, [{ goalId: 'a', seen: `${id}~a` }, { goalId: 'b', seen: `${id}~b` }]);
});

test('a goal over there is reopened by the id it has there', async (t) => {
  const { machine, heard } = await strangeMachine(t, { line: (socket, said) => void (said.type === 'hello' && socket.send(JSON.stringify(lists()))) });
  const page = { send() {} };
  const through = createThrough((one) => (one === id ? machine : null));
  t.after(() => through.leave(page));
  const message = { id: 'm', text: 'And the button', files: [] };
  assert.equal(through.hear(page, { type: 'do', id: 'again', action: { type: 'send', chatId: `${id}~c`, message, again: { goalId: `${id}~a`, round: 1 } } }), true);
  await until(() => heard.some(({ type }) => type === 'do'));
  assert.deepEqual(heard.find(({ type }) => type === 'do').action, { type: 'send', chatId: 'c', message, again: { goalId: 'a', round: 1 } });
});

test('ids and versions', () => {
  assert.equal(machineOf('abcdefghijkl'), null);
  assert.equal(machineOf(`${id}~a~b`), null);
  assert.equal(idBeside(`${id}~p`, 'new'), `${id}~new`);
  assert.equal(idBeside('p', 'new'), 'new');
  for (const [one, other] of [['2.0.1', '2.0.0'], ['2.10.0', '2.9.9'], ['2.0.0', '2.0.0-dev'], ['2.0.0-dev.10', '2.0.0-dev.9']] as const) {
    assert.equal(isNewer(one, other), true);
    assert.equal(isNewer(other, one), false);
  }
  assert.equal(isNewer('2.0.0', '2.0.0'), false);
});
