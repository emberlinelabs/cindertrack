import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import type { Refusal } from '../../refusal.ts';
import { until } from '../../tests/house.ts';
import { startChrome } from '../chrome.ts';
import { browserWorld, pages } from './help.ts';

const code = (error: unknown) => (error as Refusal).code;
const limit = { timeout: 90_000 };

test('whatever way a page takes, an agent\'s browser reaches only what is open', limit, async (t) => {
  // Two servers: one of the project, and one that nobody may reach.
  const inner = await pages(t, { '/': '<h1>Secret</h1>', '/x.js': '', '/worker.js': '' });
  const outer = await pages(t, {
    '/': `<h1>Mine</h1><iframe src="${inner.at}/frame"></iframe><img src="${inner.at}/picture"><script src="${inner.at}/x.js"></script>`,
    '/worker.js': `
      const tell = (what) => fetch('/told?' + what);
      fetch('${inner.at}/by-worker', { mode: 'no-cors' }).then((r) => r.text()).then(() => tell('worker-fetch'), () => tell('worker-fetch-failed'));
      const line = new WebSocket('ws://127.0.0.1:${inner.port}/worker-line');
      line.onopen = () => tell('worker-open'); line.onerror = () => tell('worker-refused');
      const own = new WebSocket('ws://' + location.host + '/own-line');
      own.onmessage = () => tell('own-line-open');`,
    '/all': `<script>
      new Worker('/worker.js');
      const line = new WebSocket('ws://127.0.0.1:${inner.port}/page-line');
      line.onerror = () => fetch('/told?page-refused');
      const call = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${inner.port}' }] });
      call.createDataChannel('x'); call.setLocalDescription();
      call.onicegatheringstatechange = () => call.iceGatheringState === 'complete' && fetch('/told?called');
      fetch('http://flip.example:' + location.port + '/first').catch(() => {}).then(() => fetch('/told?flip'));
    </script>`,
    '/away': (_, response) => void response.writeHead(302, { location: `${inner.at}/` }).end(),
    '/told': '',
    '/first': '',
  });
  // Calls between pages go over UDP, which no proxy sees.
  const calls = createSocket('udp4').unref();
  let called = 0;
  calls.on('message', () => called++);
  calls.bind(inner.port, '127.0.0.1');
  t.after(() => calls.close());
  let asks = 0;
  const { browser, said } = browserWorld(t, {
    open: [outer.port],
    resolve: async (host) => (host !== 'flip.example' ? [] : asks++ === 0 ? ['127.0.0.1'] : ['10.0.0.1']),
  });

  const { page } = await browser.open('a', `${outer.at}/`, 'agent');
  await page.waitForLoadState('load');
  assert.equal(await page.locator('h1').innerText(), 'Mine');

  await browser.open('a', `${outer.at}/all`, 'agent');
  const told = (what: string) => outer.asked.includes(`/told?${what}`);
  await until(() => ['worker-refused', 'page-refused', 'own-line-open', 'flip', 'called'].every(told) && outer.asked.some((one) => /worker-fetch/.test(one)));
  assert.ok(!told('worker-open'));
  assert.equal(called, 0);
  // The name led to this computer the first time, and somewhere else the second.
  await browser.open('a', `http://flip.example:${outer.port}/first`, 'agent').then(() => assert.fail('opened'), (error) => assert.equal(code(error), 'closed'));

  await assert.rejects(browser.open('a', `${outer.at}/away`, 'agent'), (error) => code(error) === 'closed');
  await assert.rejects(browser.open('a', `${inner.at}/`, 'agent'), (error) => code(error) === 'closed');
  assert.deepEqual(inner.asked, [], 'nothing arrived there');
  assert.ok(said.some((text) => text.includes(`127.0.0.1:${inner.port}`)));

  // Once the person allows it, and until they do no more.
  browser.allow('p', `127.0.0.1:${inner.port}`, true);
  await browser.open('a', `${outer.at}/away`, 'agent');
  assert.ok((inner.asked as string[]).includes('/'));
  browser.allow('p', `127.0.0.1:${inner.port}`, false);
  await assert.rejects(browser.open('a', `${inner.at}/`, 'agent'), (error) => code(error) === 'closed');
  // The person themself was never held.
  await browser.open('a', `${inner.at}/`, 'person');
});

test('a page that asks for the camera, starts a download and opens a hundred windows', limit, async (t) => {
  const site = await pages(t, {
    '/': `<title>Greedy</title><script>
      const ask = (what, go) => go().then(() => 'yes', () => 'no').then((so) => fetch('/told?' + what + '-' + so));
      ask('camera', () => navigator.mediaDevices.getUserMedia({ video: true }));
      ask('microphone', () => navigator.mediaDevices.getUserMedia({ audio: true }));
      ask('place', () => new Promise((yes, no) => navigator.geolocation.getCurrentPosition(yes, no)));
      ask('notices', async () => { if (await Notification.requestPermission() !== 'granted') throw 0; });
      fetch('/told?confirmed-' + confirm('Delete all?'));
      for (let n = 0; n < 100; n++) open('/small?' + n);
    </script><button onclick="window.open('/small')">More</button><a href="/file" download="../../evil.txt">Get</a>`,
    '/small': '<title>Small</title>',
    '/told': '',
    '/file': (_, response) => void response.writeHead(200, { 'content-disposition': 'attachment; filename="../../evil.txt"' }).end('content'),
  });
  const { browser, said, work } = browserWorld(t, { open: [site.port] });
  await browser.open('b', `${site.at}/`, 'person');
  const { page, id } = await browser.open('a', `${site.at}/`, 'agent');
  await until(() => ['camera', 'microphone', 'place', 'notices'].every((what) => site.asked.filter((one) => one === `/told?${what}-no`).length === 2));
  assert.ok(site.asked.includes('/told?confirmed-false'));
  assert.equal((await browser.lines('a')).length, 1, 'nobody pressed anything');
  for (let n = 0; n < 6; n++) {
    await page.getByText('More').click();
    await until(() => said.some((text) => /more windows than the 5/.test(text)) || page.context().pages().length === n + 2);
  }
  await until(() => page.context().pages().length === 5);
  assert.equal((await browser.lines('a')).length, 5);
  assert.ok((await browser.lines('a')).some((line) => line.id === id), 'the window that opened them stays');
  for (const text of [/camera or the microphone.*refused/, /place of this computer.*refused/, /notices.*refused/, /nobody pressed for.*refused/, /"Delete all\?" and got a no/, /more windows than the 5/])
    assert.equal(said.filter((one) => text.test(one)).length > 0, true, String(text));
  assert.ok(browser.takeNews('a').some((one) => /camera/.test(one)));
  assert.deepEqual(browser.takeNews('b'), [], 'an agent hears nothing of the windows of the person');

  await page.getByText('Get').click();
  await until(() => browser.downloads('a').length === 1);
  assert.deepEqual(readdirSync(work), [], 'nothing is there before the yes');
  const [first] = browser.downloads('a');
  assert.equal(await browser.answerDownload('a', first!.id, false), null);
  await assert.rejects(browser.answerDownload('a', first!.id, true), (error) => code(error) === 'not-found');
  for (const name of [/downloads\/[^/]*evil\.txt$/, /downloads\/[^/]*evil \(2\)\.txt$/]) {
    await page.getByText('Get').click();
    await until(() => browser.downloads('a').length === 1);
    const file = await browser.answerDownload('a', browser.downloads('a')[0]!.id, true);
    assert.match(file!, name);
    assert.equal(path.dirname(path.dirname(file!)).endsWith('/work'), true);
    assert.equal(readFileSync(file!, 'utf8'), 'content');
  }
});

test('the sixth window of a chat closes the one left alone the longest, and it is said', limit, async (t) => {
  const site = await pages(t, { '/': '<title>One</title>' });
  const { browser, said } = browserWorld(t, { open: [site.port] });
  const ids: number[] = [];
  for (let n = 0; n < 5; n++) ids.push((await browser.open('a', site.at, 'agent')).id);
  await browser.open('b', site.at, 'agent');
  browser.used(browser.windowOf('a', ids[0]!));
  const sixth = (await browser.open('a', site.at, 'person')).id;
  assert.deepEqual((await browser.lines('a')).map(({ id }) => id), [ids[0], ids[2], ids[3], ids[4], sixth]);
  assert.match(said.at(-1)!, new RegExp(`Window ${ids[1]} \\("One"\\) was closed`));
  assert.equal((await browser.lines('b')).length, 1);
});

test('cookies outlive the browser, apart for agents, person and projects, and only if they are to be kept', limit, async (t) => {
  const site = await pages(t, {
    '/set': (_, response) => void response.writeHead(200, { 'set-cookie': 'who=me; Max-Age=9999', 'content-type': 'text/html' }).end('<script>localStorage.setItem("so", "yes")</script>'),
    '/see': (request, response) => void response.writeHead(200, { 'content-type': 'text/html' }).end(`<p>${request.headers.cookie ?? 'nobody'}</p>`),
  });
  const { browser, home } = browserWorld(t, { open: [site.port], idle: 1500 });
  const seen = async (chatId: string, by: 'agent' | 'person') => (await browser.open(chatId, `${site.at}/see`, by)).page.locator('p').innerText();
  const { page } = await browser.open('a', `${site.at}/set`, 'person');
  await page.waitForLoadState('load');
  assert.equal(await seen('b', 'person'), 'who=me');
  assert.equal(await seen('a', 'agent'), 'nobody');
  assert.equal(await seen('c', 'person'), 'nobody');
  const chrome = page.context().browser()!;
  // Nobody looks and nobody does anything.
  await until(() => !browser.isRunning && !chrome.isConnected());
  assert.deepEqual(await browser.lines('a'), []);
  assert.equal(statSync(path.join(home, 'browser', 'p.person.json')).mode & 0o777, 0o600);

  const again = await browser.open('a', `${site.at}/see`, 'person');
  assert.equal(await again.page.locator('p').innerText(), 'who=me');
  assert.equal(await again.page.evaluate(() => localStorage.getItem('so')), 'yes');
  await browser.keepCookies('p', false);
  assert.equal(await seen('a', 'person'), 'nobody');
  await browser.open('a', `${site.at}/set`, 'person');
  await browser.end();
  assert.equal(existsSync(path.join(home, 'browser', 'p.person.json')), false);
});

test('the person opens a file, but nothing from CinderTrack\'s own folder, not even within it', limit, async (t) => {
  const { browser, home, folder } = browserWorld(t);
  writeFileSync(path.join(home, 'door.json'), 'SECRET');
  writeFileSync(path.join(folder, 'page.html'), `<p>Here</p><iframe src="home/door.json"></iframe>`);
  const { page } = await browser.open('a', pathToFileURL(path.join(folder, 'page.html')).href, 'person');
  await page.waitForLoadState('load');
  assert.equal(await page.locator('p').innerText(), 'Here');
  const inFrames = await Promise.all(page.frames().slice(1).map((frame) => frame.locator('body').innerText()));
  assert.doesNotMatch(inFrames.join(), /SECRET/);
  await assert.rejects(browser.open('a', pathToFileURL(path.join(home, 'door.json')).href, 'person'), (error) => code(error) === 'own');
  await assert.rejects(browser.open('a', pathToFileURL(path.join(folder, 'page.html')).href, 'agent'), (error) => code(error) === 'kind');
  const { id } = await browser.open('a', 'about:blank', 'agent');
  await assert.rejects(browser.open('a', pathToFileURL(path.join(folder, 'page.html')).href, 'person', id), (error) => code(error) === 'kind', 'an agent would see it');
});

test('pointing gives the thing with its words, its place, a selector and a picture, also within a frame', limit, async (t) => {
  const site = await pages(t, {
    '/': `<style>body { margin: 0 } button { position: absolute; left: 100px; top: 50px; width: 80px; height: 30px; color: rgb(1, 2, 3) }
      iframe { position: absolute; left: 200px; top: 100px; border: 5px solid; width: 300px; height: 200px }</style>
      <div><button class="save big" onclick="document.title = 'pressed'">Save <b>it</b></button></div><iframe src="/inner"></iframe>
      <script>document.querySelector = document.elementFromPoint = () => { throw new Error('the page got in the way') }</script>`,
    '/inner': '<style>body { margin: 0 }</style><input id="name" value="Alex" aria-label="Name" style="position:absolute;left:10px;top:20px;width:100px;height:20px;box-sizing:border-box">',
  });
  const { browser, kept } = browserWorld(t);
  const window = await browser.open('a', site.at, 'person');
  await window.page.waitForLoadState('load');
  const picked = (await browser.pick('a', window.id, 105, 78))!;
  assert.equal(picked.thing.role, 'button');
  assert.equal(picked.thing.name, 'Save it');
  assert.equal(picked.thing.text, 'Save it');
  assert.equal(picked.thing.selector, 'button.save.big');
  assert.deepEqual(picked.thing.place, { x: 100, y: 50, width: 80, height: 30 });
  assert.equal(picked.thing.styles.color, 'rgb(1, 2, 3)');
  assert.match(picked.words, /button "Save it", selector "button\.save\.big", at 100, 50, 80 × 30/);
  assert.deepEqual(readFileSync(picked.picture!.path).subarray(1, 4).toString(), 'PNG');
  assert.equal(kept.length, 1);

  const inner = (await browser.pick('a', window.id, 220, 130))!;
  assert.deepEqual([inner.thing.role, inner.thing.name, inner.thing.text, inner.thing.selector], ['textbox', 'Name', 'Alex', '#name']);
  assert.deepEqual(inner.thing.place, { x: 215, y: 125, width: 100, height: 20 });
  assert.equal(await window.page.title(), '', 'nothing was pressed');
});

test('without a Chrome it says how to get one', async () => {
  await assert.rejects(
    startChrome(async () => {
      throw new Error("Chromium distribution 'chrome' is not found at /x");
    }),
    (error) => code(error) === 'no-chrome' && /google\.com\/chrome/.test((error as Refusal).text),
  );
});
