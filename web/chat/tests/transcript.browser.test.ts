// @vitest-environment node
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Outgoing } from '../../../protocol/commands.ts';
import type { Item } from '../../../protocol/items.ts';
import { ShapeSchema } from '../../../protocol/services.ts';
import { answers } from '../../frame/show-world.ts';

declare global {
  interface Window {
    tell(items: Item[], reset?: boolean): void;
    rows: Item[];
    older: (() => void)[];
    grow(text?: string): Promise<number[]>;
    send(...queue: Outgoing[]): void;
  }
}

let vite: ViteDevServer;
let chrome: Browser;
let safari: Browser;
beforeAll(async () => {
  vite = await createServer({
    configFile: path.join(import.meta.dirname, '../../../vite.config.ts'),
    cacheDir: path.join(import.meta.dirname, '../../../node_modules/.vite-transcript'),
    server: { port: 0, host: '127.0.0.1', hmr: false },
    logLevel: 'error',
  });
  await vite.listen();
  [chrome, safari] = await Promise.all([chromium.launch({ channel: 'chrome' }), webkit.launch()]);
}, 90_000);
afterAll(() => Promise.all([chrome?.close(), safari?.close(), vite?.close()]));
const browsers = [['Chrome', () => chrome], ['WebKit', () => safari]] as const;

const page = '.transcript > .page';
const place = (it: Page) => it.$eval(page, ({ scrollTop, scrollHeight, clientHeight }) => ({ top: scrollTop, toEnd: scrollHeight - clientHeight - scrollTop }));
const drawn = (it: Page) => it.$$eval('[data-row]', (rows) => rows.length);
const topOf = (it: Page, id: string) => it.$eval(`[data-row="${id}"]`, (row) => row.getBoundingClientRect().top);
/** A row one is reading: the first that begins well under what stays at the top. */
const reading = (it: Page) => it.$$eval('[data-row]:not([data-kind="head"])', (rows) => (rows.find((row) => row.getBoundingClientRect().top > 260) as HTMLElement).dataset.row!);
const settled = (it: Page) => it.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
async function scrollBy(it: Page, by: number) {
  const { top } = await place(it);
  await it.mouse.move(500, 400);
  await it.mouse.wheel(0, by);
  await it.waitForFunction(([selector, before]) => document.querySelector(selector as string)!.scrollTop !== before, [page, top] as const);
  // A wheel swings on for a while.
  await it.waitForFunction((selector) => new Promise<boolean>((done) => {
    const box = document.querySelector(selector)!;
    const before = box.scrollTop;
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done(box.scrollTop === before))));
  }), page);
}

/** More of the last turn, on a phone higher than anybody would guess from its words. `reset`: so much that only the newest of it is told. */
const addTall = (it: Page, count: number, reset = false) => it.evaluate(([n, isNew]) => {
  const last = window.rows.at(-1)!;
  const body = { ...last.body, text: 'Words that take many lines. '.repeat(40) };
  for (let more = 1; more <= n; more++) window.rows.push({ ...last, body, itemId: `n${window.rows.length}`, firstSeq: last.firstSeq + more, lastSeq: last.lastSeq + more } as typeof last);
  window.tell(window.rows.slice(isNew ? -60 : -n), isNew);
}, [count, reset] as const);

/** The person goes to another app, or comes back. */
const look = (it: Page, isSeen: boolean) => it.evaluate((seen) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (seen ? 'visible' : 'hidden') });
  document.dispatchEvent(new Event('visibilitychange'));
}, isSeen);

for (const [name, getBrowser] of browsers) {
  test(`in ${name}: a long chat is short in the page, follows its end, and does not move what is read`, { timeout: 120_000 }, async () => {
    const context = await getBrowser().newContext({ viewport: { width: 1000, height: 900 } });
    try {
      const it = await context.newPage();
      const errors: string[] = [];
      it.on('pageerror', (error) => errors.push(error.message));
      const address = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html`;
      // The first time Vite finds what to make ready, and loads the page anew when it has.
      await it.goto(`${address}?s=work`);
      await it.waitForLoadState('networkidle');
      await it.goto(`${address}?s=long&turns=1000&layout=beside`);
      await it.waitForSelector('[data-row="last"]');
      await settled(it);

      // 5,000 rows, and it opens at its end.
      expect((await place(it)).toEnd).toBeLessThan(1);
      expect(await drawn(it)).toBeLessThan(60);
      const add = (count: number) => it.evaluate((n) => {
        const last = window.rows.at(-1)!;
        for (let more = 1; more <= n; more++) window.rows.push({ ...last, itemId: `${last.itemId}+${window.rows.length}`, firstSeq: last.firstSeq + more, lastSeq: last.lastSeq + more } as typeof last);
        window.tell(window.rows.slice(-n));
      }, count);
      await add(3);
      await settled(it);
      expect((await place(it)).toEnd).toBeLessThan(1);

      // Read further up: nothing pulls it back, and what is read stays, whatever comes at the end.
      for (const by of [-60, -700, -4000, -4000]) await scrollBy(it, by);
      const read = await reading(it);
      const before = await topOf(it, read);
      await add(5);
      await settled(it);
      expect(await topOf(it, read)).toBeCloseTo(before, 0);
      expect(await drawn(it)).toBeLessThan(60);
      expect(await it.getByRole('button', { name: 'Go to the end' }).isVisible()).toBe(true);

      // The way to the end can be pressed whatever row passes under it, a request too.
      const covered = await it.evaluate(async (selector) => {
        const box = document.querySelector(selector)!;
        const top = box.scrollTop;
        const over = new Set<string | undefined>();
        let requests = 0;
        for (let step = 0; step < 100; step++) {
          box.scrollTop -= 9;
          await new Promise(requestAnimationFrame);
          const { x, y, width, height } = document.querySelector('.to-end button')!.getBoundingClientRect();
          const [first, ...under] = document.elementsFromPoint(x + width / 2, y + height / 2);
          if (!first!.closest('.to-end')) over.add(first!.closest<HTMLElement>('[data-row]')?.dataset.kind);
          if (under.some((one) => one.closest('[data-kind="head"]'))) requests++;
        }
        box.scrollTop = top;
        return { over: [...over], requests };
      }, page);
      expect(covered.requests).toBeGreaterThan(0);
      expect(covered.over).toEqual([]);
      await settled(it);

      // What was asked stands at the top while its turn is read; the way up may have ended a little before it got there.
      await scrollBy(it, 40);
      const { stuck, top } = await it.evaluate((selector) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        const at = document.elementsFromPoint(box.x + box.width / 2, box.y + 20).find((one) => one.closest('[data-kind="head"]'));
        return { stuck: at?.closest<HTMLElement>('[data-kind="head"]')!.getBoundingClientRect().top, top: box.top };
      }, page);
      expect(stuck).toBeCloseTo(top, 0);

      // Its buttons are in view already: the keyboard going to them moves nothing.
      const at = await place(it);
      await it.evaluate(() => document.querySelector<HTMLElement>('[data-pinned] button')!.focus());
      await settled(it);
      expect(await place(it)).toEqual(at);

      // The line of a turn is pressed: it stays where it is, and its work stands under it.
      const fold = it.locator('[data-kind="fold"] button').filter({ visible: true });
      const index = await fold.evaluateAll((all) => all.findIndex((one) => one.getBoundingClientRect().top > 250));
      const line = fold.nth(index);
      const id = await line.evaluate((one) => one.closest<HTMLElement>('[data-row]')!.dataset.row!);
      const was = await topOf(it, id);
      await line.click();
      await it.waitForSelector(`[data-row="${id}"] [aria-expanded="true"]`);
      expect(await topOf(it, id)).toBeCloseTo(was, 0);
      expect(await it.$eval(`[data-row="${id}"]`, (row) => (row.nextElementSibling as HTMLElement).textContent)).toContain('Let me look.');

      // The window gets narrower, then lower, as when the keyboard of a phone comes.
      await it.setViewportSize({ width: 700, height: 900 });
      await settled(it);
      const narrow = await reading(it);
      const there = await topOf(it, narrow);
      await it.setViewportSize({ width: 700, height: 560 });
      await settled(it);
      expect(await topOf(it, narrow)).toBeCloseTo(there, 0);

      // A finger on it holds the page still, and lets go of it even where the button went meanwhile.
      expect(await it.evaluate((selector) => {
        const [box, button] = [document.querySelector(selector)!, document.querySelector('.to-end .button')!];
        const flow = () => getComputedStyle(box).overflowY;
        const seen = [flow()];
        for (const end of ['touchend', 'touchcancel']) {
          button.dispatchEvent(new Event('touchstart', { bubbles: true }));
          seen.push(flow());
          const parent = button.parentElement!;
          button.remove();
          button.dispatchEvent(new Event(end, { bubbles: true }));
          parent.append(button);
          seen.push(flow());
        }
        return seen;
      }, page)).toEqual(['auto', 'hidden', 'auto', 'hidden', 'auto']);
      await it.getByRole('button', { name: 'Go to the end' }).click();
      await settled(it);
      expect((await place(it)).toEnd).toBeLessThan(1);
      await it.setViewportSize({ width: 700, height: 400 });
      await settled(it);
      expect((await place(it)).toEnd).toBeLessThan(1);

      // From one request to the one before.
      await it.keyboard.press('Alt+ArrowUp');
      await settled(it);
      expect((await place(it)).toEnd).toBeGreaterThan(10);

      // Older rows come while the top is read.
      await it.goto(`${address}?s=long&turns=60&paged=1`);
      await it.setViewportSize({ width: 1000, height: 900 });
      await it.waitForSelector('[data-row="last"]');
      while (!(await it.evaluate(() => window.older.length))) await scrollBy(it, -3000);
      const old = await reading(it);
      const oldTop = await topOf(it, old);
      const high = await it.$eval(page, (box) => box.scrollHeight);
      await it.evaluate(() => window.older.shift()!());
      await it.waitForFunction(([selector, height]) => document.querySelector(selector as string)!.scrollHeight > (height as number) + 300, [page, high] as const);
      expect(await topOf(it, old)).toBeCloseTo(oldTop, 0);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

for (const [name, getBrowser] of browsers) {
  test(`in ${name}: who followed the end and put the app away finds the place again, however much has come`, { timeout: 120_000 }, async () => {
    const context = await getBrowser().newContext({ viewport: { width: 390, height: 700 } });
    try {
      const it = await context.newPage();
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=long&turns=300`);
      await it.waitForSelector('[data-row="last"]');
      await settled(it);
      expect((await place(it)).toEnd).toBeLessThan(1);
      const add = (count: number, reset = false) => addTall(it, count, reset);
      const toEnd = it.getByRole('button', { name: 'Go to the end' });

      // Nothing came: it is as if one had never been away.
      await look(it, false);
      await look(it, true);
      await add(0);
      await add(4);
      await settled(it);
      expect((await place(it)).toEnd).toBeLessThan(1);

      // Not what stands at the end of a turn, such as its files: that goes on down as the turn grows.
      const wordsInView = () => it.$$eval('[data-kind="words"]', (all) => (all.find((row) => row.getBoundingClientRect().bottom > 200) as HTMLElement).dataset.row!);
      const read = await wordsInView();
      const before = await topOf(it, read);
      await look(it, false);
      await add(3);
      await look(it, true);
      await add(3);
      await settled(it);
      expect(await topOf(it, read)).toBeCloseTo(before, 0);
      await toEnd.waitFor();
      // Now they look: what comes moves nothing, and the way down leads to the end.
      await add(1);
      await settled(it);
      expect(await topOf(it, read)).toBeCloseTo(before, 0);
      await toEnd.click();
      await add(1);
      await settled(it);
      expect((await place(it)).toEnd).toBeLessThan(1);

      // So much that the core sends only the newest: the page goes back for the rest by itself.
      const far = await wordsInView();
      const there = await topOf(it, far);
      await look(it, false);
      await look(it, true);
      await add(500, true);
      await it.waitForFunction((id) => {
        window.older.splice(0).forEach((come) => come());
        return document.querySelector(`[data-row="${id}"]`) !== null;
      }, far);
      await settled(it);
      expect(await topOf(it, far)).toBeCloseTo(there, 0);
      expect(await toEnd.isVisible()).toBe(true);
    } finally {
      await context.close();
    }
  });
}

for (const [name, getBrowser] of browsers) {
  // The turn is longer than all before it, and the finger goes past where it begins.
  test.each([[2, 300], [40, 20]])(`in ${name}: a finger that goes up through a long turn moves the page by its own way and no further (%i turns, %i rows)`, { timeout: 120_000 }, async (turns, count) => {
    const context = await getBrowser().newContext({ viewport: { width: 390, height: 700 } });
    try {
      const it = await context.newPage();
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=long&turns=${turns}`);
      await it.waitForSelector('[data-row="last"]');
      await addTall(it, count);
      await settled(it);
      const off = await it.evaluate(async (selector) => {
        const box = document.querySelector(selector)!;
        const frame = () => new Promise(requestAnimationFrame);
        box.dispatchEvent(new Event('touchstart'));
        const [far, put]: [number[], number[]] = [[], []];
        for (let step = 0; step < 150; step++) {
          const row = [...box.querySelectorAll<HTMLElement>('[data-row]:not([data-kind="head"])')].find((one) => one.getBoundingClientRect().bottom > 100)!;
          const before = row.getBoundingClientRect().top;
          const top = (box.scrollTop -= 120);
          await frame();
          await frame();
          far.push(Math.round(row.getBoundingClientRect().top - before - 120));
          // On an iPhone that would end the swing.
          if (Math.abs(box.scrollTop - top) > 1) put.push(step);
        }
        return { far: far.flatMap((by, step) => (Math.abs(by) > 1 ? [{ step, by }] : [])), put };
      }, page);
      expect.soft(off).toEqual({ far: [], put: [] });

      // Something new is drawn before the page has heard of the last way of the finger.
      const [way, read] = await it.evaluate(async (selector) => {
        const box = document.querySelector(selector)!;
        const row = [...box.querySelectorAll<HTMLElement>('[data-row]:not([data-kind="head"])')].find((one) => one.getBoundingClientRect().bottom > 100)!;
        const before = row.getBoundingClientRect().top;
        box.scrollTop -= 60;
        const last = window.rows.at(-1)!;
        window.tell([{ ...last, itemId: 'new', firstSeq: last.firstSeq + 1, lastSeq: last.lastSeq + 1 } as typeof last]);
        await new Promise((done) => setTimeout(done));
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        return [row.getBoundingClientRect().top - before, row.dataset.row];
      }, page);
      expect(way, read as string).toBeCloseTo(60, 0);
    } finally {
      await context.close();
    }
  });

  test(`in ${name}: who reads further up stays there while the core sends only the newest rows, also with a hand on the page`, { timeout: 120_000 }, async () => {
    const context = await getBrowser().newContext({ viewport: { width: 1000, height: 700 } });
    try {
      const it = await context.newPage();
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=long&turns=100`);
      await it.waitForSelector('[data-row="last"]');
      await settled(it);
      for (const by of [-60, -900, -4000]) await scrollBy(it, by);
      const read = await reading(it);
      const before = await topOf(it, read);
      await addTall(it, 400, true);
      await settled(it);
      expect(await topOf(it, read)).toBeCloseTo(before, 0);
      const toEnd = it.getByRole('button', { name: 'Go to the end' });
      expect(await toEnd.isVisible()).toBe(true);

      // They read on before the older rows are there.
      await scrollBy(it, -50);
      const there = await topOf(it, read);
      expect(there).toBeCloseTo(before + 50, 0);
      await it.waitForFunction(([selector, id, top]) => {
        window.older.splice(0).forEach((come) => come());
        const is = document.querySelector(`[data-row="${id}"]`)?.getBoundingClientRect().top;
        if (is === undefined || Math.abs(is - (top as number)) > 1) throw new Error(`It moved from ${top} to ${is}`);
        return document.querySelector(selector as string)!.scrollHeight > 60_000;
      }, [page, read, there] as const);
      await settled(it);
      // WebKit scrolls by whole pixels.
      expect(Math.abs((await topOf(it, read)) - there)).toBeLessThan(1.5);

      // Again, and now they want the end: it is there at once.
      await addTall(it, 400, true);
      await settled(it);
      await toEnd.click();
      await settled(it);
      expect((await place(it)).toEnd).toBeLessThan(1);
      expect(await it.evaluate(() => document.querySelector(`[data-row="${window.rows.at(-1)!.itemId}"]`) !== null)).toBe(true);

      // They leave the end, and it comes before the page has heard of that.
      const [from, to] = await it.evaluate(async (selector) => {
        const box = document.querySelector(selector)!;
        const row = [...box.querySelectorAll<HTMLElement>('[data-row]:not([data-kind="head"])')].find((one) => one.getBoundingClientRect().bottom > 100)!;
        box.scrollTop -= 300;
        const before = row.getBoundingClientRect().top;
        const last = window.rows.at(-1)!;
        window.tell(Array.from({ length: 60 }, (_, n) => ({ ...last, itemId: `far${n}`, firstSeq: last.firstSeq + 400 + n, lastSeq: last.lastSeq + 400 + n }) as typeof last), true);
        for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
        return [before, row.isConnected ? row.getBoundingClientRect().top : null];
      }, page);
      expect(Math.abs((to ?? Infinity) - from!)).toBeLessThan(1.5);

      // The end is pressed while the page still swings.
      await it.evaluate((selector) => {
        document.querySelector(selector)!.scrollTop -= 60;
        document.querySelector<HTMLElement>('.to-end button')!.click();
      }, page);
      await settled(it);
      expect((await place(it)).toEnd).toBeLessThan(1);
    } finally {
      await context.close();
    }
  });
}

for (const [name, getBrowser] of browsers) {
  test(`in ${name}: on a phone the panel or the list comes before the talk, and what was read is there again behind it`, { timeout: 120_000 }, async () => {
    const context = await getBrowser().newContext({ viewport: { width: 1000, height: 700 } });
    try {
      const it = await context.newPage();
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=long&turns=100`);
      await it.waitForSelector('[data-row="last"]');
      await settled(it);
      const show = async (isShown: boolean) => {
        await it.evaluate((is) => void (document.querySelector('main')!.style.display = is ? '' : 'none'), isShown);
        await settled(it);
      };
      // Who follows the end does so behind it too.
      await show(false);
      await addTall(it, 3);
      await show(true);
      expect((await place(it)).toEnd).toBeLessThan(1);

      for (const by of [-60, -900, -4000]) await scrollBy(it, by);
      const read = await reading(it);
      const before = await topOf(it, read);
      await show(false);
      await show(true);
      expect.soft(await topOf(it, read).catch(() => null), 'nothing came').toBeCloseTo(before, 0);
      await show(false);
      await addTall(it, 3);
      await settled(it);
      await show(true);
      expect(await topOf(it, read).catch(() => null), 'more came').toBeCloseTo(before, 0);
    } finally {
      await context.close();
    }
  });
}

test('in WebKit: a chat whose goal asks opens with the question and its answers whole in view', { timeout: 120_000 }, async () => {
  for (const [width, height, goals] of [[390, 844, 1], [390, 700, 12], [844, 390, 12]] as const) {
    const context = await safari.newContext({ viewport: { width, height } });
    try {
      const it = await context.newPage();
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=done&goals=${goals}`);
      await it.waitForSelector('.goal-question button');
      await settled(it);
      const seen = await it.evaluate((selector) => {
        const [question, view] = ['.goal-question', selector].map((one) => document.querySelector(one)!.getBoundingClientRect());
        return { above: question!.top - view!.top, below: view!.bottom - question!.bottom };
      }, page);
      expect(seen.above).toBeGreaterThanOrEqual(-1);
      expect(seen.below).toBeGreaterThanOrEqual(-1);
    } finally {
      await context.close();
    }
  }
});

for (const [name, getBrowser] of browsers)
  test(`in ${name}: a row fades only while it goes under what was asked`, { timeout: 60_000 }, async () => {
    const context = await getBrowser().newContext({ viewport: { width: 1000, height: 420 } });
    try {
      const it = await context.newPage();
      const { port } = vite.httpServer!.address() as AddressInfo;
      await it.goto(`http://127.0.0.1:${port}/chat/show.html?s=done&layout=beside`);
      await it.waitForSelector('[data-pinned]');
      const fades = (top: number) => it.$eval(page, async (box, to) => {
        box.scrollTop = to;
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        return getComputedStyle(document.querySelector('.head-words:has([data-pinned])')!, '::after').opacity;
      }, top);
      expect(await fades(0)).toBe('0');
      expect(await fades(60)).toBe('1');
    } finally {
      await context.close();
    }
  });

test('the talk has a size, a line spacing and a width of its own, beside those of the app', { timeout: 60_000 }, async () => {
  const context = await chrome.newContext({ viewport: { width: 1800, height: 700 } });
  try {
    const it = await context.newPage();
    await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=done`);
    await it.locator('.prose p').first().waitFor();
    const drawn = (set: Record<string, string>) => it.evaluate((all) => {
      const root = document.documentElement;
      for (const name of ['size', 'space', 'width']) root.removeAttribute(`data-talk-${name}`);
      for (const [name, value] of Object.entries(all)) root.setAttribute(`data-talk-${name}`, value);
      const [words, row] = [document.querySelector('.prose p')!, document.querySelector('[data-row]')!];
      return { size: parseFloat(getComputedStyle(words).fontSize), line: parseFloat(getComputedStyle(words).lineHeight), width: row.getBoundingClientRect().width, app: getComputedStyle(document.body).fontSize };
    }, set);
    const usual = await drawn({});
    const large = await drawn({ size: 'large' });
    expect(large.size).toBeCloseTo(usual.size * 1.1334, 1);
    expect([large.width, large.app]).toEqual([usual.width, usual.app]);
    const loose = await drawn({ space: 'loose' });
    expect(loose.size).toBe(usual.size);
    expect(loose.line).toBeGreaterThan(usual.line + 3);
    expect((await drawn({ width: 'wide' })).width).toBeGreaterThan(usual.width + 40);
    expect((await drawn({ width: 'narrow', size: 'small', space: 'tight' })).width).toBeLessThan(usual.width - 100);
  } finally {
    await context.close();
  }
});

test('on a phone the one line covers all of the words above it and none of the hairline, also where only one thing was asked', { timeout: 60_000 }, async () => {
  for (const scene of ['done', 'work']) {
    const context = await safari.newContext({ viewport: { width: 375, height: 500 }, hasTouch: true, isMobile: true });
    try {
      const it = await context.newPage();
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=${scene}&layout=beside`);
      await it.locator('.brief').waitFor();
      await settled(it);
      expect(await it.evaluate((selector) => {
        const [top, line, head] = [document.querySelector(selector)!, document.querySelector('.brief')!, document.querySelector('.head-words:has(.brief)')!].map((one) => one.getBoundingClientRect());
        return [line!.top <= top!.top, line!.bottom < head!.bottom];
      }, page), scene).toEqual([true, true]);
    } finally {
      await context.close();
    }
  }
});

test('on a phone the one line leaves the room of the menu free, whichever way the words run', { timeout: 60_000 }, async () => {
  for (const dir of ['ltr', 'rtl']) {
    const context = await safari.newContext({ viewport: { width: 375, height: 500 }, hasTouch: true, isMobile: true });
    try {
      const it = await context.newPage();
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=work&layout=beside&dir=${dir}`);
      await it.locator('.brief').waitFor();
      expect(await it.evaluate(() => {
        const [line, step] = ['.brief', '.head-words:has(.brief) .step'].map((one) => document.querySelector(one)!.getBoundingClientRect());
        return [line!.left - step!.left, step!.right - line!.right].map(Math.round);
      }), dir).toEqual(dir === 'rtl' ? [44, 0] : [0, 44]);
    } finally {
      await context.close();
    }
  }
});

test('on a phone what was asked takes one line at the top while the answer is read, moves nothing, and is whole when it is pressed', { timeout: 120_000 }, async () => {
  // In `inline` it goes with the page.
  for (const layout of ['beside']) {
    const context = await safari.newContext({ viewport: { width: 375, height: 700 }, hasTouch: true, isMobile: true });
    try {
      const it = await context.newPage();
      const address = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html`;
      await it.goto(`${address}?s=work&layout=${layout}`);
      await it.waitForSelector('[data-row="last"]');
      // A part that is still being fetched holds a line of its own in the last row.
      await it.locator('.on-its-way').waitFor({ state: 'detached' });
      await settled(it);
      /** How much of the page lies under what stays at the top, and where one row stands. */
      const now = () => it.evaluate((selector) => {
        const top = document.querySelector(selector)!.getBoundingClientRect().top;
        const head = document.querySelector('.head-words:has([data-pinned])')!.getBoundingClientRect();
        return { covers: Math.round(head.bottom - top), row: document.querySelector('[data-row="last"]')!.getBoundingClientRect().top };
      }, page);
      const before = await now();
      expect(before.covers, layout).toBeLessThanOrEqual(52);
      // By its press alone: the finger of the driver moves the page by itself.
      await it.locator('.brief').dispatchEvent('click');
      const shown = await now();
      expect(shown.covers).toBeGreaterThan(80);
      expect(shown.row).toBe(before.row);
      // Whoever reads on gets the room back.
      await it.locator(page).dispatchEvent('touchmove');
      await it.locator('.brief').waitFor();
      await expect.poll(now).toEqual(before);
      // In its own place there is no second line of it.
      await it.$eval(page, (box) => { box.scrollTop = 0; });
      await settled(it);
      expect(await it.locator('.brief').isVisible()).toBe(false);
    } finally {
      await context.close();
    }
  }
});

test('on a phone the one line at the top never lies half faded over the time it covers', { timeout: 60_000 }, async () => {
  // In `inline` it goes with the page.
  for (const layout of ['beside']) {
    const context = await safari.newContext({ viewport: { width: 375, height: 500 }, hasTouch: true, isMobile: true });
    try {
      const it = await context.newPage();
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=done&layout=${layout}`);
      await it.locator('.brief').waitFor();
      await settled(it);
      const seen = await it.evaluate(async (selector) => {
        const box = document.querySelector(selector)!;
        const all: string[] = [];
        for (let at = 0; at <= 160; at += 2) {
          box.scrollTop = at;
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          const line = document.querySelector('.brief');
          if (!line) continue;
          const { visibility, opacity } = getComputedStyle(line);
          all.push(visibility === 'hidden' ? 'away' : opacity);
        }
        return [...new Set(all)].sort();
      }, page);
      // Whole or away, and nothing between; which of them comes first is up to how busy the computer is.
      expect(seen, layout).toEqual(['1', 'away']);
    } finally {
      await context.close();
    }
  }
});

test('on a phone a line of work stands apart from the words over it, also where it takes two lines, and nearer to them than to the next', { timeout: 60_000 }, async () => {
  const context = await safari.newContext({ viewport: { width: 375, height: 2400 }, hasTouch: true, isMobile: true });
  try {
    const it = await context.newPage();
    await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=work`);
    await it.waitForSelector('[data-kind="words"]:is([data-before="run"], [data-before="act"])');
    await settled(it);
    const seen = await it.evaluate(() => {
      const middles = (of: Element) => {
        const range = document.createRange();
        range.selectNodeContents(of);
        const all = [...range.getClientRects()].filter(({ width }) => width > 0).map(({ top, bottom }) => (top + bottom) / 2);
        return [Math.min(...all), Math.max(...all)] as const;
      };
      return [...document.querySelectorAll('[data-kind="words"]:is([data-before="run"], [data-before="act"])')].flatMap((words) => {
        const [work, next] = [words.nextElementSibling!, words.nextElementSibling!.nextElementSibling];
        const line = work.querySelector('.said-of')!;
        const between = Number.parseFloat(getComputedStyle(words.querySelector('p')!).lineHeight);
        return ['One command', 'Read two files and then ran the tests of the home page on a phone again'].map((text) => {
          line.textContent = text;
          line.setAttribute('style', 'white-space: normal');
          const over = middles(line)[0] - middles(words)[1] - between;
          return { over, under: next?.matches('[data-kind="words"]') ? middles(next)[0] - middles(line)[1] - between : null };
        });
      });
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some(({ under }) => under !== null)).toBe(true);
    for (const { over, under } of seen) {
      expect(over).toBeGreaterThanOrEqual(4);
      if (under !== null) expect(under - over).toBeGreaterThanOrEqual(6);
    }
  } finally {
    await context.close();
  }
});

test('in every shape a line of work stands apart from the words over it and from the next, on their edge, with nothing spare behind it', { timeout: 60_000 }, async () => {
  const desk = await safari.newContext({ viewport: { width: 1440, height: 2400 } });
  const phone = await safari.newContext({ viewport: { width: 375, height: 2400 }, hasTouch: true, isMobile: true });
  try {
    for (const context of [desk, phone]) await Promise.all(ShapeSchema.options.map(async (shape) => {
      const it = await context.newPage();
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=tells&shape=${shape}`);
      await it.waitForSelector('.act-line[data-tone="live"]');
      await settled(it);
      const seen = await it.evaluate(() => {
        const words = (of: Element) => {
          const range = document.createRange();
          range.selectNodeContents(of);
          const all = [...range.getClientRects()].filter(({ width }) => width > 0);
          return { top: Math.min(...all.map(({ top }) => top)), bottom: Math.max(...all.map(({ bottom }) => bottom)) };
        };
        return [...document.querySelectorAll('[data-row]:not([data-in-run]) > .act-row > .act-line')].map((line) => {
          const row = line.closest('[data-row]')!;
          const { backgroundColor, boxShadow } = getComputedStyle(line);
          const isFramed = boxShadow !== 'none' || backgroundColor !== 'rgba(0, 0, 0, 0)';
          const box = isFramed ? line.getBoundingClientRect() : words(line.querySelector('.said-of')!);
          const next = row.nextElementSibling?.matches('[data-kind="words"], [data-kind="thought"]') ? row.nextElementSibling.querySelector('.prose') : null;
          return {
            over: box.top - words(row.previousElementSibling!.querySelector('.prose')!).bottom,
            under: next && words(next).top - box.bottom,
            out: isFramed ? line.getBoundingClientRect().left - row.getBoundingClientRect().left : 0,
            height: line.getBoundingClientRect().height,
            isFramed,
            fits: line.getBoundingClientRect().width < row.getBoundingClientRect().width - Number.parseFloat(getComputedStyle(row).paddingInlineStart) - 1,
            // what is behind the last of it, over the padding
            spare: line.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(line).paddingRight) - [...line.children].filter((part) => part.getClientRects().length).at(-1)!.getBoundingClientRect().right,
          };
        });
      });
      expect(seen.some(({ under }) => under !== null), shape).toBe(true);
      for (const { over, under, out, height, spare, isFramed, fits } of seen) {
        expect(over, shape).toBeGreaterThanOrEqual(10);
        // without a frame it is nearer to its own words; a frame stands in the middle
        if (under !== null && isFramed) expect(Math.abs(under - over), shape).toBeLessThanOrEqual(1);
        else if (under !== null) expect(under - over, shape).toBeGreaterThanOrEqual(7);
        expect(out, shape).toBeGreaterThanOrEqual(0);
        // a frame ends behind its arrow, also where no time stands before it; without one the line is as wide as the column
        if (isFramed && fits) expect(spare, shape).toBeLessThan(1);
        // on a phone what a run is summed up in may take two lines
        if (context === desk) expect(height, shape).toBeLessThan(30);
      }
      await it.goto(it.url().replace('s=tells', 's=states'));
      await it.waitForSelector('.act-line[data-tone="failed"]');
      await settled(it);
      // what failed begins where what went well does
      const starts = await it.$$eval('[data-row]:not([data-in-run]) > .act-row > .act-line .said-of', (all) => all.map((words) => Math.round(words.getBoundingClientRect().left)));
      expect(new Set(starts).size, shape).toBe(1);
      await it.goto(it.url().replace('s=states', 's=close'));
      await it.waitForSelector('.made[data-small]');
      await settled(it);
      // two frames, or a frame and the pictures under it, are two things and do not stick to each other
      const between = await it.$$eval('.act-row > .act-line', (lines) => lines.flatMap((line) => {
        const { backgroundColor, boxShadow } = getComputedStyle(line);
        const next = line.parentElement!.querySelector('.made') ?? line.closest('[data-row]')!.nextElementSibling?.querySelector('.act-line');
        return next && (boxShadow !== 'none' || backgroundColor !== 'rgba(0, 0, 0, 0)') ? [next.getBoundingClientRect().top - line.getBoundingClientRect().bottom] : [];
      }));
      if (seen.some(({ isFramed }) => isFramed)) expect(between.length, shape).toBeGreaterThan(3);
      for (const room of between) expect(room, shape).toBeGreaterThanOrEqual(8);
      await it.close();
    }));
  } finally {
    await Promise.all([desk.close(), phone.close()]);
  }
});

test('the board of the subagents stands clear of the edges of its tray and of the marks beside it', { timeout: 60_000 }, async () => {
  const values = answers({ layout: 'inline', look: 'night', name: 'chat' })('/api/settings', { set: { agentsDrawn: 'board' } });
  for (const width of [375, 1000]) {
    const it = await safari.newPage({ viewport: { width, height: 1600 } });
    await it.route('**/api/settings', (route) => route.fulfill({ json: values }));
    await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=work&look=night&helpers=3&background=1`);
    await it.click('.background > header > .unfold');
    await it.waitForSelector('.drawn-board canvas');
    await settled(it);
    const room = await it.$eval('.background > .body > ul', (list) => {
      const of = (selector: string) => list.querySelector(selector)!.getBoundingClientRect();
      const tray = list.getBoundingClientRect(), board = of('.drawn-board'), mark = of('[data-figure] .logo');
      return { start: board.left - tray.left, top: board.top - tray.top, mark: mark.left - board.right };
    });
    expect(room.start, `${width}`).toBeCloseTo(8, 0);
    expect(room.top, `${width}`).toBeCloseTo(8, 0);
    expect(room.mark, `${width}`).toBeGreaterThanOrEqual(14);
    await it.close();
  }
});

test('a long list in the tray scrolls in itself, also in the shape that draws a square for each subagent over it', { timeout: 60_000 }, async () => {
  for (const shape of ['cinder', 'affect']) {
    const it = await safari.newPage({ viewport: { width: 1000, height: 700 } });
    await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=called&background=5&shape=${shape}`);
    if (shape === 'affect') await it.waitForSelector('.background > .task-grid');
    await it.click('.background > header > .unfold');
    await it.waitForSelector('.background .going .button');
    await settled(it);
    const list = await it.$eval('.background > .body > ul', (one) => ({ height: one.clientHeight, whole: one.scrollHeight, line: getComputedStyle(one.parentElement!).borderTopWidth }));
    expect(list.height, shape).toBeLessThanOrEqual(280);
    expect(list.whole, shape).toBeGreaterThan(list.height);
    expect(list.line, shape).toBe('1px');
    await it.close();
  }
});

test('what stops helpers and commands stands in one column, and where there is nothing to stop the time ends there', { timeout: 60_000 }, async () => {
  const context = await safari.newContext({ viewport: { width: 1000, height: 3000 } });
  try {
    const it = await context.newPage();
    await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=called&background=5`);
    await it.click('.background > header > .unfold');
    await it.waitForSelector('.background .going .button');
    const boxes = () => it.$$eval('.background li', (rows) => rows.map((row) => {
      const of = (selector: string) => {
        const box = row.querySelector(selector)?.getBoundingClientRect();
        return box && { start: box.left, end: box.right, middle: (box.top + box.bottom) / 2 };
      };
      return { time: of('time'), stop: of('.button > span'), name: of('.name')!, now: of('.now'), height: row.getBoundingClientRect().height };
    }));
    const all = await boxes();
    const stops = all.flatMap(({ stop }) => (stop ? [stop.end] : []));
    expect(stops.length).toBeGreaterThan(10);
    for (const end of stops) expect(end).toBeCloseTo(stops[0]!, 0);
    const [runs, cannot] = all;
    expect(runs!.time!.middle).toBeCloseTo(runs!.stop!.middle, 0);
    expect(cannot!.stop).toBeUndefined();
    expect(cannot!.time!.end).toBeCloseTo(stops[0]!, 0);
    expect(runs!.now!.end).toBeLessThan(runs!.time!.start);
    expect(new Set(all.map(({ height }) => Math.round(height))).size, 'all as high, whatever they are').toBe(1);

    // There the name has a line for itself, up to what stops it, and what it is at the next one.
    await it.setViewportSize({ width: 375, height: 3000 });
    await settled(it);
    const [there] = await boxes();
    expect(there!.now!.middle).toBeGreaterThan(there!.name.middle + 10);
    expect(there!.name.end).toBeCloseTo(there!.time!.end, 0);
    expect(there!.time!.end).toBeLessThan(there!.stop!.start);
    // In the talk one line stands right under the other, and each leads somewhere and opens.
    const lines = await it.$$eval('.helper-row > .act-line', (all) => all.map((line) => line.getBoundingClientRect().height));
    expect(lines.length).toBeGreaterThan(0);
    for (const height of lines) expect(height).toBeGreaterThanOrEqual(44);
  } finally {
    await context.close();
  }
});

test('how much of the tests is over can be read beside a long time and on a narrow phone, and lies over nothing', { timeout: 60_000 }, async () => {
  const context = await safari.newContext({ viewport: { width: 1000, height: 3000 } });
  try {
    const it = await context.newPage();
    await it.route('**/background/b?brief=1', (route) => route.fulfill({ json: { command: 'npm test', text: '', testsOver: 1 } }));
    for (const language of ['en', 'de', 'ru']) {
      for (const ran of [40, 8_040]) {
        await it.setViewportSize({ width: 1000, height: 3000 });
        await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=states&lang=${language}&ran=${ran}`);
        await it.waitForSelector('.background .tests-over');
        for (const width of [1000, 375, 360, 320]) {
          await it.setViewportSize({ width, height: 3000 });
          await settled(it);
          const [number, bar, time, stop] = await it.$eval('.background li', (row) => {
            const text = document.createRange();
            text.selectNode([...row.querySelector('.tests-over > span')!.childNodes].find((node) => node.nodeType === 3)!);
            return [text, ...['.share-bar', 'time', '.button'].map((selector) => row.querySelector(selector)!)].map((one) => one.getBoundingClientRect().toJSON() as DOMRect);
          }) as [DOMRect, DOMRect, DOMRect, DOMRect];
          const at = `${language}, ${ran} s, ${width}`;
          expect(number.width, at).toBeGreaterThan(20);
          expect(number.right, at).toBeLessThanOrEqual(bar.left + 0.5);
          // Where there is no room at all the time is not there.
          expect(bar.right, at).toBeLessThanOrEqual((time.width > 0 ? time.left : stop.left) + 0.5);
        }
      }
    }
  } finally {
    await context.close();
  }
});

test('a tray of many takes a part of the window and scrolls in itself, and at its end the talk goes on', { timeout: 60_000 }, async () => {
  const context = await chrome.newContext({ viewport: { width: 1000, height: 900 } });
  try {
    const it = await context.newPage();
    await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=called&background=10`);
    await it.click('.background > header > .unfold');
    await it.waitForFunction(() => document.querySelector('.background ul')!.scrollHeight > 700);
    const list = it.locator('.background ul');
    expect((await list.boundingBox())!.height).toBeLessThanOrEqual(360);
    // What is opened in it, and an ended one in the talk, keeps the line it had.
    const line = it.locator('.background .helper-row > .line').first();
    const before = (await line.boundingBox())!.height;
    await it.locator('.background .helper-row .unfold').first().click();
    await it.waitForSelector('.background .helper-row .wish');
    expect((await line.boundingBox())!.height).toBe(before);
    await list.evaluate((box) => box.scrollTo(0, 0));
    // Whoever pressed while the tray still opened may have moved the page to its top.
    await it.$eval(page, (box) => box.scrollTo(0, box.scrollHeight));
    const { top } = await place(it);
    expect(top).toBeGreaterThan(0);
    await list.hover();
    await it.mouse.wheel(0, -300);
    await it.waitForFunction(([selector, from]) => document.querySelector(selector as string)!.scrollTop < (from as number), [page, top] as const);
  } finally {
    await context.close();
  }
});

test('on a phone the tools under an answer begin where its words do, and leave the ways back to the menu of the message right under them', { timeout: 60_000 }, async () => {
  const context = await safari.newContext({ viewport: { width: 375, height: 6000 }, hasTouch: true, isMobile: true });
  try {
    const it = await context.newPage();
    await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=states`);
    await it.waitForSelector('.tools');
    await settled(it);
    const tools = it.locator('.tools').first();
    const [sign, words] = [await tools.locator('svg').first().boundingBox(), await it.locator('[data-kind="words"]:not([data-rail]) p').first().boundingBox()];
    expect(sign!.x).toBeCloseTo(words!.x, 0);
    expect(await tools.getByRole('button', { name: 'More' }).count()).toBe(0);
    // Of the message over the answer, and of the one under it.
    expect(await it.getByRole('button', { name: 'With this message' }).evaluateAll((all) => all.filter((one) => one.checkVisibility({ opacityProperty: true })).length)).toBe(2);
  } finally {
    await context.close();
  }
});

test('the sign of an act, a plan and a question stand on one line down the work', { timeout: 60_000 }, async () => {
  const context = await safari.newContext({ viewport: { width: 1000, height: 6000 } });
  try {
    const it = await context.newPage();
    await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=states`);
    await it.waitForSelector('.act-line[data-tone="live"]');
    await settled(it);
    const middles = (of: string) => it.locator(of).evaluateAll((all) => all.map((one) => { const { left, width } = one.getBoundingClientRect(); return left + width / 2; }));
    const [acts, plans, asked] = [await middles('[data-rail] > .act-row > .act-line > :first-child'), await middles('[data-rail] > .steps-row > .act-line > :first-child'), await middles('[data-rail] .mark-line > svg')];
    for (const some of [acts, plans, asked]) expect(some.length).toBeGreaterThan(0);
    for (const middle of [...acts, ...plans, ...asked]) expect(Math.abs(middle - acts[0]!)).toBeLessThanOrEqual(1);
  } finally {
    await context.close();
  }
});

test('small pictures that come late, very wide or very high, move nothing', { timeout: 60_000 }, async () => {
  const context = await safari.newContext({ viewport: { width: 760, height: 900 } });
  try {
    const it = await context.newPage();
    const sizes = [[3000, 90], [90, 3000], [390, 844]] as const;
    let asked = 0;
    let letCome = () => {};
    const mayCome = new Promise<void>((done) => { letCome = done; });
    await it.route((url) => url.pathname.endsWith('/files/bytes'), async (route) => {
      const [width, height] = sizes[asked++ % sizes.length]!;
      await mayCome;
      await route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>` });
    });
    await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=close`, { waitUntil: 'domcontentloaded' });
    await it.waitForSelector('.made[data-small]');
    const boxes = () => it.locator('.made[data-small] > button').evaluateAll((all) => all.map((one) => { const { width, height } = one.getBoundingClientRect(); return [width, height]; }));
    const before = await boxes();
    letCome();
    await it.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.made[data-small] img')].every(({ naturalWidth }) => naturalWidth > 0));
    expect(await boxes()).toEqual(before);
  } finally {
    await context.close();
  }
});

// Only the rows in view are in the page. A row as high as its neighbour makes it changes with the window, the window with it, and the page is drawn without end.
test('a row is as high with its neighbours in the page as without them', { timeout: 60_000 }, async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const it = await browser.newPage({ viewport: { width: 1000, height: 1600 } });
    const address = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=work`;
    await it.goto(address);
    await it.waitForLoadState('networkidle');
    await it.goto(address);
    await it.waitForSelector('[data-row="last"]');
    await settled(it);
    const changed = await it.$$eval('article > [data-row]', (rows) => rows.flatMap((row) => {
      const high = () => row.getBoundingClientRect().height;
      const before = high();
      return (['previousSibling', 'nextSibling'] as const).flatMap((side) => {
        const [other, parent, next] = [row[side], row.parentNode!, row[side]?.nextSibling ?? null];
        if (!other) return [];
        parent.removeChild(other);
        const alone = high();
        parent.insertBefore(other, next);
        return Math.abs(alone - before) < 0.25 ? [] : [`${(row as HTMLElement).dataset.kind} without its ${side}: ${before} → ${alone}`];
      });
    }));
    expect(changed).toEqual([]);
  } finally {
    await browser.close();
  }
});

for (const [name, getBrowser] of browsers) test(`in ${name}: what goes with a message stands on the side of its words`, { timeout: 60_000 }, async () => {
  const context = await getBrowser().newContext({ viewport: { width: name === 'WebKit' ? 375 : 1000, height: 900 } });
  try {
    const it = await context.newPage();
    for (const layout of ['inline', 'beside'] as const) {
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=done&layout=${layout}`);
      await it.waitForSelector('[data-row="last"]');
      await it.evaluate(() => {
        const asked = window.rows.find((row) => row.kind === 'words' && row.body.who === 'person')!;
        if (asked.kind === 'words') window.tell([{ ...asked, lastSeq: window.rows.at(-1)!.lastSeq + 1, body: { ...asked.body, files: [{ path: '/p/notes.txt', name: 'notes.txt', mime: 'text/plain', bytes: 1 }] } }]);
      });
      await it.waitForFunction((selector) => (document.querySelector(selector)!.scrollTop = 0, document.querySelector('.with-words > *')), page, { timeout: 10_000 });
      await settled(it);
      const [words, file, frame] = await it.evaluate(() => ['.head-words h2', '.with-words > *', '.head-words'].map((one) => {
        const { left, right } = document.querySelector(one)!.getBoundingClientRect();
        return { left, right };
      }));
      if (layout === 'inline') expect(file!.right, layout).toBeCloseTo(words!.right, 0);
      // On a phone the frame is a band from edge to edge.
      else expect(file!.left, layout).toBeCloseTo((name === 'WebKit' ? words : frame)!.left, 0);
    }
  } finally {
    await context.close();
  }
});

for (const [name, getBrowser] of browsers) test(`in ${name}: a message with pictures stands still when the agent takes it up and when a picture arrives`, { timeout: 60_000 }, async () => {
  const context = await getBrowser().newContext({ viewport: { width: name === 'WebKit' ? 375 : 1000, height: 900 } });
  try {
    const it = await context.newPage();
    let [arrive, isThere] = [() => {}, Promise.resolve()];
    await it.route('**/api/chats/**/files/**', async (route) => {
      await isThere;
      await route.fulfill({ contentType: 'image/svg+xml', headers: { 'cache-control': 'no-store' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="300"><rect width="1500" height="300" fill="teal"/></svg>' });
    });
    const file = (at: string) => ({ path: `/x/files/chatchatchat/${at.padEnd(12, 'x')}.svg`, name: `${at}.svg`, mime: 'image/svg+xml', bytes: 1 });
    const long = { path: '/p/a.pdf', name: `${'a-rather-long-name-'.repeat(8)}.pdf`, mime: 'application/pdf', bytes: 1 };
    for (const layout of ['inline', 'beside']) for (const [text, files] of [['What is this?', [file('one')]], ['', [file('one')]], ['Compare these', [file('one'), file('two'), file('three'), long]]] as const) {
      isThere = new Promise((done) => { arrive = done; });
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=done&layout=${layout}`);
      await it.waitForSelector('[data-row="last"]');
      // A part that is still being fetched holds a line of its own in the last row.
      await it.locator('.on-its-way').waitFor({ state: 'detached' });
      const where = () => it.evaluate(() => {
        const all = (which: string) => [...document.querySelectorAll(which)].at(-1)!.getBoundingClientRect();
        const [words, went, page, line] = ['.head-words', '.went-with', '.transcript > .page', '.head-words > h2'].map(all);
        return { wide: Math.round(line!.width), top: Math.round(words!.top), under: Math.round(went!.top), end: Math.round(went!.bottom), isWithin: [...document.querySelectorAll('.with-words > *')].every((one) => one.getBoundingClientRect().right <= page!.right && one.getBoundingClientRect().left >= page!.left) };
      });
      const what = `${layout}, ${text || 'no words'}`;
      await it.evaluate((message) => window.send(message), { id: 'sent', text, files: [...files] });
      await it.waitForSelector('.went-with');
      await settled(it);
      const sent = await where();
      expect(sent.isWithin, what).toBe(true);
      arrive();
      await it.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.with-words img')].every(({ complete, naturalWidth }) => complete && naturalWidth > 0));
      await settled(it);
      expect(await where(), `${what}: the picture has come`).toEqual(sent);
      await it.evaluate(({ text: words, files: its }) => {
        const [turn, asked] = [window.rows.find((row) => row.kind === 'turn')!, window.rows.find((row) => row.kind === 'words' && row.body.who === 'person')!];
        const seq = window.rows.at(-1)!.lastSeq;
        window.send();
        window.tell([
          { ...turn, itemId: 'next', turnId: 'next', firstSeq: seq + 1, lastSeq: seq + 1, body: { ...turn.body, how: 'running' } } as Item,
          { ...asked, itemId: 'sent', turnId: 'next', firstSeq: seq + 2, lastSeq: seq + 2, body: { ...asked.body, text: words, files: its } } as Item,
        ]);
      }, { text, files: [...files] });
      await it.waitForFunction(() => !document.querySelector('.last .went-with') && document.querySelector('[data-row="sent:attached"]'));
      await settled(it);
      expect(await where(), `${what}: it is taken up`).toEqual(sent);
    }
  } finally {
    await context.close();
  }
});
