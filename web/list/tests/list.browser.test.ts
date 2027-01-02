// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { ChatLine } from '../../../protocol/wire.ts';

declare global {
  interface Window {
    changeChat(title: string, part: Partial<ChatLine>): void;
  }
}

let vite: ViteDevServer;
let cache: string;
const browsers: Partial<Record<'chrome' | 'webkit', Browser>> = {};
beforeAll(async () => {
  cache = mkdtempSync(path.join(tmpdir(), 'cindertrack-list-'));
  vite = await createServer({
    configFile: path.join(import.meta.dirname, '../../../vite.config.ts'), root: path.join(import.meta.dirname, '../..'), server: { port: 0, hmr: false }, logLevel: 'error',
    // Of its own: one that is found out and made anew in the middle loads React twice.
    cacheDir: cache, optimizeDeps: { entries: ['list/show.html'] },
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

async function open(query: string, on: 'desk' | 'phone'): Promise<Page> {
  const it = on === 'desk'
    ? await browsers.chrome!.newPage({ viewport: { width: 1440, height: 900 } })
    : await (await browsers.webkit!.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  it.setDefaultTimeout(15_000);
  await it.goto(`${vite.resolvedUrls!.local[0]}list/show.html?${query}`);
  await it.waitForSelector('.chat-line');
  await it.evaluate(() => document.fonts.ready);
  return it;
}
/** As they stand on the screen, from top to bottom. */
const names = (it: Page) =>
  it.locator('.chat-line b').evaluateAll((all) => all.map((name) => ({ name: name.textContent, top: name.getBoundingClientRect().top })).sort((a, b) => a.top - b.top).map(({ name }) => name));

test.each(['inline', 'beside'])('in %s 13 chats stand in 900 px, and no line is cut or pushed out', { timeout: 60_000 }, async (layout) => {
  const it = await open(`layout=${layout}&look=night`, 'desk');
  await it.waitForFunction(() => document.querySelectorAll('.chat-line').length === 14);
  const box = (await it.locator('.list-lines').boundingBox())!;
  const thirteenth = (await it.locator('.chat-line').filter({ hasText: 'Fix the nightly metrics rollup' }).boundingBox())!;
  expect(thirteenth.y + thirteenth.height).toBeLessThanOrEqual(box.y + box.height);
  expect(await it.locator('.list-lines').evaluate((lines) => lines.scrollWidth - lines.clientWidth)).toBe(0);
  // Every time ends on one edge.
  const ends = await it.locator('.chat-line time').evaluateAll((all) => all.map((time) => time.getBoundingClientRect()).filter(({ width }) => width > 0).map(({ right }) => Math.round(right)));
  expect(new Set(ends).size).toBe(1);
  await it.close();
});

test.each(['desk', 'phone'] as const)('on a %s the arrow of a chat stands over the marks of its helpers, however long their times are', { timeout: 60_000 }, async (on) => {
  const it = await open('layout=inline&more', on);
  await it.evaluate(() => window.changeChat('Write tests for the new table', { changedAt: new Date().setDate(new Date().getDate() - 1) }));
  const parent = it.locator('.chat-line').filter({ hasText: 'Merge the two' });
  await parent.locator('.crew-fold[aria-expanded="true"]').waitFor();
  await it.locator('.list-helpers').first().click();
  await it.locator('.chat-line').filter({ hasText: 'Write tests for the new table' }).getByText('yesterday').waitFor();
  const middle = (one: Element) => { const { left, right } = one.getBoundingClientRect(); return (left + right) / 2; };
  const arrow = await parent.locator('.crew-fold svg').evaluate(middle);
  for (const title of ['Try to break the merge', 'Write tests for the new table']) expect(Math.abs((await it.locator('.chat-line').filter({ hasText: title }).locator('.under > .mark').evaluate(middle)) - arrow), title).toBeLessThanOrEqual(1);
  await it.close();
});

test.each(['inline', 'beside'])('in %s a row keeps its height, whatever is asked', { timeout: 60_000 }, async (layout) => {
  for (const asks of ['May I run this check?\n\nnpm test', 'one\n\ttwo\r\n\t\tthree', 'a long word and '.repeat(320)]) {
    const it = await open(`layout=${layout}&asks=${encodeURIComponent(asks)}`, 'desk');
    const line = it.locator('.chat-line').filter({ hasText: 'A smoother app' });
    await line.locator('.words').waitFor();
    const out = await line.evaluate((row) => {
      const its = row.getBoundingClientRect();
      const other = [...document.querySelectorAll('.chat-line')].find((one) => one !== row)!.getBoundingClientRect();
      const inside = [...row.querySelectorAll('b, .under, .under em, .words')].map((part) => part.getBoundingClientRect());
      return { taller: Math.round(its.height - other.height), out: inside.filter(({ top, bottom }) => top < its.top || bottom > its.bottom).length };
    });
    expect(out).toEqual({ taller: 0, out: 0 });
    await it.close();
  }
});

test('nothing moves under the pointer; when it has left, everything goes to its place', { timeout: 60_000 }, async () => {
  const it = await open('layout=inline', 'desk');
  await it.locator('.chat-line').nth(4).hover();
  const before = await names(it);
  await it.evaluate(() => window.changeChat('Prices in pounds and euros', { state: 'asking', since: 1 }));
  // The line itself says at once what is new.
  await it.locator('.chat-line').filter({ hasText: 'Prices in pounds' }).getByText('waits for your answer').waitFor();
  expect(await names(it)).toEqual(before);
  await it.mouse.move(900, 500);
  await it.waitForFunction(() => document.querySelector('[data-index="1"]')?.textContent.includes('Prices in pounds'));
  // Put away by hand, a chat goes at once, also under the pointer.
  await it.locator('.chat-line').filter({ hasText: 'Merge the two' }).click({ button: 'right' });
  await it.getByRole('menuitem', { name: 'Archive' }).click();
  await it.locator('.chat-line').filter({ hasText: 'Merge the two' }).waitFor({ state: 'detached' });
  await it.keyboard.press('ControlOrMeta+z');
  await it.locator('.chat-line').filter({ hasText: 'Merge the two' }).waitFor();
  await it.close();
});

test('a chat that gets another place glides there; a mouse finds it in its place, a finger stops it, and with less motion it is there at once', { timeout: 60_000 }, async () => {
  const gliding = (it: Page) => it.evaluate(() => [...document.querySelectorAll('[role="listitem"]')].flatMap((line) => line.getAnimations()).filter(({ playState }) => playState === 'running').length);
  const asks = (it: Page) => it.evaluate(() => {
    window.changeChat('Prices in pounds and euros', { state: 'asking', since: 1 });
    return new Promise<void>((done) => requestAnimationFrame(() => done()));
  });
  const desk = await open('layout=inline', 'desk');
  await desk.mouse.move(900, 500);
  // So slow that the test sees it on its way.
  await desk.evaluate(() => document.documentElement.style.setProperty('--slide', '60000ms'));
  await asks(desk);
  expect(await gliding(desk)).toBeGreaterThan(1);
  expect(await desk.locator('[data-leads]').innerText()).toContain('Prices in pounds');
  await desk.locator('.list-lines').hover({ position: { x: 100, y: 300 }, force: true });
  expect(await gliding(desk)).toBe(0);
  expect(await desk.locator('[data-leads]').count()).toBe(0);
  await desk.close();

  const phone = await open('layout=inline', 'phone');
  await phone.evaluate(() => document.documentElement.style.setProperty('--slide', '60000ms'));
  await asks(phone);
  expect(await gliding(phone)).toBeGreaterThan(1);
  await phone.locator('.list-lines').dispatchEvent('touchstart');
  expect(await gliding(phone)).toBe(0);
  await phone.locator('.list-lines').dispatchEvent('touchend');
  await expect.poll(() => gliding(phone)).toBeGreaterThan(1);
  await phone.close();

  const less = await open('layout=inline', 'desk');
  await less.emulateMedia({ reducedMotion: 'reduce' });
  await less.mouse.move(900, 500);
  await asks(less);
  expect(await gliding(less)).toBe(0);
  await less.close();
});

test('on a phone a chat that is drawn aside shows what is done most; far enough it is archived, and up and down or from the edge is no swipe', { timeout: 60_000 }, async () => {
  const it = await open('layout=inline', 'phone');
  const line = it.locator('.swipe').filter({ hasText: 'Merge the two' });
  /** By how much, in steps; the last move is an old one, so that it is no flick. */
  const draw = async (by: number, { up = 0, from = 300 } = {}) => {
    await line.evaluate(async (row, [x, y, start]) => {
      const { top, height } = row.getBoundingClientRect();
      const target = row.querySelector('a')!;
      const say = (type: string, part: number) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: start! + x! * part, clientY: top + height / 2 + y! * part }));
      say('pointerdown', 0);
      for (let n = 1; n <= 10; n++) { say('pointermove', n / 10); await new Promise(requestAnimationFrame); }
      await new Promise((done) => setTimeout(done, 80));
      say('pointerup', 1);
    }, [by, up, from]);
  };
  await draw(-60, { up: 90 });
  expect(await it.locator('.swipe-acts').count()).toBe(0);
  await draw(-200, { from: 380 });
  expect(await it.locator('.swipe-acts').count()).toBe(0);
  await draw(-160);
  await line.locator('.swipe-acts:not([inert])').waitFor();
  expect(await line.locator('.swipe-acts button').allInnerTexts()).toEqual(['Pin', 'Snooze…', 'Archive']);
  for (const { width, height } of await line.locator('.swipe-acts button').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON() as DOMRect))) expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
  // A tap somewhere else brings it back, and one on an act does it.
  await it.locator('.list-head').first().tap();
  await line.locator('.swipe-acts').waitFor({ state: 'detached' });
  await draw(-160);
  await line.getByRole('button', { name: 'Pin', exact: true }).tap();
  await it.locator('.list-head').filter({ hasText: 'Pinned' }).waitFor();
  await line.locator('.swipe-acts').waitFor({ state: 'detached' });
  await draw(-320, { from: 350 });
  await line.waitFor({ state: 'detached' });
  await it.close();
});

test('drawn back a little a chat is not archived, however long the names of the buttons are', { timeout: 60_000 }, async () => {
  const it = await open('layout=inline&language=de', 'phone');
  const line = it.locator('.swipe').filter({ hasText: 'Merge the two' });
  const draw = (from: number, by: number) => line.evaluate(async (row, [start, far]) => {
    const { top, height } = row.getBoundingClientRect();
    const say = (type: string, part: number) => row.querySelector('a')!.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: start! + far! * part, clientY: top + height / 2 }));
    say('pointerdown', 0);
    for (let n = 1; n <= 10; n++) { say('pointermove', n / 10); await new Promise(requestAnimationFrame); }
    await new Promise((done) => setTimeout(done, 80));
    say('pointerup', 1);
  }, [from, by]);
  await draw(330, -200);
  await line.locator('.swipe-acts:not([inert])').waitFor();
  const [wide, all] = await line.evaluate((row) => [row.querySelector('.swipe-acts > div')!.getBoundingClientRect().width, row.getBoundingClientRect().width]);
  // Else this would show nothing.
  expect(wide! / all!).toBeGreaterThan(0.6);
  await draw(60, 24);
  await line.locator('.swipe-acts:not([inert])').waitFor();
  await draw(60, 14);
  expect(await line.count()).toBe(1);
  await it.close();
});

test('of 5,000 chats only those in view are drawn, wherever one scrolls to', { timeout: 60_000 }, async () => {
  const it = await open('layout=beside&chats=5000', 'desk');
  const drawn = () => it.locator('.chat-line').count();
  expect(await drawn()).toBeLessThan(45);
  await it.locator('.list-lines').evaluate((lines) => { lines.scrollTop = lines.scrollHeight; });
  await it.locator('.chat-line').filter({ hasText: 'Task 4999' }).waitFor();
  expect(await drawn()).toBeLessThan(45);
  const took = await it.evaluate(async () => {
    const times: number[] = [];
    for (let n = 0; n < 20; n++) {
      const began = performance.now();
      window.changeChat(`Task ${4990 - n}`, { unread: n % 2 === 0 });
      times.push(performance.now() - began);
      await new Promise(requestAnimationFrame);
    }
    return times.sort((a, b) => a - b)[10]!;
  });
  console.log(`one change among 5,000: ${took.toFixed(1)} ms`);
  await it.close();
});

test('on a phone a permission is answered in the list, and all that one presses is 44 px', { timeout: 60_000 }, async () => {
  const it = await open('layout=inline&more', 'phone');
  await it.locator('.ask-here').getByText('git push -u origin fix-sync-conflicts').waitFor();
  const small = await it.locator('.chat-list :is(a, button)').evaluateAll((all) =>
    all.filter((one) => getComputedStyle(one).pointerEvents !== 'none' && one.closest('.chat-menu') === null).map((one) => ({ text: one.textContent || one.getAttribute('aria-label'), height: one.getBoundingClientRect().height })).filter(({ height }) => height > 0 && height < 43.5));
  expect(small).toEqual([]);
  expect(await it.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  // It opened by itself: a press counts from when one can have seen it.
  await it.waitForFunction((from) => performance.now() - from > 700, await it.evaluate(() => performance.now()));
  await it.getByRole('button', { name: 'Run it once' }).tap();
  await it.getByText(/^Allowed: git push/).waitFor();
  await it.close();
});

test('the right button opens the menu in Safari too, which closes what opened before the press has ended', { timeout: 60_000 }, async () => {
  const it = await open('layout=inline', 'phone');
  await it.locator('.chat-line > a').nth(2).click({ button: 'right' });
  await it.getByRole('menuitem', { name: 'Rename' }).click();
  await it.getByRole('textbox', { name: 'Name of the chat' }).waitFor();
  await it.close();
});

test.each(['inline', 'beside'])('in %s each line on a phone shows the button of its menu: 44 px, over no word, and a tap opens the menu and no chat', { timeout: 60_000 }, async (layout) => {
  for (const language of ['vi', 'he']) {
    const it = await open(`layout=${layout}&open=none&language=${language}`, 'phone');
    const all = await it.locator('.chat-line').evaluateAll((lines) => lines.map((line) => {
      const button = line.querySelector('.chat-menu button')!;
      const [box, sign] = [button.getBoundingClientRect(), button.querySelector('svg')!.getBoundingClientRect()];
      const words = [...line.querySelectorAll('b > bdi, .under > *, time, .pinned')].filter((one) => getComputedStyle(one).clipPath === 'none' && getComputedStyle(one).display !== 'none').map((one) => one.getBoundingClientRect());
      // A title's box ends where it is cut; its letters stand in the line's first half.
      const covered = words.filter((one) => one.width > 0 && one.left < sign.right - 1 && one.right > sign.left + 1 && one.top < sign.bottom - 3 && one.bottom > sign.top + 3);
      return { seen: getComputedStyle(button.closest('.chat-menu')!).opacity, small: box.width < 43.5 || box.height < 43.5, covered: covered.length, out: sign.left < line.getBoundingClientRect().left || sign.right > line.getBoundingClientRect().right };
    }));
    expect(all.length).toBeGreaterThan(8);
    expect(all.filter(({ seen, small, covered, out }) => seen !== '1' || small || covered > 0 || out)).toEqual([]);
    await it.locator('.chat-line .chat-menu button').nth(2).tap();
    await it.locator('[role=menuitem]').first().waitFor();
    expect(new URL(it.url()).pathname).not.toMatch(/^\/chat/);
    await it.close();
  }
});

test('in the finder the name of a group stands level with its first chat and in its own column, and what is not looked through is a small note at the end', { timeout: 60_000 }, async () => {
  for (const language of ['en', 'fr']) {
    const it = await open(`language=${language}`, 'desk');
    await it.evaluate(() => {
      const before = window.fetch;
      const piece = { text: '…now openui is not used…', marks: [[5, 11]] };
      const words = [{ chatId: 'gone', projectId: 'cindertrack', adapter: 'claude', title: 'Orca', itemId: 'i', who: 'agent', at: 1, archived: false, piece, places: 2 }];
      const outside = [{ adapter: 'claude', id: 'o', title: 'CinderTrack (fork)', folder: '/p', who: 'agent', at: 1, piece, places: 4 }];
      const reading = { read: 10, all: 113, left: 103, agents: [{ label: 'Antigravity', count: 90 }, { label: 'Cursor', count: 1 }], waits: false };
      window.fetch = async (where, how) => (String(where).startsWith('/api/find') ? Response.json({ chats: [], goals: [], words, more: false, outside, moreOutside: false, reading }) : before(where, how));
    });
    await it.keyboard.press('ControlOrMeta+k');
    await it.locator('.finder input').fill('openui');
    await it.waitForFunction(() => document.querySelectorAll('.finder section').length === 2 && document.querySelectorAll('.finder .read-so-far').length === 3);
    const seen = await it.evaluate(() => {
      const linesOf = (one: Element) => {
        const range = document.createRange();
        range.selectNodeContents(one);
        return [...range.getClientRects()];
      };
      const middle = ({ top, bottom }: DOMRect) => (top + bottom) / 2;
      return {
        groups: [...document.querySelectorAll('.finder section')].map((group) => {
          const [name, row] = [group.querySelector('h2')!, group.querySelector('.hit')!];
          const lines = linesOf(name);
          return { off: middle(lines[0]!) - middle(linesOf(row.querySelector('.name > bdi')!)[0]!), lines: lines.length, room: row.getBoundingClientRect().left - Math.max(...lines.map(({ right }) => right)), start: lines[0]!.left };
        }),
        notes: [...document.querySelectorAll('.finder .read-so-far')].map((note) => ({ start: linesOf(note)[0]!.left, top: linesOf(note)[0]!.top, bottom: linesOf(note).at(-1)!.bottom, size: getComputedStyle(note).fontSize })),
        small: getComputedStyle(document.querySelector('.finder h2')!).fontSize,
      };
    });
    for (const { off, lines, room, start } of seen.groups) {
      expect(Math.abs(off), language).toBeLessThanOrEqual(1);
      expect(lines, language).toBeLessThanOrEqual(2);
      expect(room, language).toBeGreaterThanOrEqual(0);
      expect(start).toBeCloseTo(seen.notes[0]!.start, 0);
    }
    expect(seen.notes.every(({ size }) => size === seen.small)).toBe(true);
    expect(seen.notes[1]!.top - seen.notes[0]!.bottom).toBeLessThanOrEqual(8);
    await it.close();
  }
});

test('a finger that rests on a line opens its menu, and does not open the chat', { timeout: 60_000 }, async () => {
  const it = await open('layout=beside&open=none', 'phone');
  const line = it.locator('.chat-line > a').nth(3);
  const at = (await line.boundingBox())!;
  const point = { pointerType: 'touch', bubbles: true, clientX: at.x + 40, clientY: at.y + 10 };
  await line.dispatchEvent('pointerdown', point);
  await it.locator('[data-held]').waitFor();
  await line.dispatchEvent('pointerup', point);
  await line.dispatchEvent('click');
  await it.getByRole('menuitem', { name: 'Rename' }).waitFor();
  expect(new URL(it.url()).pathname).toBe('/');
  await it.close();
});

test('however many plans there are, the head of the usage and its button stand still, and only the plans between them roll', { timeout: 60_000 }, async () => {
  for (const [on, height] of [['desk', 520], ['desk', 900], ['phone', 560]] as const) {
    const it = await open('look=night&plans', on);
    await it.setViewportSize({ width: on === 'desk' ? 1440 : 390, height });
    await it.locator('.usage-gauge').click();
    const all = it.locator('.usage-all');
    await all.waitFor();
    await it.waitForFunction(() => document.querySelectorAll('.usage-panel section').length === 5);
    await it.locator('.over').evaluate((over) => Promise.all(over.getAnimations().map(({ finished }) => finished)));
    const look = () => it.evaluate(() => {
      const [over, head, button, plans] = ['.over', '.usage-panel h3', '.usage-all', '.usage-panel > .scroll-area'].map((one) => document.querySelector(one)!) as [Element, Element, Element, Element];
      const [box, last] = [over.getBoundingClientRect(), button.getBoundingClientRect()];
      return { isWhole: box.top >= 0 && last.bottom <= Math.min(box.bottom, innerHeight) && head.getBoundingClientRect().top >= box.top, overRolls: over.scrollHeight > over.clientHeight + 1, plansRoll: plans.scrollHeight > plans.clientHeight + 1, at: last.top, wide: over.scrollWidth - over.clientWidth };
    });
    const first = await look();
    expect(first, `${on} ${height}`).toMatchObject({ isWhole: true, overRolls: false, plansRoll: height < 900, wide: 0 });
    await it.locator('.usage-panel > .scroll-area').evaluate((plans) => { plans.scrollTop = plans.scrollHeight; });
    expect(await look(), `${on} ${height}, rolled to the end`).toEqual(first);
    await it.close();
  }
});
