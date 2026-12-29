// @vitest-environment node
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { browsers } from '../../../surfaces/tests/browsers.ts';

let vite: ViteDevServer;
beforeAll(async () => {
  const root = path.join(import.meta.dirname, '../../..');
  vite = await createServer({
    root, configFile: path.join(root, '../vite.config.ts'), cacheDir: path.join(root, '../node_modules/.vite-plans'), logLevel: 'error', server: { port: 0, hmr: false },
    optimizeDeps: { entries: ['stats/show.html'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'lucide-react', 'zod'] },
  });
  await vite.listen();
}, 90_000);
afterAll(() => vite?.close());

for (const [name, launch] of browsers)
  test(`in ${name}: a curve stays under the pointer that reads it, and a week opens from any place of its line`, { timeout: 60_000 }, async () => {
    const browser = await launch();
    try {
      for (const width of [320, 380, 1280]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        page.setDefaultTimeout(15_000);
        await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/stats/show.html?at=/settings/stats:claude`);
        const curve = page.locator('.plan-model .reads');
        await curve.scrollIntoViewIfNeeded();
        const before = (await curve.boundingBox())!;
        await curve.hover({ position: { x: 40, y: 3 } });
        await page.locator('.plan-model h3', { hasText: /:\d\d/ }).waitFor();
        expect((await curve.boundingBox())!.y, `at ${width}`).toBe(before.y);

        const week = page.locator('.plan-periods tbody tr').nth(1);
        await week.locator('td').first().click();
        expect(await week.getByRole('button').getAttribute('aria-pressed')).toBe('true');
        await page.close();
      }
    } finally {
      await browser.close();
    }
  });
