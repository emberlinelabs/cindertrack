// @vitest-environment node
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';

let vite: ViteDevServer;
const browsers: Partial<Record<'desk' | 'phone', Browser>> = {};
beforeAll(async () => {
  const root = path.join(import.meta.dirname, '../..');
  vite = await createServer({
    root, configFile: path.join(root, '../vite.config.ts'), cacheDir: path.join(root, '../node_modules/.vite-row'), logLevel: 'error', server: { port: 0, hmr: false },
    optimizeDeps: { entries: ['**/*.{ts,tsx}', '!**/tests/**', '!dist/**'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime'] },
  });
  await vite.listen();
  [browsers.desk, browsers.phone] = await Promise.all([chromium.launch({ channel: 'chrome' }), webkit.launch()]);
}, 90_000);
afterAll(async () => {
  await Promise.all([...Object.values(browsers).map((browser) => browser.close()), vite?.close()]);
});

const words = {
  he: { // The app keeps the name apart by marks nobody sees.
    all: /^הכנסת כל .*cindertrack/, land: 'הכנסת שתי משימות', count: 'אחת נכנסה לבד', group: 'נכנסו לבד', more: 'ביטול ההכנסה…', back: 'ביטול ההכנסה' },
  de: { all: /^Alle 2 in cindertrack übernehmen/, land: '2 Aufgaben übernehmen', count: '1 ohne dich übernommen', group: 'Ohne dich übernommen', more: 'Zurücknehmen…', back: 'Zurücknehmen' },
} as const;

async function open(at: string, on: 'desk' | 'phone', layout: string, language: string): Promise<Page> {
  const page = await (await browsers[on]!.newContext(on === 'desk' ? { viewport: { width: 1440, height: 900 } } : { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })).newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?layout=${layout}&language=${language}&at=${encodeURIComponent(at)}`);
  await page.waitForSelector('.app');
  return page;
}
/** One of the done ones has landed without the person. */
const landsAlone = (page: Page) => page.evaluate(() => {
  const { world } = window as unknown as { world: { say(frame: object): void } };
  world.say({ type: 'lists', whole: false, projects: [], chats: [], gone: [], goals: [{ id: 'heavy', projectId: 'cindertrack', leadChatId: 'smooth', title: 'Open heavy chats faster', state: 'done', round: 1, question: null, known: [], adapter: 'claude', model: null, doing: null, used: null, changedAt: Date.now(), startedAt: 1, landedAlone: true }] });
});
/** What stands out of the window at a side, or in what is open over it out of that. */
const outside = (page: Page) => page.evaluate(() => {
  const wide = document.documentElement.clientWidth;
  const over = [...document.querySelectorAll<HTMLElement>('.all-goals *, .over *, .land-bar *, .list-landed')].filter((one) => {
    const box = one.getBoundingClientRect();
    return box.width > 0 && one.checkVisibility() && (box.right > wide + 1 || box.left < -1);
  });
  return [document.documentElement.scrollWidth - wide, ...over.map(({ className, tagName }) => className || tagName)];
});
const acts = (page: Page) => page.evaluate(() => (window as unknown as { world: { did: { type: string; action?: object }[] } }).world.did.flatMap(({ action }) => (action ? [action] : [])));

test.each([['phone', 'inline', 'he'], ['phone', 'beside', 'de'], ['desk', 'inline', 'de'], ['desk', 'beside', 'he']] as const)('landing in a row, the group of the morning and the way back on a %s in %s and %s', { timeout: 90_000 }, async (on, layout, language) => {
  const its = words[language];
  const page = await open('/goals', on, layout, language);
  await page.getByRole('button', { name: its.all }).click();
  const land = page.getByRole('button', { name: its.land });
  await land.waitFor();
  expect(await outside(page)).toEqual([0]);
  // Under a finger what one presses is 44 px high.
  if (on === 'phone') expect((await land.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await land.click();
  await expect.poll(() => acts(page)).toContainEqual({ type: 'goals-land', goals: [{ goalId: 'ring', seen: 'x' }, { goalId: 'sleep', seen: 'x' }] });

  await landsAlone(page);
  await page.getByRole('region', { name: its.group }).waitFor();
  if (on === 'desk') await page.getByRole('link', { name: its.count }).waitFor();
  expect(await outside(page)).toEqual([0]);
  await page.context().close();

  const goal = await open('/goal/heavy', on, layout, language);
  await goal.locator('.land-bar .button:visible', { hasText: its.more }).first().click();
  const back = goal.getByRole('button', { name: its.back, exact: true });
  await back.waitFor();
  expect(await outside(goal)).toEqual([0]);
  await back.click();
  await expect.poll(() => acts(goal)).toContainEqual({ type: 'goal-take-back', goalId: 'heavy', seen: 'x' });
  await goal.context().close();
});

test.each([['phone', 'inline', 'he'], ['phone', 'beside', 'de'], ['desk', 'inline', 'de'], ['desk', 'beside', 'he']] as const)('who commits is chosen at the button on a %s in %s and %s, and the button stays one', { timeout: 60_000 }, async (on, layout, language) => {
  const its = { de: { arrow: 'Wer committet', agent: /^Claude( Code)? committet/, says: /Danach übernimmt CinderTrack/ }, he: { arrow: 'מי עושה קומיט', agent: /^קומיט של .*Claude/, says: /אחר כך CinderTrack ממשיך/ } }[language];
  const page = await open('/goal/ring', on, layout, language);
  const arrow = page.locator('.land-bar').getByRole('button', { name: its.arrow }).filter({ visible: true }).first();
  await arrow.waitFor();
  const parts = await arrow.evaluate((one) => {
    const [first, second] = [...one.closest('.split')!.querySelectorAll<HTMLElement>(':scope .button')].map((button) => ({ box: button.getBoundingClientRect(), its: getComputedStyle(button) }));
    const isTurned = document.documentElement.dir === 'rtl';
    const inner = (its: CSSStyleDeclaration, end: boolean) => (end === isTurned ? its.borderTopLeftRadius : its.borderTopRightRadius);
    return {
      isOneHeight: Math.abs(first!.box.height - second!.box.height) < 1 && Math.abs(first!.box.top - second!.box.top) < 1,
      gap: Math.round(isTurned ? first!.box.left - second!.box.right : second!.box.left - first!.box.right), corners: [inner(first!.its, true), inner(second!.its, false)], isSame: first!.its.backgroundColor === second!.its.backgroundColor,
      touch: Math.min(second!.box.width, second!.box.height),
    };
  });
  expect(parts).toMatchObject({ isOneHeight: true, gap: 1, corners: ['0px', '0px'], isSame: true });
  if (on === 'phone') expect(parts.touch).toBeGreaterThanOrEqual(43.5);
  // Where the acts have no room in one row, each row is as wide as the others; on a desk so are three in a narrow column.
  {
    const rows = await page.locator('.land-bar-acts:visible').first().evaluate((all, isPhone) => {
      const third = all.firstElementChild!.cloneNode(true) as HTMLElement;
      if (!isPhone) {
        all.prepend(third);
        all.closest<HTMLElement>('.land-bar')!.style.width = '560px';
      }
      const sides = new Map<number, [left: number, right: number]>();
      for (const button of all.querySelectorAll('.button')) {
        const { top, left, right, width } = button.getBoundingClientRect();
        if (width === 0) continue;
        const [from, to] = sides.get(Math.round(top)) ?? [left, right];
        sides.set(Math.round(top), [Math.min(from, left), Math.max(to, right)]);
      }
      third.remove();
      all.closest<HTMLElement>('.land-bar')!.style.width = '';
      return [...sides.values()].map((row) => row.map(Math.round));
    }, on === 'phone');
    expect(rows).toEqual(rows.map(() => rows[0]));
  }
  expect(await outside(page)).toEqual([0]);
  if (on === 'phone') await arrow.tap();
  else {
    // The keyboard alone.
    await arrow.focus();
    await page.keyboard.press('Enter');
  }
  const agent = page.getByRole('menuitemradio', { name: its.agent });
  await agent.waitFor();
  expect(await outside(page)).toEqual([0]);
  if (on === 'phone') await agent.tap();
  else {
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
  }
  await page.locator('.land-bar p:visible', { hasText: its.says }).first().waitFor();
  expect((await acts(page)).filter((action) => 'type' in action && action.type === 'goal-land')).toEqual([]);
  expect(await outside(page)).toEqual([0]);
  await page.context().close();
});
