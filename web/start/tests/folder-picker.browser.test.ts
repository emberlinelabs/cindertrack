// @vitest-environment node
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { browsers } from '../../surfaces/tests/browsers.ts';

let vite: ViteDevServer;
beforeAll(async () => {
  const root = path.join(import.meta.dirname, '../..');
  vite = await createServer({
    root, configFile: path.join(root, '../vite.config.ts'), cacheDir: path.join(root, '../node_modules/.vite-folders'), logLevel: 'error', server: { port: 0, hmr: false },
    optimizeDeps: { entries: ['frame/show.html'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'lucide-react', 'zod'] },
  });
  await vite.listen();
}, 90_000);
afterAll(() => vite?.close());

/** How far the parts of the box reach out under it, and whether its list rolls. */
const stands = (page: Page) => page.locator('.folder-picker').evaluate((box) => {
  const list = box.querySelector('.folders')!;
  return { over: Math.max(0, ...[...box.children].map((one) => Math.round(one.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom))), rolls: list.scrollHeight > list.clientHeight && list.clientHeight > 100 };
});

for (const [name, launch] of browsers)
  test(`in ${name}: many folders roll in their box, with its buttons under them, also while it says what went wrong`, { timeout: 60_000 }, async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
      page.setDefaultTimeout(10_000);
      await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?scene=first-folder&at=/`);
      await page.getByRole('button', { name: 'playground' }).waitFor();
      await page.evaluate(() => {
        const real = window.fetch;
        window.fetch = async (where, init) => {
          if (String(where) === '/api/projects' && init?.method === 'POST') return Response.json({ error: { code: 'refused', text: 'Not this one' } }, { status: 400 });
          if (!String(where).startsWith('/api/folders')) return real(where, init);
          const folders = Array.from({ length: 40 }, (_, at) => ({ name: `folder-${at}`, path: `/Users/folder-${at}`, hidden: false, repository: false, closed: false, projectId: null }));
          return Response.json({ path: '/Users', parent: '/', home: '/Users/sam', repository: false, projectId: null, more: false, folders });
        };
      });
      await page.locator('.folder-picker > header .button').first().click();
      await page.getByRole('button', { name: 'folder-39' }).waitFor({ state: 'attached' });
      expect(await stands(page)).toEqual({ over: 0, rolls: true });
      await page.getByRole('button', { name: 'Take this folder' }).click();
      await page.locator('.folder-picker > .notice').waitFor();
      expect(await stands(page)).toEqual({ over: 0, rolls: true });
    } finally {
      await browser.close();
    }
  });
