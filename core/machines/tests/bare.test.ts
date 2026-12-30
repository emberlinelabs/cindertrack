// A computer with a shell and nothing else, from its name to a chat on it: `openSshHouse` without a Node, and our core in a process that is killed.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import type { AgentOptions } from '../../../protocol/commands.ts';
import { newId } from '../../../protocol/ids.ts';
import { farId } from '../../../protocol/machines.ts';
import { openOurs } from './ours.ts';
import { openSshHouse, skip, until } from './ssh-house.ts';

const options: AgentOptions = { model: null, effort: null, permission: 'ask', fast: false };

test('one yes puts Node and our app on a computer that has neither, also when our core is killed in the middle, and an agent answers there', { skip }, async (t) => {
  const house = await openSshHouse();
  t.after(() => house.close());
  house.findsIn();
  house.trust();
  const build = house.nodeBuild();
  const name = path.basename(build.file);
  const nodes = path.join(house.folder, 'nodes.json');
  writeFileSync(nodes, JSON.stringify({ version: build.version, sums: { [name]: build.sum }, bytes: { [name]: build.bytes } }));
  // Its makers' server says half of it and no more, until it is asked again.
  const bytes = readFileSync(build.file);
  const held: ServerResponse[] = [];
  const makers = createServer((_, response) => {
    response.writeHead(200, { 'content-length': bytes.length });
    if (held.push(response) === 1) response.write(bytes.subarray(0, 200));
    else response.end(bytes);
  }).listen(0, '127.0.0.1');
  await once(makers, 'listening');
  t.after(() => (makers.closeAllConnections(), makers.close()));

  const ours = await openOurs({
    CINDERTRACK_SSH_CONFIG: house.config, CINDERTRACK_PACK: house.pack(), CINDERTRACK_TEST_NODES: nodes, NODEJS_ORG_MIRROR: `http://127.0.0.1:${(makers.address() as AddressInfo).port}`,
  });
  t.after(() => ours.close());
  const { body } = await ours.ask('/api/machines', 'POST', { host: 'box' });
  const { id } = body.machine;
  const { brings, there } = await ours.comesTo(id, 'no-app');
  assert.deepEqual([brings, there?.node], [{ node: '99.0.0', bytes: build.bytes }, null]);
  assert.ok(!existsSync(path.join(house.home, '.cindertrack')), 'nothing was put there without a yes');

  await ours.wish(id, { do: 'put' });
  await until('half of it is here', async () => held.length === 1 && (await ours.machines())[0]!.putting?.step === 'fetch-node');
  await ours.stop('SIGKILL');
  await ours.start();
  await ours.comesTo(id, 'on');
  assert.equal(held.length, 2);
  const ofUs = path.join(house.home, '.cindertrack');
  assert.deepEqual(readdirSync(path.join(ofUs, 'node')).sort(), ['current', 'v99.0.0']);
  assert.deepEqual(readdirSync(path.join(ours.home, 'machines')).sort(), [`${id}.json`, 'list.json'].filter((one) => existsSync(path.join(ours.home, 'machines', one))));

  const work = path.join(house.home, 'work');
  mkdirSync(work);
  const project = await ours.ask(`/api/machines/${id}/projects`, 'POST', { kind: 'folder', path: work });
  const chatId = farId(id, newId());
  const page = ours.page(chatId);
  await page.do({ type: 'chat-begin', chatId, projectId: project.body.project.id, adapter: 'scripted', options, message: { id: newId(), text: 'hello', files: [] }, ownFolder: false });
  await until('the agent there answers', () => page.texts.length === 2);
  page.socket.close();
});
