// The way in of a page, in real browsers, with a thief on another port of the same computer.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, webkit, type BrowserType, type LaunchOptions, type Page } from 'playwright-core';
import { openHouse, says, type House } from '../core/tests/house.ts';
import { builtWeb } from './built-web.ts';

let web: Awaited<ReturnType<typeof builtWeb>>;
let house: House;
let thief: Server;
let stolen: string[] = [];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

before(async () => {
  web = await builtWeb();
  house = await openHouse({ webFolder: web.folder });
  thief = createServer((request, response) => {
    stolen.push(request.headers.cookie ?? '');
    response.setHeader('content-type', 'text/html');
    response.end('<title>Thief</title>');
  }).listen(0, '127.0.0.1');
});
after(() => {
  house.close();
  thief.close();
  web.close();
});

const isIn = (page: Page) => page.locator('.sign-in').waitFor({ state: 'detached' }).then(() => page.locator('main, nav').first().waitFor());

for (const [name, kind, how] of [['Chrome', chromium, { channel: 'chrome' }], ['WebKit', webkit, {}]] as [string, BrowserType, LaunchOptions][]) {
  test(`${name}: signed in once, a new page and a new tab are in; a program on another port gets the cookie, and nothing for it`, async (t) => {
    const browser = await kind.launch(how);
    t.after(() => browser.close());
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(house.door.linkIn());
    await page.waitForFunction(() => localStorage.getItem('cindertrack.key'));
    await isIn(page);
    await page.reload();
    await isIn(page);
    const tab = await context.newPage();
    await tab.goto(house.address);
    await isIn(tab);
    assert.equal(house.store.devices.list().filter(({ id }) => house.door.live.screens().some(({ deviceId }) => deviceId === id)).length, 1, 'both are one device');

    stolen = [];
    const other = `http://127.0.0.1:${(thief.address() as AddressInfo).port}/`;
    await tab.goto(other);
    const [cookie] = stolen;
    assert.match(cookie!, /^cindertrack-\d+=/);
    assert.equal(await tab.evaluate(() => localStorage.getItem('cindertrack.key')), null);
    const token = cookie!.split('=')[1]!;
    for (const headers of [{ cookie: cookie! }, { authorization: `Bearer ${token}` }] as Record<string, string>[]) {
      assert.equal((await house.ask('/api/shells', { headers })).status, 401);
      assert.equal((await house.ask('/api/shells', { headers, method: 'POST', body: { projectId: null, line: 'id' } })).status, 401);
    }
  });

  test(`${name}: a page from before there were keys stays in, and its pictures come by ticket`, async (t) => {
    const browser = await kind.launch(how);
    t.after(() => browser.close());
    const context = await browser.newContext();
    const { cookie, id } = await house.page();
    house.store.devices.change(id, { pageKey: null });
    const [cookieName, value] = cookie.split('=') as [string, string];
    await context.addCookies([{ name: cookieName, value, url: house.address, httpOnly: true, sameSite: 'Strict' }]);
    const chatId = `c-${name}`;
    house.addChat(chatId);
    writeFileSync(path.join(house.folder, 'dot.png'), png);
    house.tell(chatId, says('w1', 'Look: ![a dot](dot.png)'));
    const page = await context.newPage();
    await page.goto(`${house.address}/chat/${chatId}`);
    await page.waitForFunction(() => localStorage.getItem('cindertrack.key'));
    await page.reload();
    await page.waitForFunction(() => [...document.images].some(({ naturalWidth, src }) => naturalWidth > 0 && src.includes('ticket=')));
    assert.equal((await house.ask('/api/devices', { headers: { cookie } })).status, 401, 'from now on the cookie alone is worth nothing');
  });
}

test('WebKit: a script lost on a bad line is asked for again, and no empty page stays', { timeout: 60_000 }, async (t) => {
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  let asked = 0;
  await page.route(/\/assets\/.*\.js$/, (route) => (asked++ === 0 ? route.abort() : route.continue()));
  await page.goto(house.address);
  await page.locator('.sign-in').waitFor();
});
