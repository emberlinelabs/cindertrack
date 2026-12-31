// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, devices, webkit, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';

import type { ChatLine, ClientFrame } from '../../../protocol/wire.ts';

declare global {
  interface Window { did: ClientFrame[]; becomes(part: Partial<ChatLine>): void }
}

let vite: ViteDevServer;
let chrome: Browser;
let safari: Browser;
beforeAll(async () => {
  const root = path.join(import.meta.dirname, '../..');
  vite = await createServer({
    root, configFile: path.join(root, '../vite.config.ts'), cacheDir: path.join(root, '../node_modules/.vite-box'), logLevel: 'error', server: { port: 0, hmr: false },
    // Found one by one they would load the page anew in the middle of a test.
    optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'lucide-react', 'react-markdown', 'remark-gfm', 'zod'] },
  });
  await vite.listen();
  [chrome, safari] = await Promise.all([chromium.launch({ channel: 'chrome' }), webkit.launch()]);
}, 60_000);
afterAll(async () => {
  await Promise.all([chrome?.close(), safari?.close(), vite?.close()]);
});

const at = (scene: string, more = '') => `http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/chat/tests/box-page.html?scene=${scene}${more}`;
async function open(browser: Browser, scene: string, options: Parameters<Browser['newPage']>[0], more = ''): Promise<Page> {
  const page = await browser.newPage(options);
  await page.goto(at(scene, more));
  await page.waitForSelector('.composer, .ask-card');
  // The agents are known.
  await page.waitForFunction(() => /Opus|Claude|linear|OpenCode|GLM/.test(document.querySelector('.pick, .ask-card h2')?.textContent ?? ''));
  return page;
}
const sent = (page: Page) => page.evaluate(() => window.did.flatMap((frame) => (frame.type === 'do' && 'message' in frame.action ? [frame.action.message.text] : [])));
const iphone = { ...devices['iPhone 13']!, viewport: { width: 375, height: 667 } };
const desk = { viewport: { width: 1440, height: 900 } };

test('an Enter that ends a word of Telex sends nothing, the next one does', { timeout: 60_000 }, async () => {
  const page = await open(chrome, 'rest', desk);
  await page.click('textarea');
  const keys = await page.context().newCDPSession(page);
  for (const text of ['t', 'ti', 'tiê', 'tiên', 'tiếng']) await keys.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  expect(await page.inputValue('textarea')).toBe('tiếng');
  await keys.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
  await keys.send('Input.insertText', { text: 'tiếng' });
  await keys.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  expect(await sent(page)).toEqual([]);
  await page.keyboard.type(' Việt');
  expect(await page.inputValue('textarea')).toBe('tiếng Việt');
  // Long after the word was ended, as a hand is.
  await page.waitForFunction((from) => performance.now() - from > 100, await page.evaluate(() => performance.now()));
  await page.keyboard.press('Enter');
  expect(await sent(page)).toEqual(['tiếng Việt']);
  expect(await page.inputValue('textarea')).toBe('');
  await page.close();
});

test('with the keys of vim: letters order in the box and write nothing, and the browser takes back what they did', { timeout: 60_000 }, async () => {
  for (const browser of [chrome, safari]) {
    const page = await open(browser, 'vim', desk);
    // They come late.
    await page.evaluate(`import(${JSON.stringify('/chat/vim.ts')}).then(() => null)`);
    const text = () => page.inputValue('textarea');
    await page.click('textarea');
    await page.keyboard.type('naïve café bar');
    await page.keyboard.press('Escape');
    await page.locator('.mode').waitFor();
    await page.keyboard.type('zbdw');
    expect(await text()).toBe('naïve café ');
    await page.keyboard.type('u');
    expect(await text()).toBe('naïve café bar');
    await page.keyboard.type('0cwzoë');
    expect(await text()).toBe('zoë café bar');
    expect(await page.locator('.mode').count()).toBe(0);
    await page.keyboard.press('Escape');
    await page.keyboard.type('yyp');
    expect(await text()).toBe('zoë café bar\nzoë café bar');
    await page.keyboard.press('Enter');
    expect(await sent(page)).toEqual(['zoë café bar\nzoë café bar']);
    await page.keyboard.type('i');
    expect(await text(), 'the next message is written at once').toBe('i');
    await page.close();
  }
  // An input method hands its letters over past the keys.
  const page = await open(chrome, 'vim', desk);
  await page.click('textarea');
  await page.keyboard.type('ba');
  await page.keyboard.press('Escape');
  const keys = await page.context().newCDPSession(page);
  await keys.send('Input.imeSetComposition', { text: 'd', selectionStart: 1, selectionEnd: 1 });
  await keys.send('Input.insertText', { text: 'd' });
  expect(await page.inputValue('textarea')).toBe('ba');
  await page.close();
});

test('what the agent suggests stands in the empty box, and one key or one tap takes it', { timeout: 60_000 }, async () => {
  const words = 'Write tests for this part, then commit';
  const page = await open(chrome, 'suggested', desk);
  expect(await page.getAttribute('textarea', 'placeholder')).toBe(words);
  await page.click('textarea');
  await page.keyboard.press('Tab');
  expect(await page.inputValue('textarea')).toBe(words);
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.tagName), 'and the next one leads on').not.toBe('TEXTAREA');
  await page.close();
  const phone = await open(safari, 'suggested', iphone);
  const take = phone.getByRole('button', { name: 'Use the suggestion' });
  expect(await take.textContent(), 'a mark, for the words need the room').toBe('');
  // The room of a finger lies around it.
  const lands = await take.evaluate((one) => {
    const { left, right, top, bottom } = one.getBoundingClientRect();
    const middle = (left + right) / 2;
    return [top - 10, bottom + 10].map((y) => document.elementFromPoint(middle, y) === one);
  });
  expect(lands).toEqual([true, true]);
  await take.tap();
  expect(await phone.inputValue('textarea')).toBe(words);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await phone.close();
});

test('on a phone the words have the whole width of the box, and what is left of the memory stands in the row of the buttons', { timeout: 60_000 }, async () => {
  for (const layout of ['inline', 'beside']) {
    for (const width of [320, 375, 390, 440]) {
      const page = await open(safari, 'rest', { ...iphone, viewport: { width, height: 900 } }, `&layout=${layout}`);
      const seen = await page.evaluate(() => {
        const at = (name: string) => document.querySelector(name)!.getBoundingClientRect();
        const middle = ({ top, bottom }: DOMRect) => (top + bottom) / 2;
        const [box, field, send, ring] = ['.composer', 'textarea', '.send', '.context-word'].map(at) as [DOMRect, DOMRect, DOMRect, DOMRect];
        const isThere = ring.width > 0;
        return { beside: Math.round(box.width - field.width), isThere, isInRow: !isThere || (Math.abs(middle(ring) - middle(send)) < 1 && ring.height >= 44 && ring.width >= 44 && ring.right <= send.left) };
      });
      // Its two paddings and its rim.
      expect(seen, `${layout} ${width}`).toMatchObject({ beside: 26, isInRow: true });
      if (width >= 390) expect(seen.isThere, `${layout} ${width}`).toBe(true);
      await page.close();
    }
  }
});

test('the box grows with its words to half the height, then they scroll and Send stays; what is taken from a list can be undone', { timeout: 60_000 }, async () => {
  const page = await open(chrome, 'rest', desk);
  const height = () => page.locator('.composer textarea').evaluate((field) => field.getBoundingClientRect().height);
  const one = await height();
  await page.fill('textarea', 'a\nb\nc');
  expect(await height()).toBeGreaterThan(one + 30);
  await page.fill('textarea', 'line\n'.repeat(200));
  expect(await height()).toBeLessThanOrEqual(450);
  await expect.poll(() => page.locator('.send').isVisible()).toBe(true);
  expect(await page.locator('.composer').evaluate((box) => box.getBoundingClientRect().top)).toBeGreaterThan(0);

  await page.fill('textarea', '');
  await page.click('textarea');
  await page.keyboard.type('see @ri');
  await page.waitForSelector('[role=option]');
  await page.keyboard.press('Enter');
  expect(await page.inputValue('textarea')).toBe('see @src/home/ring.tsx ');
  await page.keyboard.press('ControlOrMeta+z');
  expect(await page.inputValue('textarea')).toBe('see @ri');
  await page.close();
});

test('on a phone: Enter is a line and the button sends, all one presses is 44 px, nothing sticks out', { timeout: 60_000 }, async () => {
  const page = await open(safari, 'rest', iphone);
  await page.tap('textarea');
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  expect(await sent(page)).toEqual([]);
  await page.tap('.send');
  expect(await sent(page)).toEqual(['one\ntwo']);
  await page.close();
  for (const layout of ['inline', 'beside']) {
    for (const scene of ['queue', 'run', 'several', 'form', 'pictures', 'both', 'signedOut']) {
      for (const width of [375, 320]) {
        const small = await open(safari, scene, { ...iphone, viewport: { width, height: 667 } }, `&layout=${layout}`);
        const wrong = await small.evaluate(() => {
          const said: string[] = [];
          if (document.documentElement.scrollWidth > innerWidth) said.push(`${document.documentElement.scrollWidth} px wide`);
          for (const one of document.querySelectorAll<HTMLElement>('button, select, input:not([type=checkbox], [type=file]), .options button')) {
            const w = one.offsetWidth;
            // A small mark has its room from what lies unseen around it.
            const h = Math.max(one.offsetHeight, Number.parseFloat(getComputedStyle(one, '::after').height) || 0);
            const { right } = one.getBoundingClientRect();
            const name = one.ariaLabel || one.textContent;
            if (w === 0) continue;
            if (h < (one.classList.contains('send') ? 40 : 44)) said.push(`${name} is ${h} px high`);
            if (right > innerWidth + 1) said.push(`${name} ends at ${right}`);
          }
          return said;
        });
        expect(wrong, `${layout} ${scene} ${width}`).toEqual([]);
        await small.close();
      }
    }
  }
});

test('on a phone nothing in the box lies over another thing, and the permission is seen and pressed as itself, with the longest names', { timeout: 120_000 }, async () => {
  for (const layout of ['inline', 'beside']) {
    for (const scene of ['crowded', 'crowdedWorking', 'crowdedClimbs']) {
      for (const width of [320, 375, 390, 414]) {
        const page = await open(safari, scene, { ...iphone, viewport: { width, height: 667 } }, `&layout=${layout}`);
        const wrong = await page.evaluate(() => {
          const said: string[] = [];
          const box = document.querySelector('.composer')!.getBoundingClientRect();
          const all = [...document.querySelectorAll<HTMLElement>('.composer button')].filter((one) => one.checkVisibility() && one.getBoundingClientRect().width > 0);
          const nameOf = (one: Element) => one.getAttribute('aria-label') ?? one.textContent;
          for (const one of all) {
            const its = one.getBoundingClientRect();
            if (one.matches('.context-word') ? its.width < 24 : its.width < 43.5) said.push(`${nameOf(one)} is ${its.width} px wide`);
            if (its.left < box.left - 0.5 || its.right > box.right + 0.5) said.push(`${nameOf(one)} leaves the box`);
            for (const x of [its.left + 3, (its.left + its.right) / 2, its.right - 3]) {
              const hit = document.elementFromPoint(x, (its.top + its.bottom) / 2);
              if (!one.contains(hit)) said.push(`${nameOf(one)} lies under ${hit?.closest('button') ? nameOf(hit.closest('button')!) : hit?.className}`);
            }
          }
          const [model, effort] = ['span', 'small'].map((part) => document.querySelector<HTMLElement>(`.model-pick > ${part}`));
          if (model!.getBoundingClientRect().width > 60 && effort!.scrollWidth > effort!.clientWidth) said.push('the effort gives way before the model');
          const permission = document.querySelector<HTMLElement>('.pick[data-hotkey]')!;
          const [button, sign] = [permission.getBoundingClientRect(), permission.querySelector('.lucide')!.getBoundingClientRect()];
          if (button.width < 44 || button.height < 44) said.push(`the permission is ${button.width} × ${button.height}`);
          if (sign.width < 14 || sign.left < button.left || sign.right > button.right) said.push('the sign of the permission is cut');
          return said;
        });
        expect(wrong, `${layout} ${scene} ${width}`).toEqual([]);
        await page.tap('.pick[data-hotkey]');
        await page.getByRole('menuitemradio', { name: /^Never ask/ }).waitFor();
        await page.close();
      }
    }
    // On a desk it is said in words, and they are whole.
    const page = await open(chrome, 'crowded', desk, `&layout=${layout}`);
    const words = page.locator('.pick[data-hotkey] > span');
    expect(await words.textContent()).toBe('Never ask');
    expect(await words.evaluate((one) => [one.clientWidth > 0, one.scrollWidth - one.clientWidth])).toEqual([true, 0]);
    await page.close();
  }
});

test('the permissions are whole in every language, on a phone and on a desk, and choosing the fence is no danger', { timeout: 180_000 }, async () => {
  for (const [browser, options] of [[safari, iphone], [chrome, desk]] as const) {
    for (const language of ['en', 'de', 'fr', 'ru', 'id', 'he', 'ja']) {
      const page = await open(browser, 'crowded', options, `&language=${language}`);
      await page.locator('.pick[data-hotkey]').click();
      const word = JSON.parse(readFileSync(path.join(import.meta.dirname, `../../words/${language}.json`), 'utf8')).box;
      await page.getByRole('menuitem', { name: word.morePermissions }).click();
      const line = page.getByRole('menuitemradio', { name: word.permissions.fenced });
      await line.waitFor();
      expect(await line.textContent(), language).toContain(word.permissionHints.fenced);
      const cut = await line.evaluate((one) => [one, ...one.querySelectorAll('*')].filter((its) => its.scrollWidth > its.clientWidth + 1 && getComputedStyle(its).display !== 'inline').length);
      const box = (await line.boundingBox())!;
      expect([cut, box.x >= 0, box.x + box.width <= page.viewportSize()!.width], language).toEqual([0, true, true]);
      await line.click();
      await page.waitForFunction(() => !document.querySelector('.pick[data-danger]'));
      await page.close();
    }
  }
});

const changes = (page: Page) => page.evaluate(() => window.did.flatMap((frame) => (frame.type === 'do' && frame.action.type === 'change' ? [frame.action.options.effort] : [])));

test('from the button to the slider by the keyboard alone, and back into the words; from right to left the arrows turn round', { timeout: 60_000 }, async () => {
  for (const [browser, language] of [[chrome, 'en'], [chrome, 'he'], [safari, 'en']] as const) {
    const page = await open(browser, 'rest', desk, `&language=${language}${language === 'he' ? '&dir=rtl' : ''}`);
    await page.locator('.model-pick').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.matches('.model-sheet input[type=search]'));
    await page.keyboard.press('ArrowDown');
    expect(await page.evaluate(() => document.activeElement!.getAttribute('aria-checked')), 'first the one that is chosen').toBe('true');
    await page.locator('.effort-slider input').focus();
    await page.keyboard.press('Home');
    await page.keyboard.press(language === 'he' ? 'ArrowLeft' : 'ArrowRight');
    await page.keyboard.press('End');
    await expect.poll(() => changes(page), { message: language }).toEqual(['low', 'medium', 'max']);
    expect(await page.locator('.model-sheet').isVisible()).toBe(true);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.matches('.model-pick'));
    await page.close();
  }
});

test('Escape closes the choice of styles, and the sheet it stands in only the next time', { timeout: 60_000 }, async () => {
  for (const browser of [chrome, safari]) {
    const page = await open(browser, 'rest', desk);
    await page.locator('.model-pick').click();
    await page.locator('.style-chip').click();
    await page.getByRole('menuitemradio', { name: 'Learning' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('menuitemradio', { name: 'Learning' }).waitFor({ state: 'detached' });
    expect(await page.locator('.model-sheet').isVisible()).toBe(true);
    await page.keyboard.press('Escape');
    await page.locator('.model-sheet').waitFor({ state: 'detached' });
    await page.close();
  }
});

test('on the way of the hand the knob chooses nothing, and it stands on the stop it says', { timeout: 60_000 }, async () => {
  for (const dir of ['ltr', 'rtl']) {
    const page = await open(chrome, 'rest', desk, `&dir=${dir}`);
    await page.locator('.model-pick').click();
    await page.locator('.over').evaluate((sheet) => Promise.all(sheet.getAnimations().map(({ finished }) => finished)));
    const rail = (await page.locator('.effort-slider .rail').boundingBox())!;
    const at = (share: number) => rail.x + 9 + (dir === 'rtl' ? 1 - share : share) * (rail.width - 18);
    const middle = rail.y + rail.height / 2;
    await page.mouse.move(at(0.5), middle);
    await page.mouse.down();
    for (const share of [0.3, 0.1, 0, 0.6, 0.75]) await page.mouse.move(at(share), middle);
    expect(await changes(page)).toEqual([]);
    const ends = await page.locator('.effort-slider .stops > i').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().x + 2));
    ends.forEach((x, index) => expect(Math.abs(x - at(index / 4)), `${dir} ${index}`).toBeLessThan(1));
    await page.mouse.up();
    await expect.poll(() => changes(page)).toEqual(['xhigh']);
    await page.close();
  }
});

/** The sheet of models, once it stands still and its slider knows whether the names have room. */
async function openSheet(browser: Browser, scene: string, options: Parameters<Browser['newPage']>[0], more: string): Promise<Page> {
  const page = await open(browser, scene, options, more);
  await page.locator('.model-pick').click();
  await page.locator('.effort-slider').waitFor();
  await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  await page.locator('.over').evaluate((sheet) => Promise.all(sheet.getAnimations().map(({ finished }) => finished)));
  return page;
}
const names = (page: Page) => page.locator('.effort-slider .stops span').evaluateAll((all) => all.filter((one) => one.checkVisibility({ visibilityProperty: true })).map((one) => one.textContent));

test('where a style names the steps of the effort, a press on a name takes that step, and so do the keys and a drag', { timeout: 60_000 }, async () => {
  const steps = ['low', 'medium', 'high', 'xhigh', 'max'];
  await Promise.all(([[chrome, 'affect', ''], [chrome, 'assistant', '&dir=rtl'], [chrome, 'kokonut', ''], [safari, 'kokonut', '&dir=rtl']] as const).map(async ([browser, shape, more]) => {
    const page = await openSheet(browser, 'rest', desk, `&shape=${shape}${more}`);
    const took = (effort: string) => expect.poll(async () => (await changes(page)).at(-1), { message: `${shape}${more}` }).toBe(effort);
    expect(await names(page), shape).toEqual(['Low', 'Medium', 'High', 'Extra high', 'Max']);
    expect(await page.locator('.effort-slider .at-level').isVisible(), 'said once').toBe(false);
    const field = page.locator('.effort-slider input');
    const word = page.locator('.effort-slider .stops span');
    for (const at of [0, 3, 1, 4]) {
      // Near its edge, where a knob that stops elsewhere than its name would take the next one. The lines under the slider may come and go: so in the slider's own measure.
      const x = (await word.nth(at).boundingBox())!.x + 2 - (await field.boundingBox())!.x;
      await field.click({ position: { x, y: 8 } });
      await took(steps[at]!);
    }
    // Safari gives the focus to no slider that is pressed.
    await field.focus();
    await page.keyboard.press('Home');
    await took('low');
    const [from, to] = [(await word.nth(0).boundingBox())!, (await word.nth(2).boundingBox())!];
    await page.mouse.move(from.x + 4, from.y + 4);
    await page.mouse.down();
    await page.mouse.move(to.x + 4, to.y + 4, { steps: 5 });
    expect((await changes(page)).at(-1), 'nothing on the way').toBe('low');
    await page.mouse.up();
    await took('high');
    await page.close();
  }));
});

test('the names of the steps give way to dots where they have no room, and where the effort is none of the steps', { timeout: 60_000 }, async () => {
  const narrow = { ...iphone, viewport: { width: 320, height: 667 } };
  await Promise.all(([[chrome, 'rest', desk, '&shape=shadcn'], [chrome, 'rest', desk, ''], [safari, 'rest', narrow, '&shape=kokonut&language=fr'], [chrome, 'strayEffort', desk, '&shape=kokonut']] as const).map(async ([browser, scene, options, more]) => {
    const page = await openSheet(browser, scene, options, more);
    expect(await names(page), scene + more).toEqual([]);
    expect(await page.locator('.effort-slider .at-level').isVisible(), scene + more).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), scene + more).toBe(options.viewport.width);
    await page.close();
  }));
});

test('a sheet that opens has its knob at the step at once, and measures its names without a loop', { timeout: 60_000 }, async () => {
  const page = await open(chrome, 'rest', desk, '&shape=kokonut');
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    addEventListener('error', ({ message }) => seen.push(message));
    document.addEventListener('transitionrun', ({ target, propertyName }) => { if ((target as Element).matches('.rail')) seen.push(propertyName); });
  });
  await page.locator('.model-pick').click();
  await expect.poll(() => names(page)).toHaveLength(5);
  await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
  await page.close();
});

test('what waits has its number apart from its button, and all of it stands on the line of the words', { timeout: 60_000 }, async () => {
  await Promise.all(([['queueFile', 'affect', iphone], ['queueFile', 'cinder', iphone], ['queueFile', 'aion', iphone], ['queueFile', 'cult', desk], ['queueLater', 'affect', iphone], ['queueLater', 'cult', desk]] as const).map(async ([scene, shape, options]) => {
    const which = `${scene} ${shape} ${options.viewport.width}`;
    const page = await open(options === iphone ? safari : chrome, scene, options, `&shape=${shape}`);
    const seen = await page.locator('.queue li').evaluate((line) => {
      const box = (node: Node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
      const middle = ({ top, bottom }: DOMRect) => (top + bottom) / 2;
      const count = line.querySelector(':scope > small');
      return {
        words: middle(box(line.querySelector('.text')!)),
        others: [...line.querySelectorAll('.button')].map((button) => middle((button.querySelector('svg') ?? button).getBoundingClientRect())),
        count: count && { middle: middle(box(count)), room: box(line.querySelector('.button')!).left - box(count).right },
      };
    });
    for (const its of seen.others) expect(Math.abs(its - seen.words), which).toBeLessThan(1.5);
    if (scene === 'queueFile') expect(seen.count!.room, which).toBeGreaterThanOrEqual(8);
    // The number is smaller: it stands on the same line, not on the same middle.
    if (seen.count) expect(Math.abs(seen.count.middle - seen.words), which).toBeLessThan(2.5);
    await page.close();
  }));
});

/** A hand that Playwright has not: a finger, step by step. Its events are those of a real one, but the browser does not scroll by them. */
const finger = (page: Page, from: { x: number; y: number }) => page.evaluateHandle(({ x, y }) => {
  const target = document.elementFromPoint(x, y)!;
  const say = (type: string, clientY: number) => void target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY }));
  say('pointerdown', y);
  return { move: (to: number) => say('pointermove', to), up: (at: number) => say('pointerup', at) };
}, from);

test('a waiting message is dragged to another place and the others make room, never before what the agent has', { timeout: 60_000 }, async () => {
  const words = (page: Page) => page.locator('.queue li .text').evaluateAll((all) => all.map((one) => ({ text: one.textContent, top: one.getBoundingClientRect().top })).sort((a, b) => a.top - b.top).map(({ text }) => text).join(' '));
  const moves = (page: Page) => page.evaluate(() => window.did.flatMap((frame) => (frame.type === 'do' && frame.action.type === 'queue-move' ? [[frame.action.messageId, frame.action.to]] : [])));
  const spot = async (page: Page, text: string) => { const { x, y, height } = (await page.locator('.queue li').filter({ hasText: text }).first().boundingBox())!; return { x: x + 40, y: y + height / 2 }; };

  const page = await open(chrome, 'queueFour', desk);
  const [given, one, three] = [await spot(page, 'given'), await spot(page, 'one'), await spot(page, 'three')];
  await page.mouse.move(three.x, three.y);
  await page.mouse.down();
  await page.mouse.move(three.x, one.y - 6, { steps: 8 });
  await expect.poll(() => words(page)).toBe('given three one two');
  expect(await moves(page)).toEqual([]);
  await page.mouse.move(three.x, given.y - 60, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => moves(page)).toEqual([['m-three', 1]]);
  await page.locator('[data-lifted]').waitFor({ state: 'detached' });
  expect(await words(page)).toBe('given three one two');
  // The end of a drag opens nothing, and Escape leaves all as it was.
  expect(await page.locator('.queue li[data-whole]').count()).toBe(0);
  await page.mouse.move(one.x, one.y);
  await page.mouse.down();
  await page.mouse.move(one.x, three.y, { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.locator('[data-lifted]').waitFor({ state: 'detached' });
  expect(await words(page)).toBe('given three one two');
  expect(await moves(page)).toHaveLength(1);
  // What the agent has already is not lifted.
  await page.mouse.move(given.x, given.y);
  await page.mouse.down();
  await page.mouse.move(given.x, three.y, { steps: 5 });
  expect(await page.locator('[data-lifted]').count()).toBe(0);
  await page.mouse.up();
  await page.close();

  const phone = await open(safari, 'queueFour', iphone);
  const [first, second] = [await spot(phone, 'one'), await spot(phone, 'two')];
  // One that goes on at once scrolls.
  const quick = await finger(phone, first);
  await quick.evaluate((hand, y) => { hand.move(y); hand.up(y); }, second.y + 20);
  expect(await moves(phone)).toEqual([]);
  const slow = await finger(phone, first);
  await phone.locator('[data-lifted]').waitFor();
  await slow.evaluate((hand, y) => { hand.move(y); hand.up(y); }, second.y + 20);
  await expect.poll(() => moves(phone)).toEqual([['m-one', 2]]);
  await phone.close();
});

test('a drag before the core has said the one before sends the right place, and a message that goes to the agent meanwhile breaks nothing', { timeout: 60_000 }, async () => {
  const page = await open(chrome, 'queueFour', desk, '&slow');
  const words = () => page.locator('.queue li .text').allInnerTexts();
  const drag = async (text: string, over: string) => {
    const [from, to] = await Promise.all([text, over].map(async (one) => (await page.locator('.queue li').filter({ hasText: one }).first().boundingBox())!));
    await page.mouse.move(from!.x + 40, from!.y + from!.height / 2);
    await page.mouse.down();
    await page.mouse.move(to!.x + 40, to!.y + 4, { steps: 6 });
    await page.mouse.up();
  };
  await drag('three', 'one');
  await page.locator('[data-lifted]').waitFor({ state: 'detached' });
  await drag('two', 'three');
  expect(await words()).toEqual(['given', 'two', 'three', 'one']);
  await page.waitForFunction(() => window.did.filter((frame) => 'late' in frame).length === 2);
  await expect.poll(words).toEqual(['given', 'two', 'three', 'one']);
  // Moved by hand, moved back by the core, and the turn is over: the first one is on its way now.
  await drag('one', 'two');
  const queue = ['one', 'two', 'three'].map((text) => ({ id: `m-${text}`, text, files: [] }));
  await page.evaluate((all) => window.becomes({ queue: all, given: [], state: 'resting' }), queue);
  await expect.poll(words).toEqual(['two', 'three']);
  await page.close();
});

test('after Escape the hand may rest as long as it likes: to let go is no press on the words', { timeout: 60_000 }, async () => {
  const page = await open(chrome, 'queueFour', desk);
  const { x, y, height } = (await page.locator('.queue li .text').nth(1).boundingBox())!;
  await page.mouse.move(x + 4, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 4, y + height / 2 + 12, { steps: 4 });
  await page.keyboard.press('Escape');
  await page.mouse.move(x + 4, y + height / 2);
  await page.waitForFunction((from) => performance.now() - from > 200, await page.evaluate(() => performance.now()));
  await page.mouse.up();
  await page.locator('[data-lifted]').waitFor({ state: 'detached' });
  expect(await page.locator('.queue li[data-whole]').count()).toBe(0);
  await page.close();
});

test('a line that was let go of outside of the window does not hang on the mouse when that comes back', { timeout: 60_000 }, async () => {
  const page = await open(chrome, 'queueFour', desk);
  const { x, y, height } = (await page.locator('.queue li').nth(1).boundingBox())!;
  await page.mouse.move(x + 40, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + height, { steps: 4 });
  await page.locator('[data-lifted]').waitFor();
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 0 })));
  await page.locator('[data-lifted]').waitFor({ state: 'detached' });
  await page.mouse.up();
  expect(await page.evaluate(() => window.did.some((frame) => frame.type === 'do' && frame.action.type === 'queue-move'))).toBe(false);
  await page.close();
});

test('on a phone the sheet of models keeps to the screen, all in it is 44 px, and over the keyboard what is found is seen', { timeout: 60_000 }, async () => {
  for (const scene of ['many', 'new']) {
    const page = await open(safari, scene, iphone);
    await page.tap('.model-pick');
    await page.locator('.model-sheet').waitFor();
    const small = await page.locator('.model-sheet :is([role=tab], .column > a, [role^=menuitem], .find, .effort-slider input, .effort-slider button)').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 43.5).map((one) => one.outerHTML.slice(0, 90)));
    expect(small, scene).toEqual([]);
    const handles = await page.locator('.model-sheet').evaluate((sheet) => [sheet.closest('.over')!, sheet].map((one) => getComputedStyle(one, '::before')).filter((bar) => bar.content !== 'none').map((bar) => bar.marginBlockStart));
    expect(handles, 'one handle, clear of the edge').toEqual(['8px']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    expect(await page.evaluate(() => document.activeElement?.tagName), 'the keyboard comes only when it is wanted').not.toBe('INPUT');
    // As `frame/keyboard.ts` says it.
    await page.evaluate(() => { document.documentElement.style.setProperty('--keyboard', '336px'); document.documentElement.toggleAttribute('data-keyboard', true); });
    await page.locator('.model-sheet input[type=search]').fill('sonnet');
    const row = page.getByRole('menuitemradio', { name: /^Sonnet/ });
    await expect.poll(async () => { const { y, height } = (await row.boundingBox())!; return y > 0 && y + height <= 667 - 336; }, { message: scene }).toBe(true);
    // The keyboard makes the talk shorter, which may count as reading further up.
    await page.locator('.composer').evaluate((box) => box.toggleAttribute('data-reading', true));
    expect(await row.isVisible(), 'the folded box keeps the sheet that is open').toBe(true);
    await page.close();
  }
});

test('over the keyboard of a phone the answers of a question stay in reach, with its pictures and without', { timeout: 60_000 }, async () => {
  for (const layout of ['inline', 'beside']) {
    const page = await open(safari, 'pictures', iphone, `&layout=${layout}`);
    await page.waitForSelector('dialog.pictures');
    // As `frame/keyboard.ts` says it.
    await page.evaluate(() => { document.documentElement.style.setProperty('--keyboard', '260px'); document.documentElement.toggleAttribute('data-keyboard', true); });
    const lowest = (within: string) => page.locator(`${within} .answers :is(button, input)`).evaluateAll((all) => Math.max(...all.filter((one) => one.checkVisibility()).map((one) => one.getBoundingClientRect().bottom)));
    expect(await lowest('dialog'), layout).toBeLessThanOrEqual(667 - 260);
    expect(await page.locator('dialog .stage').evaluate((one) => one.getBoundingClientRect().top), layout).toBeGreaterThanOrEqual(0);
    await page.close();
  }
});

test('on a phone a long request of a tool is allowed with one press, and what lasts stands in sight with its button', { timeout: 60_000 }, async () => {
  const given = (page: Page) => page.evaluate(() => window.did.flatMap((frame) => (frame.type === 'do' && frame.action.type === 'answer' && frame.action.answer.kind === 'choice' ? [frame.action.answer.choiceId] : [])));
  for (const lasts of [false, true]) {
    const page = await open(safari, 'tool', iphone);
    await page.evaluate(() => {
      const talk = document.querySelector('main')!;
      Object.assign(talk, { className: 'talk', style: 'display: flex; flex-direction: column; height: 667px' });
      Object.assign(talk.firstElementChild!, { className: 'talk-foot', style: 'display: flex; flex-direction: column' });
    });
    // A press before that is the end of another one.
    await page.waitForFunction((from) => performance.now() - from > 400, await page.evaluate(() => performance.now()));
    if (lasts) {
      await page.locator('.answers [aria-pressed]').tap();
      const place = (await page.locator('.lasting .button').boundingBox())!;
      expect(place.y >= 0 && place.y + place.height <= 667, JSON.stringify(place)).toBe(true);
      await page.locator('.lasting .button').tap();
    } else await page.locator('.answers .button[data-kind="main"]').tap();
    await expect.poll(() => given(page)).toEqual([lasts ? 'kept:a' : 'once']);
    await page.close();
  }
});

/** It stands at the foot of the talk, as in `frame/shell.tsx`. */
const atTheFoot = (page: Page, height: number) => page.evaluate((high) => {
  const talk = document.querySelector('main')!;
  Object.assign(talk, { className: 'talk', style: `display: flex; flex-direction: column; height: ${high}px` });
  Object.assign(talk.firstElementChild!, { className: 'talk-foot', style: 'display: flex; flex-direction: column' });
}, height);
test('a request that is higher than the screen rolls, and its answers stay in reach', { timeout: 60_000 }, async () => {
  for (const layout of ['inline', 'beside']) {
    const page = await open(safari, 'run', { ...iphone, viewport: { width: 375, height: 260 } }, `&layout=${layout}`);
    await atTheFoot(page, 260);
    const [bottom, rolls] = await page.locator('.ask-card').evaluate((card) => [Math.max(...[...card.querySelectorAll('.answers .button')].map((one) => one.getBoundingClientRect().bottom)), card.scrollHeight > card.clientHeight]);
    expect([bottom! <= 260, rolls], layout).toEqual([true, true]);
    await page.close();
  }
});

test('pictures stand side by side where each has 600 px, move together, and Escape goes back to the question', { timeout: 60_000 }, async () => {
  const page = await open(chrome, 'pictures', desk);
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('dialog img')].filter((one) => one.checkVisibility() && one.naturalWidth > 0).length === 2);
  const box = (await page.locator('dialog .frame').first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 4, box.y + box.height / 4);
  await page.mouse.wheel(0, -400);
  const looks = () => page.locator('dialog img').evaluateAll((all) => all.map((one) => (one as HTMLElement).style.transform));
  await expect.poll(async () => /scale\([^1]/.test((await looks())[0]!)).toBe(true);
  const before = await looks();
  expect(before[0]).toBe(before[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 4 - 60, box.y + box.height / 4 - 40, { steps: 3 });
  await page.mouse.up();
  const after = await looks();
  expect(after[0]).not.toBe(before[0]);
  expect(after[0]).toBe(after[1]);
  // The answers are on the screen all the time.
  expect((await page.locator('dialog').getByRole('radio', { name: 'Newspaper' }).boundingBox())!.y).toBeLessThan(900);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.locator('dialog').count()).toBe(0);
  expect(await page.locator('.ask-card').isVisible()).toBe(true);
  await page.close();

  const narrow = await open(chrome, 'pictures', { viewport: { width: 1000, height: 800 } });
  await narrow.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('dialog figure')].filter((one) => one.checkVisibility()).length === 1);
  await narrow.keyboard.press('ArrowRight');
  await expect.poll(() => narrow.locator('dialog figcaption:visible').textContent()).toBe('B. Newspaper');
  await narrow.close();
});

test('the answers to a request stand in the same order in both layouts, on a phone and at a desk', { timeout: 60_000 }, async () => {
  const order = async (options: Parameters<Browser['newPage']>[0], layout: string) => {
    const page = await open(chrome, 'two', options, `&layout=${layout}`);
    const all = await page.locator('.ask-card .answers .button').evaluateAll((buttons) => buttons.map((one) => ({ text: one.firstChild!.textContent, at: one.getBoundingClientRect() }))
      .sort((a, b) => a.at.top - b.at.top || a.at.left - b.at.left).map(({ text }) => text));
    await page.close();
    return all;
  };
  for (const options of [desk, iphone]) {
    const inline = await order(options, 'inline');
    expect(inline.length).toBeGreaterThan(1);
    expect(await order(options, 'beside')).toEqual(inline);
  }
});

test('the command one is asked about can be copied from the request, on a phone and at a desk', { timeout: 60_000 }, async () => {
  for (const options of [desk, iphone]) {
    const page = await open(chrome, 'run', options);
    const [copy, what, card] = await Promise.all(['.ask-card .what .copy button', '.ask-card .what pre', '.ask-card'].map((one) => page.locator(one).first().boundingBox()));
    expect(copy, 'it is seen').not.toBeNull();
    expect(copy!.y >= what!.y + what!.height || copy!.x >= what!.x + what!.width, 'and lies over no word of the command').toBe(true);
    expect(copy!.x + copy!.width).toBeLessThanOrEqual(card!.x + card!.width);
    await page.close();
  }
});

test('the arrow of a choice stands at the end of its line, whichever way the words run', { timeout: 60_000 }, async () => {
  for (const [dir, places] of [['ltr', 'calc(100% - 17px) 50%, calc(100% - 12px) 50%'], ['rtl', '12px 50%, 17px 50%']] as const) {
    const page = await open(chrome, 'form', desk, `&dir=${dir}`);
    const stands = await page.locator('.ask-card .form select').first().evaluate((one) => getComputedStyle(one).backgroundPosition);
    expect(stands.startsWith(places), `${dir}: ${stands}`).toBe(true);
    await page.close();
  }
});

test('the message box with the caret in it has an edge that is seen, all around in every layout', { timeout: 60_000 }, async () => {
  for (const layout of ['inline', 'beside']) for (const look of ['day', 'night']) {
    const page = await open(chrome, 'rest', desk, `&layout=${layout}&look=${look}`);
    await page.click('textarea');
    const [edge, above, sides] = await page.evaluate(() => {
      const probe = document.createElement('i');
      probe.style.color = 'var(--edge)';
      const box = document.querySelector('.composer')!;
      box.append(probe);
      const { borderBlockStartColor, borderInlineStartColor, borderInlineStartWidth } = getComputedStyle(box);
      return [getComputedStyle(probe).color, borderBlockStartColor, borderInlineStartWidth === '0px' ? null : borderInlineStartColor];
    });
    expect([above, sides], `${layout} ${look}`).toEqual([edge, edge]);
    await page.close();
  }
});

test('the letters at the edge of the field are whole while one writes, also where a style has large corners', { timeout: 60_000 }, async () => {
  await Promise.all(([[chrome, desk], [safari, iphone]] as const).map(async ([browser, options]) => {
    const page = await open(browser, 'rest', options, '&shape=shadcn');
    await page.locator('.composer textarea').fill('rrr\nÁdasd');
    // What a round corner cuts off cannot be hit either.
    expect(await page.locator('.composer textarea').evaluate((field) => {
      const { left, right, top, bottom } = field.getBoundingClientRect();
      return document.activeElement === field && [[left + 1, top + 1], [right - 1, top + 1], [left + 1, bottom - 1], [right - 1, bottom - 1]].every(([x, y]) => document.elementFromPoint(x!, y!) === field);
    })).toBe(true);
    await page.close();
  }));
});

test('what lies behind the words of the field has lines as long as its own, in both layouts', { timeout: 60_000 }, async () => {
  for (const browser of [chrome, safari]) for (const layout of ['inline', 'beside']) {
    const page = await open(browser, 'rest', desk, `&layout=${layout}`);
    await page.click('textarea');
    await page.keyboard.type('/rev');
    await page.waitForSelector('[role=option]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.may-follow');
    const [field, signs, hint] = await page.evaluate(() => ['textarea', '.signs', '.may-follow'].map((name) => {
      const it = document.querySelector(`.composer ${name}`)!;
      const { paddingInlineStart, paddingInlineEnd } = getComputedStyle(it);
      const from = it.getBoundingClientRect().left + parseFloat(paddingInlineStart);
      return [from, from + it.clientWidth - parseFloat(paddingInlineStart) - parseFloat(paddingInlineEnd)].map(Math.round);
    }));
    expect(signs, layout).toEqual(field);
    expect(hint, layout).toEqual(field);
    await page.close();
  }
});

test('a goal that is done is reopened from the line that says so: with the keyboard alone, and with a thumb however long its name is', { timeout: 60_000 }, async () => {
  const atDesk = await open(chrome, 'ended', desk);
  await atDesk.waitForSelector('.mark-line .button');
  // The line is as high as one without the chip, which stands behind the words.
  expect(await atDesk.evaluate(() => {
    const [line, words, chip] = ['.mark-line', '.mark-line p', '.mark-line .button'].map((one) => document.querySelector(one)!.getBoundingClientRect());
    return { isBeside: chip!.left > words!.right, isOnItsMiddle: Math.abs((chip!.top + chip!.bottom) / 2 - (words!.top + words!.bottom) / 2) <= 1.5, isOnTheBeat: line!.height <= words!.height + 17 };
  })).toEqual({ isBeside: true, isOnItsMiddle: true, isOnTheBeat: true });
  await atDesk.focus('.mark-line .button');
  await atDesk.keyboard.press('Enter');
  await atDesk.waitForSelector('.as-goal');
  await atDesk.keyboard.type('And from the cart');
  await atDesk.keyboard.press('Enter');
  expect(await atDesk.evaluate(() => window.did.flatMap((frame) => (frame.type === 'do' && frame.action.type === 'send' ? [[frame.action.message.text, frame.action.again]] : [])))).toEqual([['And from the cart', { goalId: 'g0', round: 1 }]]);
  await atDesk.close();

  for (const more of ['', '&language=he&dir=rtl']) {
    const phone = await open(safari, 'endedLong', iphone, more);
    await phone.waitForSelector('.mark-line .button');
    for (const at of [0, 1]) {
      await phone.locator('.mark-line .button').nth(at).tap();
      await phone.waitForSelector('.as-goal');
      const seen = await phone.evaluate((at) => {
        const box = (one: Element) => one.getBoundingClientRect();
        const [line, mark, field] = [document.querySelectorAll('.mark-line')[at]!, document.querySelector('.as-goal .button')!, document.querySelector('textarea')!];
        const [words, chip] = [box(line.querySelector('p')!), box(line.querySelector('.button')!)];
        const cross = box(mark.querySelector('.small')!);
        return {
          // A button that was just pressed is still a little smaller.
          isTouched: [line.querySelector<HTMLElement>('.button')!, mark as HTMLElement].every((one) => one.offsetHeight >= 44), isFree: chip.top >= words.bottom - 1 || chip.left >= words.right || chip.right <= words.left,
          fits: document.documentElement.scrollWidth <= innerWidth && [chip, box(mark), cross].every(({ left, right }) => left >= 0 && right <= innerWidth), hasCaret: document.activeElement === field,
        };
      }, at);
      expect(seen, `${more} ${at}`).toEqual({ isTouched: true, isFree: true, fits: true, hasCaret: true });
    }
    await phone.close();
  }
});

test('a question higher than the screen: what leads to it rolls, its answers stay in reach, and a tap into own words does not zoom the page', { timeout: 60_000 }, async () => {
  for (const [browser, options] of [[safari, iphone], [chrome, { viewport: { width: 900, height: 500 } }]] as const) {
    const page = await open(browser, 'longWhy', options);
    await page.waitForSelector('.options');
    await atTheFoot(page, options.viewport.height);
    const { ends, rolls, size } = await page.locator('.ask-card').evaluate((card) => {
      const why = card.querySelector('.why')!;
      return { ends: Math.round(card.querySelector('.options')!.getBoundingClientRect().bottom), rolls: why.scrollHeight > why.clientHeight, size: parseFloat(getComputedStyle(card.querySelector('.own-words textarea')!).fontSize) };
    });
    expect(ends).toBeLessThanOrEqual(options.viewport.height);
    expect(rolls).toBe(true);
    if (browser === safari) expect(size).toBeGreaterThanOrEqual(16);
    await page.focus('.why');
    await page.keyboard.press('PageDown');
    await expect.poll(() => page.locator('.why').evaluate((one) => one.scrollTop)).toBeGreaterThan(0);
    await page.close();
  }
});

test('in a card nothing lies over another thing and there is no hole, however long the question is and however many its answers are', { timeout: 60_000 }, async () => {
  for (const [browser, options] of [[safari, iphone], [chrome, { viewport: { width: 1440, height: 500 } }]] as const) {
    for (const scene of ['short', 'several', 'longWhy', 'longAsks', 'dozen']) {
      const page = await open(browser, scene, options);
      await page.waitForSelector('.options');
      await atTheFoot(page, options.viewport.height);
      const found = await page.locator('.ask-card').evaluate((card) => {
        const parts = [...card.querySelectorAll('.why, .asks, .options, .question > .answers')].filter((one) => one.checkVisibility() && getComputedStyle(one).position !== 'sticky');
        const gaps = parts.slice(1).map((one, at) => Math.round(one.getBoundingClientRect().top - parts[at]!.getBoundingClientRect().bottom));
        card.scrollTop = card.scrollHeight;
        const last = parts.at(-1)!.getBoundingClientRect().bottom;
        // What is taller than its box shows itself only where that rolls.
        const spills = parts.filter((one) => one.scrollHeight > one.clientHeight + 2 && getComputedStyle(one).overflowY === 'visible').length;
        return { overlaps: gaps.filter((gap) => gap < 0), holes: gaps.filter((gap) => gap > 24), spills, isReached: last <= card.getBoundingClientRect().bottom };
      });
      expect(found, `${scene} ${options.viewport.width}`).toEqual({ overlaps: [], holes: [], spills: 0, isReached: true });
      await page.close();
    }
  }
});

test('the words of a form break where they have to', { timeout: 60_000 }, async () => {
  const page = await open(safari, 'longForm', iphone);
  await page.waitForSelector('.ask-card .asked');
  expect(await page.locator('.ask-card').evaluate((card) => card.scrollWidth - card.clientWidth), 'its rim is a line wide').toBeLessThanOrEqual(1);
  await page.close();
});
