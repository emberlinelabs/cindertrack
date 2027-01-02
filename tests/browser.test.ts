// The page of the in-app browser in real browsers, with the core's own Chrome behind it and small pages of our own in that.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, webkit, type Browser as PlaywrightBrowser, type Page } from 'playwright-core';
import { builtWeb } from './built-web.ts';
import { createBrowser, type Browser } from '../core/browser/browser.ts';
import { browserLine } from '../core/browser/line.ts';
import { browserRoutes } from '../core/browser/routes.ts';
import { browserTools } from '../core/browser/tools.ts';
import { filesIn } from '../core/chats/files.ts';
import { chatFileRoutes } from '../core/chats/file-routes.ts';
import { openHouse, until, type House } from '../core/tests/house.ts';

const limit = { timeout: 120_000 };
let web: Awaited<ReturnType<typeof builtWeb>>;
let deskBrowser: PlaywrightBrowser | undefined;
let phoneBrowser: PlaywrightBrowser | undefined;
let house: House;
let browser: Browser;
let site: Server;
let at = '';
/** The lines that stand to the core, to cut them as a network does. */
const connections = new Set<Socket>();
let isCut = false;

/** Each thing stands where a test finds it without looking. */
const pages: Record<string, string> = {
  '/': `<!doctype html><meta name="viewport" content="width=device-width"><title>Shop</title><style>body{margin:0;font:16px sans-serif;height:3000px;background:#fff}body>*{position:absolute;left:20px;width:200px;height:40px;box-sizing:border-box}</style>
    <input id="name" style="top:20px" aria-label="Name"><button id="buy" style="top:80px" onclick="this.textContent='Bought'">Buy</button>
    <select id="size" style="top:140px" onchange="document.title=this.value"><option>Small<option>Large</select><a href="/next" style="top:200px">Next page</a>
    <script>setTimeout(() => console.error('no stock'))</script>`,
  '/next': '<!doctype html><meta name="viewport" content="width=device-width"><title>Second</title><body style="margin:0;background:#cfc">Here',
};

before(async () => {
  web = await builtWeb();
  site = createServer((request, response) => {
    if (request.url === '/file') return void response.writeHead(200, { 'content-disposition': 'attachment; filename=prices.csv' }).end('1');
    const page = pages[request.url!];
    response.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(page);
  }).listen(0, '127.0.0.1');
  await until(() => site.listening);
  at = `localhost:${(site.address() as AddressInfo).port}`;
  house = await openHouse({
    webFolder: web.folder,
    act: async (action) => {
      if (action.type === 'draft') house.store.drafts.set(action.chatId, { text: action.text, files: action.files, at: Date.now() });
      if (action.type === 'stop') house.store.chats.change(action.chatId, { state: 'resting' });
    },
    more(store) {
      const home = mkdtempSync(path.join(tmpdir(), 'cindertrack-files-'));
      const files = filesIn(home);
      browser = createBrowser({ store, home, corePorts: () => [house.port], projectPorts: async () => [(site.address() as AddressInfo).port], keep: async (chatId, { data, ...its }) => files.keep(chatId, its, data) });
      return { routes: [...browserRoutes({ browser, store }), ...chatFileRoutes({ files, store, goal: async () => null })], lines: { '/live/browser': browserLine(browser) } };
    },
  });
  house.http.on('connection', (socket: Socket) => {
    if (isCut) return void socket.destroy();
    connections.add(socket.on('close', () => connections.delete(socket)));
  });
  house.store.settings.set('all', 'language', 'en');
  mkdirSync(path.join(house.folder, 'work'));
  writeFileSync(path.join(house.folder, 'work/a.ts'), '1\n');
});
after(async () => {
  await Promise.all([deskBrowser?.close(), phoneBrowser?.close()]);
  await browser.end();
  site.close();
  site.closeAllConnections();
  house.close();
  web.close();
});

/** Where a point of the page stands on the screen. */
const spot = async (page: Page, x: number, y: number) => {
  const canvas = page.locator('.picture canvas');
  const box = (await canvas.boundingBox())!;
  const [window] = await browser.lines(await page.evaluate(() => location.pathname.split('/')[2]!));
  return { x: box.x + (x * box.width) / window!.size.width, y: box.y + (y * box.height) / window!.size.height };
};
/** A picture of the page stands there, in the size the page has. */
const shows = (page: Page) => page.waitForFunction(() => document.querySelector('.picture:not([data-waits], [data-old]) canvas')?.clientWidth, undefined, { timeout: 20_000 });
/** The colour in the middle of the picture. */
const middle = (page: Page) => page.evaluate(() => {
  const canvas = document.querySelector<HTMLCanvasElement>('.picture canvas')!;
  return [...canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height * 0.8, 1, 1).data.subarray(0, 3)];
});
const isGreen = async (page: Page) => page.waitForFunction(() => {
  const canvas = document.querySelector<HTMLCanvasElement>('.picture canvas')!;
  const [red, green] = canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height * 0.8, 1, 1).data;
  return green! > 240 && red! < 230;
}, undefined, { timeout: 20_000 });

async function openPage(kind: 'desk' | 'phone', chatId: string) {
  const options = kind === 'desk' ? { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 } : { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
  const launched = kind === 'desk' ? (deskBrowser ??= await chromium.launch({ channel: 'chrome' })) : (phoneBrowser ??= await webkit.launch());
  const outer = await launched.newContext(options);
  const page = await outer.newPage();
  const faults: string[] = [];
  page.on('pageerror', (error) => faults.push(error.message));
  house.addChat(chatId, { folder: path.join(house.folder, 'work'), adapter: 'claude' });
  await page.goto(`${house.address}/chat/${chatId}/browser#in=${house.door.linkIn().split('#in=')[1]}`);
  await page.getByText('No page is open').waitFor();
  const address = page.getByRole('combobox', { name: 'Address' });
  const visit = async (to: string) => {
    await address.click();
    await address.fill(to);
    await address.press('Enter');
  };
  return { outer, page, faults, address, visit };
}
const inside = (chatId: string, id: number) => browser.windowOf(chatId, id).page;

test('on the desktop: opens, presses, types with Telex, chooses, goes back, points into the message, and stands there again after the line broke', limit, async () => {
  const { outer, page, faults, address, visit } = await openPage('desk', 'chatondesk00');
  try {
    assert.equal(browser.isRunning, false, 'nothing runs before an address is asked for');
    await visit(at);
    await shows(page);
    const [line] = await browser.lines('chatondesk00');
    const its = inside('chatondesk00', line!.id);
    // As large as the place it stands in, and sharp.
    const box = (await page.locator('.picture').boundingBox())!;
    await its.waitForFunction(([width, height]) => innerWidth === width && innerHeight === height, [Math.round(box.width), Math.round(box.height)]);
    await page.waitForFunction((width) => document.querySelector<HTMLCanvasElement>('.picture canvas')!.width >= width * 2 - 2, Math.floor(box.width));

    const press = async (x: number, y: number) => {
      const { x: left, y: top } = await spot(page, x, y);
      await page.mouse.click(left, top);
    };
    await press(100, 100);
    await its.waitForFunction(() => document.getElementById('buy')!.textContent === 'Bought');
    await press(100, 40);
    await its.waitForFunction(() => document.activeElement?.id === 'name');
    await page.keyboard.type('Ti');
    const keys = await page.context().newCDPSession(page);
    for (const text of ['e', 'ê', 'ên']) await keys.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    await keys.send('Input.insertText', { text: 'ến' });
    await page.keyboard.type(' x');
    await page.keyboard.press('Backspace');
    await its.waitForFunction(() => (document.getElementById('name') as HTMLInputElement).value === 'Tiến ');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Sam');
    await its.waitForFunction(() => (document.getElementById('name') as HTMLInputElement).value === 'Sam');
    // The way out for the keyboard.
    await page.keyboard.press('ControlOrMeta+l');
    assert.ok(await address.evaluate((field) => field === document.activeElement));
    await page.keyboard.press('Escape');

    // A list, which Chrome draws outside of the picture.
    await press(100, 160);
    await page.getByRole('option', { name: 'Large' }).click();
    await its.waitForFunction(() => document.title === 'Large');

    await page.mouse.move(...(Object.values(await spot(page, 100, 300)) as [number, number]));
    await page.mouse.wheel(0, 200);
    // Playwright halves the wheel on a screen of two dots a point.
    await its.waitForFunction(() => scrollY === 100);
    await its.evaluate(() => scrollTo(0, 0));
    await its.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

    // Pointing: what is under the mouse is named, a press puts it into the message, and the page hears nothing of it.
    await its.evaluate(() => (document.getElementById('buy')!.textContent = 'Buy'));
    await page.getByRole('button', { name: 'Point at', exact: true }).click();
    const { x, y } = await spot(page, 100, 100);
    await page.mouse.move(x, y);
    await page.getByText('button Buy').waitFor();
    await page.mouse.click(x, y);
    await until(() => /button "Buy"/.test(house.store.chats.lines(['chatondesk00'])[0]!.draft?.text ?? ''));
    assert.equal(house.store.chats.lines(['chatondesk00'])[0]!.draft!.files.length, 1);
    assert.equal(await its.evaluate(() => document.getElementById('buy')!.textContent), 'Buy');

    // What went wrong on the page, folded, and into the chat.
    await page.getByRole('button', { name: '1 error on the page' }).click();
    await page.getByRole('button', { name: 'Put into the chat' }).click();
    await until(() => /no stock/.test(house.store.chats.lines(['chatondesk00'])[0]!.draft?.text ?? ''));

    await press(60, 210);
    await isGreen(page);
    await page.getByRole('button', { name: 'Page before' }).click();
    await its.waitForFunction(() => document.querySelector('#buy') !== null);

    // The line breaks and comes back: the page is there again, and hears the hands.
    await visit(`${at}/next`);
    await isGreen(page);
    isCut = true;
    for (const socket of connections) socket.destroy();
    await page.getByText('Connection lost, connecting again. The page is still open.').waitFor();
    isCut = false;
    await shows(page);
    await its.evaluate(() => (document.body.style.background = '#fff'));
    await page.waitForFunction(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('.picture canvas')!;
      return canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height * 0.8, 1, 1).data[0]! > 250;
    });
    assert.ok((await middle(page))[0]! > 250);

    // A design is tried in the size of a phone.
    await page.getByRole('button', { name: 'Page size, windows, permissions' }).click();
    await page.getByRole('menuitemradio', { name: 'Phone' }).click();
    await its.waitForFunction(() => innerWidth === 390 && innerHeight === 844);
    assert.deepEqual(faults, []);
  } finally {
    await outer.close();
  }
});

test('an agent\'s window: whose hand it is, taken over and given back; a refused address says why and can be allowed; a download asks', limit, async () => {
  house.store.settings.set('all', 'moreTools', { browser: true });
  const { outer, page, faults } = await openPage('desk', 'chatofagent0');
  try {
    const tools = new Map(browserTools(browser, async () => '').map((one) => [one.name, one]));
    const chat = house.store.chats.get('chatofagent0')!;
    const call = async (name: string, input: unknown) => (await tools.get(name)!.run({ chat, input } as never)) as { ok: boolean; text: string };
    house.store.chats.change('chatofagent0', { state: 'working' });
    await call('page_open', { address: at });
    await shows(page);
    const look = (await call('page_look', {})).text;
    await page.getByText('Claude read the page').waitFor();
    await call('page_press', { what: look.match(/\[(\w+)\] button "Buy"/)![1]! });
    await page.getByText('Claude pressed “Buy”').waitFor();

    // While it works no hand of the person counts.
    const [line] = await browser.lines('chatofagent0');
    const its = inside('chatofagent0', line!.id);
    const { x, y } = await spot(page, 100, 40);
    await page.mouse.click(x, y);
    await page.getByRole('button', { name: 'Let me do it' }).click();
    await page.getByText('You hold this window').waitFor();
    assert.equal(await its.evaluate(() => document.activeElement?.id), 'buy');
    await page.mouse.click(x, y);
    await its.waitForFunction(() => document.activeElement?.id === 'name');
    assert.match((await call('page_press', { what: 'e1' })).text, /no e1|taken over/);
    await page.getByRole('button', { name: 'Give it back to Claude' }).click();
    await page.getByRole('button', { name: 'Let me do it' }).waitFor();

    await call('page_open', { address: 'http://192.168.1.77:8080/' });
    const refused = page.getByText('Claude may not open 192.168.1.77:8080: it is a computer in the home network');
    await refused.waitFor();
    await page.getByRole('button', { name: 'Allow', exact: true }).click();
    await refused.waitFor({ state: 'detached' });
    assert.deepEqual(browser.own('p').allowed, ['192.168.1.77:8080']);
    await page.getByRole('button', { name: 'Page size, windows, permissions' }).click();
    await page.getByRole('menuitem', { name: 'Permissions and cookies' }).click();
    const may = page.getByRole('switch', { name: 'Agents may use the browser' });
    assert.equal(await may.isChecked(), true);
    await page.getByText('as for all projects').waitFor();
    await may.click();
    await page.getByText('this project only').waitFor();
    assert.deepEqual([house.store.settings.get('p', 'moreTools'), house.store.settings.get('all', 'moreTools')], [{ browser: false }, { browser: true }]);
    await page.getByRole('button', { name: 'No longer allow 192.168.1.77:8080' }).click();
    await until(() => browser.own('p').allowed.length === 0);

    await call('page_open', { address: `${at}/file` });
    await page.getByText(`The page wants to download prices.csv, from ${at}`).waitFor();
    assert.ok(!existsSync(path.join(house.folder, 'work/downloads')));
    await page.getByRole('button', { name: 'Save to downloads' }).click();
    await page.getByText('Saved downloads/prices.csv in the folder of the project').waitFor();
    assert.ok(existsSync(path.join(house.folder, 'work/downloads/prices.csv')));

    await page.getByRole('button', { name: 'Stop Claude' }).click();
    await page.getByText('Claude is resting, so you can use it.').waitFor();
    assert.deepEqual(faults, []);
  } finally {
    await outer.close();
  }
});

test('on a phone, in WebKit: the bar at the thumb, a finger presses and scrolls, the keyboard writes, a finger points and confirms', limit, async () => {
  const { outer, page, faults, visit } = await openPage('phone', 'chatonphone0');
  try {
    await visit(at);
    await shows(page);
    const [line] = await browser.lines('chatonphone0');
    const its = inside('chatonphone0', line!.id);
    await its.waitForFunction(() => innerWidth === 390);
    const bar = (await page.locator('.browser-tools').boundingBox())!;
    assert.ok(bar.y + bar.height >= 759, 'it stands at the lower edge');
    for (const button of await page.locator('.browser-tools button:visible').all()) {
      const { width, height } = (await button.boundingBox())!;
      assert.ok(width >= 44 && height >= 40, await button.innerHTML());
    }
    const tap = async (x: number, y: number) => {
      const place = await spot(page, x, y);
      await page.touchscreen.tap(place.x, place.y);
    };
    await tap(100, 100);
    await its.waitForFunction(() => document.getElementById('buy')!.textContent === 'Bought');
    await tap(100, 40);
    await page.getByRole('button', { name: 'Keyboard' }).tap();
    await page.keyboard.type('Sam');
    await its.waitForFunction(() => (document.getElementById('name') as HTMLInputElement).value === 'Sam');

    // One finger, which Playwright cannot move by itself.
    await page.locator('.picture .hands').evaluate((box) => {
      const { left, top } = box.getBoundingClientRect();
      const finger = (name: string, y: number, isDown = true) => {
        const event = new Event(name, { bubbles: true, cancelable: true });
        const touch = { identifier: 1, clientX: left + 100, clientY: top + y, target: box };
        Object.assign(event, { targetTouches: isDown ? [touch] : [], touches: isDown ? [touch] : [], changedTouches: [touch] });
        box.dispatchEvent(event);
      };
      finger('touchstart', 400);
      for (const y of [380, 340, 300]) finger('touchmove', y);
      finger('touchend', 300, false);
    });
    await its.waitForFunction(() => scrollY >= 90);
    // It glides on, until the next finger.
    await its.evaluate(() => addEventListener('click', () => document.body.setAttribute('data-touched', '')));
    await tap(300, 400);
    await its.waitForFunction(() => document.body.hasAttribute('data-touched'));

    const high = await its.evaluate(() => innerHeight);
    await page.getByRole('button', { name: 'Point at something on the page to put it into the chat' }).tap();
    // The picture is lower at once, the page a moment later: until then a finger points beside what stands there.
    await its.waitForFunction((before) => innerHeight < before, high);
    await its.evaluate(() => document.getElementById('buy')!.scrollIntoView({ block: 'center' }));
    const top = await its.evaluate(() => document.getElementById('buy')!.getBoundingClientRect().top);
    await tap(100, top + 20);
    await page.getByRole('button', { name: 'Put into the chat' }).tap();
    await until(() => /button "Bought"/.test(house.store.chats.lines(['chatonphone0'])[0]!.draft?.text ?? ''));
    await page.waitForFunction(() => location.pathname === '/chat/chatonphone0');
    assert.deepEqual(faults, []);
  } finally {
    await outer.close();
  }
});

test('a pressed link to an HTML file shows the page in one window; one that is gone opens none', limit, async () => {
  const { outer, page, faults } = await openPage('desk', 'chatwithhtml');
  const press = (file: string, times = 1) => page.evaluate(([to, count]) => {
    for (let at = 0; at < Number(count); at++) {
      const link = Object.assign(document.createElement('a'), { href: `/chat/chatwithhtml/files?path=${encodeURIComponent(String(to))}` });
      document.body.append(link);
      link.click();
      link.remove();
    }
  }, [file, times]);
  const isDone = () => page.waitForFunction(() => location.pathname === '/chat/chatwithhtml/browser' && location.search === '');
  try {
    writeFileSync(path.join(house.folder, 'work/a b.html'), pages['/next']!);
    await press('gone.html');
    await page.getByText('gone.html is not there (any more).').waitFor();
    assert.deepEqual(await browser.lines('chatwithhtml'), []);
    await press('a b.html', 2);
    await isDone();
    await shows(page);
    await isGreen(page);
    await press('./a b.html');
    await isDone();
    await isGreen(page);
    let lines = await browser.lines('chatwithhtml');
    // It is loaded anew, and has no name for a moment.
    while (lines[0]?.title === '') lines = await browser.lines('chatwithhtml');
    assert.deepEqual(lines.map(({ title }) => title), ['Second']);
    assert.match(lines[0]!.address, /^file:\/\/\/.*\/work\/a%20b\.html$/);
    await page.getByRole('button', { name: 'Page size, windows, permissions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open in this computer’s browser' }).waitFor();
    assert.deepEqual(faults, []);
  } finally {
    await outer.close();
  }
});

test('an address of this computer that a link in the talk names opens as a page of the person, once', limit, async () => {
  const { outer, page, faults } = await openPage('desk', 'chatwithlink');
  const press = (address: string) => page.evaluate((to) => {
    const link = document.createElement('a');
    link.href = `/chat/chatwithlink/browser?path=${encodeURIComponent(to)}`;
    document.body.append(link);
    link.click();
    link.remove();
  }, address);
  try {
    for (let times = 0; times < 2; times++) {
      await press(`http://${at}/next`);
      await page.waitForFunction(() => location.pathname === '/chat/chatwithlink/browser' && location.search === '');
      await until(() => page.url().endsWith('/browser'));
      await shows(page);
      await isGreen(page);
    }
    assert.deepEqual((await browser.lines('chatwithlink')).map(({ by, address }) => [by, address]), [['person', `http://${at}/next`]]);
    await page.getByRole('button', { name: 'Page size, windows, permissions', exact: true }).click();
    const [out] = await Promise.all([outer.waitForEvent('page'), page.getByRole('menuitem', { name: 'Open in this computer’s browser' }).click()]);
    await out.waitForURL(`http://${at}/next`);
    assert.deepEqual(faults, []);
  } finally {
    await outer.close();
  }
});
