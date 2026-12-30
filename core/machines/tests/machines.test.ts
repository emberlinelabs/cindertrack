import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentOptions } from '../../../protocol/commands.ts';
import { newId } from '../../../protocol/ids.ts';
import { farId, idThere, machineOf } from '../../../protocol/machines.ts';
import { openOurs, type Ours, type Page } from './ours.ts';
import { openSshHouse, skip, until, type SshHouse } from './ssh-house.ts';

const options: AgentOptions = { model: null, effort: null, permission: 'ask', fast: false };
const message = (text: string) => ({ id: newId(), text, files: [] });

let house: SshHouse;
let ours: Ours;
let machine: string;
let project: string;
let work: string;
const file = (name: string) => path.join(house.folder, name);
const say = (add: string): Step => ({ type: 'words', itemId: 'answer-{n}', who: 'agent', add });

before(async () => {
  if (skip) return;
  // The script of the agents over there: a file, because the environment of that shell is one line.
  house = await openSshHouse();
  const go = (name: string): Step => ({ step: 'go', file: file(name) });
  const many = (from: number) => Array.from({ length: 200 }, (_, index) => say(`word ${from + index} `));
  writeFileSync(file('script.json'), JSON.stringify({
    long: [{ type: 'turn-began', turnId: 'turn-{n}' }, { step: 'person' }, ...many(0), go('cut'), ...many(200), go('killed'), ...many(400), go('back'), ...many(600), { type: 'turn-over', turnId: 'turn-{n}', how: 'done' }],
    ask: [
      { type: 'turn-began', turnId: 'turn-{n}' }, { step: 'person' },
      { type: 'ask', askId: 'ask-{n}', ask: { kind: 'question', questions: [{ id: 'q', text: 'Which one?', options: [{ id: 'a', label: 'A' }], many: false, free: true }] } },
      { step: 'await', command: 'answer' }, say('Thank you'), { type: 'turn-over', turnId: 'turn-{n}', how: 'done' },
    ],
  }));
  writeFileSync(path.join(house.home, '.zprofile'), `${readFileSync(path.join(house.home, '.zprofile'), 'utf8')}export CINDERTRACK_TEST_SCRIPT=${file('script.json')}\n`);
  writeFileSync(path.join(house.home, '.bash_profile'), readFileSync(path.join(house.home, '.zprofile')));
  ours = await openOurs({ CINDERTRACK_SSH_CONFIG: house.config, CINDERTRACK_PACK: house.pack() });
});
after(async () => {
  await ours?.close();
  await house?.close();
});

/** What the machine's own core says, asked without us. */
async function askThere(where: string): Promise<any> {
  const { address, secret } = house.door()!;
  const { code } = await fetch(`${address}/api/codes`, { method: 'POST', headers: { authorization: `Bearer ${secret}` } }).then((answer) => answer.json());
  const { token } = await fetch(`${address}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }).then((answer) => answer.json());
  return fetch(address + where, { headers: { authorization: `Bearer ${token}` } }).then((answer) => answer.json());
}
/** The rows of a chat as they are over there: what a page has to show, in this order. */
async function rowsThere(chatId: string): Promise<unknown[]> {
  const { items } = await askThere(`/api/chats/${idThere(chatId)}/items?limit=200`);
  return items.map(({ lastSeq: _, ...row }: { lastSeq: number }) => row);
}
const runnerThere = (chatId: string): number => {
  const runs = path.join(house.home, '.cindertrack/run');
  for (const name of readdirSync(runs)) {
    if (readFileSync(path.join(runs, name, 'start.json'), 'utf8').includes(idThere(chatId))) return JSON.parse(readFileSync(path.join(runs, name, 'state.json'), 'utf8')).pid;
  }
  return assert.fail('There is no runner of this chat');
};

test('a machine is added: its key is confirmed, our app is put there after a yes, and it is reached', { skip }, async () => {
  const { body } = await ours.ask('/api/machines');
  assert.deepEqual(body.hosts, ['box', 'same-box', 'nowhere']);
  const added = await ours.ask('/api/machines', 'POST', { host: 'box' });
  assert.equal(added.status, 200);
  machine = added.body.machine.id;

  const { fingerprint } = await ours.comesTo(machine, 'unknown-key');
  const key = execFileSync('ssh-keygen', ['-lf', file('host-key.pub')], { encoding: 'utf8' }).split(' ')[1];
  assert.equal(fingerprint, key);
  assert.equal((await ours.wish(machine, { do: 'trust', fingerprint: `${key}x` })).status, 409);
  assert.ok(!existsSync(house.known) && !existsSync(path.join(ours.home, 'machines', `${machine}.known`)), 'nothing is agreed to yet');
  await ours.wish(machine, { do: 'trust', fingerprint });

  const missing = await ours.comesTo(machine, 'no-app');
  assert.equal(missing.offers, '2.0.0-test');
  assert.ok(!existsSync(path.join(house.home, '.cindertrack')), 'nothing was put there without a yes');
  await ours.wish(machine, { do: 'put' });
  const on = await ours.comesTo(machine, 'on');
  assert.equal(on.there?.version, (await ours.ask('/api/house')).body.version);
  assert.ok(!existsSync(house.known), 'the file of the person was not written to');
  assert.equal(statSync(path.join(ours.home, 'machines/list.json')).mode & 0o777, 0o600);
});

test('the same machine is not added twice, nor this computer, and no option comes in as a name', { skip }, async () => {
  for (const host of ['box', 'same-box']) {
    const { status, body } = await ours.ask('/api/machines', 'POST', { host });
    assert.equal(status, 409, host);
    assert.equal(body.error.code, 'twice');
  }
  // Another address of the same machine is told by the machine itself.
  const other = await ours.ask('/api/machines', 'POST', { host: `other@localhost:${house.port}` });
  assert.equal(other.status, 200);
  await until('it is not let in there', async () => ['unknown-key', 'not-let-in'].includes((await ours.machines()).find((one) => one.id === other.body.machine.id)!.state));
  assert.equal((await ours.ask(`/api/machines/${other.body.machine.id}`, 'DELETE')).status, 200);
  for (const host of [`-oProxyCommand=touch ${file('owned')}`, `-oProxyCommand=touch\t${file('owned')}`, `x@-oProxyCommand=touch`, `box -oProxyCommand=touch`]) {
    const { status, body } = await ours.ask('/api/machines', 'POST', { host });
    assert.deepEqual([status, body.error.code], [400, 'no-host'], host);
  }
  assert.ok(!existsSync(file('owned')));
  assert.equal((await ours.machines()).length, 1);
});

test('a folder over there becomes a project among ours, and a folder of ours with its path is never shown for it', { skip }, async () => {
  work = path.join(house.home, 'work');
  mkdirSync(work);
  writeFileSync(path.join(work, 'hello.txt'), 'from over there');
  const folders = await ours.ask(`/api/machines/${machine}/folders`);
  assert.equal(folders.body.path, house.home);
  const { body } = await ours.ask(`/api/machines/${machine}/projects`, 'POST', { kind: 'folder', path: work });
  project = body.project.id;
  assert.match(project, new RegExp(`^${machine}~[a-z0-9]{12}$`));

  // The path is there on this computer too. It is read over there, so what our own core may open does not matter.
  const { body: opened } = await ours.ask(`/api/projects/${project}/files/open?path=hello.txt`);
  assert.equal(opened.text, 'from over there');
  assert.equal((await ours.ask('/api/projects')).body.projects.length, 0, 'our own list of projects does not know it');
  assert.equal((await ours.ask(`/api/projects/${idThere(project)}/files/open?path=hello.txt`)).status, 404);
  const bytes = await ours.ask(`/api/machines/${machine}/projects/${project}/files/bytes?path=hello.txt`);
  assert.match(bytes.headers.get('content-security-policy')!, /sandbox/);
  assert.equal((await ours.ask(`/api/projects/${project}/git/changes`)).body.state, 'no-repository');
});

test('skills, servers and commands of a project over there are read and written there, and ours stay out of it', { skip }, async () => {
  const skill = path.join(work, '.claude/skills/greet/SKILL.md');
  mkdirSync(path.dirname(skill), { recursive: true });
  writeFileSync(skill, '---\nname: greet\ndescription: Says hello\n---\nHello');
  writeFileSync(path.join(work, '.mcp.json'), JSON.stringify({ mcpServers: { lion: { command: 'lion', env: { LION_TOKEN: 'sk-abcdefghijkl' } } } }));
  const asked = async (what: string) => JSON.stringify((await ours.ask(`/api/agent-files/${what}?project=${project}`)).body);
  assert.match(await asked('skills'), /greet/);
  const servers = await asked('servers');
  assert.ok(servers.includes('lion') && !servers.includes('abcdefghijkl'), servers);
  assert.match(await asked('commands'), /\[/);
  assert.match(JSON.stringify((await ours.ask(`/api/settings/servers?project=${project}`)).body), /lion/);
  assert.ok(!JSON.stringify((await ours.ask('/api/agent-files/skills')).body).includes('greet'));

  const file = `${realpathSync(work)}/.claude/skills/greet/SKILL.md`;
  const { body } = await ours.ask(`/api/agent-files/text?${new URLSearchParams({ project, path: file })}`);
  assert.equal((await ours.ask('/api/agent-files/text', 'POST', { project, path: file, version: body.version, text: `${body.text}, you there` })).status, 200);
  assert.match(readFileSync(skill, 'utf8'), /Hello, you there$/);

  const words = '/api/settings/skills/lean';
  const { version } = (await ours.ask(`${words}?project=${project}`)).body;
  assert.equal((await ours.ask(words, 'POST', { project, version, text: 'Over there.' })).body.edited, true);
  assert.equal((await ours.ask(`${words}?project=${project}`)).body.text, 'Over there.');
  assert.equal((await ours.ask(words)).body.edited, false);
});

test('the line is cut in the middle of an answer and our core is killed: not a line missing, not one twice, and the agent never stopped', { skip }, async () => {
  const chatId = farId(machine, newId());
  let page: Page = ours.page(chatId);
  const did = await page.do({ type: 'chat-begin', chatId, projectId: project, adapter: 'scripted', options, message: message('long'), ownFolder: false });
  assert.equal(did.error, undefined);
  await until('the first words', () => page.texts.at(-1)?.endsWith('word 199 '));
  assert.equal(page.chats.get(chatId)?.projectId, project);
  const runner = runnerThere(chatId);

  assert.equal(page.chats.get(chatId)!.state, 'working');
  await house.down();
  await ours.comesTo(machine, 'away');
  await until('nobody says that it works', () => page.chats.get(chatId)!.state === 'resting');
  // The agent goes on without us.
  writeFileSync(file('cut'), '');
  await until('it wrote on', async () => JSON.stringify(await rowsThere(chatId)).includes('word 399 '));
  assert.ok(!page.texts.at(-1)!.includes('word 200 '));
  assert.ok(page.chats.has(chatId), 'a chat stays in the list while its machine is away');
  await house.up();
  await until('it caught up', () => page.texts.at(-1)?.endsWith('word 399 ') && page.chats.get(chatId)!.state === 'working');

  await ours.stop('SIGKILL');
  writeFileSync(file('killed'), '');
  await until('it wrote on', async () => JSON.stringify(await rowsThere(chatId)).includes('word 599 '));
  await ours.start();
  const next = ours.page(chatId, page.cursor);
  next.rows = page.rows;
  page = next;
  await until('it caught up', () => page.texts.at(-1)?.endsWith('word 599 '));
  writeFileSync(file('back'), '');
  await until('the turn is over', () => page.chats.get(chatId)?.state === 'resting' && page.texts.at(-1)?.endsWith('word 799 '));

  const words = page.texts.at(-1)!.trim().split(' ').filter((word) => word !== 'word').map(Number);
  assert.deepEqual(words, Array.from({ length: 800 }, (_, index) => index));
  await until('both have the same rows', async () => { try { assert.deepEqual(page.seen(), await rowsThere(chatId)); return true; } catch { return false; } });
  assert.equal(runnerThere(chatId), runner);
  assert.equal(page.of('rows').filter((frame) => frame.reset).length, 0, 'nothing was read anew');
  page.socket.close();
});

test('a message sent while the machine is away arrives once, and a stop is refused at once', { skip }, async () => {
  const chatId = farId(machine, newId());
  const page = ours.page(chatId);
  await page.do({ type: 'chat-begin', chatId, projectId: project, adapter: 'scripted', options, message: message('first'), ownFolder: false });
  await until('the first answer', () => page.texts.length === 2);
  await house.down();
  await ours.comesTo(machine, 'away');
  assert.equal((await page.do({ type: 'stop', chatId })).error?.code, 'machine-away');
  const late = page.do({ type: 'send', chatId, message: message('late') });
  await house.up();
  assert.equal((await late).error, undefined);
  await until('the late answer', () => page.texts.length === 4);
  assert.deepEqual(page.texts, ['first', 'first', 'late', 'late']);
  page.socket.close();
});

test('two pages look at one chat over there, and a question is answered from here', { skip }, async () => {
  const chatId = farId(machine, newId());
  const [one, two] = [ours.page(chatId), ours.page(chatId)];
  await one.do({ type: 'chat-begin', chatId, projectId: project, adapter: 'scripted', options, message: message('ask'), ownFolder: false });
  await until('the question', () => two.chats.get(chatId)?.state === 'asking' && [...two.rows.values()].some((row) => row.kind === 'ask'));
  const ask = [...two.rows.values()].find((row) => row.kind === 'ask')!;
  const did = await two.do({ type: 'answer', chatId, askId: ask.body.askId, answer: { kind: 'replies', replies: { q: { options: ['a'] } } } });
  assert.equal(did.error, undefined);
  await until('both see the end', () => [one, two].every((page) => page.texts.at(-1) === 'Thank you' && page.chats.get(chatId)?.state === 'resting'));
  assert.deepEqual(one.seen(), two.seen());
  assert.equal(two.of('did').length, 1, 'nobody hears what another page was answered');
  for (const page of [one, two]) page.socket.close();
});

test('the terminal of an agent over there stands beside its chat here', { skip }, async () => {
  const { WebSocket } = await import('ws');
  const chatId = farId(machine, newId());
  const page = ours.page(chatId);
  await page.do({ type: 'chat-begin', chatId, projectId: project, adapter: 'scripted', options, message: message('hello'), ownFolder: false });
  await until('its turn', () => page.chats.get(chatId)?.state === 'resting');
  let listed: { chatId?: string; id: string }[] = [];
  const list = new WebSocket(`${ours.address.replace('http', 'ws')}/live/shells?machine=${machine}`, { headers: { authorization: `Bearer ${ours.token}` } });
  list.on('open', () => list.send(JSON.stringify({ type: 'join', after: null })));
  list.on('message', (data) => { const word = JSON.parse(data.toString()); if (word.type === 'shells') listed = word.shells; });
  await page.do({ type: 'terminal', chatId, on: true });
  await until('it is on the list', () => listed.some((shell) => shell.chatId === chatId));
  assert.ok((await ours.ask(`/api/shells?project=${project}`)).body.some((shell: { chatId?: string }) => shell.chatId === chatId));
  await page.do({ type: 'terminal', chatId, on: false });
  await until('it is gone', () => !listed.some((shell) => shell.chatId === chatId));
  list.close();
});

test('an agent over there is signed in from here, and the address at which the browser ended reaches it', { skip }, async () => {
  const { WebSocket } = await import('ws');
  writeFileSync(path.join(file('node'), 'copilot'), `#!/usr/bin/env node
    const [what, how] = process.argv.slice(2);
    if (what === '--version') console.log('1.0.0');
    if (what === 'login') {
      const server = require('node:http').createServer((asked, answer) => (answer.end('Close this page'), console.log('Welcome, ' + new URL(asked.url, 'http://x').searchParams.get('code') + ' by ' + how)));
      server.listen(0, '127.0.0.1', () => console.log('Open https://auth.example/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A' + server.address().port + '%2Fcallback'));
    }`, { mode: 0o755 });
  const at = `/api/machines/${machine}/agents`;
  await ours.ask(`${at}/look-again`, 'POST', { id: 'copilot' });
  await until('it is found there', async () => (await ours.ask(at)).body.agents.find((agent: { id: string }) => agent.id === 'copilot')?.installed);
  const terminal = await ours.ask(`${at}/copilot/sign-in`, 'POST', {});
  assert.equal(terminal.status, 200, JSON.stringify(terminal.body));
  assert.equal(machineOf(terminal.body.id), machine);
  let printed = '';
  const window = new WebSocket(`${ours.address.replace('http', 'ws')}/live/shells?shell=${terminal.body.id}`, { headers: { authorization: `Bearer ${ours.token}` } });
  window.on('open', () => window.send(JSON.stringify({ type: 'join', after: null })));
  window.on('message', (data, isBinary) => void (isBinary && (printed += data)));

  const { callback } = await until('it waits for the browser', async () => (await ours.machines()).find((one) => one.id === machine && one.callback !== null));
  // Both computers are one in this test, so the port is taken here by the agent itself.
  assert.equal(callback!.isOpen, false);
  assert.equal((await ours.wish(machine, { do: 'came-back', address: 'http://localhost:1/callback?code=abc' })).status, 400);
  const back = await ours.wish(machine, { do: 'came-back', address: `${callback!.address}callback?code=abc` });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  await until('it is in', () => printed.includes('Welcome, abc by --device-code'));
  assert.equal((await ours.ask(`/api/shells/${terminal.body.id}?force=1`, 'DELETE')).status, 200);
  assert.equal((await ours.machines()).find((one) => one.id === machine)!.callback, null);
  window.close();
});

test('a shell over there is a shell here', { skip }, async () => {
  const opened = await ours.ask('/api/shells', 'POST', { projectId: project });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.equal(opened.body.projectId, project);
  const { WebSocket } = await import('ws');
  const line = (query: string) => new WebSocket(`${ours.address.replace('http', 'ws')}/live/shells?${query}`, { headers: { authorization: `Bearer ${ours.token}` } });
  const [list, shell] = [line(`machine=${machine}`), line(`shell=${opened.body.id}`)];
  let listed = '';
  let printed = '';
  list.on('open', () => list.send(JSON.stringify({ type: 'join', after: null })));
  list.on('message', (data) => (listed += data));
  shell.on('open', () => shell.send(JSON.stringify({ type: 'join', after: null })));
  shell.on('message', (data, isBinary) => {
    if (isBinary) printed += data;
    else if (JSON.parse(data.toString()).type === 'joined') shell.send(Buffer.from('echo "$HOME-$((40 + 2))"\r'));
  });
  await until('the shell printed', () => printed.includes(`${house.home}-42`));
  await until('it is on the list', () => listed.includes(opened.body.id));
  assert.equal((await ours.ask(`/api/shells/${opened.body.id}?force=1`, 'DELETE')).status, 200);
  for (const socket of [list, shell]) socket.close();
});

test('only what is on the list is passed on, and never to a third computer', { skip }, async () => {
  for (const where of ['devices', 'reach', 'push', 'house', 'machines', 'self', `machines/${machine}`, 'files/servers']) {
    const { status } = await ours.ask(`/api/machines/${machine}/${where}`);
    assert.ok([403, 404].includes(status), `${where}: ${status}`);
  }
  assert.equal((await ours.ask(`/api/machines/${machine}/codes`, 'POST', {})).status, 403);
  assert.equal((await ours.ask(`/api/projects/${farId(newId(), idThere(project))}`)).status, 404);
  const mixed = await ours.ask(`/api/projects/${project}?chat=${farId(newId(), newId())}`);
  assert.equal(mixed.status, 404);
  // A way out of the address it was given for.
  assert.equal((await ours.ask(`/api/projects/${encodeURIComponent('..')}/files/open?path=x&chat=${farId(machine, 'x')}`)).status, 404);
  const page = ours.page(farId(machine, newId()));
  await until('the page is in', () => page.of('lists').length > 0);
  const did = await page.do({ type: 'chat-begin', chatId: newId(), projectId: project, adapter: 'scripted', options, message: message('x'), ownFolder: false });
  assert.equal(did.error?.code, 'cannot');
  page.socket.close();
});

test('our core starts while the machine is away: its chats are there from before, and it comes back by itself', { skip }, async () => {
  const known = (await askThere('/api/projects')).projects.length;
  await ours.stop();
  await house.down();
  await ours.start();
  const page = ours.page(farId(machine, newId()));
  await until('the lists', () => page.of('lists').length > 0);
  assert.equal(page.of('lists')[0]!.projects.length, known);
  assert.ok(page.chats.size >= 3);
  const { seenAt } = await ours.comesTo(machine, 'away');
  assert.ok(seenAt! <= Date.now() && seenAt! > Date.now() - 10 * 60_000);
  await house.up();
  await ours.comesTo(machine, 'on');
  page.socket.close();
});

test('its CinderTrack is ended over there: it is not started behind its back, only on a press', { skip }, async () => {
  const { address } = house.door()!;
  const pid = Number(execFileSync('sh', ['-c', `lsof -nP -t -iTCP:${new URL(address).port} -sTCP:LISTEN`], { encoding: 'utf8' }));
  process.kill(pid, 'SIGTERM');
  await ours.comesTo(machine, 'stopped');
  assert.equal(house.door(), null);
  await ours.wish(machine, { do: 'again' });
  await ours.comesTo(machine, 'on');
  assert.ok(house.door());
});

test('a changed key stops with the reason; taken off and added again it is asked about anew', { skip }, async () => {
  house.newKey();
  await house.down();
  await house.up();
  const { words, offers } = await ours.comesTo(machine, 'changed-key');
  assert.match(words, /SHA256:/);
  assert.equal(offers, null);
  for (const wish of [{ do: 'again' }, { do: 'trust', fingerprint: /SHA256:\S+/.exec(words)![0].replace(/\.$/, '') }]) await ours.wish(machine, wish);
  await ours.comesTo(machine, 'changed-key');

  const chats = readdirSync(path.join(house.home, '.cindertrack'));
  const page = ours.page(farId(machine, newId()));
  await until('the lists', () => page.of('lists').length > 0);
  const known = page.of('lists')[0]!.projects.map(({ id }) => id);
  assert.equal((await ours.ask(`/api/machines/${machine}`, 'DELETE')).status, 200);
  await until('its projects are gone from the page', () => known.every((id) => page.of('lists').some(({ gone }) => gone.includes(id))));
  assert.deepEqual(readdirSync(path.join(house.home, '.cindertrack')), chats, 'nothing over there is touched');
  assert.deepEqual(readdirSync(path.join(ours.home, 'machines')), ['list.json']);
  page.socket.close();

  const { body } = await ours.ask('/api/machines', 'POST', { host: 'box' });
  const { fingerprint } = await ours.comesTo(body.machine.id, 'unknown-key');
  await ours.wish(body.machine.id, { do: 'trust', fingerprint });
  await ours.comesTo(body.machine.id, 'on');
});
