import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { WebSocket } from 'ws';

import { moreTools } from '../../agent-tools/more.ts';
import { deskOf, listed, type Ports as DeskPorts } from '../../agent-tools/tools.ts';
import type { Browser } from '../../browser/browser.ts';
import type { Refusal } from '../../refusal.ts';
import { settingsOn } from '../../settings.ts';
import { openHouse, until } from '../../tests/house.ts';
import { simulatorLine } from '../line.ts';
import { simulatorRoutes } from '../routes.ts';
import type { Run } from '../simctl.ts';
import { createSimulator, sizeOf, type Ports } from '../simulator.ts';
import { simulatorTools } from '../tools.ts';

/** The head of a JPEG of 1206 × 2622 dots, with something behind it that tells pictures apart. */
const jpeg = (name: string) => Buffer.concat([Buffer.from('ffd8ffe000044a46ffc400040000ffc0001108 0a3e 04b6 03'.replaceAll(' ', ''), 'hex'), Buffer.from(name)]);

/** A made-up `simctl` with three phones, a watch and one old phone; it writes down what it was told to do. */
function phones(t: TestContext, options: Partial<Ports> = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), 'phones-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const app = path.join(folder, 'My App.app');
  mkdirSync(app);
  const states: Record<string, string> = { 'ID-17': 'Shutdown', 'ID-18': 'Shutdown', 'ID-OLD': 'Shutdown', 'ID-WATCH': 'Booted' };
  const done: string[] = [];
  const screen = { shows: 'home' };
  const device = (udid: string, name: string) => ({ udid, name, state: states[udid]!, isAvailable: true, deviceTypeIdentifier: 'a-phone' });
  const run: Run = async (program, words) => {
    if (program === 'plutil') return Buffer.from(words[1]!.startsWith('capabilities') ? '3.000000\n' : 'com.example.mine\n');
    const [what, ...rest] = words.slice(1);
    if (words[0] === '--find') return Buffer.from('/x/simctl\n');
    if (what === 'list' && rest.includes('devicetypes')) return Buffer.from('{"devicetypes":[{"identifier":"a-phone","bundlePath":"/phones/A.simdevicetype"}]}');
    if (what === 'list')
      return Buffer.from(JSON.stringify({ devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-9-3': [device('ID-OLD', 'iPhone 6')],
        'com.apple.CoreSimulator.SimRuntime.iOS-27-0': [device('ID-18', 'iPhone 18 Pro'), device('ID-17', 'iPhone 17')],
        'com.apple.CoreSimulator.SimRuntime.watchOS-27-0': [device('ID-WATCH', 'Watch')],
      } }));
    if (what === 'io') {
      if (states[rest[0]!] !== 'Booted') throw new Error('The device is not booted.');
      writeFileSync(rest.at(-1)!, jpeg(screen.shows));
      return Buffer.alloc(0);
    }
    done.push(words.slice(1).join(' '));
    if (what === 'bootstatus') states[rest[0]!] = 'Booted';
    if (what === 'shutdown') states[rest[0]!] = 'Shutdown';
    if (what === 'launch' && rest.at(-1) === 'com.example.gone') throw new Error('The request was denied: no such app.');
    return Buffer.alloc(0);
  };
  const kept: string[] = [];
  const simulator = createSimulator({
    run,
    platform: 'darwin',
    // Whether this computer has the real one must make no difference.
    axe: async () => { throw new Error('spawn axe ENOENT'); },
    async keep(chatId, { name, mime, data }) {
      kept.push(`${chatId} ${name}`);
      return { name, mime, path: `/files/${chatId}/${name}`, bytes: data.length };
    },
    async mayOpen(address, { who }) {
      return who === 'agent' && address.includes('192.168.') ? { ok: false, code: 'closed', text: 'The home network is closed.' } : { ok: true, url: address };
    },
    ...options,
  });
  return { simulator, app, done, states, screen, kept };
}
const code = (error: unknown) => (error as Refusal).code;
const person = { who: 'person', projectId: 'p' } as const;

test('list, start, install, launch, open an address, take a picture, shut down', async (t) => {
  const { simulator, app, done, kept, states } = phones(t);
  assert.deepEqual(await simulator.devices(), [
    { id: 'ID-18', name: 'iPhone 18 Pro', system: 'iOS 27.0', state: 'off', ours: false },
    { id: 'ID-17', name: 'iPhone 17', system: 'iOS 27.0', state: 'off', ours: false },
    { id: 'ID-OLD', name: 'iPhone 6', system: 'iOS 9.3', state: 'off', ours: false },
  ]);
  await assert.rejects(simulator.launch('ID-17', 'com.example.mine'), (error) => code(error) === 'off');
  states['ID-18'] = 'Booted';
  await simulator.boot('ID-18');
  await simulator.boot('ID-17');
  const ours = async () => (await simulator.devices()).filter((one) => one.ours).map(({ id }) => id);
  assert.deepEqual(await ours(), ['ID-17'], 'what ran before is not ours');
  done.shift();
  assert.equal(await simulator.install('ID-17', app), 'com.example.mine');
  await simulator.open('ID-17', 'http://localhost:5173/', person);
  await simulator.open('ID-17', 'mine://list/3', { who: 'agent', projectId: 'p' });
  const { path: file, mime } = await simulator.pictureFor('a', 'ID-17');
  assert.deepEqual([file, mime, kept], ['/files/a/iPhone 17.jpg', 'image/jpeg', ['a iPhone 17.jpg']]);
  await simulator.shutDown('ID-17');
  await simulator.shutDown('ID-17');
  assert.deepEqual(await ours(), []);
  assert.deepEqual(done, [
    'bootstatus ID-17 -b', `install ID-17 ${app}`, 'launch --terminate-running-process ID-17 com.example.mine', 'openurl ID-17 http://localhost:5173/',
    'openurl ID-17 mine://list/3', 'shutdown ID-17',
  ]);
});

test('nothing reaches simctl that is a word of its own, no app, or closed', async (t) => {
  const { simulator, app, done, states } = phones(t);
  states['ID-17'] = 'Booted';
  for (const id of ['all', 'booted', '--set', 'ID-WATCH', '']) await assert.rejects(simulator.shutDown(id), (error) => code(error) === 'not-found', id);
  for (const name of ['--console', '', 'a b', '../x']) await assert.rejects(simulator.launch('ID-17', name), (error) => code(error) === 'not-understood', name);
  for (const folder of ['relative.app', '/nowhere/x.app', path.dirname(app)]) await assert.rejects(simulator.install('ID-17', folder), (error) => code(error) === 'no-app', folder);
  await assert.rejects(simulator.open('ID-17', 'http://192.168.1.1/', { who: 'agent', projectId: 'p' }), (error) => code(error) === 'closed');
  await assert.rejects(simulator.open('ID-17', 'file:///etc/hosts', person), (error) => code(error) === 'kind');
  assert.deepEqual(done, []);
  await assert.rejects(simulator.launch('ID-17', 'com.example.gone'), /The simulator says: The request was denied/);
});

test('without a Mac, without Xcode or without a simulator it says what to install', async (t) => {
  const none: Run = async () => {
    throw new Error('xcrun: error: unable to find utility "simctl"');
  };
  const empty: Run = async (_, words) => Buffer.from(words[0] === '--find' ? '' : '{"devices":{}}');
  for (const [options, says] of [[{ platform: 'linux' }, /only on a Mac/], [{ run: none }, /Install Xcode/], [{ run: empty }, /no iOS simulator yet.*Components/]] as const) {
    const house = await openHouse({ more: (store) => ({ routes: simulatorRoutes({ simulator: phones(t, options).simulator, store, settings: settingsOn(store.settings) }), lines: {} }) });
    t.after(() => house.close());
    const { token } = await house.pair();
    const { status, body } = await house.ask('/api/simulator', { token });
    assert.deepEqual([status, body.devices], [200, []]);
    assert.match(body.why, says);
    assert.equal((await house.ask('/api/simulator/x', { method: 'POST', token, body: { do: 'start' } })).status, 501);
  }
});

test('whether there could be one is told without asking the simulator', async (t) => {
  const asked: string[] = [];
  const at = (place: string): Run => async (program) => {
    asked.push(program);
    return Buffer.from(`${place}\n`);
  };
  const { app } = phones(t);
  mkdirSync(path.join(app, 'usr/bin'), { recursive: true });
  assert.equal(await phones(t, { run: at(app) }).simulator.couldBe(), false);
  writeFileSync(path.join(app, 'usr/bin/simctl'), '');
  assert.equal(await phones(t, { run: at(app) }).simulator.couldBe(), true);
  assert.equal(await phones(t, { run: at(app), platform: 'linux' }).simulator.couldBe(), false);
  assert.deepEqual(asked, ['xcode-select', 'xcode-select']);
});

test('on the screen: a new picture for each change, no more than are taken, and a reason at the end', async (t) => {
  const { simulator, screen, states } = phones(t);
  const house = await openHouse({ more: (store) => ({ routes: simulatorRoutes({ simulator, store, settings: settingsOn(store.settings) }), lines: { '/live/simulator': simulatorLine(simulator) } }) });
  t.after(() => house.close());
  const { token } = await house.pair();
  assert.equal((await house.ask('/api/simulator/ID-18', { method: 'POST', token, body: { do: 'start' } })).status, 200);
  assert.deepEqual((await house.ask('/api/simulator/projects/p', { token })).body, { forAgents: false });
  assert.deepEqual((await house.ask('/api/simulator/projects/p', { method: 'POST', token, body: { forAgents: true } })).body, { forAgents: true });
  assert.equal((await house.ask('/api/simulator/projects/none', { token })).status, 404);
  const open = (id: string) => {
    const socket = new WebSocket(`ws://127.0.0.1:${house.port}/live/simulator?device=${id}`, { headers: { authorization: `Bearer ${token}` } });
    const [frames, said]: [{ n: number; width: number; height: number; shows: string }[], string[]] = [[], []];
    const its = { socket, frames, said, isOver: false };
    socket.on('message', (data: Buffer, isBinary) => {
      if (!isBinary) return void said.push(JSON.parse(String(data)).text);
      const length = data.readUInt32BE(0);
      frames.push({ ...JSON.parse(data.subarray(4, 4 + length).toString()), shows: data.subarray(4 + length + jpeg('').length).toString() });
    });
    socket.on('close', () => (its.isOver = true));
    t.after(() => socket.terminate());
    return its;
  };
  const got = JSON.stringify({ type: 'got' });
  const one = open('ID-18');
  await until(() => one.frames.length === 1);
  assert.deepEqual(one.frames[0], { n: 1, width: 1206, height: 2622, shows: 'home' });
  screen.shows = 'list';
  for (const down of [true, false, true, false]) one.socket.send(JSON.stringify({ type: 'press', x: 1, y: 1, down }));
  await until(() => one.said.length === 1);
  assert.match(one.said[0]!, /needs the program AXe.*brew install/);
  assert.equal(one.frames.length, 1);
  one.socket.send(got);
  await until(() => one.frames.length === 2);
  assert.equal(one.frames[1]!.shows, 'list');

  states['ID-18'] = 'Shutdown';
  one.socket.send(got);
  await until(() => one.isOver);
  assert.match(one.said.at(-1)!, /not booted/);
  assert.equal(one.said.length, 2);
  const off = open('ID-18');
  await until(() => off.isOver);
  assert.match(off.said[0]!, /is off/);
});

test('an agent opens and looks, only while its switch is on', async (t) => {
  const { simulator, done, kept, states } = phones(t);
  const house = await openHouse();
  t.after(() => house.close());
  house.addChat('a');
  const settings = settingsOn(house.store.settings);
  const desk = deskOf({ store: house.store, settings, moreTools: moreTools({ settings, simulator, browser: {} as Browser }) } as DeskPorts);
  const call = (name: string, input: unknown = {}) => desk.call('a', name, input, new AbortController().signal);
  assert.equal(await call('phone_look'), null);
  settings.changeMore('p', { simulator: true });
  assert.deepEqual(desk.tools('a').map(({ name }) => name).slice(-5), ['phone_open', 'phone_look', 'phone_touch', 'phone_type', 'phone_devices']);
  const tokens = JSON.stringify(simulatorTools(simulator).map(listed)).length / 3.6;
  t.diagnostic(`five tools: ${Math.round(tokens)} tokens`);

  assert.match((await call('phone_look'))!.text, /phone_open/);
  assert.match((await call('phone_open'))!.text, /Give an app or an address/);
  assert.match((await call('phone_open', { address: 'mine://x', device: 'iPhone 99' }))!.text, /There are: iPhone 18 Pro, iPhone 17, iPhone 6/);
  states['ID-17'] = 'Booted';
  const opened = await call('phone_open', { address: 'mine://x' });
  assert.match(opened!.text, /Opened on iPhone 17, iOS 27\.0/);
  assert.equal((await call('phone_open', { address: 'http://192.168.1.1/' }))!.ok, false);
  await call('phone_open', { app: 'com.example.mine', device: 'iphone 18 pro' });
  assert.deepEqual(done, ['openurl ID-17 mine://x', 'bootstatus ID-18 -b', 'launch --terminate-running-process ID-18 com.example.mine']);
  const seen = await call('phone_look', { device: 'iPhone 17' });
  assert.equal(seen!.picture!.mime, 'image/jpeg');
  assert.deepEqual(kept, ['a iPhone 17.jpg']);

  assert.match((await call('phone_devices'))!.text, /^iPhone 18 Pro, iOS 27\.0: on, started by you\niPhone 17, iOS 27\.0: on\niPhone 6, iOS 9\.3: off$/);
  assert.match((await call('phone_devices', { off: 'iPhone 17' }))!.text, /You did not start iPhone 17/);
  house.addChat('b');
  assert.equal((await desk.call('b', 'phone_devices', { off: 'iPhone 18 Pro' }, new AbortController().signal))!.ok, false, 'nor what another agent works with');
  assert.match((await call('phone_devices', { off: 'iphone 18 pro' }))!.text, /iPhone 18 Pro, iOS 27\.0: off/);
  await simulator.boot('ID-18');
  assert.equal((await call('phone_devices', { off: 'iPhone 18 Pro' }))!.ok, false, 'the person has started it anew');
});

test('an agent and the person on the page touch, swipe and type, in the points of the phone', async (t) => {
  const did: string[] = [];
  let fault = '';
  const { simulator, states } = phones(t, { axe: async (words, input) => {
    if (words[0] === '--version') return '1.0';
    if (fault) throw Object.assign(new Error('Command failed'), { said: fault });
    did.push([...words, ...(input === undefined ? [] : [`< ${input}`])].join(' '));
    return '';
  } });
  states['ID-18'] = 'Booted';
  const house = await openHouse({ more: (store) => ({ routes: simulatorRoutes({ simulator, store, settings: settingsOn(store.settings) }), lines: { '/live/simulator': simulatorLine(simulator) } }) });
  t.after(() => house.close());
  const { token } = await house.pair();
  assert.equal((await house.ask('/api/simulator', { token })).body.touch, true);
  house.addChat('a');
  const settings = settingsOn(house.store.settings);
  settings.changeMore('p', { simulator: true });
  const desk = deskOf({ store: house.store, settings, moreTools: moreTools({ settings, simulator, browser: {} as Browser }) } as DeskPorts);
  const call = async (name: string, input: unknown = {}) => (await desk.call('a', name, input, new AbortController().signal))!;
  // 1206 dots are 402 points.
  assert.match((await call('phone_touch', { x: 0.5, y: 0.5 })).text, /^Touched/);
  assert.match((await call('phone_touch', { x: 0.5, y: 0.8, toY: 0.2 })).text, /^Swiped/);
  await call('phone_type', { text: 'café né; rm -rf', enter: true });
  assert.deepEqual(did.splice(0), [
    'tap -x 201 -y 437 --udid ID-18', 'swipe --start-x 201 --start-y 698 --end-x 201 --end-y 175 --duration 0.3 --udid ID-18',
    'type --stdin --udid ID-18 < café né; rm -rf', 'key 40 --udid ID-18',
  ]);
  assert.match((await call('phone_touch', { x: 402, y: 3 })).text, /Nothing was done/);
  fault = 'No such device';
  assert.match((await call('phone_touch', { x: 0, y: 0 })).text, /The simulator says: No such device/);
  fault = '';

  const socket = new WebSocket(`ws://127.0.0.1:${house.port}/live/simulator?device=ID-18`, { headers: { authorization: `Bearer ${token}` } });
  t.after(() => socket.terminate());
  let pictures = 0;
  socket.on('message', (_, isBinary) => void (isBinary && pictures++));
  await until(() => pictures === 1);
  const say = (...hands: object[]) => { for (const hand of hands) socket.send(JSON.stringify(hand)); };
  say({ type: 'press', x: 603, y: 300, down: true }, { type: 'press', x: 605, y: 301, down: false });
  await until(() => did.length === 1);
  say({ type: 'key', key: 'H', down: true }, { type: 'key', key: 'H', down: false }, { type: 'text', text: 'é' }, { type: 'key', key: 'Enter', down: true });
  await until(() => did.length === 3);
  say({ type: 'wheel', x: 603, y: 1311, dx: 0, dy: 200 }, { type: 'wheel', x: 603, y: 1311, dx: 0, dy: 62 });
  await until(() => did.length === 4);
  say({ type: 'press', x: 603, y: 2000, down: true }, { type: 'press', x: 603, y: 500, down: false });
  await until(() => did.length === 5);
  assert.deepEqual(did.map((one) => one.replace(' --udid ID-18', '').replace(/--duration [\d.]+/, '--duration …')), [
    'tap -x 201 -y 100', 'type --stdin < Hé', 'key 40', 'swipe --start-x 201 --start-y 437 --end-x 201 --end-y 349 --duration …', 'swipe --start-x 201 --start-y 666 --end-x 201 --end-y 166 --duration …',
  ]);
});

test('the size of a picture is read from its head', () => {
  assert.deepEqual(sizeOf(jpeg('')), { width: 1206, height: 2622 });
  assert.throws(() => sizeOf(Buffer.from('no picture at all')));
});
