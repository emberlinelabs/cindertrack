// @vitest-environment node
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, webkit, type Browser, type BrowserContextOptions, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';

let vite: ViteDevServer;
let chrome: Browser;
let safari: Browser;
beforeAll(async () => {
  const root = path.join(import.meta.dirname, '../..');
  vite = await createServer({
    root, configFile: path.join(root, '../vite.config.ts'), cacheDir: path.join(root, '../node_modules/.vite-track'), logLevel: 'error', server: { port: 0, hmr: false },
    // Found one by one they would load the page anew in the middle of a test.
    optimizeDeps: { entries: ['**/*.{ts,tsx}', '!**/tests/**', '!dist/**'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime'] },
  });
  await vite.listen();
  [chrome, safari] = await Promise.all([chromium.launch({ channel: 'chrome' }), webkit.launch()]);
}, 90_000);
afterAll(async () => {
  await Promise.all([chrome?.close(), safari?.close(), vite?.close()]);
});

const phone: BrowserContextOptions = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
const desk: BrowserContextOptions = { viewport: { width: 1440, height: 900 } };
async function load(page: Page, at: string, more = ''): Promise<Page> {
  await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?layout=track&at=${encodeURIComponent(at)}${more}`);
  await page.waitForSelector('.app .bar', { state: 'attached' });
  return page;
}
const open = async (browser: Browser, at: string, options: BrowserContextOptions, more = ''): Promise<Page> => load(await (await browser.newContext(options)).newPage(), at, more);
const place = (page: Page) => page.evaluate(() => location.pathname);
const groups = (page: Page) => page.locator('.track-stop').evaluateAll((stops) => stops.map((stop) => (stop as HTMLElement).dataset.group));
/** Where something stands from the side the words begin at. */
const fromStart = (page: Page, what: string) => page.locator(what).first().evaluate((it) => {
  const [mine, sheet] = [it, document.querySelector('.app > .talk')!].map((one) => one.getBoundingClientRect()) as [DOMRect, DOMRect];
  return Math.round(document.documentElement.dir === 'rtl' ? sheet.right - mine.right : mine.left - sheet.left);
});

test('goals hang at their stops in the order they travel; an open one takes the place of the talk and leads on and back', { timeout: 60_000 }, async () => {
  for (const more of ['', '&dir=rtl']) {
    const page = await open(chrome, '/chat/smooth', desk, more);
    await page.waitForSelector('.track-stop .goal-row');
    expect(await groups(page)).toEqual(['working', 'needsYou', 'ready', 'done']);
    // The words, the box and the head begin at one edge, beside the line.
    const edges = await Promise.all(['.transcript [data-row]', '.talk-foot > .composer', '.track-head h1', '.track-head .chat-name'].map((what) => page.locator(what).count().then((n) => (n ? fromStart(page, what) : null))));
    expect(new Set(edges.filter((edge) => edge !== null).map((edge) => Math.round(edge / 4)))).toHaveProperty('size', 1);

    // What is done is a number, until one wants to see it.
    const done = page.locator('.track-stop[data-group="done"]');
    expect(await done.locator('.goal-row').count()).toBe(0);
    await done.locator('.stop-foot .button').click();
    expect(await done.locator('.goal-row').count()).toBe(Number(await done.locator('.stop-count').textContent()));

    await page.locator('.track-stop[data-group="ready"] h2 a').click();
    await page.waitForSelector('.goal-on-track .goal-body');
    const first = await place(page);
    expect(first).toMatch(/^\/goal\//);
    expect(await page.locator('.app > .talk .transcript').count()).toBe(0);
    expect(await page.locator('.track-stop[data-here]').getAttribute('data-group')).toBe('ready');
    await page.locator('.app > .talk .land-bar').waitFor();
    // The band is low now: every stop has only its name.
    expect(await page.locator('.track-stop .goal-row').count()).toBe(0);
    await page.locator('.goal-on-track > nav .button').last().click();
    await expect.poll(() => place(page)).not.toBe(first);
    await page.locator('.goal-on-track > nav .button').first().click();
    await expect.poll(() => place(page)).toBe('/chat/smooth');
    await page.waitForSelector('.transcript [data-row]');
    await page.context().close();
  }
});

test('the line is there for one chat alone, and leaves room to read', { timeout: 60_000 }, async () => {
  const two = await open(chrome, '/chat/smooth?both=smooth,sync', desk);
  await two.waitForSelector('.app > .talk ~ .talk');
  expect(await two.locator('.track').count()).toBe(0);
  await two.context().close();

  const none = await open(chrome, '/chat/tables', desk);
  await none.waitForSelector('.transcript [data-row]');
  expect(await none.locator('.track .track-stops').count()).toBe(0);
  expect(await none.locator('.app > .fuse').count()).toBe(0);
  await none.context().close();

  // The light runs over the line and not behind it.
  const busy = await open(chrome, '/chat/e2e', desk);
  await busy.waitForSelector('.app > .fuse', { state: 'attached' });
  expect(await busy.evaluate(() => Number(getComputedStyle(document.querySelector('.app > .fuse')!).zIndex) > Number(getComputedStyle(document.querySelector('.app > .talk')!, '::before').zIndex))).toBe(true);
  await busy.context().close();

  const page = await open(chrome, '/chat/smooth', desk);
  await page.waitForSelector('.track-stop .goal-row');
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.waitForSelector('.track-stop .goal-row', { state: 'detached' });
  // What waits for the person can still be answered.
  await page.locator('.track-stop[data-group="needsYou"] .button').waitFor();
  await page.context().close();
});

test('the light that runs down the line goes on round the box, by one clock', { timeout: 60_000 }, async () => {
  for (const [browser, more] of [[chrome, ''], [chrome, '&dir=rtl'], [safari, '']] as const) {
    const page = await open(browser, '/chat/e2e', desk, more);
    const clock = () => page.evaluate(() => document.getAnimations().map((one) => one as CSSAnimation).filter(({ animationName }) => /-the-box$/.test(animationName)).map(({ animationName, startTime }) => [animationName, startTime]).toSorted());
    await expect.poll(clock).toEqual([['along-the-box', 0], ['to-the-box', 0], ['up-the-box', 0]]);
    // The line ends where the box begins.
    const [line, box] = await Promise.all(['.app > .fuse', '.talk-foot .composer'].map((what) => page.locator(what).evaluate((it) => { const { left, right, bottom } = it.getBoundingClientRect(); return { left, right, bottom }; })));
    expect(Math.abs(more ? line!.left - box!.right : line!.right - box!.left)).toBeLessThanOrEqual(1);
    expect(box!.bottom - line!.bottom).toBe(32);
    await page.context().close();
  }
});

test('beside an open goal the light passes behind the marks, turns only where there is something to press, and stands still for less motion', { timeout: 60_000 }, async () => {
  for (const [goal, turns, shape] of [['ring', true, 'cinder'], ['measure', false, 'cinder'], ['measure', false, 'kokonut']] as const) {
    const page = await open(chrome, `/goal/${goal}`, { ...desk, reducedMotion: 'reduce' }, `&scene=busy&shape=${shape}`);
    await page.waitForSelector('.goal-on-track .goal-body > header > .mark');
    const light = page.locator('.app > .fuse');
    await expect.poll(() => light.evaluate((it) => it.getBoundingClientRect().width > 2)).toBe(turns);
    expect(await light.evaluate((it) => Number(getComputedStyle(it).zIndex))).toBeLessThanOrEqual(await page.locator('.goal-body > header > .mark').evaluate((it) => Number(getComputedStyle(it).zIndex)));
    expect(await page.evaluate(() => document.getAnimations().filter((one) => (one.effect as KeyframeEffect).target?.closest('.fuse')).length)).toBe(0);
    await page.context().close();
  }
  const page = await open(chrome, '/chat/e2e', { ...desk, reducedMotion: 'reduce' });
  await page.waitForSelector('.composer > .fuse[data-working]', { state: 'attached' });
  expect(await page.evaluate(() => document.getAnimations().filter((one) => (one.effect as KeyframeEffect).target?.closest('.fuse')).length)).toBe(0);
  await page.context().close();
});

test('the light passes behind the ring of what was asked, and what the message box offers lies over the talk', { timeout: 60_000 }, async () => {
  for (const [browser, more] of [[chrome, ''], [chrome, '&dir=rtl'], [safari, '']] as const) {
    const page = await open(browser, '/chat/e2e', { ...desk, reducedMotion: 'reduce' }, more);
    await page.waitForSelector('.app > .fuse', { state: 'attached' });
    const head = page.locator('.transcript [data-kind="head"]').first();
    await head.waitFor();
    const [light, asked] = await Promise.all([page.locator('.app > .fuse').boundingBox(), head.boundingBox()]);
    // The middle of the ring, and the bare sheet beside it: 4 pixels each.
    const [x, y] = [more ? light!.x + light!.width - 1 : light!.x + 1, asked!.y + 47];
    const look = (at: number) => page.screenshot({ clip: { x: Math.round(at) - 2, y: Math.round(y) - 2, width: 4, height: 4 } });
    await expect.poll(async () => (await look(x)).equals(await look(x + (more ? 16 : -16)))).toBe(true);

    await page.locator('.composer textarea').fill('/');
    const offered = page.locator('.talk-foot .suggestions');
    await offered.waitFor();
    await expect.poll(() => offered.evaluate((it) => { const { left, top, width } = it.getBoundingClientRect(); return it.contains(document.elementFromPoint(left + width / 2, top + 12)); })).toBe(true);
    await page.context().close();
  }
});

test('the width of the talk that a person chose holds here too', { timeout: 60_000 }, async () => {
  const page = await open(chrome, '/chat/smooth', { viewport: { width: 1900, height: 900 } });
  await page.locator('.panel-here .button').click();
  await page.waitForSelector('.app > .panel', { state: 'detached' });
  const widths: number[] = [];
  for (const width of ['narrow', 'normal', 'wide']) {
    await page.evaluate((one) => { document.documentElement.dataset.talkWidth = one; }, width);
    widths.push(await page.locator('.composer').evaluate((box) => box.getBoundingClientRect().width));
  }
  expect(widths.toSorted((a, b) => a - b)).toEqual(widths);
  expect(new Set(widths).size).toBe(3);
  await page.context().close();
});

test('folded, the goals are names on the line itself: the talk has their room, what waits keeps its name, and the device remembers it', { timeout: 60_000 }, async () => {
  for (const [browser, more] of [[chrome, ''], [chrome, '&dir=rtl'], [safari, '&language=de']] as const) {
    const page = await open(browser, '/chat/smooth', desk, more);
    await page.waitForSelector('.track-stop .goal-row');
    const height = () => page.locator('.track').evaluate((it) => it.getBoundingClientRect().height);
    const fold = page.locator('.track-fold .button');
    const middle = () => fold.evaluate((it) => { const { top, height: high } = it.getBoundingClientRect(); return Math.round(top + high / 2); });
    const [before, stood] = [await height(), await middle()];
    await fold.click();
    await page.waitForSelector('.track-stop .goal-row', { state: 'detached' });
    expect(before - await height()).toBeGreaterThan(100);
    expect(await height()).toBeLessThan(80);
    // The button stays under the pointer, and every name stands on the line and ends before the next stop.
    expect(await middle()).toBe(stood);
    const names = await page.locator('.track-stop > h2').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ left, right, top, height: high }) => ({ left, right, middle: Math.round(top + high / 2) })).toSorted((a, b) => a.left - b.left));
    expect(names).toHaveLength(4);
    for (const [at, name] of names.entries()) {
      expect(Math.abs(name.middle - stood)).toBeLessThanOrEqual(1);
      expect(name.right).toBeLessThan(names[at + 1]?.left ?? 1440);
    }
    // The branch in the head is still pressed over all of its height.
    expect(await page.locator('.track-head button').evaluateAll((all) => all.filter((one) => {
      const { left, width, top, bottom } = one.getBoundingClientRect();
      return width > 0 && [top + 2, bottom - 2].some((y) => !one.contains(document.elementFromPoint(left + width / 2, y)));
    }).length)).toBe(0);
    await load(page, '/chat/smooth', more);
    await page.waitForSelector('.track[data-folded]');

    const asks = page.locator('.track-stop[data-group="needsYou"] h2 a');
    // A long title is cut, never the word that says what it waits for.
    await asks.locator('.stop-asks').evaluate((it) => { it.textContent = 'Fix the conflict in the notes when two devices save the same one at once '.repeat(3); });
    expect(await asks.locator('.stop-asks').evaluate((it) => it.scrollWidth > it.clientWidth)).toBe(true);
    expect(await asks.locator('.stop-name').evaluate((it) => Math.ceil(it.getBoundingClientRect().width) >= it.scrollWidth && getComputedStyle(it).flexShrink === '0')).toBe(true);
    await asks.click();
    await page.waitForSelector('.goal-on-track .goal-body');
    await page.locator('.goal-on-track > nav .button').first().click();
    await page.waitForSelector('.transcript [data-row]');

    // In a small window what waits is still written out, and no number is lost.
    await page.setViewportSize({ width: 800, height: 900 });
    expect(await page.locator('.track-stop[data-group="needsYou"] .stop-name').evaluate((it) => it.scrollWidth - it.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.locator('.track-stop').evaluateAll((all) => all.filter((one) => {
      const [name, number] = ['h2', '.stop-count'].map((what) => one.querySelector(what)!.getBoundingClientRect()) as [DOMRect, DOMRect];
      return number.width === 0 || number.left < name.left || number.right > name.right;
    }).length)).toBe(0);
    // There the mark is most of what one sees, so it is pressed as well.
    expect(await page.locator('.track-stop > .mark').evaluateAll((all) => all.filter((one) => {
      const { left, top, width, height: high } = one.getBoundingClientRect();
      return !one.parentElement!.querySelector('h2 a')!.contains(document.elementFromPoint(left + width / 2, top + high / 2 + 2));
    }).length)).toBe(0);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.keyboard.press('h');
    await page.waitForSelector('.track-stop .goal-row');
    expect(await height()).toBe(before);
    await page.context().close();
  }
});

test('under a finger the button that folds lies over no name, and each name leads to its goal', { timeout: 60_000 }, async () => {
  for (const [browser, more] of [[chrome, ''], [safari, '&dir=rtl']] as const) {
    for (const width of [760, 900, 1024, 1440]) {
      const page = await open(browser, '/chat/smooth', { viewport: { width, height: 600 }, hasTouch: true }, more);
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      const free = () => page.locator('.track-fold .button').evaluate((it) => {
        const { left, top, width: wide } = it.getBoundingClientRect();
        return Array.from({ length: 80 }, (_, at) => document.elementFromPoint(left + wide / 2, top + at)).filter((one) => it.contains(one)).length;
      });
      const others = () => page.locator('.app > .panel > .bar :is(a, .button)').evaluateAll((all) => all.filter((one) => {
        const { left, top, width: wide, height } = one.getBoundingClientRect();
        return wide > 0 && left >= 0 && left < innerWidth && !one.contains(document.elementFromPoint(left + wide / 2, top + 1)) && height > 0;
      }).length);
      await page.waitForSelector('.track-fold .button');
      expect(await free()).toBeGreaterThanOrEqual(44);
      await page.locator('.track-fold .button').tap();
      await page.waitForSelector('.track[data-folded]');
      // Just pressed, it is still a little smaller.
      await expect.poll(free).toBeGreaterThanOrEqual(44);
      expect(await others()).toBe(0);
      await page.locator('.track-fold .button').tap();
      await page.waitForSelector('.track:not([data-folded])');
      await page.waitForSelector('.track-stop h2 a');
      expect(await page.locator('.track-stop h2 a').evaluateAll((all) => all.filter((one) => {
        const { left, top, width: wide, height } = one.getBoundingClientRect();
        return document.elementFromPoint(left + wide / 2, top + height / 2)?.closest('.track-fold');
      }).length)).toBe(0);
      await page.locator('.track-stop[data-group="done"] h2 a').tap();
      await expect.poll(() => place(page)).toMatch(/^\/goal\//);
      await page.context().close();
    }
  }
});

test('on a phone the stops are four names over the talk that never lie on each other', { timeout: 60_000 }, async () => {
  for (const more of ['&language=vi', '&language=de', '&language=ru', '&dir=rtl']) {
    const page = await open(safari, '/chat/smooth', phone, more);
    await page.waitForSelector('.track-stop h2 a');
    // What a wide window remembers as folded changes nothing here.
    await page.evaluate(() => localStorage.setItem('cindertrack.goals-folded', 'true'));
    await load(page, '/chat/smooth', more);
    await page.waitForSelector('.track-stop h2 a');
    expect(await page.locator('.track[data-folded], .track-fold').count()).toBe(0);
    const names = await page.locator('.stop-name').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ left, right }) => [left, right] as const).toSorted(([a], [b]) => a - b));
    expect(names).toHaveLength(4);
    for (const [at, [, right]] of names.entries()) expect(right).toBeLessThanOrEqual(names[at + 1]?.[0] ?? 375);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    for (const height of await page.locator('.track-stop').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height))) expect(height).toBeGreaterThanOrEqual(44);
    if (more === '&language=vi') {
      await page.locator('.track-stop[data-group="needsYou"] h2 a').tap();
      await expect.poll(() => place(page)).toBe('/chat/smooth/goals');
      await page.locator('.app > .panel .goal-row').first().waitFor();
    }
    await page.context().close();
  }
});

test('the styles of the line leave the slider of the effort alone: its dots stand where the knob stops', { timeout: 60_000 }, async () => {
  for (const [browser, options] of [[chrome, desk], [safari, phone]] as const) {
    const page = await open(browser, '/chat/smooth', options);
    await page.locator('.model-pick').first().click();
    const off = await page.locator('.effort-slider .rail').evaluate((rail) => {
      const [box, knob] = [rail.getBoundingClientRect(), Number.parseFloat(getComputedStyle(rail).getPropertyValue('--knob'))];
      const dots = [...rail.querySelectorAll('.stops > i')].map((dot) => dot.getBoundingClientRect());
      return dots.map(({ x, width }, index) => Math.abs(x + width / 2 - box.x - knob / 2 - (index / (dots.length - 1)) * (box.width - knob)));
    });
    expect(off.length).toBeGreaterThan(1);
    expect(Math.max(...off)).toBeLessThan(1);
    await page.context().close();
  }
});
