// @vitest-environment node
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import type { ServerFrame } from '../../../protocol/wire.ts';
import { goals } from '../../frame/show-world.ts';

let vite: ViteDevServer;
let chrome: Browser;
let safari: Browser;
beforeAll(async () => {
  const root = path.join(import.meta.dirname, '../..');
  vite = await createServer({
    root, configFile: path.join(root, '../vite.config.ts'), cacheDir: path.join(root, '../node_modules/.vite-decided'), logLevel: 'error', server: { port: 0, hmr: false },
    optimizeDeps: { entries: ['**/*.{ts,tsx}', '!**/tests/**', '!dist/**'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime'] },
  });
  await vite.listen();
  [chrome, safari] = await Promise.all([chromium.launch({ channel: 'chrome' }), webkit.launch()]);
}, 90_000);
afterAll(async () => {
  await Promise.all([chrome?.close(), safari?.close(), vite?.close()]);
});

const places = [
  { name: 'desk', browser: () => chrome, options: { viewport: { width: 1440, height: 900 } } },
  { name: 'phone', browser: () => safari, options: { viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true } },
] as const;
async function open({ browser, options }: (typeof places)[number], at: string, layout: string, language = 'en'): Promise<Page> {
  const page = await (await browser().newContext(options)).newPage();
  await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?layout=${layout}&language=${language}&dir=${language === 'he' ? 'rtl' : ''}&at=${encodeURIComponent(at)}`);
  await page.waitForSelector('.app');
  return page;
}
const says = (page: Page, frame: ServerFrame) => page.evaluate((one) => (window as unknown as { world: { say(frame: unknown): void } }).world.say(one), frame);
const did = (page: Page) => page.evaluate(() => (window as unknown as { world: { did: { action?: { type: string } }[] } }).world.did.flatMap(({ action }) => action ?? []));
/** Nothing lies beside its screen, and what is pressed is as large as a finger. */
async function fits(page: Page, part: string, isPhone: boolean): Promise<void> {
  const found = await page.locator(part).first().evaluate((root) => ({
    // The rim of a card is a line wide.
    wide: Math.max(0, root.scrollWidth - root.clientWidth - 1),
    page: document.documentElement.scrollWidth - innerWidth,
    small: [...root.querySelectorAll('button')].filter((one) => { const { height } = one.getBoundingClientRect(); return Math.max(height, parseFloat(getComputedStyle(one, '::after').height) || 0) < 43.5; }).map((one) => one.textContent),
  }));
  expect({ ...found, small: isPhone ? found.small : [] }, part).toEqual({ wide: 0, page: 0, small: [] });
}
/** For whoever looks with their own eyes. */
const seen = async (page: Page, name: string) => { if (process.env.SEEN) await page.screenshot({ path: path.join(process.env.SEEN, `${name}.png`) }); };

test('a question that goes on by itself says when and can be made to wait; what was decided alone can be changed', { timeout: 180_000 }, async () => {
  const less = goals.find(({ id }) => id === 'less')!;
  for (const place of places) {
    for (const [layout, language] of [['inline', 'en'], ['beside', 'en'], ['inline', 'he'], ['beside', 'he']] as const) {
      const name = `${place.name}-${layout}-${language}`;
      const page = await open(place, '/chat/smooth/goals', layout, language);
      await page.locator('.goal-question:visible').first().waitFor();
      await says(page, { type: 'lists', whole: false, projects: [], chats: [], goals: [{ ...less, question: { ...less.question!, recommends: 'Keep it as before', goesOnAt: Date.now() + 3_600_000 } }], gone: [] });
      const wait = page.locator('.goal-question-advice button:visible').first();
      await wait.waitFor();
      await fits(page, '.goal-question:visible', place.name === 'phone');
      await seen(page, `goes-on-${name}`);
      await wait.click();
      await expect.poll(() => did(page)).toContainEqual({ type: 'goal-wait', goalId: 'less', questionId: 'order' });
      await page.context().close();

      const ready = await open(place, '/goal/ring', layout, language);
      const part = ready.locator('.goal-decided:visible').first();
      await part.waitFor();
      await part.scrollIntoViewIfNeeded();
      await part.locator('button').first().click();
      await part.locator('.options li button').first().waitFor();
      await fits(ready, '.goal-decided:visible', place.name === 'phone');
      await seen(ready, `decided-${name}`);
      await part.locator('.options li button').first().click();
      await expect.poll(() => did(ready)).toContainEqual({ type: 'goal-decide-anew', goalId: 'ring', decidedId: 'd1', text: 'After 10 seconds' });
      await ready.context().close();
    }
  }
});

const before = {
  itemId: 'ask:before', firstSeq: 60, lastSeq: 60, at: Date.now() - 5_000, turnId: null, parent: null, kind: 'ask',
  body: {
    askId: 'app:before:1', answer: null, state: 'open', by: null,
    ask: {
      kind: 'question', from: 'app', beginsAt: Date.now() + 600_000,
      questions: [
        { id: 'commands', text: 'May it run these without asking, as long as this goal is open? Without your answer it may run none of them.', many: true, free: false, commands: true, suggests: ['0', '1'], options: ['npm test', 'npm run build', 'docker compose -f deploy/docker-compose.production.yml up --build --detach'].map((label, index) => ({ id: String(index), label })) },
        { id: 'q0', text: 'Which money is the discount reckoned in?', many: false, free: false, suggests: ['0'], options: ['Cart currency', 'Euro'].map((label, index) => ({ id: String(index), label })) },
        { id: 'go', text: 'Begin with “Discount”?', many: false, free: false, options: [{ id: 'yes', label: 'Begin like this' }, { id: 'no', label: 'Do not begin' }] },
      ],
    },
  },
} as Item;

test('the card before a goal stands whole in the chat, and one press answers it', { timeout: 180_000 }, async () => {
  for (const place of places) {
    for (const [layout, language] of [['inline', 'en'], ['beside', 'he']] as const) {
      const page = await open(place, '/chat/pay', layout, language);
      await page.locator('.composer').waitFor();
      await says(page, { type: 'rows', chatId: 'pay', cursor: { epoch: 0, seq: 60 }, reset: false, items: [before] });
      const card = page.locator('.ask-card');
      await card.waitFor();
      await fits(page, '.ask-card', place.name === 'phone');
      const ticked = await card.locator('[aria-checked="true"]').allTextContents();
      expect(ticked.map((text) => text.slice(0, 13))).toEqual(['npm test', 'npm run build', 'Cart currency']);
      await seen(page, `before-${place.name}-${layout}-${language}`);
      const go = card.locator('.answers .button').last();
      // A press on what has only just come counts for nothing.
      await expect.poll(async () => { await go.click(); return (await did(page)).filter(({ type }) => type === 'answer').length; }).toBeGreaterThan(0);
      expect((await did(page)).find(({ type }) => type === 'answer')).toMatchObject({ askId: 'app:before:1', answer: { replies: { commands: { options: ['0', '1'] }, q0: { options: ['0'] }, go: { options: ['yes'] } } } });
      await page.context().close();
    }
  }
});

const long = {
  id: 'long', text: 'Three things are done on the branch and an agent tried to break them. Four of the seven faults it found are mended, the others are small. What do you want me to do?',
  options: ['Wait until the tests have passed, then merge into main, push to GitHub and clear the worktree away, without a restart', 'Merge into main now, I run the tests myself later', 'Not yet'], recommends: 'Not yet',
};
test('the answers to a question are as wide as its words, stand on two edges, and none of them is cut, however long it is', { timeout: 180_000 }, async () => {
  const less = goals.find(({ id }) => id === 'less')!;
  for (const place of places) {
    for (const [layout, language] of [['inline', 'en'], ['beside', 'he'], ['track', 'en'], ['track', 'he']] as const) {
      for (const at of ['/goal/less', place.name === 'phone' ? '/chat/smooth/goals' : '/chat/smooth']) {
        const page = await open(place, at, layout, language);
        const asked = page.locator('.goal-question:visible').first();
        await asked.waitFor();
        // An open goal is read from the core, which has only the short question here.
        const isOpen = at === '/goal/less';
        if (!isOpen) {
          await says(page, { type: 'lists', whole: false, projects: [], chats: [], goals: [{ ...less, question: long }], gone: [] });
          await asked.getByText('Merge into main now').waitFor();
        }
        await fits(page, '.goal-question:visible', place.name === 'phone');
        const seenAs = await asked.evaluate((root) => {
          const edges = (what: string) => [...root.querySelectorAll(what)].map((one) => one.getBoundingClientRect()).map(({ left, right }) => `${Math.round(left)} ${Math.round(right)}`);
          return {
            blocks: new Set(edges(':scope > .asked-text, :scope > .options')).size, words: new Set(edges('li .said')).size, arrows: new Set(edges('li .go')).size,
            cut: [...root.querySelectorAll<HTMLElement>('.said, .said *, .asks')].filter((one) => one.scrollWidth > one.clientWidth + 1 && one.clientWidth > 0 || getComputedStyle(one).textOverflow === 'ellipsis').length,
            due: [...root.querySelectorAll('[data-due]')].map((one) => one.querySelector('bdi')!.textContent),
          };
        });
        expect(seenAs, `${place.name} ${layout} ${language} ${at}`).toEqual({ blocks: 1, words: 1, arrows: 1, cut: 0, due: [isOpen ? 'That is fine' : 'Not yet'] });
        await seen(page, `long-${place.name}-${layout}-${language}${at.replaceAll('/', '-')}`);
        await page.context().close();
      }
    }
  }
});

test('a proof takes two lines for its command, however long that is, and shows all of it once opened', { timeout: 180_000 }, async () => {
  const command = `npm --prefix ${'/a/long/way/to/the/worktree'.repeat(4)} run test:run -- --maxWorkers=4 ${'src/components src/contexts '.repeat(8)}`;
  for (const place of places) {
    for (const [layout, language] of [['inline', 'en'], ['beside', 'en'], ['track', 'en'], ['inline', 'he'], ['beside', 'he']] as const) {
      const page = await open(place, '/goal/ring', layout, language);
      const proof = page.locator('.goal-proofs[data-proven] li:visible').filter({ has: page.locator('.goal-proof-about > code') }).first();
      await proof.waitFor();
      await proof.locator('code').evaluateAll((all, text) => { for (const one of all.slice(0, 2)) one.textContent = text; }, command);
      const lines = await proof.locator('.goal-proof-about').evaluate((one) => one.getBoundingClientRect().height / parseFloat(getComputedStyle(one).lineHeight));
      expect(Math.round(lines), `${place.name} ${layout} ${language}`).toBe(2);
      await fits(page, '.goal-proofs[data-proven]:visible', false);
      await seen(page, `proof-${place.name}-${layout}-${language}`);
      await proof.locator('summary').click();
      const whole = proof.locator('.goal-proof-command');
      expect(await whole.evaluate((one) => one.scrollHeight - one.clientHeight)).toBeLessThanOrEqual(1);
      expect((await whole.boundingBox())!.height).toBeGreaterThan((await proof.locator('.goal-proof-about').boundingBox())!.height);
      await seen(page, `proof-open-${place.name}-${layout}-${language}`);
      await page.context().close();
    }
  }
});
