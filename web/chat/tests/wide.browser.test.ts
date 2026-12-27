// @vitest-environment node
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, webkit, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Item } from '../../../protocol/items.ts';

let vite: ViteDevServer;
beforeAll(async () => {
  vite = await createServer({
    configFile: path.join(import.meta.dirname, '../../../vite.config.ts'), server: { port: 0, host: '127.0.0.1' }, logLevel: 'error',
    // Found one by one they would load the page anew in the middle of a test.
    cacheDir: path.join(import.meta.dirname, '../../../node_modules/.vite-frame'),
    optimizeDeps: { entries: ['**/*.{ts,tsx}', '!**/tests/**', '!dist/**'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime'] },
  });
  await vite.listen();
}, 60_000);
afterAll(() => vite.close());

/** The talk whose last answer is this. */
async function say(it: Page, text: string, more = '') {
  await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=done${more}`);
  await it.waitForSelector('.prose');
  await it.evaluate((words) => {
    const { rows, tell } = window as unknown as { rows: Item[]; tell(items: Item[]): void };
    const last = rows.findLast((row) => row.kind === 'words' && (row.body as { who: string }).who === 'agent')!;
    tell([{ ...last, lastSeq: rows.at(-1)!.lastSeq + 1, body: { ...last.body, text: words } } as Item]);
  }, text);
}
const steps = ['Read the cart', 'Check the stock', 'Work out shipping', 'Apply the coupon', 'Pick a way to pay', 'Call the bank', 'Wait for the answer', 'Save the order', 'Send the mail', 'Hand to the store'];
const flow = (way: string) => `\`\`\`mermaid\nflowchart ${way}\n${steps.map((name, at) => `  s${at}[${name}]${at > 0 ? `\n  s${at - 1} --> s${at}` : ''}`).join('\n')}\n\`\`\``;
const asks = steps.map((name, at) => `  participant p${at} as ${name}`);
const talks = `\`\`\`mermaid\nsequenceDiagram\n${asks.join('\n')}\n  p0->>p9: Begin\n\`\`\``;

for (const [name, launch] of [['Chrome', () => chromium.launch({ channel: 'chrome' })], ['WebKit', () => webkit.launch()]] as const) {
  test(`in ${name}: a diagram stands in its own size, and a wider one scrolls in its own box`, { timeout: 120_000 }, async () => {
    const browser = await launch();
    try {
      for (const [width, more] of [[1200, ''], [390, '&layout=beside&look=day']] as const) {
        const it = await browser.newPage({ viewport: { width, height: 800 } });
        for (const [text, isWide] of [[flow('TD'), false], [talks, true]] as const) {
          await say(it, text, more);
          const picture = it.locator('.diagram img');
          await picture.waitFor();
          const seen = await picture.evaluate((img: HTMLImageElement) => {
            const box = img.closest('.goes-on')!;
            return { drawn: [img.naturalWidth, img.naturalHeight], shown: [img.clientWidth, img.clientHeight], over: box.scrollWidth > box.clientWidth + 1, page: document.documentElement.scrollWidth - innerWidth };
          });
          expect(seen, `${width} ${isWide}`).toEqual({ drawn: seen.drawn, shown: seen.drawn, over: isWide, page: 0 });
        }
        await it.locator('.diagram img').click();
        await it.locator('.viewer img').waitFor();
        await it.close();
      }
    } finally {
      await browser.close();
    }
  });
  test(`in ${name}: the row of a helper keeps its height, however long its command is`, { timeout: 60_000 }, async () => {
    const browser = await launch();
    try {
      const it = await browser.newPage({ viewport: { width: 1000, height: 800 } });
      await it.goto(`http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/chat/show.html?s=done&helpers=2`);
      const [long, short] = [it.locator('.background .helper-row').first(), it.locator('.background .helper-row').nth(1)];
      await long.getByText('node tools/shoot.mjs').waitFor({ timeout: 10_000 });
      // It comes late, and once reached every line called `line`.
      await it.addScriptTag({ type: 'module', url: '/goals/changes.css?import' });
      expect((await long.boundingBox())!.height).toBe((await short.boundingBox())!.height);
    } finally {
      await browser.close();
    }
  });
  test(`in ${name}: a long cell keeps a width one can read, and what is wider scrolls in its own box`, { timeout: 120_000 }, async () => {
    const long = 'This stock came from the old store, check the stitching at sleeves and collar before it goes out, since three came back last time.';
    const table = (rows: string[][]) => [rows[0]!, rows[0]!.map(() => '---'), ...rows.slice(1)].map((row) => `| ${row.join(' | ')} |`).join('\n');
    const many = table([[...'ABCDEFGHIJK', 'Notes'], [...'12345678901', long], [...'12345678901', 'Enough']]);
    const few = table([['Way', 'Gain', 'Loss'], ['One', long.slice(0, 60), long.slice(0, 50)]]);
    const browser = await launch();
    try {
      for (const [width, more] of [[1200, ''], [390, '&layout=beside&look=day']] as const) {
        const it = await browser.newPage({ viewport: { width, height: 800 } });
        for (const [text, isWide] of [[many, true], [few, false]] as const) {
          await say(it, text, more);
          await it.locator('.prose table').getByText('This stock came').first().waitFor();
          const see = () => it.locator('.prose table').evaluate((one: HTMLTableElement) => ({
            isLow: one.rows[1]!.clientHeight < 180, over: one.parentElement!.scrollWidth > one.parentElement!.clientWidth + 1, says: parseFloat(getComputedStyle(one.parentElement!).getPropertyValue('--goes-on-end')) > 0, page: document.documentElement.scrollWidth - innerWidth,
          }));
          await expect.poll(see, { timeout: 5000 }).toEqual({ isLow: true, over: isWide, says: isWide, page: 0 });
        }
        await it.close();
      }
    } finally {
      await browser.close();
    }
  });

  test(`in ${name}: the face chosen for the chat is worn by what was said, and by nothing of the app`, { timeout: 60_000 }, async () => {
    const browser = await launch();
    try {
      const it = await browser.newPage({ viewport: { width: 1200, height: 800 } });
      await say(it, 'An answer with `code`.');
      const faces = () => it.evaluate(() => Object.fromEntries(['.prose p', '.prose code', '.head-words p', '.turn-fold, .worked, .transcript time'].map((where) => {
        const { fontFamily, fontSize, lineHeight } = getComputedStyle(document.querySelector(where)!);
        return [where, { face: fontFamily.split(',')[0]!.replaceAll('"', ''), size: `${fontSize}/${lineHeight}` }];
      })));
      const before = await faces();
      await it.evaluate(() => document.documentElement.style.setProperty('--own-talk', '"Georgia",'));
      const after = await faces();
      expect(Object.values(after).map(({ face }) => face)).toEqual(['Georgia', before['.prose code']!.face, 'Georgia', Object.values(before).at(-1)!.face]);
      expect(Object.values(after).map(({ size }) => size), 'its sizes stay').toEqual(Object.values(before).map(({ size }) => size));
    } finally {
      await browser.close();
    }
  });
}
