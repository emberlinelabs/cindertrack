// What a person waits for, taken in a real browser.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium, type BrowserContext, type Page } from 'playwright-core';

export const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
/** So many of a hundred are at most this. */
export const most = (values: number[], share = 0.95) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))]!;

declare global {
  interface Window {
    /** Goes through once `there` holds and what it saw has been drawn: with when that was. */
    seen(there: string): Promise<number>;
  }
}

/** In the page: looks again whenever something changed there. */
const lookout = () => {
  window.seen = (there) => new Promise((resolve, reject) => {
    // Never comes back otherwise. What stands there instead says why.
    setTimeout(() => reject(new Error(`Not within a minute: ${there}. There is: ${document.body.innerText.slice(0, 600)}`)), 60_000);
    const holds = new Function(`return ${there}`) as () => boolean;
    const look = () => {
      if (!holds()) return;
      watcher.disconnect();
      requestAnimationFrame(() => resolve(performance.now()));
    };
    const watcher = new MutationObserver(look);
    watcher.observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
    look();
  });
};

const standsThere = (text: string) => window.seen(`document.querySelector('.transcript')?.textContent.includes(${JSON.stringify(text)})`);

async function open(address: string, code: string, options: object): Promise<{ context: BrowserContext; page: Page; faults: string[] }> {
  const browser = await chromium.launch({ channel: 'chrome' });
  const context = await browser.newContext({ locale: 'en-US', ...options });
  await context.addInitScript(lookout);
  const page = await context.newPage();
  const faults: string[] = [];
  page.on('pageerror', (error) => faults.push(error.message));
  await page.goto(`${address}/#in=${code}`);
  await page.evaluate(() => window.seen('document.querySelectorAll("[data-line]").length > 5'));
  return { context, page, faults };
}

/** Of a phone in the street: `line` is a `slowLine`, and its processor is four times slower than this one. */
export async function onPhone({ line, code, longest, lastWords }: { line: { address: string; bytes(): number }; code: string; longest: string; lastWords: string }, whenOpen: (its: { bytesFor(ms: number): Promise<number> }) => Promise<void>) {
  const { context, page, faults } = await open(line.address, code, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  try {
    const session = await context.newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const start = async () => {
      await page.goto('about:blank');
      await page.goto(`${line.address}/`, { waitUntil: 'commit' });
      const ms = await page.evaluate(() => window.seen('document.querySelectorAll("[data-line]").length > 5'));
      return { ms, lines: await page.locator('[data-line]').count() };
    };
    // As if it had never been here, but signed in.
    await page.evaluate(async () => {
      for (const one of await navigator.serviceWorker.getRegistrations()) await one.unregister();
      for (const name of await caches.keys()) if (name !== 'cindertrack') await caches.delete(name);
      await new Promise((resolve) => { const gone = indexedDB.deleteDatabase('cindertrack'); gone.onsuccess = gone.onerror = gone.onblocked = resolve; });
    });
    await session.send('Network.clearBrowserCache');
    const first = await start();
    // What the page fetches after its list stands has to be there for the second time.
    await page.waitForLoadState('networkidle');
    // And what it lays aside, where it does; a person comes back later than that.
    for (const end = Date.now() + 15_000; Date.now() < end && !(await page.evaluate(async () => (await caches.keys()).some((name) => name.startsWith('app ')))); ) await page.waitForTimeout(250);
    await page.waitForTimeout(6_000);
    const second = await start();
    await page.waitForLoadState('networkidle');

    const row = page.locator(`[data-line][href*="${longest}"], [data-line]:has([href*="${longest}"]) a, a[href*="${longest}"]`).first();
    await row.waitFor();
    await page.evaluate(() => void addEventListener('pointerdown', () => ((window as any).pressed = performance.now()), { capture: true, once: true }));
    await row.tap();
    const there = await page.evaluate(standsThere, lastWords);
    const chat = { ms: there - (await page.evaluate(() => (window as any).pressed as number)), rows: await page.locator('[data-row]').count() };
    await page.goto(`${line.address}/`);
    await whenOpen({
      async bytesFor(ms) {
        const before = line.bytes();
        await page.waitForTimeout(ms);
        return line.bytes() - before;
      },
    });
    assert.deepEqual(faults, []);
    return { first, second, chat };
  } finally {
    await context.browser()!.close();
  }
}

/** Beside a mouse, with two windows on the same chat, whose agent works. */
export async function onDesk({ address, code, watched, longest, lastWords, letters, ms }: { address: string; code: string; watched: string; longest: string; lastWords: string; letters: number; ms: number }) {
  const { context, page, faults } = await open(address, code, { viewport: { width: 1440, height: 900 } });
  try {
    await page.goto(`${address}/chat/${watched}`);
    const other = await context.newPage();
    await other.goto(`${address}/chat/${watched}`);
    await page.bringToFront();

    // Each piece the agent told says when that was; here it is noted when it stands on the screen.
    const words = page.evaluate((time) => new Promise<number[]>((resolve) => {
      const late: number[] = [];
      let last = Date.now();
      const watcher = new MutationObserver(() => {
        const text = [...document.querySelectorAll('.transcript [data-row]')].slice(-4).map((row) => row.textContent).join(' ');
        const fresh = [...text.matchAll(/\[(\d{13})\]/g)].map(([, at]) => Number(at)).filter((at) => at > last);
        if (fresh.length === 0) return;
        last = Math.max(...fresh);
        requestAnimationFrame(() => late.push(...fresh.map((at) => Date.now() - at)));
      });
      watcher.observe(document, { childList: true, subtree: true, characterData: true });
      setTimeout(() => (watcher.disconnect(), resolve(late)), time);
    }), ms);

    const field = page.locator('.composer textarea');
    await field.click();
    await page.evaluate(() => {
      const its = ((window as any).letters = [] as number[]);
      addEventListener('keydown', ({ timeStamp }) => requestAnimationFrame(() => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => its.push(performance.now() - timeStamp);
        port2.postMessage(null);
      }), { capture: true });
    });
    for (let at = 0; at < letters; at++) await field.press('abcdefghij'[at % 10]!, { delay: 20 });
    await page.waitForFunction((count) => (window as any).letters.length === count, letters);
    const typed: number[] = await page.evaluate(() => (window as any).letters);
    const text = await field.inputValue();
    await field.fill('');
    const late = await words;

    // Another chat, long, while the agents go on: it is read upwards.
    await page.goto(`${address}/chat/${longest}`);
    await page.evaluate(standsThere, lastWords);
    const box = page.locator('.transcript > .page');
    await box.hover();
    await page.evaluate(() => {
      const frames = ((window as any).frames_ = [] as number[]);
      let before = performance.now();
      requestAnimationFrame(function next(now) {
        frames.push(now - before);
        before = now;
        requestAnimationFrame(next);
      });
    });
    const top = await box.evaluate((its) => its.scrollHeight - its.scrollTop);
    for (let at = 0; at < 40; at++) await page.mouse.wheel(0, -400);
    const frames: number[] = await page.evaluate(() => (window as any).frames_);
    const scrolled = (await box.evaluate((its) => its.scrollHeight - its.scrollTop)) - top;

    const memory = await memoryOf(context, page);
    assert.deepEqual(faults, []);
    return { words: late, typed, isTyped: text.length === letters, frames, scrolled, memory };
  } finally {
    await context.browser()!.close();
  }
}

/** Of the largest process that draws a page: that of the one somebody works in. In MB. */
async function memoryOf(context: BrowserContext, page: Page): Promise<number> {
  const session = await context.newCDPSession(page);
  // Of what is not needed any more nobody knows when the browser clears it away.
  await session.send('HeapProfiler.collectGarbage');
  const browser = await context.browser()!.newBrowserCDPSession();
  const { processInfo } = await browser.send('SystemInfo.getProcessInfo');
  const pids = processInfo.filter(({ type }) => type === 'renderer').map(({ id }) => id);
  return Math.max(...execFileSync('ps', ['-o', 'rss=', '-p', pids.join()], { encoding: 'utf8' }).trim().split('\n').map(Number)) / 1024;
}
