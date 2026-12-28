// @vitest-environment node
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, webkit, type Browser, type BrowserContextOptions, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { PaletteSchema, StartSceneSchema } from '../../../protocol/services.ts';

const homes = StartSceneSchema.options;
const drawn = homes.filter((id) => id !== 'none' && id !== 'workbench');
let vite: ViteDevServer;
let chrome: Browser;
beforeAll(async () => {
  const root = path.join(import.meta.dirname, '../..');
  vite = await createServer({
    root, configFile: path.join(root, '../vite.config.ts'), cacheDir: path.join(root, '../node_modules/.vite-homes'), logLevel: 'error', server: { port: 0, hmr: false },
    optimizeDeps: { entries: ['frame/show.html'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'lucide-react', 'zod'] },
  });
  await vite.listen();
  // The graphics chip where there is one; without it the same is reckoned, only slower.
  chrome = await chromium.launch({ channel: 'chrome', args: process.platform === 'darwin' ? ['--use-angle=metal'] : [] });
}, 90_000);
afterAll(async () => {
  await Promise.all([chrome?.close(), vite?.close()]);
});

const phone: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const desk: BrowserContextOptions = { viewport: { width: 1440, height: 900 } };

/** The page of a new chat with a clock that only the test moves, once its picture is there. */
async function open(home: string, options: BrowserContextOptions, { layout = 'inline', browser = chrome, before = () => {} }: { layout?: string; browser?: Browser; before?: () => void } = {}): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  page.on('pageerror', (error) => { throw error; });
  await page.addInitScript(before);
  await page.clock.install();
  await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?layout=${layout}&start=${home}&at=/new`);
  await page.waitForSelector('.home-box > .composer');
  await page.waitForSelector('.home-hello h1 .button');
  if (home === 'workbench') await page.waitForSelector('.bench > .turn-files');
  else if (home !== 'none') await page.waitForSelector('.home-ground > *', { state: 'attached' });
  // The parts of the page a test speaks to.
  await page.addScriptTag({ type: 'module', content: "import { wear } from '/frame/look.ts'; import * as example from '/frame/show-world.ts'; Object.assign(window, { wear, example });" });
  await page.waitForFunction(() => 'wear' in window);
  await page.evaluate(() => {
    const ask = window.requestAnimationFrame;
    Object.assign(window, { asked: 0 });
    window.requestAnimationFrame = (step) => { (window as unknown as { asked: number }).asked += 1; return ask(step); };
  });
  // The track is laid once the page has kept its size for a moment.
  await page.clock.runFor(400);
  return page;
}
/** How many pictures are drawn while `ms` go by, and how many parts of the page move by themselves. */
async function movesIn(page: Page, ms: number): Promise<{ drawn: number; moving: number }> {
  await page.evaluate(() => Object.assign(window, { asked: 0 }));
  await page.clock.runFor(ms);
  return page.evaluate(() => ({
    drawn: (window as unknown as { asked: number }).asked,
    moving: document.querySelector('.home')!.getAnimations({ subtree: true }).filter(({ playState, effect }) => playState === 'running' && effect!.getComputedTiming().iterations === Infinity).length,
  }));
}
/** What the chats are from now on: those of the example that are named, and no others. */
const chatsNow = (page: Page, ids: string[]) =>
  page.evaluate((wanted) => {
    const { world: line, example: world } = window as unknown as { world: { say(frame: unknown): void }; example: { chats: { id: string }[]; goals: unknown[]; projects: unknown[] } };
    line.say({ type: 'lists', whole: true, projects: world.projects, goals: world.goals, gone: [], chats: world.chats.map((chat) => (wanted.includes(chat.id) ? chat : { ...chat, state: 'resting', since: null, doing: null })) });
  }, ids);

for (const home of drawn)
  test(`${home}: moves, sleeps after a minute without a hand, wakes; stands still for less motion and on an empty battery`, { timeout: 90_000 }, async () => {
    const page = await open(home, phone);
    const awake = await movesIn(page, 1000);
    expect(awake.drawn + awake.moving).toBeGreaterThan(0);
    await page.clock.fastForward(60_000);
    // What burns comes to rest, it does not stop dead.
    await page.clock.runFor(2500);
    expect(await movesIn(page, 5000), 'asleep').toEqual({ drawn: 0, moving: 0 });
    await page.touchscreen.tap(200, 300);
    await page.clock.runFor(50);
    const again = await movesIn(page, 1000);
    expect(again.drawn + again.moving, 'after a touch').toBeGreaterThan(0);
    await page.context().close();

    const still = await open(home, { ...desk, reducedMotion: 'reduce' });
    expect(await movesIn(still, 3000), 'less motion').toEqual({ drawn: 0, moving: 0 });
    // Who works is seen all the same, where the picture tells it.
    if (['forge', 'rift', 'track', 'bend', 'lagoon'].includes(home)) {
      // The glow goes over in its own time, which this clock does not move: a picture of its first moment shows no difference yet.
      await still.addStyleTag({ content: '* { transition: none !important }' });
      await chatsNow(still, ['e2e']);
      await still.clock.runFor(1000);
      const before = await still.locator('.home').screenshot({ animations: 'allow' });
      await chatsNow(still, []);
      await still.clock.runFor(1000);
      expect(before.equals(await still.locator('.home').screenshot({ animations: 'allow' }))).toBe(false);
    }
    await still.context().close();

    const empty = await open(home, desk, { before: () => { Object.assign(navigator, { getBattery: async () => Object.assign(new EventTarget(), { level: 0.12, charging: false }) }); } });
    await empty.clock.runFor(2500);
    expect(await movesIn(empty, 1000), 'an empty battery').toEqual({ drawn: 0, moving: 0 });
    await empty.context().close();
  });

test('the project, what lies on its bench, the box and the tools stand apart and in view, on every page, screen and layout', { timeout: 180_000 }, async () => {
  for (const [width, height] of [[1440, 900], [1100, 560], [1024, 768], [768, 1024], [390, 844], [375, 667], [320, 568]] as const)
    for (const layout of ['inline', 'beside'])
      for (const home of homes) {
        const page = await open(home, width < 760 ? { ...phone, viewport: { width, height } } : { viewport: { width, height } }, { layout });
        const where = `${home}, ${width} by ${height}, ${layout}`;
        const seen = await page.evaluate(() => {
          const body = document.querySelector('.talk-body')!;
          // As many files as there ever stand on the bench: the example has only four.
          const files = document.querySelector('.bench > .turn-files > p');
          while (files && innerWidth >= 760 && files.children.length < 9) files.append(files.children[0]!.cloneNode(true));
          const boxes = [...document.querySelectorAll('.home-hello h1, .bench > .turn-files, .home-box, .home-tools > .button')].map((one) => one.getBoundingClientRect()).filter((box) => box.height > 1);
          const over = boxes.flatMap((a, at) => boxes.slice(at + 1).filter((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)).length;
          return { aside: body.scrollWidth - body.clientWidth, over, foot: Math.max(...boxes.map(({ bottom }) => bottom)) <= innerHeight + 1 };
        });
        expect(seen, where).toEqual({ aside: 0, over: 0, foot: true });
        await page.context().close();
      }
});

/** How well letters of this colour can be read over what lies there now; the letters themselves are hidden by then. */
async function contrastOf(page: Page, selector: string): Promise<number> {
  const { x, y, width, height } = (await page.locator(selector).boundingBox())!;
  const picture = (await page.screenshot({ clip: { x, y, width, height }, animations: 'allow' })).toString('base64');
  return page.evaluate(async ([data, of]) => {
    const lit = (part: number) => (part > 10 ? Math.pow((part + 14.025) / 269.025, 2.4) : part / 3294.6);
    const light = ([red, green, blue]: number[]) => 0.2126 * lit(red!) + 0.7152 * lit(green!) + 0.0722 * lit(blue!);
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const pen = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d', { willReadFrequently: true })!;
    pen.fillStyle = getComputedStyle(document.querySelector(of!)!).color;
    pen.fillRect(0, 0, 1, 1);
    const text = light([...pen.getImageData(0, 0, 1, 1).data]);
    pen.drawImage(image, 0, 0);
    const { data: parts } = pen.getImageData(0, 0, image.width, image.height);
    const found: number[] = [];
    for (let at = 0; at < parts.length; at += 16) {
      const under = light([parts[at]!, parts[at + 1]!, parts[at + 2]!]);
      found.push((Math.max(text, under) + 0.05) / (Math.min(text, under) + 0.05));
    }
    // A single star may stand behind a letter.
    return found.toSorted((a, b) => a - b)[Math.floor(found.length / 100)]!;
  }, [picture, selector]);
}

test('a long message pushes the tools over the picture, where they can still be read', { timeout: 60_000 }, async () => {
  for (const [home, lines] of [['forge', 14], ['track', 7], ['bend', 9]] as const) {
    const page = await open(home, { ...desk, reducedMotion: 'reduce' });
    // From night to day the colours go over in their own time, which this clock does not move.
    await page.addStyleTag({ content: '* { transition: none !important } .home-tools > * { visibility: hidden }' });
    await page.fill('.home-box textarea', Array(lines).fill('words').join('\n'));
    for (const look of ['night', 'day']) {
      await page.evaluate((what) => (window as unknown as { wear(part: object): void }).wear(what), { look });
      await page.clock.runFor(300);
      expect(await contrastOf(page, '.home-tools > .button:nth-child(2)'), `${home}, ${look}`).toBeGreaterThan(4.5);
    }
    await page.context().close();
  }
});

test('an empty battery stops the pictures, but whatever comes up at first is there', { timeout: 60_000 }, async () => {
  for (const home of ['lagoon', 'horizon', 'rift']) {
    const page = await open(home, desk, { before: () => { Object.assign(navigator, { getBattery: async () => Object.assign(new EventTarget(), { level: 0.12, charging: false }) }); } });
    const unseen = () => [...document.querySelectorAll('.home-ground *:not(.lagoon-shooting-star)')].filter((one) => one.getAnimations().length > 0 && getComputedStyle(one).opacity === '0').map((one) => one.classList.value);
    await expect.poll(() => page.evaluate(unseen), { message: home, timeout: 10_000 }).toEqual([]);
    await page.context().close();
  }
});

test('the name of the project can be read over every picture, in every palette, by day and by night', { timeout: 240_000 }, async () => {
  const low: string[] = [];
  for (const options of [desk, phone])
    for (const home of drawn) {
      const page = await open(home, { ...options, reducedMotion: 'reduce' });
      // Everybody works: brighter it does not get.
      await page.addStyleTag({ content: '.home-hello { visibility: hidden }' });
      for (const palette of PaletteSchema.options)
        for (const look of ['night', 'day']) {
          await page.evaluate((what) => (window as unknown as { wear(part: object): void }).wear(what), { palette, look });
          await page.clock.runFor(300);
          const contrast = await contrastOf(page, '.home-hello h1');
          // Letters of this size need three to one.
          if (contrast < 3) low.push(`${home}, ${palette}, ${look}, ${options === phone ? 'phone' : 'desk'}: ${contrast.toFixed(2)}`);
        }
      await page.context().close();
    }
  expect(low).toEqual([]);
});

test('a drawing goes on where it is when chats begin, ask and end: it is neither made nor laid out anew', { timeout: 90_000 }, async () => {
  for (const home of ['track', 'bend', 'rift', 'lagoon']) {
    const page = await open(home, desk);
    await page.evaluate(() => {
      const seen = { anew: 0 };
      Object.assign(window, { seen });
      // A canvas is laid out anew by setting its size, also to the same one.
      for (const canvas of document.querySelectorAll('.home-ground canvas')) new MutationObserver((all) => (seen.anew += all.length)).observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });
      new MutationObserver((all) => (seen.anew += all.length)).observe(document.querySelector('.home-ground')!, { childList: true, subtree: true });
    });
    for (const ids of [['e2e'], [], ['e2e', 'smooth'], ['smooth']]) {
      await chatsNow(page, ids);
      await page.clock.runFor(1000);
    }
    expect(await page.evaluate(() => (window as unknown as { seen: { anew: number } }).seen.anew), home).toBe(0);
    await page.context().close();
  }
});

test('WebKit on a phone draws every one of them', { timeout: 90_000 }, async () => {
  const safari = await webkit.launch();
  const plain = await open('none', phone, { browser: safari });
  const without = await plain.locator('.home').screenshot();
  for (const home of drawn) {
    const page = await open(home, phone, { browser: safari });
    expect(without.equals(await page.locator('.home').screenshot()), home).toBe(false);
    await page.context().close();
  }
  await safari.close();
});
