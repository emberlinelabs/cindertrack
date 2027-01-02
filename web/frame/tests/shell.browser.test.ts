// @vitest-environment node
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, webkit, type Browser, type BrowserContextOptions, type Locator, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import { languageTags } from '../../../protocol/languages.ts';
import { ShapeSchema } from '../../../protocol/services.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import { chatLine, row } from '../../live/tests/help.ts';

let vite: ViteDevServer;
let chrome: Browser;
let safari: Browser;
beforeAll(async () => {
  const root = path.join(import.meta.dirname, '../..');
  vite = await createServer({
    root, configFile: path.join(root, '../vite.config.ts'), cacheDir: path.join(root, '../node_modules/.vite-frame'), logLevel: 'error', server: { port: 0, hmr: false },
    // Found one by one they would load the page anew in the middle of a test.
    optimizeDeps: { entries: ['**/*.{ts,tsx}', '!**/tests/**', '!dist/**'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime'] },
  });
  await vite.listen();
  [chrome, safari] = await Promise.all([chromium.launch({ channel: 'chrome' }), webkit.launch()]);
}, 90_000);
afterAll(async () => {
  await Promise.all([chrome?.close(), safari?.close(), vite?.close()]);
});

const phone: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const desk: BrowserContextOptions = { viewport: { width: 1440, height: 900 } };
async function open(browser: Browser, at: string, options: BrowserContextOptions, layout = 'inline', dir = ''): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?layout=${layout}&dir=${dir}&at=${encodeURIComponent(at)}`);
  await page.waitForSelector('.app');
  return page;
}
/** Which of the three areas are seen, and from where to where. */
const areas = (page: Page) =>
  page.evaluate(() => Object.fromEntries(['list', 'talk', 'panel'].flatMap((name) => {
    const box = document.querySelector(`.app > .${name}`)?.getBoundingClientRect();
    return box && box.width > 0 ? [[name, [Math.round(box.left), Math.round(box.right)]]] : [];
  })));
const place = (page: Page) => page.evaluate(() => location.pathname);
/** Changes a setting as another device of the same person would. */
const setting = (page: Page, set: object) => page.evaluate(async (values) => {
  await fetch('/api/settings', { method: 'POST', body: JSON.stringify({ set: values }) });
  (window as unknown as { world: { say(frame: object): void } }).world.say({ type: 'changed', topics: ['settings'] });
}, set);

test('on a phone each area takes the whole screen, one at a time', { timeout: 120_000 }, async () => {
  for (const layout of ['inline', 'beside']) {
    for (const [at, name] of [['/', 'list'], ['/chat/smooth', 'talk'], ['/new', 'talk'], ['/goals', 'talk'], ['/goal/ring', 'panel'], ['/chat/smooth/goals', 'panel'], ['/chat/smooth/changes', 'panel'], ['/settings', 'list'], ['/settings/look', 'talk']] as const) {
      const page = await open(safari, at, phone, layout);
      // The screens of the settings come from another folder, a moment later.
      if (at.startsWith('/settings')) await page.waitForSelector(`.app > .${name}`);
      expect(await areas(page), `${layout} ${at}`).toEqual({ [name]: [0, 390] });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${layout} ${at}`).toBe(390);
      await page.context().close();
    }
  }
});

test('on a phone the chats can be put by project and the archive is opened, in every layout', { timeout: 60_000 }, async () => {
  for (const layout of ['inline', 'beside', 'track']) {
    const page = await open(safari, '/', { ...phone, viewport: { width: 320, height: 640 } }, layout);
    await page.waitForSelector('.chat-line');
    const order = page.getByRole('button', { name: 'By activity' });
    const { x, width, height } = (await order.boundingBox())!;
    expect(x, layout).toBe(16);
    expect(Math.min(width, height), layout).toBeGreaterThanOrEqual(44);
    await order.tap();
    await page.getByRole('menuitemradio', { name: 'By project' }).tap();
    await page.waitForSelector('.list-head[data-name="project"]');
    expect(await page.evaluate(() => document.documentElement.scrollWidth), layout).toBe(320);
    await page.getByRole('button', { name: 'By project' }).tap();
    await page.getByRole('menuitem', { name: 'Archived chats' }).tap();
    await page.waitForSelector('.list-away');
    await page.context().close();
  }
});

test('on a phone the menu of a chat leads to its changes, files and terminal', { timeout: 60_000 }, async () => {
  for (const layout of ['inline', 'beside']) {
    const page = await open(safari, '/chat/smooth', phone, layout);
    for (const [name, view] of [['Changes', 'changes'], ['Files', 'files'], ['Terminal', 'terminal']] as const) {
      await page.locator('.talk > .bar .chat-menu button').first().tap();
      await page.getByRole('menuitem', { name, exact: true }).tap();
      await expect.poll(() => place(page)).toBe(`/chat/smooth/${view}`);
      expect(await areas(page)).toEqual({ panel: [0, 390] });
      await page.goBack();
      await expect.poll(() => place(page)).toBe('/chat/smooth');
    }
    await page.context().close();
  }
});

test('on a phone the lines of the list keep their heights while a chat stands before it, for the way back to the same place', { timeout: 60_000 }, async () => {
  const page = await open(safari, '/', phone);
  const drawn = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const height = () => page.locator('.list-lines > div').evaluate((all) => parseFloat((all as HTMLElement).style.height));
  await drawn();
  const before = await height();
  await page.locator('.chat-line > a').nth(2).tap();
  await expect.poll(() => areas(page)).toEqual({ talk: [0, 390] });
  await drawn();
  // A line that was read may have become a little lower.
  expect(Math.abs((await height()) - before)).toBeLessThan(60);
  await page.context().close();
});

test('every letter of code is as wide as a digit, also a Vietnamese one, in each of our faces', { timeout: 60_000 }, async () => {
  for (const browser of [chrome, safari]) {
    const page = await open(browser, '/chat/smooth', desk);
    for (const face of ['', 'reddit-mono', 'google-sans-code', 'system-mono']) {
      await setting(page, { 'font-code': face });
      await page.waitForFunction((font) => (document.documentElement.getAttribute('style') ?? '').includes('--own-code') === (font !== ''), face);
      const widths = await page.evaluate(async () => {
        const line = document.body.appendChild(document.createElement('code'));
        const read: number[] = [];
        for (const text of ['0000000', 'ạửỗẫợđư', 'ALGmiw.']) {
          line.textContent = text;
          await document.fonts.load(`20px ${getComputedStyle(line).fontFamily}`, text);
          read.push(Math.round(line.getBoundingClientRect().width * 10));
        }
        line.remove();
        return read;
      });
      expect(new Set(widths).size, `${face} ${widths}`).toBe(1);
    }
    await page.context().close();
  }
});

test('Esc leaves the settings for where one was', { timeout: 60_000 }, async () => {
  const page = await open(chrome, '/chat/smooth', desk);
  await page.getByRole('navigation', { name: 'Chats' }).first().getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('heading', { name: 'Settings', exact: true }).first().waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => location.pathname === '/chat/smooth');
  await page.context().close();
});

test('a press goes on without a new page, and the way back is the phone’s own', { timeout: 60_000 }, async () => {
  const page = await open(safari, '/chat/smooth', phone);
  await page.evaluate(() => { document.body.dataset.same = ''; });
  await page.tap('.waits-line:not([data-others])');
  await page.waitForFunction(() => location.pathname === '/chat/smooth/goals');
  // Whoever hears the page goes on where one sees it.
  await page.waitForFunction(() => document.activeElement?.classList.contains('panel'));
  const steps = await page.evaluate(() => history.length);
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.waitForFunction(() => location.pathname === '/chat/smooth');
  expect(await areas(page)).toEqual({ talk: [0, 390] });
  // Nobody was at the list before: it takes the place of the chat, and no step is added that would lead back in a circle.
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.waitForFunction(() => location.pathname === '/');
  expect(await page.evaluate(() => history.length)).toBe(steps);
  expect(await page.evaluate(() => 'same' in document.body.dataset)).toBe(true);
  await page.context().close();
});

test('in `beside` four places stand at the foot of a phone, and not in a chat', { timeout: 60_000 }, async () => {
  const page = await open(safari, '/', phone, 'beside');
  const places = page.getByRole('navigation', { name: 'Places' });
  await places.getByRole('link', { name: /Goal/ }).tap();
  await page.waitForFunction(() => location.pathname === '/goals');
  expect(await places.getByRole('link', { name: /Goal/ }).getAttribute('aria-current')).toBe('page');
  await page.goBack();
  await page.waitForFunction(() => location.pathname === '/');
  await page.context().close();
  const chat = await open(safari, '/chat/smooth', phone, 'beside');
  expect(await chat.getByRole('navigation', { name: 'Places' }).count()).toBe(0);
  await chat.context().close();
});

const width = (page: Page, name: string) => page.evaluate((one) => Math.round(document.querySelector(`.app > .${one}`)!.getBoundingClientRect().width), name);
async function drag(page: Page, name: string, by: number): Promise<void> {
  const box = (await page.getByRole('separator', { name }).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + by, 400, { steps: 5 });
  await page.mouse.up();
}

test('areas are dragged, stay as they were left on this device, and go back with two presses', { timeout: 90_000 }, async () => {
  for (const browser of [chrome, safari]) {
    const page = await open(browser, '/chat/smooth', desk);
    expect([await width(page, 'list'), await width(page, 'panel')]).toEqual([288, 440]);
    await drag(page, 'Width of the list', 60);
    await drag(page, 'Width of the panel', -100);
    expect([await width(page, 'list'), await width(page, 'panel')]).toEqual([348, 540]);
    // No further than the talk can still be read.
    await drag(page, 'Width of the panel', -900);
    expect(await width(page, 'talk')).toBeGreaterThanOrEqual(380);
    const left = await width(page, 'panel');
    await page.reload();
    await page.goto(page.url().replace(/\/chat.*/, '/frame/show.html'));
    await page.waitForSelector('.app > .panel');
    expect([await width(page, 'list'), await width(page, 'panel')]).toEqual([348, left]);
    await page.getByRole('separator', { name: 'Width of the list' }).dblclick();
    await page.waitForFunction(() => document.querySelector('.app > .list')!.getBoundingClientRect().width === 288);
    await page.getByRole('separator', { name: 'Width of the list' }).press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.app > .list')!.getBoundingClientRect().width === 304);
    await page.context().close();
  }
});

test('the panel is dragged also when that of another chat is kept unseen before it', { timeout: 60_000 }, async () => {
  const page = await open(chrome, '/chat/smooth/files', desk);
  await page.locator('.chat-line > a[href="/chat/pay"]').click();
  await expect.poll(() => place(page)).toMatch(/^\/chat\/pay/);
  await page.waitForSelector('.app > .panel[hidden] ~ .panel:not([hidden])');
  const seen = () => page.locator('.app > .panel:not([hidden])').evaluate((one) => Math.round(one.getBoundingClientRect().width));
  const before = await seen();
  await drag(page, 'Width of the panel', -100);
  expect(await seen()).toBe(before + 100);
  await page.context().close();
});

test('the list folds away; the panel closes, comes back and takes the whole room', { timeout: 60_000 }, async () => {
  const page = await open(chrome, '/chat/smooth', desk);
  const press = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await press('Hide the list');
  expect(Object.keys(await areas(page))).toEqual(['talk', 'panel']);
  await press('Widen');
  expect(Object.keys(await areas(page))).toEqual(['panel']);
  await press('Close the panel');
  expect(await areas(page)).toEqual({ talk: [8, 1432] });
  await press('Show the list');
  await press('Show the panel');
  expect(Object.keys(await areas(page))).toEqual(['list', 'talk', 'panel']);
  await page.context().close();
});

test('without room for it the panel is a drawer: a press beside it or Esc closes it', { timeout: 60_000 }, async () => {
  const page = await open(chrome, '/chat/smooth', { viewport: { width: 1100, height: 800 } });
  expect(Object.keys(await areas(page))).toEqual(['list', 'talk']);
  for (const close of [() => page.locator('.veil').click({ position: { x: 20, y: 300 } }), () => page.keyboard.press('Escape')]) {
    await page.getByRole('button', { name: 'Show the panel' }).click();
    await page.waitForFunction(() => Math.round(document.querySelector('.app > .panel')?.getBoundingClientRect().right ?? 0) === 1084);
    expect(await width(page, 'panel')).toBeGreaterThan(400);
    // The talk keeps its place under it.
    expect(await areas(page)).toMatchObject({ talk: [296, 1092], panel: [644, 1084] });
    await close();
    await page.waitForFunction(() => !document.querySelector('.app > .panel:not([hidden])'));
    expect(await place(page)).toBe('/chat/smooth');
  }
  await page.context().close();
});

test('another layout keeps the chat and everything that stands in it', { timeout: 60_000 }, async () => {
  const page = await open(chrome, '/chat/smooth', desk);
  await page.evaluate(() => { document.querySelector<HTMLElement>('.talk-body')!.dataset.same = ''; });
  await setting(page, { layout: 'beside' });
  await page.waitForFunction(() => document.documentElement.dataset.layout === 'beside');
  await page.getByRole('link', { name: 'Goal 8' }).waitFor();
  expect(await page.evaluate(() => 'same' in document.querySelector<HTMLElement>('.talk-body')!.dataset)).toBe(true);
  expect([await place(page), await width(page, 'list')]).toEqual(['/chat/smooth', 276]);
  await page.context().close();
});

test('the keyboard of an iPhone lies over the page, and the page ends above it', { timeout: 60_000 }, async () => {
  const page = await open(safari, '/chat/smooth', phone);
  const heightWith = (seen: number) => page.evaluate((height) => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => height });
    // iOS makes this one smaller with it.
    Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => height });
    visualViewport!.dispatchEvent(new Event('resize'));
    return Math.round(document.querySelector('.app')!.getBoundingClientRect().height);
  }, seen);
  expect(await heightWith(500)).toBe(500);
  // The bar of the browser, which comes and goes, moves nothing.
  expect(await heightWith(780)).toBe(844);
  await page.context().close();
});

test('on a phone the words over the goals of a chat stand on one line', { timeout: 60_000 }, async () => {
  const page = await open(safari, '/chat/smooth/goals', { ...phone, viewport: { width: 480, height: 956 } });
  await page.locator('.panel .chat-goals > header :is(a, button)').waitFor();
  const middles = await page.locator('.panel .chat-goals > header > *').evaluateAll((all) => all.map((one) => {
    const words = document.createRange();
    words.selectNodeContents(one);
    const { top, bottom } = words.getBoundingClientRect();
    return (top + bottom) / 2;
  }));
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(2);
  await page.context().close();
});

test('the box of a new chat is seen whole over the keyboard of an iPhone', { timeout: 60_000 }, async () => {
  const page = await open(safari, '/new', phone);
  await page.locator('.composer textarea').focus();
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 400 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => 400 });
    visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect.poll(() => page.locator('.composer').evaluate((box) => box.getBoundingClientRect().bottom)).toBeLessThanOrEqual(400);
  await page.context().close();
});

test('a long message keeps its box between the head of the page and the keyboard of an iPhone', { timeout: 60_000 }, async () => {
  for (const at of ['/new', '/chat/pay']) {
    const page = await open(safari, at, phone);
    await page.locator('.composer textarea').focus();
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 400 });
      visualViewport!.dispatchEvent(new Event('resize'));
    });
    await page.locator('.composer textarea').fill('a line\n'.repeat(30));
    await expect.poll(() => page.locator('.composer').evaluate((box) => {
      const { top, bottom } = box.getBoundingClientRect();
      return top >= document.querySelector('.talk-body')!.getBoundingClientRect().top && bottom <= 400;
    }), { message: at }).toBe(true);
    await page.context().close();
  }
});

test('over the keyboard of an iPhone the first of what the box offers is in sight and takes a press', { timeout: 60_000 }, async () => {
  for (const at of ['/new', '/chat/pay']) {
    const page = await open(safari, at, phone);
    await page.locator('.composer textarea').focus();
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 400 });
      visualViewport!.dispatchEvent(new Event('resize'));
    });
    await page.locator('.composer textarea').fill('/');
    const first = page.locator('.suggestions .line').first();
    await first.waitFor();
    const isInReach = () => first.evaluate((line) => {
      const { top, left, height } = line.getBoundingClientRect();
      return top >= document.querySelector('.talk-body')!.getBoundingClientRect().top && line.contains(document.elementFromPoint(left + 20, top + height / 2));
    });
    await expect.poll(isInReach, { message: at }).toBe(true);
    // On an iPhone this press takes the focus though `pointerdown` was refused, and the list would be gone before the click.
    expect(await first.evaluate((line) => line.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))), `${at} leaves the focus in the field`).toBe(false);
    // The home page goes on under the list: it is opened further up, and then the page is scrolled to its end.
    const body = page.locator('.talk-body');
    await page.locator('.composer textarea').fill('');
    await body.evaluate((it) => { it.scrollTop = 0; });
    await page.locator('.composer textarea').fill('/');
    // Twice: what it offers may come late, and then it is measured anew for that reason alone.
    for (const time of [1, 2]) {
      await body.evaluate((it) => { it.scrollTop = 0; });
      await expect.poll(() => page.locator('.suggestions').evaluate((list) => list.clientHeight), { message: `${at} takes the room there is, ${time}` }).toBeGreaterThan(200);
      await body.evaluate((it) => { it.scrollTop = it.scrollHeight; });
      await expect.poll(isInReach, { message: `${at} scrolled, ${time}` }).toBe(true);
    }
    await page.context().close();
  }
});

test('N leads to what has waited longest, J and K from goal to goal, but not while one writes', { timeout: 60_000 }, async () => {
  const page = await open(chrome, '/chat/pay', desk, 'beside');
  await page.keyboard.press('n');
  await page.waitForFunction(() => location.pathname === '/goal/less');
  await page.keyboard.press('j');
  await page.waitForFunction(() => location.pathname === '/goal/ring');
  await page.keyboard.press('k');
  await page.waitForFunction(() => location.pathname === '/goal/less');
  await page.evaluate(() => { document.body.append(document.createElement('input')); document.querySelector<HTMLInputElement>('body > input')!.focus(); });
  await page.keyboard.press('j');
  expect(await place(page)).toBe('/goal/less');
  await page.evaluate(() => document.querySelector<HTMLInputElement>('body > input')!.blur());
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => location.pathname === '/chat/smooth');
  await page.context().close();
});

const title = (page: Page) => page.evaluate(() => document.querySelector('.app > .talk[data-focus] h1')?.textContent ?? null);
const chatsAt = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.app > .talk h1')].map((it) => it.textContent));

test('a step further in a menu that rolls: the way back hides no line the keys go to, and only what can be pressed lights up', { timeout: 60_000 }, async () => {
  const low = [[chrome, { viewport: { width: 1440, height: 420 } }], [safari, { viewport: { width: 375, height: 500 }, hasTouch: true, isMobile: true }]] as const;
  for (const [browser, options] of low) {
    const page = await open(browser, '/chat/e2e', { ...options, reducedMotion: 'reduce' });
    await page.locator('.app > .talk .chat-menu button').first().click();
    await page.getByRole('menuitem', { name: 'More…' }).click();
    await page.keyboard.press('End');
    for (let left = await page.locator('.over [role^="menuitem"]').count() - 2; left > 0; left--) {
      await page.keyboard.press('ArrowUp');
      expect(await page.evaluate(() => document.activeElement!.getBoundingClientRect().top - document.querySelector('.over > .back')!.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(-0.5);
    }
    await page.context().close();
  }
  for (const shape of ['cinder', 'affect', 'assistant', 'kokonut', 'shadcn', 'cult', 'pierre', 'aion']) {
    const page = await open(chrome, '/chat/e2e', { ...desk, reducedMotion: 'reduce' }, `inline&shape=${shape}`);
    await page.waitForFunction((wanted) => wanted === 'cinder' || document.documentElement.dataset.shape === wanted, shape);
    await page.locator('.app > .talk .chat-menu button').first().click();
    await page.getByRole('menuitem', { name: 'More…' }).click();
    const looks = (what: string) => page.locator(what).evaluate((it) => { const { backgroundColor, backgroundImage, boxShadow } = getComputedStyle(it); return [backgroundColor, backgroundImage, boxShadow].join(); });
    const [off, back] = ['.over [aria-disabled="true"]', '.over > .back'];
    const [offBefore, backBefore] = [await looks(off), await looks(back)];
    await page.locator(off).hover();
    expect(await looks(off), shape).toBe(offBefore);
    await page.locator(back).hover();
    expect(await looks(back), shape).not.toBe(backBefore);
    await page.context().close();
  }
});

test('two chats stand side by side, each with its own box; the keys go to the one that was touched', { timeout: 90_000 }, async () => {
  for (const browser of [chrome, safari]) {
    const page = await open(browser, '/chat/smooth', desk);
    await page.locator('.chat-line', { hasText: 'Add Apple Pay' }).hover();
    await page.locator('.chat-line', { hasText: 'Add Apple Pay' }).getByRole('button', { name: /Add Apple Pay/ }).click();
    await page.getByRole('menuitem', { name: 'More…' }).click();
    await page.getByRole('menuitem', { name: 'Open beside' }).click();
    await page.waitForFunction(() => location.search === '?both=smooth,pay');
    expect(await chatsAt(page)).toEqual(['A smoother app', 'Add Apple Pay to the checkout']);
    expect([await place(page), await title(page)]).toEqual(['/chat/pay', 'Add Apple Pay to the checkout']);
    // The panel has no room any more; no area is drawn over another one.
    const edges = await page.evaluate(() => [...document.querySelectorAll('.app > :is(.list, .talk, .panel):not([hidden])')].map((it) => Math.round(it.getBoundingClientRect().right)));
    expect(edges).toEqual([288, 856, 1432]);

    const [first, second] = [page.locator('.app > .talk').nth(0), page.locator('.app > .talk').nth(1)];
    await first.locator('.composer textarea').fill('for the first chat');
    expect([await place(page), await title(page)]).toEqual(['/chat/smooth', 'A smoother app']);
    await second.locator('.composer textarea').fill('for the second chat');
    expect(await place(page)).toBe('/chat/pay');
    expect([await first.locator('.composer textarea').inputValue(), await second.locator('.composer textarea').inputValue()]).toEqual(['for the first chat', 'for the second chat']);
    // A press on nothing in particular is enough, and J goes to the goals of that chat.
    await first.locator('.bar').click({ position: { x: 300, y: 6 } });
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press('j');
    await page.waitForFunction(() => location.pathname === '/goal/less');
    expect(await page.evaluate(() => location.search)).toBe('?both=smooth,pay');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => location.pathname === '/chat/smooth');

    await first.getByRole('button', { name: 'Close this chat, the other one stays' }).click();
    await page.waitForFunction(() => location.pathname + location.search === '/chat/pay');
    expect(await chatsAt(page)).toEqual(['Add Apple Pay to the checkout']);
    expect(await page.locator('.composer textarea').inputValue()).toBe('for the second chat');
    await page.context().close();
  }
});

test('the finder puts what is chosen beside the open chat; where there is no room it is simply the other chat', { timeout: 60_000 }, async () => {
  const page = await open(chrome, '/chat/smooth', desk);
  await page.getByRole('button', { name: 'Open a second chat beside this one' }).click();
  await page.keyboard.type('apple');
  await page.getByRole('option', { name: /Apple Pay to the checkout/ }).first().waitFor();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => location.pathname + location.search === '/chat/pay?both=smooth,pay');
  // The way back has one chat again.
  await page.goBack();
  await page.waitForFunction(() => location.pathname + location.search === '/chat/smooth');
  await page.goForward();
  await page.waitForFunction(() => document.querySelectorAll('.app > .talk').length === 2);
  await page.setViewportSize({ width: 1090, height: 800 });
  await page.waitForFunction(() => document.querySelectorAll('.app > .talk').length === 1);
  expect(await areas(page)).toEqual({ list: [0, 288], talk: [296, 1082] });
  expect(await chatsAt(page)).toEqual(['Add Apple Pay to the checkout']);
  expect(await page.getByRole('button', { name: 'Open a second chat beside this one' }).count()).toBe(0);
  await page.context().close();
});

/** A subagent of "A smoother app" with a chat of its own, told as the core tells it. */
async function foxIn(page: Page, more: Partial<ChatLine> = {}, asks: 'person' | null = null, ...items: Item[]): Promise<void> {
  const helper = { state: 'running' as const, place: null, beganAt: 1, asks, endedAt: null, how: null, name: 'fox', goalId: null, role: null };
  const line = chatLine('fox', { projectId: 'cindertrack', title: 'Look for leaks', adapter: 'claude', parentChatId: 'smooth', state: 'working', since: Date.now(), changedAt: Date.now(), helper, ...more });
  await page.evaluate(([line, items]) => {
    const { say } = (window as unknown as { world: { say(frame: object): void } }).world;
    say({ type: 'lists', whole: false, projects: [], chats: [line], goals: [], gone: [] });
    if (items.length > 0) say({ type: 'rows', chatId: 'fox', cursor: { epoch: 0, seq: 90 }, reset: false, items });
  }, [line, items] as const);
}
const whole = (page: Page) => page.evaluate(() => location.pathname + location.search);
const hasFocus = (it: Locator) => it.evaluate((one) => one === document.activeElement);

test('a subagent stands beside its chat with a box of its own; keys, files and questions go to the one of the two they are meant for', { timeout: 90_000 }, async () => {
  for (const browser of [chrome, safari]) {
    const page = await open(browser, '/chat/smooth', desk);
    await foxIn(page);
    await page.locator('.talk .background a', { hasText: 'Look for leaks' }).click();
    await expect.poll(() => whole(page)).toBe('/chat/smooth/agent?path=fox');
    const [talk, panel] = [page.locator('.app > .talk'), page.locator('.app > .panel:not([hidden])')];
    const [box, its] = [talk.locator('.composer textarea'), panel.locator('.composer textarea')];
    await its.waitFor();
    expect(await chatsAt(page)).toEqual(['A smoother app']);
    const isAt = () => page.evaluate(() => (window as unknown as { world: { did: { type: string; chatId: string }[] } }).world.did.findLast(({ type }) => type === 'visible')!.chatId);
    expect(await isAt(), 'the person is at the chat, not at its subagent').toBe('smooth');

    const press = async (key: string) => { await page.evaluate(() => (document.activeElement as HTMLElement).blur()); await page.keyboard.press(key); };
    const unfolded = (area: Locator) => area.locator('.transcript [data-kind="fold"] [aria-expanded="true"]').count();
    await press('m');
    expect(await hasFocus(box)).toBe(true);
    await its.fill('for the subagent');
    await press('v');
    await expect.poll(() => unfolded(panel)).toBeGreaterThan(0);
    expect(await unfolded(talk)).toBe(0);
    await press('m');
    expect(await hasFocus(its)).toBe(true);
    await box.fill('for the chat');
    expect([await box.inputValue(), await its.inputValue()]).toEqual(['for the chat', 'for the subagent']);

    // The bar over marked words has less room here. While the talk is on its way to its end, it hides again.
    const bar = panel.locator('.quote:popover-open');
    await expect.poll(async () => {
      await panel.locator('.transcript .prose p').last().selectText();
      const [stands, room] = [await bar.boundingBox({ timeout: 1000 }).catch(() => null), (await panel.boundingBox())!];
      return stands && [stands.x >= room.x, stands.x + stands.width <= room.x + room.width];
    }, { timeout: 20_000 }).toEqual([true, true]);
    await bar.getByRole('button', { name: 'Quote in the message' }).click();
    await expect.poll(() => its.inputValue()).toMatch(/^for the subagent\n\n> /);
    expect([await box.inputValue(), await hasFocus(its)]).toEqual(['for the chat', true]);

    const finds = async () => [await talk.locator('.find-bar').count(), await panel.locator('.find-bar').count()];
    for (const [field, there] of [[its, [0, 1]], [box, [1, 0]]] as const) {
      await field.press('ControlOrMeta+f');
      await expect.poll(finds).toEqual(there);
      await page.keyboard.press('Escape');
      await expect.poll(finds).toEqual([0, 0]);
    }

    const drop = (area: Locator) => area.locator('.transcript').evaluate((it) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['x'], 'a.txt', { type: 'text/plain' }));
      it.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
    });
    const files = async () => [await talk.locator('.attachments li').count(), await panel.locator('.attachments li').count()];
    await drop(talk);
    await expect.poll(files).toEqual([1, 0]);
    await drop(panel);
    await expect.poll(files).toEqual([1, 1]);

    await its.fill('');
    await panel.locator('.attachments li button').last().click();
    const ask = { kind: 'question' as const, questions: [{ id: 'c', text: 'Which leak first?', options: [{ id: 'r', label: 'The small one' }], many: false, free: false }] };
    await foxIn(page, { state: 'asking' }, 'person', row(80, 'ask', { askId: 'q', ask, answer: null, state: 'open', by: null }));
    await panel.locator('.ask-card').waitFor();
    expect(await talk.locator('.ask-card').count(), 'it stands once').toBe(0);

    await panel.getByRole('button', { name: 'Open in the middle' }).click();
    await expect.poll(() => whole(page)).toBe('/chat/fox');
    await page.goBack();
    await expect.poll(() => whole(page)).toBe('/chat/smooth/agent?path=fox');
    expect(await chatsAt(page)).toEqual(['A smoother app']);
    await page.context().close();
  }
});

test('without the room beside the talk a subagent slides over it, and on a phone it has the whole screen and a way back', { timeout: 60_000 }, async () => {
  const narrow = await open(chrome, '/chat/smooth', { viewport: { width: 1000, height: 800 } });
  await foxIn(narrow);
  await narrow.locator('.talk .background a', { hasText: 'Look for leaks' }).click();
  await narrow.locator('.app[data-panel="drawer"] > .panel .composer').waitFor();
  // The talk is covered: the keys are for what one sees, wherever the last press was.
  await narrow.evaluate(() => (document.activeElement as HTMLElement).blur());
  await narrow.keyboard.press('m');
  expect(await hasFocus(narrow.locator('.panel .composer textarea'))).toBe(true);
  await narrow.evaluate(() => (document.activeElement as HTMLElement).blur());
  await narrow.keyboard.press('Escape');
  await expect.poll(() => whole(narrow)).toBe('/chat/smooth');
  await narrow.context().close();

  const page = await open(safari, '/chat/smooth', phone);
  await foxIn(page);
  await page.locator('.talk .background a', { hasText: 'Look for leaks' }).tap();
  await expect.poll(() => whole(page)).toBe('/chat/fox');
  expect(await areas(page)).toEqual({ talk: [0, 390] });
  await page.goBack();
  await expect.poll(() => whole(page)).toBe('/chat/smooth');
  await page.context().close();
  // An address that a desk has given, of one with a chat and of one without.
  for (const [at, there] of [['fox', '/chat/fox'], ['act:x', '/chat/smooth/agent/x']] as const) {
    const sent = await open(safari, `/chat/smooth/agent?path=${encodeURIComponent(at)}`, phone);
    await expect.poll(() => whole(sent)).toBe(there);
    await sent.context().close();
  }
});

const tabs = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.panel:not([hidden]) .tabs > *')].map((it) => `${it.querySelector('a')!.textContent}${it.querySelector('[aria-current]') ? '*' : ''}`));

test('a page of the panel that is not always there gets a tab that can be closed, and is there again in a new page', { timeout: 60_000 }, async () => {
  const page = await open(chrome, '/chat/smooth/browser', desk);
  await page.waitForSelector('.tabs [data-opened]');
  const always = (await tabs(page)).slice(0, -1);
  expect((await tabs(page)).at(-1)).toMatch(/\*$/);
  expect(always.join()).not.toContain('*');
  await page.locator('.panel:not([hidden]) .tabs > *').first().click();
  await expect.poll(() => place(page)).toBe('/chat/smooth/changes');
  await page.goto(page.url().replace(/\/chat.*/, `/frame/show.html?layout=inline&at=${encodeURIComponent('/chat/smooth')}`));
  await page.waitForSelector('.tabs [data-opened]');
  // Another chat has its own.
  await page.locator('.list a[href^="/chat/"]:not([href="/chat/smooth"])').first().click();
  await expect.poll(async () => (await tabs(page)).length).toBe(always.length);
  await page.goBack();
  await page.locator('.panel:not([hidden]) .tabs [data-opened] a').click();
  await expect.poll(() => place(page)).toBe('/chat/smooth/browser');
  await page.locator('.panel:not([hidden]) .tabs [data-opened] button').click();
  await expect.poll(() => tabs(page)).toEqual([`${always[0]}*`, ...always.slice(1)]);
  await page.context().close();
});

test('with more tabs than there is room for the first ones are reached by wheel, by keyboard and by finger, and the row says that it goes on', { timeout: 90_000 }, async () => {
  const many = Array.from({ length: 7 }, (_, index) => ({ view: 'files', path: `src/a-long-name-${index}.ts` }));
  const last = `/chat/smooth/files?path=${encodeURIComponent(many.at(-1)!.path)}`;
  const isWhole = (page: Page, tab: string) => page.evaluate((name) => {
    const [row, one] = [document.querySelector('.tabs')!, [...document.querySelectorAll('.tabs > *')].find((it) => it.textContent === name)!].map((it) => it.getBoundingClientRect());
    return one!.left >= row!.left - 1 && one!.right <= row!.right + 1;
  }, tab);
  const fades = (page: Page) => page.evaluate(() => ['--goes-on-start', '--goes-on-end'].map((name) => parseFloat(getComputedStyle(document.querySelector('.tabs')!).getPropertyValue(name)) > 0));
  for (const [browser, options, dir] of [[chrome, desk, ''], [safari, desk, 'rtl'], [safari, phone, '']] as const) {
    const context = await browser.newContext(options);
    await context.addInitScript((tabs) => localStorage.setItem('cindertrack.open-tabs', tabs), JSON.stringify([['smooth', many]]));
    const page = await context.newPage();
    await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?layout=inline&dir=${dir}&at=${encodeURIComponent(last)}`);
    await page.waitForSelector('.tabs [data-opened] [aria-current]');
    const [first] = await tabs(page);
    // As one finds it after having gone on to the end.
    await page.evaluate((isTurned) => document.querySelector('.tabs')!.scrollTo({ left: isTurned ? -9999 : 9999 }), dir === 'rtl');
    await expect.poll(() => fades(page)).toEqual([true, false]);
    expect(await isWhole(page, first!)).toBe(false);
    if (options === desk) {
      await page.locator('.tabs').hover();
      await page.mouse.wheel(0, -3000);
      await expect.poll(() => isWhole(page, first!)).toBe(true);
      await page.mouse.wheel(0, 3000);
      await expect.poll(() => isWhole(page, first!)).toBe(false);
    }
    await page.locator('.tabs a').first().focus();
    await expect.poll(() => isWhole(page, first!)).toBe(true);
    await expect.poll(() => fades(page)).toEqual([false, true]);
    await page.keyboard.press('Enter');
    await expect.poll(() => place(page)).toBe('/chat/smooth/changes');
    await context.close();
  }
});

test('with more tabs than there is room for the open one stands whole between its neighbours, covers none and does not fade', { timeout: 90_000 }, async () => {
  const many = Array.from({ length: 7 }, (_, index) => ({ view: 'files', path: `src/a-long-name-${index}.ts` }));
  for (const [browser, shape, dir, at] of [[chrome, 'cinder', '', 3], [chrome, 'kokonut', '', 6], [safari, 'kokonut', 'rtl', 3]] as const) {
    const context = await browser.newContext(desk);
    await context.addInitScript((tabs) => localStorage.setItem('cindertrack.open-tabs', tabs), JSON.stringify([['smooth', many]]));
    const page = await context.newPage();
    await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?layout=inline&shape=${shape}&dir=${dir}&at=${encodeURIComponent(`/chat/smooth/files?path=${encodeURIComponent(many[at]!.path)}`)}`);
    await page.waitForSelector('.tabs [data-opened] [aria-current]');
    const wrong = () => page.evaluate(() => {
      const row = document.querySelector('.tabs')!;
      const box = row.getBoundingClientRect();
      const boxes = [...row.children].map((it) => it.getBoundingClientRect()).sort((a, b) => a.left - b.left);
      const one = row.querySelector('[aria-current]')!.getBoundingClientRect();
      const [start, end] = ['--goes-on-start', '--goes-on-end'].map((name) => parseFloat(getComputedStyle(row).getPropertyValue(name)));
      const [left, right] = getComputedStyle(row).direction === 'rtl' ? [end!, start!] : [start!, end!];
      return [
        ...(boxes.some((it, index) => index > 0 && it.left < boxes[index - 1]!.right - 1) ? ['covers'] : []),
        ...(one.left < box.left + left - 1 || one.right > box.right - right + 1 ? ['cut'] : []),
      ];
    });
    await expect.poll(wrong).toEqual([]);
    // The panel gets narrower with the window.
    await page.setViewportSize({ width: 1100, height: 900 });
    await expect.poll(wrong).toEqual([]);
    await context.close();
  }
});

test('from right to left everything is the mirror of itself', { timeout: 90_000 }, async () => {
  const mirrored = (box: number[]) => box.map((x) => 1440 - x).reverse();
  for (const [browser, layout] of [[chrome, 'inline'], [safari, 'beside']] as const) {
    const [page, turned] = [await open(browser, '/chat/smooth/goals', desk, layout), await open(browser, '/chat/smooth/goals', desk, layout, 'rtl')];
    const fuse = (one: Page) => one.evaluate(() => { const { left, right } = document.querySelector('.list .fuse')!.getBoundingClientRect(); return [Math.round(left), Math.round(right)]; });
    expect(Object.fromEntries(Object.entries(await areas(turned)).map(([name, box]) => [name, mirrored(box)]))).toEqual(await areas(page));
    expect(mirrored(await fuse(turned))).toEqual(await fuse(page));
    // The way back points to where one came from; a path is read from the left all the same.
    const looks = await turned.evaluate(() => [getComputedStyle(document.querySelector('.lucide-chevron-left')!).scale, getComputedStyle(document.querySelector('code')!).direction]);
    expect(looks).toEqual(['-1 1', 'ltr']);
    for (const one of [page, turned]) await one.context().close();
  }
  const page = await open(chrome, '/chat/smooth/files', { viewport: { width: 1000, height: 700 } }, 'inline', 'rtl');
  await expect.poll(async () => (await areas(page)).panel).toEqual([16, 456]);
  await page.context().close();
});

test('under the message box of a phone the room for its own bar is left once', { timeout: 60_000 }, async () => {
  const page = await open(safari, '/chat/smooth', phone);
  await page.locator('.talk-foot > .composer').waitFor();
  const under = await page.evaluate(() => {
    document.documentElement.style.setProperty('--safe-bottom', '34px');
    return Math.round(document.querySelector('.app')!.getBoundingClientRect().bottom - document.querySelector('.talk-foot > .composer')!.getBoundingClientRect().bottom);
  });
  expect(under).toBe(34);
  await page.context().close();
});

test('a dialog is as wide as its answers need to stand in one row, and its words alone do not make it wider', { timeout: 60_000 }, async () => {
  const shown = async (language: string, options: BrowserContextOptions) => {
    const page = await (await safari.newContext(options)).newPage();
    await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?layout=inline&language=${language}&at=/chat/smooth`);
    // It asks once the page knows that the agent can fold. On a phone the word is out of sight, and the same question stands behind the plus.
    await expect.poll(() => page.evaluate(() => {
      const isAsked = document.querySelector('.dialog[open] footer .button') !== null;
      if (!isAsked) document.querySelector<HTMLElement>('.context-word')?.click();
      return isAsked;
    }), { timeout: 15_000 }).toBe(true);
    const seen = await page.evaluate(() => {
      const dialog = document.querySelector<HTMLElement>('.dialog[open]')!;
      return { wide: dialog.offsetWidth, tops: [...dialog.querySelectorAll<HTMLElement>('footer .button')].map((one) => one.offsetTop) };
    });
    await page.context().close();
    return { wide: seen.wide, answers: seen.tops.length, rows: new Set(seen.tops).size };
  };
  // French needs the most of all.
  const [english, french, chinese, onPhone] = await Promise.all([shown('en', desk), shown('fr', desk), shown('zh-CN', desk), shown('fr', phone)]);
  expect(english).toMatchObject({ answers: 3, rows: 1 });
  expect(french).toMatchObject({ answers: 3, rows: 1 });
  expect(chinese).toEqual({ wide: 420, answers: 3, rows: 1 });
  expect(onPhone).toEqual({ wide: 390 - 32, answers: 3, rows: 3 });
});

test('as which agent a chat begins: each name whole on a line of its own, and what it is for under that in two lines at most', { timeout: 60_000 }, async () => {
  for (const options of [desk, phone]) {
    const page = await open(safari, '/new', options);
    await page.getByRole('button', { name: 'Claude itself' }).click({ timeout: 10_000 });
    const item = page.getByRole('menuitemradio', { name: /impeccable-manual-edit-applier/ });
    await item.waitFor();
    const seen = await item.evaluate((one) => {
      const [name, about] = [...one.querySelectorAll('bdi')].map((words) => {
        const range = document.createRange();
        range.selectNodeContents(words);
        const lines = [...range.getClientRects()];
        return { lines: lines.length, start: lines[0]!.left, top: lines[0]!.top, bottom: lines[0]!.bottom };
      });
      const small = one.querySelector('small')!;
      return { name: name!, about: about!, high: small.clientHeight / parseFloat(getComputedStyle(small).lineHeight), whole: small.title };
    });
    expect(seen.name.lines).toBe(1);
    expect(seen.about.top).toBeGreaterThanOrEqual(seen.name.bottom - 2);
    expect(seen.about.start).toBeCloseTo(seen.name.start, 0);
    expect(Math.round(seen.high)).toBe(2);
    expect(seen.whole).toMatch(/such a batch\.$/);
    await page.context().close();
  }
});

test('the way back closes a sheet, a menu or a dialog first, and only then leaves the chat', { timeout: 60_000 }, async () => {
  for (const [browser, options] of [[safari, phone], [chrome, desk]] as const) {
    const page = await open(browser, '/', options);
    await page.locator('.list a[href="/chat/smooth"]').first().click();
    await expect.poll(() => place(page)).toBe('/chat/smooth');
    const isOpen = () => page.evaluate(() => Boolean(document.querySelector('dialog:modal, [popover="auto"]:popover-open')));
    const before = await page.evaluate(() => { const talk = document.querySelector('.composer textarea')!; (talk as HTMLElement).dataset.same = ''; return history.length; });
    for (const over of [() => page.locator('.composer .pick').first().click(), () => page.locator('.talk > .bar .over-of button').first().click(), () => page.keyboard.press('ControlOrMeta+k')]) {
      await over();
      await expect.poll(isOpen).toBe(true);
      await page.evaluate(() => history.back());
      await expect.poll(isOpen).toBe(false);
      await expect.poll(() => place(page)).toBe('/chat/smooth');
      // The page was not left and built again.
      expect(await page.locator('.composer textarea[data-same]').count()).toBe(1);
    }
    expect(await page.evaluate(() => history.length)).toBe(before);
    await page.evaluate(() => history.back());
    await expect.poll(() => place(page)).toBe('/');
    // Forward is no way back: it goes on.
    await page.evaluate(() => history.forward());
    await expect.poll(() => place(page)).toBe('/chat/smooth');
    await page.context().close();
  }
});

test('the logo leads to the home page from wherever one is, by a press and by a key, also while the list is folded', { timeout: 90_000 }, async () => {
  for (const layout of ['inline', 'beside'])
    for (const [browser, options] of [[chrome, desk], [safari, phone]] as const)
      for (const at of options === phone ? ['/', '/settings'] : ['/chat/smooth', '/goals', '/schedules', '/settings/usage']) {
        const page = await open(browser, at, options, layout);
        const logo = page.getByRole('link', { name: 'CinderTrack, ' });
        expect(await logo.evaluate((link) => parseFloat(getComputedStyle(link, '::after').height)), 'room for a finger').toBeGreaterThanOrEqual(44);
        await logo.click();
        await expect.poll(() => place(page), { message: `${layout} ${at}` }).toBe('/new');
        await page.waitForSelector('.home');
        if (options === desk) {
          await page.evaluate(() => history.back());
          await expect.poll(() => place(page)).toBe(at);
          if (!at.startsWith('/settings')) await page.locator('.list > .bar > .on-desk .button').click();
          await logo.focus();
          await page.keyboard.press('Enter');
          await expect.poll(() => place(page), { message: `${layout} ${at} by a key` }).toBe('/new');
        }
        await page.context().close();
      }
});

test('the name of the app stays in the head of the list, whatever the words of the language need', { timeout: 90_000 }, async () => {
  for (const layout of ['inline', 'beside']) for (const language of ['en', 'fr', 'ja', 'tr']) {
    const page = await (await chrome.newContext(desk)).newPage();
    await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?layout=${layout}&language=${language}`);
    const cut = () => page.evaluate(() => { const name = document.querySelector('.list > .bar strong'); return name ? name.scrollWidth - name.clientWidth : null; });
    await expect.poll(cut, { message: `${layout} ${language}` }).toBe(0);
    // The button says less there than it is called.
    expect((await page.locator('.list .new-here .button').getAttribute('aria-label'))!.length).toBeGreaterThan(2);
    await page.context().close();
  }
});

test('under the name of a chat that is a branch of another one all stands on one line, clear of the name, and is cut where it does not fit', { timeout: 60_000 }, async () => {
  for (const [browser, options] of [[safari, { ...phone, viewport: { width: 375, height: 812 } }], [chrome, desk]] as const) {
    const page = await open(browser, '/chat/nightly', options);
    await page.waitForSelector('.chat-name p > a');
    const found = await page.evaluate(() => {
      const place = (part: Element) => {
        const text = document.createRange();
        text.selectNodeContents(part.matches('bdi') ? part : (part.querySelector('bdi') ?? part));
        return text.getClientRects()[0]!;
      };
      const [name, line] = [document.querySelector('.chat-name h1')!, document.querySelector('.chat-name p')!];
      // The mark of the project is no text.
      const own = [...line.children].filter((one) => !one.matches('.project-mark'));
      const parts = own.map(place);
      return {
        count: parts.length, apart: Math.max(...parts.map(({ bottom }) => bottom)) - Math.min(...parts.map(({ bottom }) => bottom)),
        under: Math.min(...parts.map(({ top }) => top)) - place(name).bottom, sideBySide: Math.abs(place(name).bottom - parts[0]!.bottom) < 6,
        cut: own.every((one) => one.getBoundingClientRect().right <= line.getBoundingClientRect().right + 1 && one.getBoundingClientRect().width > 20),
      };
    });
    expect(found.count).toBe(3);
    expect(found.apart, 'one line').toBeLessThan(1);
    if (!found.sideBySide) expect(found.under, 'clear of the name').toBeGreaterThan(-3);
    expect(found.cut).toBe(true);
    await page.context().close();
  }
});

test('in every layout the request, the tables, the files and the message box stand on the same two edges, however wide the window is', { timeout: 60_000 }, async () => {
  for (const layout of ['inline', 'beside', 'track']) {
    for (const width of [1440, 1900]) {
      const page = await open(chrome, '/chat/smooth', { viewport: { width, height: 900 } }, layout);
      await page.waitForSelector('.turn-files');
      const edges = await page.evaluate(() => ['.head-words', '.sideways', '.turn-files', '.composer'].map((which) => {
        const { left, right } = document.querySelector(`.app > .talk ${which}`)!.getBoundingClientRect();
        return [Math.round(left), Math.round(right)];
      }));
      expect(new Set(edges.map(String)).size, `${layout} ${width}: ${JSON.stringify(edges)}`).toBe(1);
      expect(edges[0]![1]! - edges[0]![0]!, `${layout} ${width}`).toBeLessThanOrEqual(720);
      await page.context().close();
    }
  }
});

test('in `beside` what was asked stays over its answer as a thing with round corners, and nothing is seen above it', { timeout: 60_000 }, async () => {
  for (const browser of [chrome, safari]) {
    const page = await open(browser, '/chat/smooth', { viewport: { width: 1200, height: 700 } }, 'beside');
    await page.waitForSelector('[data-pinned]');
    const seen = await page.evaluate(async () => {
      const roll = document.querySelector('.transcript > .page')!;
      const pinned = () => document.querySelector('.head-words:has([data-pinned])')!;
      roll.scrollTop += pinned().getBoundingClientRect().top - roll.getBoundingClientRect().top + 60;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const head = pinned();
      const [box, top] = [head.getBoundingClientRect(), roll.getBoundingClientRect().top];
      const over = document.elementFromPoint((box.left + box.right) / 2, (top + box.top) / 2);
      return { gap: Math.round(box.top - top), corner: parseFloat(getComputedStyle(head).borderRadius), isCovered: !!over?.closest('[data-kind="head"]') };
    });
    expect(seen).toEqual({ gap: 12, corner: 16, isCovered: true });
    await page.context().close();
  }
});

test('the tab of a screen an agent made stands on one line with the other tabs of the panel', { timeout: 60_000 }, async () => {
  const surface = { kind: 'drawing', id: 's', title: 'Speed, before and after', madeBy: 'claude', version: 1, changedAt: 1, closedAt: null, pinned: false, savedAs: null, projectId: 'p', goalId: null, chatId: 'smooth' };
  for (const layout of ['inline', 'beside', 'track']) {
    const page = await open(chrome, '/chat/smooth/changes', desk, layout);
    await page.waitForSelector('.tabs a');
    await page.evaluate((line) => (window as unknown as { world: { say(frame: object): void } }).world.say({ type: 'lists', whole: false, projects: [], chats: [], goals: [], surfaces: [line], gone: [] }), surface);
    await page.locator('.tabs a', { hasText: surface.title }).waitFor();
    const boxes = await page.locator('.tabs a').evaluateAll((tabs) => tabs.map((tab) => { const { top, height } = tab.getBoundingClientRect(); return `${top} ${height}`; }));
    expect(new Set(boxes), layout).toHaveProperty('size', 1);
    await page.context().close();
  }
});

test('on a phone all begins on one edge, and each shape has a beat of its own in which a chat at rest takes less than one at work', { timeout: 60_000 }, async () => {
  const page = await open(safari, '/', phone);
  await page.waitForSelector('.chat-line[data-heat="older"]');
  const beats = new Set<string>();
  for (const shape of ShapeSchema.options) {
    await setting(page, { shape });
    // The sheet of a shape comes over the line; until then it has the beat of another.
    await expect.poll(async () => beats.has((await seen(page)).beat), { message: `${shape} has a beat no other has`, timeout: 10_000 }).toBe(false);
    const { edges, work, rest, beat } = await seen(page);
    expect(edges, shape).toEqual([16]);
    expect(rest, shape).toBeLessThan(work);
    beats.add(beat);
  }
  expect(beats.size).toBe(ShapeSchema.options.length);
  await page.context().close();
});
const seen = (page: Page) => page.evaluate(() => {
  const [work, rest] = ['working', 'older'].map((heat) => document.querySelector(`.chat-line[data-heat="${heat}"]`)!.getBoundingClientRect().height);
  const edges = [...new Set(['.list .brand', '.list-head > span', '.chat-line > .fuse', '.find-field'].map((one) => Math.round(document.querySelector(one)!.getBoundingClientRect().left)))];
  return { edges, work: work!, rest: rest!, beat: `${work} ${rest}` };
});

test('the tabs of a settings page stay where they are, whichever is open, and what can be done there is read after them', { timeout: 60_000 }, async () => {
  const tops = new Set<number>();
  for (const one of ['skills', 'instructions', 'copies', 'stats']) {
    const page = await open(safari, `/settings/${one}`, phone);
    await page.waitForSelector('.page-tabs');
    tops.add(await page.evaluate(() => Math.round(document.querySelector('.page-tabs')!.getBoundingClientRect().top)));
    if (one !== 'stats') expect(await page.locator('.leaf-tabs ~ .leaf-does button').count(), one).toBeGreaterThan(0);
    await page.context().close();
  }
  expect([...tops]).toHaveLength(1);
});

test('a switch stays where it was pressed when the way back to all projects appears beside it', { timeout: 60_000 }, async () => {
  for (const [browser, options] of [[chrome, desk], [safari, phone]] as const) {
    const page = await open(browser, '/settings/tools', options);
    await page.getByRole('button', { name: 'All projects' }).click();
    await page.getByRole('menuitemradio').nth(1).click();
    const [may, back] = [page.getByRole('switch', { name: 'Agents may use the browser' }), page.getByRole('button', { name: 'Same as all' })];
    const before = (await may.boundingBox())!;
    await may.click();
    await back.waitFor();
    const [after, way] = [(await may.boundingBox())!, (await back.boundingBox())!];
    expect(Math.round(after.x)).toBe(Math.round(before.x));
    expect(way.x + way.width <= after.x || way.y >= after.y + after.height).toBe(true);
    await page.context().close();
  }
});

test('the way back to all projects never lies over the words of its row, however long it is in a language', { timeout: 60_000 }, async () => {
  const page = await open(chrome, '/settings', desk);
  for (const language of languageTags) {
    await page.goto(`${new URL(page.url()).origin}/frame/show.html?language=${language}&at=${encodeURIComponent('/settings/projects?in=aurora-shop')}`);
    const row = page.locator('.leaf-switch').first();
    await row.getByRole('switch').click();
    await row.getByRole('button').waitFor();
    const room = await row.evaluate((one) => {
      const [from, to] = [document.createRange(), one.querySelector('.button')!.getBoundingClientRect()];
      const isBefore = document.dir === 'rtl' ? (at: DOMRect) => at.left - to.right : (at: DOMRect) => to.left - at.right;
      return Math.min(...[...one.querySelectorAll('.switch > :is(span, small)')].flatMap((text) => (from.selectNodeContents(text), [...from.getClientRects()].map(isBefore))));
    });
    expect(room, language).toBeGreaterThan(0);
  }
  await page.context().close();
});

test('on a phone the way back stands at the same place on every page, in every layout', { timeout: 60_000 }, async () => {
  for (const layout of ['inline', 'beside', 'track']) {
    const lefts: number[] = [];
    for (const at of ['/settings', '/settings/skills']) {
      const page = await open(safari, at, phone, layout);
      const back = page.locator('.bar:visible .lucide-chevron-left').first();
      await back.waitFor();
      lefts.push(Math.round((await back.boundingBox())!.x));
      await page.context().close();
    }
    expect(lefts[0], layout).toBe(lefts[1]);
  }
});

test('beside a marked link stands its way out too, and all of it stays in the talk', { timeout: 60_000 }, async () => {
  for (const layout of ['inline', 'beside', 'track']) {
    const page = await open(chrome, '/chat/e2e', desk, layout);
    const words = page.locator('.transcript .prose p').last();
    await words.evaluate((at) => at.insertAdjacentHTML('beforeend', ' <a target="_blank" href="http://127.0.0.1:4899/a.html">http://127.0.0.1:4899/a.html</a>'));
    const bar = page.locator('.quote:popover-open');
    // The talk may still be on its way to its end, and whatever scrolls hides it.
    await expect.poll(async () => {
      await words.evaluate((at) => { document.getSelection()!.removeAllRanges(); document.getSelection()!.selectAllChildren(at.lastElementChild!); });
      return bar.getByRole('button', { name: 'Open in this computer’s browser' }).waitFor({ timeout: 1000 }).then(() => true, () => false);
    }, { timeout: 20_000 }).toBe(true);
    const [its, talk] = [(await bar.boundingBox())!, (await page.locator('.talk').first().boundingBox())!];
    expect(its.x >= talk.x && its.x + its.width <= talk.x + talk.width && its.y + its.height <= talk.y + talk.height, layout).toBe(true);
    await page.context().close();
  }
});

test('who quotes marked words writes on behind them at once', { timeout: 60_000 }, async () => {
  const box = (page: Page) => page.locator('.talk .composer textarea');
  const mark = (page: Page) => page.locator('.transcript .prose p').last().evaluate((words) => {
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.selectAllChildren(words);
  });
  // The talk may still be on its way to its end, and whatever scrolls hides the button.
  const quote = async (page: Page, name: string, by = 'press') => {
    const button = page.getByRole('button', { name });
    await expect.poll(async () => {
      await mark(page);
      const found = by === 'tap' ? button.tap({ timeout: 1000 }) : by === 'key' ? button.waitFor({ timeout: 1000 }) : button.click({ timeout: 1000 });
      return found.then(() => true, () => false);
    }, { timeout: 20_000 }).toBe(true);
    if (by === 'key') await page.keyboard.press('q');
  };
  const atEnd = (page: Page) => box(page).evaluate((field) => field.scrollHeight - field.clientHeight - field.scrollTop);
  const before = Array.from({ length: 40 }, (_, at) => `Line ${at}`).join('\n');
  for (const [browser, options] of [[chrome, desk], [safari, desk], [safari, phone]] as const) {
    for (const by of options === phone ? ['tap'] : ['press', 'key']) {
      const page = await open(browser, '/chat/e2e', options);
      await box(page).fill(before);
      await box(page).evaluate((field: HTMLTextAreaElement) => { field.setSelectionRange(0, 0); field.scrollTop = 0; field.blur(); });
      await quote(page, 'Quote in the message', by);
      await page.keyboard.type('And why?');
      expect(await box(page).inputValue(), by).toMatch(/^Line 0\n[^]*Line 39\n\n> [^]+\n\nAnd why\?$/);
      expect(await atEnd(page), by).toBeLessThan(2);
      await page.context().close();
    }
  }
  for (const browser of [chrome, safari]) {
    const page = await open(browser, '/chat/e2e', desk);
    await page.locator('.transcript .prose p').last().waitFor();
    // Something lies in the box of the new chat already.
    await quote(page, 'Quote in a new chat');
    await expect.poll(() => place(page)).toMatch(/^\/new/);
    await box(page).fill(before);
    await page.goBack();
    await quote(page, 'Quote in a new chat');
    await expect.poll(() => place(page)).toMatch(/^\/new/);
    await page.keyboard.type('And why?');
    expect(await box(page).inputValue()).toMatch(/Line 39\n\n> [^]+\n\nAnd why\?$/);
    expect(await atEnd(page)).toBeLessThan(2);
    await page.goBack();
    await quote(page, 'Ask beside');
    await page.keyboard.type('And why?');
    expect(await page.evaluate(() => (document.activeElement as HTMLTextAreaElement).value)).toBe('And why?');
    await page.context().close();
  }
});

test('a reply is written at once, and once sent it stands in the column with what it answers over it', { timeout: 60_000 }, async () => {
  for (const [browser, options, layout] of [[chrome, desk, 'inline'], [chrome, desk, 'beside'], [safari, phone, 'beside']] as const) {
    const page = await open(browser, '/chat/smooth', options, layout);
    const button = page.locator('.tools').last().getByRole('button', { name: 'Reply' });
    await (options === phone ? button.tap() : button.click());
    await page.keyboard.type('And why?');
    expect(await page.locator('.composer textarea').inputValue(), layout).toBe('And why?');
    await page.locator('.composer .as-reply').waitFor();
    await page.locator('.composer .send').click();
    const [its, box] = await Promise.all([page.locator('.transcript .head-words h2').last(), page.locator('.talk-foot > .composer')].map((one) => one.boundingBox()));
    // On a phone what was asked is a band across the sheet.
    expect(its!.x + its!.width, layout).toBeLessThanOrEqual(options === phone ? 390 : box!.x + box!.width + 1);
    expect(await page.locator('.transcript .head-words h2').last().innerText(), layout).toMatch(/^There are two main causes[^\n]*…\s+And why\?$/);
    await page.context().close();
  }
});
