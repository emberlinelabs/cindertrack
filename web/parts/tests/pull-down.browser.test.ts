// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';

let vite: ViteDevServer;
let cache: string;
const browsers: Partial<Record<'chrome' | 'webkit', Browser>> = {};
beforeAll(async () => {
  cache = mkdtempSync(path.join(tmpdir(), 'cindertrack-pull-'));
  vite = await createServer({
    configFile: path.join(import.meta.dirname, '../../../vite.config.ts'), root: path.join(import.meta.dirname, '../..'), server: { port: 0, hmr: false }, logLevel: 'error',
    cacheDir: cache, optimizeDeps: { entries: ['parts/show.html'] },
  });
  await vite.listen();
  browsers.chrome = await chromium.launch({ channel: 'chrome' });
  browsers.webkit = await webkit.launch();
}, 60_000);
afterAll(async () => {
  await Promise.all(Object.values(browsers).map((browser) => browser.close()));
  await vite.close();
  rmSync(cache, { recursive: true, force: true });
});

type Kind = 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel';
interface Shown { it: Page; /** One event of a finger; `y` counts from the upper edge of the sheet at rest. */ touch(kind: Kind, y?: number, x?: number): Promise<void>; /** Another finger beside the one at `y`. */ second(y: number): Promise<void>; top(): Promise<number>; rest: number }

/** The page of the parts with the menu of that button open. Chrome gets real touches, with the browser's own scrolling; WebKit takes only ones made by hand. */
async function open(browser: 'chrome' | 'webkit', label: string, more: { width?: number; reducedMotion?: 'reduce' } = {}): Promise<Shown> {
  const { width = 390, ...rest } = more;
  const context = await browsers[browser]!.newContext({ viewport: { width, height: 700 }, hasTouch: true, isMobile: true, ...rest });
  const it = await context.newPage();
  it.setDefaultTimeout(15_000);
  await it.goto(`${vite.resolvedUrls!.local[0]}parts/show.html`);
  await it.evaluate(() => document.fonts.ready);
  await it.getByRole('button', { name: label, exact: true }).first().tap();
  await it.waitForSelector('.over:popover-open');
  await settled(it);
  const top = () => it.locator('.over').evaluate((sheet) => sheet.getBoundingClientRect().top);
  const start = await top();
  const session = browser === 'chrome' ? await context.newCDPSession(it) : null;
  return {
    it, top, rest: start,
    second: async (y) => void (await session!.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 100, y: start + y, id: 0 }, { x: 200, y: start + y, id: 1 }] })),
    async touch(kind, y = 0, x = 100) {
      const touchPoints = kind === 'touchEnd' || kind === 'touchCancel' ? [] : [{ x, y: start + y }];
      if (session) return void (await session.send('Input.dispatchTouchEvent', { type: kind, touchPoints }));
      await it.evaluate(([name, points]) => {
        const sheet = document.querySelector('.over')!;
        const touches = points.map(({ x: clientX, y: clientY }) => ({ identifier: 1, clientX, clientY }));
        (name === 'touchstart' ? document.elementFromPoint(touches[0]!.clientX, touches[0]!.clientY)! : sheet).dispatchEvent(Object.assign(new Event(name, { bubbles: true, cancelable: true }), { touches, changedTouches: [{ identifier: 1 }, ...touches] }));
      }, [kind.toLowerCase(), touchPoints] as const);
    },
  };
}
const settled = (it: Page) => it.waitForFunction(() => document.getAnimations().every((one) => one.playState !== 'running' || !(one.effect as KeyframeEffect).target?.closest('.over')));
const isGone = (it: Page) => it.waitForFunction(() => !document.querySelector('.over'));
/** Slowly, and at rest before it is let go: no flick. */
async function pull({ it, touch }: Shown, from: number, to: number): Promise<void> {
  await touch('touchStart', from);
  for (let step = 1; step <= 10; step += 1) await touch('touchMove', from + ((to - from) * step) / 10);
  // By the clock of its event the finger has long come to rest, so nobody has to wait for that.
  await it.evaluate(() => document.addEventListener('touchend', (event) => Object.defineProperty(event, 'timeStamp', { value: event.timeStamp + 1000 }), { capture: true, once: true }));
}

test.each(['chrome', 'webkit'] as const)('in %s a sheet follows the finger, goes back when it was not meant, and closes when it was pulled far', { timeout: 60_000 }, async (browser) => {
  const sheet = await open(browser, 'Font');
  const { it, touch, top, rest } = sheet;
  await pull(sheet, 10, 70);
  const pulled = (await top()) - rest;
  expect(pulled).toBeGreaterThan(35);
  expect(pulled).toBeLessThanOrEqual(60);
  await touch('touchEnd');
  await settled(it);
  expect(await top()).toBe(rest);
  const high = 700 - rest;
  await it.addStyleTag({ content: ':root { --quick: 1s !important; }' });
  await pull(sheet, 10, 10 + high * 0.7);
  const held = await top();
  await touch('touchEnd');
  // It leaves from under the finger, not from where it stood.
  expect(await top()).toBeGreaterThanOrEqual(held - 1);
  await isGone(it);
  expect(await it.evaluate(() => document.activeElement?.textContent)).toBe('Font');
  await it.context().close();
});

test('it goes back also when the line under the finger was drawn anew meanwhile, and a slider in it is moved without it', { timeout: 60_000 }, async () => {
  const sheet = await open('chrome', 'Font');
  const { it, touch, top, rest } = sheet;
  const line = it.locator('.over [role^="menuitem"]').first();
  const at = (await line.boundingBox())!.y - rest + 10;
  await pull(sheet, at, at + 60);
  expect(await top()).toBeGreaterThan(rest + 35);
  await line.evaluate((old) => old.replaceWith(old.cloneNode(true)));
  await touch('touchEnd');
  await settled(it);
  expect(await top()).toBe(rest);
  // Without the role of a line it loses its size too.
  await line.evaluate((old) => { old.style.cssText = 'display: block; width: 100%; height: 44px'; old.role = 'slider'; });
  const before = await top();
  await pull(sheet, at, at + 60);
  expect(await top()).toBe(before);
  await touch('touchEnd');
  await it.context().close();
});

test('in webkit one that is opened again while the last one still leaves stays open', { timeout: 60_000 }, async () => {
  const sheet = await open('webkit', 'Font');
  const { it, touch, top, rest } = sheet;
  await it.addStyleTag({ content: ':root { --quick: 2s !important; }' });
  await pull(sheet, 10, 10 + (700 - rest) * 0.7);
  await touch('touchEnd');
  await it.keyboard.press('Escape');
  await it.getByRole('button', { name: 'Font', exact: true }).first().tap();
  await it.waitForSelector('.over:popover-open');
  await settled(it);
  expect(await it.locator('.over:popover-open').count()).toBe(1);
  expect(await top()).toBe(rest);
  await it.context().close();
});

test('a flick closes it, also a short one; one that the browser takes away, or a second finger, does not', { timeout: 60_000 }, async () => {
  const { it, touch, second, top, rest } = await open('chrome', 'Font');
  for (const over of ['touchCancel', 'second'] as const) {
    await touch('touchStart', 10);
    for (const y of [40, 100, 150]) await touch('touchMove', y);
    expect(await top(), over).toBeGreaterThan(rest + 100);
    if (over === 'second') {
      await second(150);
      await touch('touchEnd');
    } else await touch(over);
    await settled(it);
    expect(await top(), over).toBe(rest);
  }
  // All of it in one go, so that no slow computer makes a slow finger of it.
  await it.evaluate(() => {
    const sheet = document.querySelector('.over')!;
    const send = (name: string, clientY: number, at: number) => {
      const event = Object.assign(new Event(name, { bubbles: true, cancelable: true }), { touches: [{ identifier: 1, clientX: 9, clientY }], changedTouches: [{ identifier: 1, clientX: 9, clientY }] });
      Object.defineProperty(event, 'timeStamp', { value: at });
      sheet.dispatchEvent(event);
    };
    for (const [at, y] of [0, 10, 30, 60].entries()) send(at === 0 ? 'touchstart' : 'touchmove', y, at * 16);
    send('touchend', 60, 50);
  });
  await isGone(it);
  await it.context().close();
});

test('what is in it scrolls as ever: up, and down until it is at its top; only then the sheet comes along, and nothing in it is pressed', { timeout: 60_000 }, async () => {
  const sheet = await open('chrome', 'Font');
  const { it, touch, top, rest } = sheet;
  await it.locator('.over').evaluate((over) => { over.style.maxHeight = '110px'; });
  const low = 700 - 110;
  const scrolled = () => it.locator('.over').evaluate((over) => over.scrollTop);
  const by = low - rest;
  await pull(sheet, by + 100, by + 10);
  await touch('touchEnd');
  const before = await scrolled();
  expect(before).toBeGreaterThan(40);
  expect(await top()).toBe(low);
  await pull(sheet, by + 50, by + 90);
  expect(await top()).toBe(low);
  expect(await scrolled()).toBeLessThan(before);
  await touch('touchEnd');
  await it.locator('.over').evaluate((over) => { over.scrollTop = 0; });
  await pull(sheet, by + 50, by + 90);
  expect(await top()).toBeGreaterThan(low + 15);
  await touch('touchEnd');
  await settled(it);
  // Let go over a line of the menu, it has chosen none.
  expect(await it.locator('.over:popover-open').count()).toBe(1);
  await it.keyboard.press('Escape');
  await isGone(it);
  await it.context().close();
});

test('it is caught while it goes back, and closes from under the finger by Esc', { timeout: 60_000 }, async () => {
  const sheet = await open('chrome', 'Font');
  const { it, touch, top, rest } = sheet;
  await it.addStyleTag({ content: ':root { --slide: 3s !important; }' });
  await pull(sheet, 10, 75);
  const held = await top();
  await touch('touchEnd');
  await it.waitForFunction((at) => document.querySelector('.over')!.getBoundingClientRect().top < at, held - 5);
  await touch('touchStart', 60);
  await touch('touchMove', 90);
  const caught = await top();
  expect(caught).toBeGreaterThan(rest);
  await touch('touchMove', 95);
  expect(Math.abs((await top()) - caught)).toBeLessThan(20);
  await it.keyboard.press('Escape');
  await isGone(it);
  await touch('touchEnd');
  await it.context().close();
});

test('for less motion it follows all the same, and is back at once; beside a desk it is no sheet and stays', { timeout: 60_000 }, async () => {
  const calm = await open('chrome', 'Font', { reducedMotion: 'reduce' });
  await pull(calm, 10, 70);
  expect(await calm.top()).toBeGreaterThan(calm.rest + 35);
  await calm.touch('touchEnd');
  expect(await calm.top()).toBe(calm.rest);
  await calm.it.context().close();
  const wide = await open('chrome', 'Font', { width: 900 });
  await pull(wide, 20, 120);
  // It hangs at its button, and goes where the page scrolls.
  expect(await wide.it.locator('.over').evaluate((over) => [over.style.translate, over.matches(':popover-open')])).toEqual(['', true]);
  await wide.touch('touchEnd');
  await wide.it.context().close();
});
