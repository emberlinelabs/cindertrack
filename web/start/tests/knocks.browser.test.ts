// @vitest-environment node
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ShapeSchema } from '../../../protocol/services.ts';
import { browsers } from '../../surfaces/tests/browsers.ts';

let vite: ViteDevServer;
beforeAll(async () => {
  const root = path.join(import.meta.dirname, '../..');
  vite = await createServer({
    root, configFile: path.join(root, '../vite.config.ts'), cacheDir: path.join(root, '../node_modules/.vite-knocks'), logLevel: 'error', server: { port: 0, hmr: false },
    optimizeDeps: { entries: ['frame/show.html'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'lucide-react', 'zod'] },
  });
  await vite.listen();
}, 90_000);
afterAll(() => vite?.close());

interface Told { knock(...ids: string[]): void; answers: [string, boolean][]; world: { say(frame: object): void } }

/** The app without a core, whose questions are the test's. */
async function open(page: Page, more = ''): Promise<void> {
  page.setDefaultTimeout(10_000);
  await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?at=/chat/smooth${more}`);
  await page.waitForSelector('.composer');
  await page.evaluate(() => {
    const its = window as unknown as Told;
    const real = window.fetch;
    let open: object[] = [];
    its.answers = [];
    window.fetch = async (where, init) => {
      const id = /^\/api\/knocks(?:\/(\w+))?$/.exec(String(where));
      if (!id) return real(where, init);
      if (id[1]) {
        its.answers.push([id[1], JSON.parse(String(init!.body)).isLetIn]);
        open = open.filter((one) => (one as { id: string }).id !== id[1]);
      }
      return Response.json({ open, closedUntil: null });
    };
    its.knock = (...ids) => {
      open = ids.map((id) => ({ id, name: 'iPhone · Safari', words: `${id} otter`, until: Date.now() + 300_000, code: 'ABCD' }));
      its.world.say({ type: 'changed', topics: ['knocks'] });
    };
  });
}
const knock = (page: Page, ...ids: string[]) => page.evaluate((all) => (window as unknown as Told).knock(...all), ids);
const answers = (page: Page) => page.evaluate(() => (window as unknown as Told).answers.splice(0));
/** As a finger does it: at the place where the button is, whatever takes the press there. In the first moment none counts. */
async function pressYes(page: Page, id: string): Promise<void> {
  const yes = page.locator('.knocks .notice', { hasText: `${id} otter` }).getByRole('button', { name: 'Let it in' });
  await yes.waitFor();
  await expect.poll(async () => {
    // Gone since the last press, it would be waited for.
    const box = await yes.boundingBox({ timeout: 100 }).catch(() => null);
    if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    return page.getByText(`${id} otter`).count();
  }, { timeout: 10_000 }).toBe(0);
  expect(await answers(page)).toEqual([[id, true]]);
}

for (const [name, launch] of browsers) {
  test(`in ${name}: a question is answered over whatever window is open, and what is open stays so`, { timeout: 60_000 }, async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
      await open(page);
      await knock(page, 'first');
      await pressYes(page, 'first');
      const finder = page.locator('dialog.finder');
      const find = async () => {
        await page.keyboard.press('ControlOrMeta+k');
        await finder.waitFor();
      };
      const leave = async () => {
        await page.keyboard.press('Escape');
        await finder.waitFor({ state: 'detached' });
      };
      await find();
      await knock(page, 'over');
      await pressYes(page, 'over');
      expect(await finder.isVisible()).toBe(true);
      // One that stood there before the window goes along with it, there and back.
      await leave();
      await knock(page, 'stays', 'waits');
      await page.getByText('waits otter').waitFor();
      await find();
      await pressYes(page, 'stays');
      await leave();
      await pressYes(page, 'waits');
    } finally {
      await browser.close();
    }
  });

  test(`in ${name}: the second tap of two does not let in the one that has moved up`, { timeout: 60_000 }, async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await open(page);
      await knock(page, 'first', 'second');
      const box = (await page.locator('.knocks .notice').first().getByRole('button', { name: 'Let it in' }).boundingBox())!;
      const tap = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect.poll(async () => { await tap(); return page.getByText('first otter').count(); }, { timeout: 10_000 }).toBe(0);
      await tap();
      expect(await answers(page)).toEqual([['first', true]]);
      await pressYes(page, 'second');
    } finally {
      await browser.close();
    }
  });
}

test('in every shape the questions lie on one sheet with one edge, and with a line between them; with colours of one\'s own the edge is a line', { timeout: 90_000 }, async () => {
  const browser = await browsers[0][1]();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    for (const shape of ShapeSchema.options) {
      await open(page, `&shape=${shape}`);
      await page.waitForFunction((name) => name === 'cinder' || (document.documentElement.dataset.shape === name && [...document.querySelectorAll('style')].some(({ textContent }) => textContent.includes(`@scope ([data-shape="${name}"]`))), shape);
      await knock(page, 'first', 'second');
      await page.getByText('second otter').waitFor();
      const seen = () => page.evaluate(() => {
        const [first, second] = [...document.querySelectorAll('.knocks .notice')].map((one) => getComputedStyle(one)) as [CSSStyleDeclaration, CSSStyleDeclaration];
        const lines = (one: CSSStyleDeclaration) => [one.borderTopWidth, one.borderRightWidth, one.borderBottomWidth, one.borderLeftWidth].map((width) => Number.parseFloat(width) > 0);
        const box = getComputedStyle(document.querySelector('.knocks')!);
        return { first: [lines(first), first.boxShadow], second: [lines(second), second.boxShadow], corner: Number.parseFloat(box.borderTopLeftRadius) > 0, edge: box.borderTopStyle === 'solid' && Number.parseFloat(box.borderTopWidth) > 0 };
      });
      expect(await seen(), shape).toEqual({ first: [[false, false, true, false], 'none'], second: [[false, false, false, false], 'none'], corner: shape !== 'pierre', edge: true });
    }
  } finally {
    await browser.close();
  }
});
