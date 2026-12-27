import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { WebSocket } from 'ws';

import { openHouse, until } from '../../tests/house.ts';
import { settingsOn } from '../../settings.ts';
import { chromium } from 'playwright-core';
import type { FromScreen, ToScreen } from '../../../protocol/browser.ts';
import { browserLine } from '../line.ts';
import { browserRoutes } from '../routes.ts';
import { browserWorld, pages } from './help.ts';

const limit = { timeout: 90_000 };

/** A door with a browser behind it, whose chats are those of `browserWorld`. */
async function doorWorld(t: TestContext) {
  const world = browserWorld(t);
  const { browser, store } = world;
  const house = await openHouse({ more: () => ({ routes: browserRoutes({ browser, store, settings: settingsOn(store.settings) }), lines: { '/live/browser': browserLine(browser) } }) });
  t.after(() => house.close());
  const { token, id } = await house.pair();
  const post = (where: string, body: unknown) => house.ask(`/api/browser/${where}`, { method: 'POST', token, body });

  function screen(chatId: string, { slow = false, headers = { authorization: `Bearer ${token}` } as Record<string, string> } = {}) {
    const socket = new WebSocket(`ws://127.0.0.1:${house.port}/live/browser?chat=${chatId}`, { headers });
    const told: ToScreen[] = [];
    const frames: { width: number; height: number; n: number; jpeg: Buffer }[] = [];
    let end: number | null = null;
    const send = (frame: FromScreen) => socket.send(JSON.stringify(frame));
    socket.on('message', (data: Buffer, isBinary) => {
      if (!isBinary) return void told.push(JSON.parse(String(data)));
      const length = data.readUInt32BE(0);
      frames.push({ ...JSON.parse(data.subarray(4, 4 + length).toString()), jpeg: data.subarray(4 + length) });
      if (!slow) send({ type: 'got' });
    });
    socket.on('error', () => {});
    socket.on('close', (code) => (end = code));
    t.after(() => socket.terminate());
    const opened = new Promise<void>((resolve) => socket.on('open', resolve));
    return { socket, send, told, frames, opened, ended: () => end };
  }
  return { ...world, house, token, id, post, screen };
}

const sizeOf = (jpeg: Buffer) => {
  const at = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
  return [jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5)];
};

test('pictures come only while somebody looks, as fast as they are taken, and the last one shows the end', limit, async (t) => {
  // A colour that changes 90 times and stays; it is over some frames later, when Chrome has drawn it.
  const site = await pages(t, {
    '/': `<title>Colours</title><body style="margin:0;height:100vh"><script>
      window.run = (end) => new Promise((done) => { let n = 0; requestAnimationFrame(function next() {
        document.body.style.background = n < 90 ? 'rgb(' + n * 2 + ',0,0)' : end; n++ < 110 ? requestAnimationFrame(next) : done(); }); });</script>`,
  });
  const { post, screen, browser } = await doorWorld(t);
  const opened = await post('chats/a/windows', { address: site.at });
  assert.equal(opened.status, 200);
  const { id } = opened.body.window;
  const { page, cast } = browser.windowOf('a', id);

  const quick = screen('a');
  const slow = screen('a', { slow: true });
  await Promise.all([quick.opened, slow.opened]);
  await until(() => quick.told.some((one) => one.type === 'windows' && one.windows[0]?.title === 'Colours'));
  assert.equal(cast.lookers, 0);
  quick.send({ type: 'look', window: id });
  quick.send({ type: 'size', width: 400, height: 700, density: 2, phone: true });
  await until(() => quick.frames.at(-1)?.width === 400);
  slow.send({ type: 'look', window: id });
  await until(() => slow.frames.length === 1);

  const run = (end: string) => page.evaluate((colour) => (window as unknown as { run(end: string): Promise<void> }).run(colour), end);
  const before = quick.frames.length;
  const began = performance.now();
  await run('rgb(0,200,0)');

  // What stands in the middle of a picture, by the eyes of another browser.
  const looker = await chromium.launch({ channel: 'chrome' });
  t.after(() => looker.close());
  const eyes = await looker.newPage();
  const colour = (jpeg: Buffer) =>
    eyes.evaluate(async (data) => {
      const picture = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob());
      const canvas = new OffscreenCanvas(1, 1).getContext('2d')!;
      canvas.drawImage(picture, -picture.width / 2, -picture.height / 2);
      return [...canvas.getImageData(0, 0, 1, 1).data];
    }, jpeg.toString('base64'));
  const isGreen = async (jpeg: Buffer) => {
    const [red, green] = await colour(jpeg);
    return red! < 30 && green! > 170;
  };
  let seen = 0;
  for (let green = false; !green; ) {
    await until(() => quick.frames.length > seen);
    seen = quick.frames.length;
    green = await isGreen(quick.frames.at(-1)!.jpeg);
  }
  const seconds = (performance.now() - began) / 1000;
  assert.ok(quick.frames.length - before <= 15 * seconds + 2, `${quick.frames.length - before} pictures in ${seconds} s`);
  assert.deepEqual(sizeOf(quick.frames.at(-1)!.jpeg), [800, 1400], 'two dots a point');

  assert.equal(slow.frames.length, 1);
  slow.send({ type: 'got' });
  await until(() => slow.frames.length === 2);
  assert.ok(await isGreen(slow.frames[1]!.jpeg), 'who is slow gets the newest, not the next');

  // Now only the slow one looks, so Chrome itself has to wait, and throws away what changes meanwhile.
  quick.socket.close();
  await until(() => cast.lookers === 1);
  await run('rgb(0,0,200)');
  slow.send({ type: 'got' });
  for (let blue = 0, last = slow.frames.length; blue < 170; last++) {
    await until(() => slow.frames.length > last);
    blue = (await colour(slow.frames.at(-1)!.jpeg))[2]!;
    slow.send({ type: 'got' });
  }

  slow.send({ type: 'look', window: null });
  await until(() => cast.lookers === 0);
});

test('hands: pressing, the wheel, keys, letters no keyboard here has, pasting and an input method', limit, async (t) => {
  const site = await pages(t, {
    '/': `<style>body { margin: 0; height: 5000px } input, button, div { position: absolute; left: 0; width: 200px; height: 40px }</style>
      <input id="a" style="top:0"><input id="b" style="top:50px"><button style="top:100px" ondblclick="this.textContent='twice'">x</button>
      <div id="editor" contenteditable style="top:150px"></div>
      <script>window.keys = []; a.addEventListener('keydown', (e) => keys.push((e.shiftKey ? 'Shift+' : '') + e.key));
        a.addEventListener('compositionupdate', (e) => keys.push('compose ' + e.data));
        editor.addEventListener('paste', (e) => { e.preventDefault(); editor.textContent = 'pasted: ' + e.clipboardData.getData('text/plain'); })</script>`,
  });
  const { post, screen, browser } = await doorWorld(t);
  const { id } = (await post('chats/a/windows', { address: site.at })).body.window;
  const { page } = browser.windowOf('a', id);
  await page.waitForLoadState('load');
  const { send, opened, socket } = screen('a');
  await opened;
  send({ type: 'look', window: id });
  const press = (x: number, y: number, clicks = 1) => {
    for (const down of [true, false]) send({ type: 'press', x, y, down, clicks });
  };
  const type = (...keys: string[]) => {
    for (const key of keys) for (const down of [true, false]) send({ type: 'key', key, down });
  };
  const value = (name: string) => page.locator(`#${name}`).inputValue();
  /** What was sent before has been done, because hands work one after the other. */
  const holds = (what: () => unknown) => page.waitForFunction(what, undefined, { timeout: 20_000 });

  press(10, 10);
  type('h', 'i', 'é', 'Backspace');
  send({ type: 'key', key: 'Shift', down: true });
  type('A');
  send({ type: 'compose', text: 'nihon' });
  send({ type: 'text', text: '日本' });
  await holds(() => (document.getElementById('a') as HTMLInputElement).value === 'hiA日本');
  assert.deepEqual(await page.evaluate(() => (window as unknown as { keys: string[] }).keys), ['h', 'i', 'Backspace', 'Shift+Shift', 'Shift+A', 'compose nihon', 'compose 日本']);

  // Shift is still down here, and up again once nobody holds it.
  send({ type: 'look', window: null });
  send({ type: 'look', window: id });
  press(10, 60);
  type('b');
  send({ type: 'paste', text: ' and more' });
  await holds(() => (document.getElementById('b') as HTMLInputElement).value === 'b and more');
  press(10, 160);
  send({ type: 'paste', text: 'words' });
  await holds(() => document.getElementById('editor')!.textContent === 'pasted: words');
  press(10, 110, 1);
  press(10, 110, 2);
  await holds(() => document.querySelector('button')!.textContent === 'twice');
  socket.send('no json');
  socket.send('{"type":"key"}');
  send({ type: 'wheel', x: 10, y: 10, dx: 0, dy: 300 });
  await holds(() => scrollY === 300);
  assert.equal(await value('a'), 'hiA日本');
});

test('pointing says what stands there; closing, faults and downloads are told to the screen', limit, async (t) => {
  const site = await pages(t, {
    '/': '<title>One</title><style>body{margin:0}</style><button style="width:100px;height:40px">Save</button><a href="/file" style="position:absolute;top:100px;left:0">Get</a>',
    '/file': (_, response) => void response.writeHead(200, { 'content-disposition': 'attachment; filename=a.txt' }).end('x'),
  });
  const { post, screen, house, token } = await doorWorld(t);
  const { id } = (await post('chats/a/windows', { address: site.at })).body.window;
  const { send, opened, told } = screen('a');
  await opened;
  send({ type: 'look', window: id });
  send({ type: 'point', x: 5, y: 5 });
  await until(() => told.some((one) => one.type === 'under'));
  assert.deepEqual(told.find((one) => one.type === 'under'), { type: 'under', thing: { role: 'button', name: 'Save', place: { x: 0, y: 0, width: 100, height: 40 } } });
  const { picked } = (await post(`chats/a/windows/${id}/pick`, { x: 5, y: 5 })).body;
  assert.equal(picked.picture.mime, 'image/png');
  assert.match(picked.words, /button "Save"/);

  for (const down of [true, false]) send({ type: 'press', x: 5, y: 105, down });
  const last = () => told.findLast((one) => one.type === 'windows');
  await until(() => last()?.downloads.length === 1);
  assert.match(told.find((one) => one.type === 'said')!.text, /wants to download "a\.txt"/);
  const { file } = (await post(`chats/a/downloads/${last()!.downloads[0]!.id}`, { yes: true })).body;
  assert.match(file, /work\/downloads\/a\.txt$/);

  assert.deepEqual((await post('projects/p', { allow: 'NAS.local', forAgents: true, keepsCookies: false })).body, { allowed: ['nas.local'], keepsCookies: false, forAgents: true, looks: false });
  assert.deepEqual((await post('projects/p', { close: 'nas.local' })).body.allowed, []);
  assert.equal((await post('projects/nobody', {})).status, 404);
  assert.equal((await post('chats/nobody/windows', { address: site.at })).status, 404);
  assert.equal((await post('chats/b/windows', { address: site.at, window: id })).status, 404, 'a window of another chat');
  assert.equal((await post('chats/a/windows', { address: 'chrome://settings' })).body.error.code, 'kind');
  assert.equal((await house.ask(`/api/browser/chats/a/windows/${id}`, { method: 'DELETE', token })).status, 200);
  await until(() => last()?.windows.length === 0);
});

test('a line needs a signed-in device, and ends with its sign-in', limit, async (t) => {
  const { screen, house, id, token } = await doorWorld(t);
  const stranger = screen('a', { headers: {} });
  await until(() => stranger.ended() !== null);
  const foreign = screen('a', { headers: { authorization: `Bearer ${token}`, origin: 'https://evil.example' } });
  await until(() => foreign.ended() !== null);
  assert.deepEqual([stranger.told, foreign.told], [[], []]);
  const known = screen('a');
  await until(() => known.told.length > 0);
  await house.ask(`/api/devices/${id}`, { method: 'DELETE', token });
  await until(() => known.ended() === 4401);
});

test('a list of the page, which no picture shows, is told and chosen from; what went wrong is listed until the next page', limit, async (t) => {
  const site = await pages(t, {
    '/': `<title>List</title><select id="s" style="position:absolute;left:0;top:0;width:100px;height:40px" onchange="document.title = this.value"><option>One<option disabled>Two<option>Three</select>
      <button style="position:absolute;left:0;top:100px;width:100px;height:40px" onclick="document.title = 'pressed'">x</button><script>setTimeout(() => { throw new Error('oh') })</script>`,
    '/calm': '<title>Calm</title>',
  });
  const { post, screen, browser } = await doorWorld(t);
  const { id } = (await post('chats/a/windows', { address: site.at })).body.window;
  const { page } = browser.windowOf('a', id);
  await page.waitForLoadState('load');
  const { send, opened, told } = screen('a');
  await opened;
  send({ type: 'look', window: id });
  const press = (x: number, y: number) => [true, false].forEach((down) => send({ type: 'press', x, y, down }));
  press(20, 20);
  const list = () => told.findLast((one) => one.type === 'chooses')?.list;
  await until(() => list() != null);
  assert.deepEqual(list(), { lines: [{ text: 'One', off: false }, { text: 'Two', off: true }, { text: 'Three', off: false }], at: 0, place: { x: 0, y: 0, width: 100, height: 40 } });
  send({ type: 'choose', index: 2 });
  await page.waitForFunction(() => document.title === 'Three');
  // The list of Chrome itself does not swallow the next press.
  press(20, 120);
  await page.waitForFunction(() => document.title === 'pressed');
  await until(() => list() === null);

  const last = () => told.findLast((one) => one.type === 'windows')!.windows[0]!;
  await until(() => last().faults.length > 0);
  assert.deepEqual(last().faults.map(({ kind, text }) => [kind, text]), [['error', '"oh"']]);
  await post('chats/a/windows', { address: `${site.at}/calm`, window: id });
  await until(() => last().title === 'Calm' && last().faults.length === 0);
});
