// What a device keeps of the app and of what it was told: in real browsers, with a line that can be cut.
import assert from 'node:assert/strict';
import { copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { once } from 'node:events';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, webkit, type Page } from 'playwright-core';
import { openHouse, says, type House } from '../core/tests/house.ts';
import { builtWeb } from './built-web.ts';

let web: Awaited<ReturnType<typeof builtWeb>>;
let webFolder = '';
let house: House;
let relay: Server;
let isCut = false;
const lines = new Set<Socket>();
let address = '';
const cut = (now: boolean) => { isCut = now; if (now) for (const one of lines) one.destroy(); };

before(async () => {
  web = await builtWeb({ ownCopy: true });
  webFolder = web.folder;
  relay = createServer((near) => {
    if (isCut) return void near.destroy();
    const far = connect(house.port, '127.0.0.1');
    for (const [one, other] of [[near, far], [far, near]] as const) lines.add(one.on('error', () => {}).on('close', () => (lines.delete(one), other.destroy())));
    near.pipe(far).pipe(near);
  }).listen(0, '127.0.0.1');
  await once(relay, 'listening');
  address = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`;
  house = await openHouse({ webFolder, addresses: [address] });
  house.store.settings.set('all', 'language', 'en');
  house.addChat('chatkeptaaaa', { title: 'The tide table' });
  house.tell('chatkeptaaaa', { type: 'turn-began', turnId: 't' }, says('w', 'High water at noon'), { type: 'act', itemId: 'a', act: { kind: 'run', command: 'env' }, state: 'ok', output: { text: 'TOKEN=S3CRET' } }, { type: 'turn-over', turnId: 't', how: 'done' });
});
after(() => {
  house.close();
  relay.close();
  cut(true);
  web.close();
});

const chat = '/chat/chatkeptaaaa';
/** All that lies on the device of this page, as text. */
const onDevice = (page: Page) => page.evaluate(async () => {
  const names = await caches.keys();
  const files = (await Promise.all(names.map(async (name) => (await (await caches.open(name)).keys()).map(({ url }) => new URL(url).pathname)))).flat();
  const db = await new Promise<IDBDatabase>((resolve) => { const asked = indexedDB.open('cindertrack', 1); asked.onsuccess = () => resolve(asked.result); });
  const seen = db.objectStoreNames.length === 0 ? [] : await new Promise<unknown[]>((resolve) => { const asked = db.transaction('seen').objectStore('seen').getAll(); asked.onsuccess = () => resolve(asked.result); });
  db.close();
  return { files, seen: JSON.stringify(seen) };
});
async function untilIn(page: Page, what: string, holds: () => Promise<boolean>): Promise<void> {
  for (const end = Date.now() + 40_000; !(await holds().catch(() => false)); await page.waitForTimeout(200)) assert.ok(Date.now() < end, `never: ${what}`);
}
/** The page itself has made the place at its start. */
const untilSeen = (page: Page, count: number) => untilIn(page, `${count} kept`, async () => count === await page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((resolve) => { const asked = indexedDB.open('cindertrack', 1); asked.onsuccess = () => resolve(asked.result); });
  const found = await new Promise<number>((resolve) => { const asked = db.transaction('seen').objectStore('seen').count(); asked.onsuccess = () => resolve(asked.result); });
  db.close();
  return found;
}));
/** All that this page is made of: one piece less, and it does not get past its first line without the computer. */
const isKept = (page: Page) => untilIn(page, 'the files of the app', () => page.evaluate(async () => {
  const wayOf = (address: string) => new URL(address).pathname;
  const used = performance.getEntriesByType('resource').map(({ name }) => wayOf(name)).filter((way) => /^\/assets\/.*\.(?:js|css)$/.test(way));
  for (const name of await caches.keys()) {
    const kept = name.startsWith('app ') ? (await (await caches.open(name)).keys()).map(({ url }) => wayOf(url)) : [];
    if (kept.length > 3 && used.every((way) => kept.includes(way))) return true;
  }
  return false;
}));

for (const [name, launch] of [['Chrome', () => chromium.launch({ channel: 'chrome' })], ['WebKit', () => webkit.launch()]] as const) {
  test(`in ${name}: the app and the last chat are there without the computer, a newer one replaces it, and signed out nothing is left`, { timeout: 180_000 }, async () => {
    cut(false);
    const browser = await launch();
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 760 } });
      const page = await context.newPage();
      const faults: string[] = [];
      page.on('pageerror', (error) => faults.push(error.message));
      await page.goto(`${address}${chat}#in=${house.door.linkIn().split('#in=')[1]}`);
      await page.getByText('High water at noon').waitFor();
      await isKept(page);
      // Kept once a minute, and at once when the page is put away.
      await page.evaluate(() => {
        for (const state of ['hidden', 'visible']) {
          Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
          document.dispatchEvent(new Event('visibilitychange'));
        }
      });
      await untilSeen(page, 1);
      const held = await onDevice(page);
      assert.match(held.seen, /High water at noon/);
      assert.doesNotMatch(held.seen, /S3CRET/);
      assert.deepEqual(held.files.filter((file) => !/^\/assets\/|^\/(?:shell|key|ring-\w+)$/.test(file)), [], 'nothing the core answers under /api lies there');

      cut(true);
      const began = performance.now();
      await page.goto(`${address}${chat}`);
      await page.getByText('High water at noon').waitFor({ timeout: 10_000 });
      console.log(`${name}, without the computer: there after ${Math.round(performance.now() - began)} ms`);

      // The core comes back with another version of the page.
      const index = path.join(webFolder, 'index.html');
      const whole = readFileSync(index, 'utf8');
      const main = /\/assets\/(root-[\w-]+)\.js/.exec(whole)![1]!;
      const packed = readdirSync(webFolder).filter((file) => file.startsWith('index.html.'));
      const next = `root-newer${name}`;
      writeFileSync(path.join(webFolder, 'assets', `${next}.js`), `window.isNewer = true;\n${readFileSync(path.join(webFolder, 'assets', `${main}.js`), 'utf8')}`);
      for (const file of packed) rmSync(path.join(webFolder, file));
      copyFileSync(index, `${index}.before`);
      writeFileSync(index, whole.replaceAll(main, next));
      cut(false);
      // Untouched it becomes the new one by itself, or at the latest when it is opened again; never in a circle.
      await page.waitForFunction(() => 'isNewer' in window, undefined, { timeout: 40_000 });
      await page.getByText('High water at noon').waitFor();
      cut(true);
      await page.goto(`${address}${chat}`);
      await page.waitForFunction(() => 'isNewer' in window);
      cut(false);
      copyFileSync(`${index}.before`, index);
      // With the core on the same computer the first opening after a change is the changed page, not the kept one.
      await page.goto(`${address}${chat}`);
      assert.equal(await page.evaluate(() => 'isNewer' in window), false);

      // Signed out from elsewhere: at the first word of the core all of it goes.
      for (const { id } of house.store.devices.list()) await house.ports.devices.remove(id);
      await page.goto(`${address}${chat}`);
      await untilSeen(page, 0);
      assert.equal(await page.getByText('High water at noon').count(), 0);
      assert.equal((await onDevice(page)).files.includes('/key'), false);
      assert.deepEqual(faults, []);
    } finally {
      await browser.close();
    }
  });
}

test('a shape and its colours are worn from the first drawing of the next opening', { timeout: 90_000 }, async () => {
  cut(false);
  for (const what of ['shape', 'palette'] as const) house.store.settings.set('all', what, 'pierre');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage();
    // Said on an element of its own, a palette has nothing to win against: so the page is asked whether it has the same.
    const isWorn = () => page.evaluate(() => {
      const told = (element: Element, name: string) => getComputedStyle(element).getPropertyValue(name);
      const [own, ours] = ['pierre', 'cinder'].map((palette) => {
        const small = document.body.appendChild(document.createElement('i'));
        small.dataset.palette = palette;
        return told(small, '--fire');
      });
      return own !== ours && told(document.documentElement, '--fire') === own && told(document.documentElement, '--corner') === '0px';
    });
    await page.goto(`${address}${chat}#in=${house.door.linkIn().split('#in=')[1]}`);
    await untilIn(page, 'Pierre worn', isWorn);
    await page.goto(`${address}${chat}`);
    await page.locator('#root > *').first().waitFor({ state: 'attached' });
    assert.ok(await isWorn());
  } finally {
    for (const what of ['shape', 'palette'] as const) house.store.settings.set('all', what, 'cinder');
    await browser.close();
  }
});
