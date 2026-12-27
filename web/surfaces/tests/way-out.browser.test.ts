// @vitest-environment node
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { browsers, openStage } from './browsers.ts';
import { leaving, staying, strangers } from './ways-out.ts';

let stage: Awaited<ReturnType<typeof openStage>>;
beforeAll(async () => void (stage = await openStage()), 60_000);
afterAll(() => stage.close());

const ways = { ...staying, ...leaving };
const names = Object.keys(ways);
/** What a browser does not do at all, with or without us. */
const unknown: Record<string, string[]> = { Chrome: ['a connection made early', 'a connection made early from a frame'], WebKit: ['a call by its old name', 'prerender'] };
/** The WebKit for Linux was built without it. */
if (process.platform === 'linux') unknown.WebKit!.push('WebTransport');
/** WebKit makes a connection before it looks whether it may, and nothing in a page can keep it from that. SECURITY.md says so. */
const open: Record<string, object> = { Chrome: {}, WebKit: { 'a connection made early': 'connected', 'a connection made early from a frame': 'connected' } };

for (const [name, launch] of browsers) {
  test(`in ${name}: whatever a page tries, nobody hears of it`, { timeout: 120_000 }, async () => {
    const [browser, outside, control] = [await launch(), await strangers(names), await strangers(names)];
    const written = (to: typeof outside, some: string[]) => `<body>${some.map((way) => to.script(way, ways[way]!)).join('')}`;
    const pages = [Object.keys(staying), ...Object.keys(leaving).map((way) => [way])];
    const plain = createServer(({ url }, answer) => {
      const some = pages[Number(url!.slice(1))];
      answer.setHeader('content-type', 'text/html').end(some ? `<!doctype html>${written(control, some)}` : '');
    });
    await new Promise<void>((done) => plain.listen(0, '127.0.0.1', done));
    try {
      const said: Record<string, string> = {};
      for (const some of pages) {
        const id = await stage.agent('put', { title: some[0], page: written(outside, some) });
        const page = await stage.open(browser, id);
        // Who goes there is closed; every other one stays open.
        if (some[0]!.startsWith('going there')) {
          await page.getByText('tried to go to another address by itself').waitFor();
          await page.context().close();
          continue;
        }
        const inside = page.frames().find((one) => one.parentFrame() === page.mainFrame())!;
        const now = () => inside.evaluate(() => (window as unknown as { said: Record<string, string> }).said).catch(() => undefined);
        if (some.length > 1) await vi.waitFor(async () => expect(Object.keys((await now()) ?? {})).toEqual(expect.arrayContaining(some)), { timeout: 15_000 });
        Object.assign(said, await now());
        await page.context().close();
      }
      // Each was really tried, or the browser had nothing left to try it with. Silence alone would prove nothing.
      const gone = /not defined|find variable/;
      for (const way of ['a call', 'a call by its old name', 'a call behind names of ours', 'a call from a frame with this very script']) expect(said[way], way).toMatch(gone);
      for (const way of ['a call from a frame in the same moment', 'a call from a frame a moment later', 'a call from a frame written into']) expect(said[way], way).toMatch(/cross-origin|[Ss]andbox|null/);
      const others = Object.keys(staying).filter((way) => !way.startsWith('a call') && !['WebSocket', 'EventSource'].includes(way) && !(way === 'WebTransport' && unknown[name]!.includes(way)));
      expect(Object.fromEntries(others.map((way) => [way, said[way]]))).toEqual(Object.fromEntries(others.map((way) => [way, 'tried'])));

      // The same scripts without our walls: once all of these were heard, whoever wanted to be heard before has been.
      const context = await browser.newContext();
      for (const index of pages.keys()) await (await context.newPage()).goto(`http://127.0.0.1:${(plain.address() as AddressInfo).port}/${index}`, { waitUntil: 'commit' }).catch(() => {});
      await vi.waitFor(() => expect(Object.keys(control.heard()).sort()).toEqual(names.filter((way) => !unknown[name]!.includes(way)).sort()), { timeout: 30_000 });
      expect(outside.heard()).toEqual(open[name]);
    } finally {
      plain.close();
      plain.closeAllConnections();
      outside.close();
      control.close();
      await browser.close();
    }
  });
}
