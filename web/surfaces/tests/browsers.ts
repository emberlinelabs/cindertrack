// The app in a real browser on real surfaces, whose agent is the test.
import { fork } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright-core';
import { createServer } from 'vite';

export const browsers = [['Chrome', () => chromium.launch({ channel: 'chrome' })], ['WebKit', () => webkit.launch()]] as const;

export async function openStage() {
  const core = fork(path.join(import.meta.dirname, '../../../tests/surface-house.ts'));
  const answers = new Map<number, (result: any) => void>();
  let calls = 0;
  core.on('message', ({ id, result }: { id: number; result: unknown }) => answers.get(id)?.(result));
  const port: number = await new Promise((resolve) => answers.set(0, resolve));
  const agent = (call: string, ...args: unknown[]) => new Promise<any>((resolve) => {
    answers.set(++calls, resolve);
    core.send({ id: calls, call, args });
  });
  const target = `http://127.0.0.1:${port}`;
  // The door lets in only what comes from its own address.
  const proxy = { target, ws: true, headers: { host: `127.0.0.1:${port}`, origin: target } };
  const vite = await createServer({
    configFile: path.join(import.meta.dirname, '../../../vite.config.ts'), cacheDir: path.join(import.meta.dirname, '../../../node_modules/.vite-surfaces'), logLevel: 'error',
    // Of the app's own policy what holds a frame where it is; the rest would stop Vite.
    server: { port: 0, host: '127.0.0.1', hmr: false, headers: { 'content-security-policy': "frame-src 'self'" }, proxy: { '/api': proxy, '^/live$': proxy } },
  });
  await vite.listen();
  const address = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`;
  return {
    agent, address,
    async open(browser: Browser, surfaceId: string, { width = 1200, height = 800, dir = 'ltr' } = {}): Promise<Page> {
      const context = await browser.newContext({ viewport: { width, height }, locale: 'en-US', colorScheme: 'dark' });
      const { key } = await (await context.request.post(`${address}/api/pair`, { data: { code: await agent('code') } })).json();
      await context.addInitScript((mine) => { try { localStorage.setItem('cindertrack.key', mine); } catch { /* The page of an agent. */ } }, key);
      const page = await context.newPage();
      await page.goto(`${address}/surface/${surfaceId}`);
      await page.waitForSelector('.surface .made > *');
      await page.evaluate((to) => { document.documentElement.dir = to; }, dir);
      return page;
    },
    async close() {
      await vite.close();
      core.disconnect();
    },
  };
}
