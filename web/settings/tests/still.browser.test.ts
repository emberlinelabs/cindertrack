// @vitest-environment node
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, webkit, type Browser, type Locator, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ShapeSchema, type SettingName, type SettingsAnswer } from '../../../protocol/services.ts';
import { settings, values } from './help.ts';

let vite: ViteDevServer;
const browsers: Partial<Record<'desk' | 'phone', Browser>> = {};
beforeAll(async () => {
  const root = path.join(import.meta.dirname, '../..');
  vite = await createServer({
    root, configFile: path.join(root, '../vite.config.ts'), cacheDir: path.join(root, '../node_modules/.vite-still'), logLevel: 'error', server: { port: 0, hmr: false },
    optimizeDeps: { entries: ['**/*.{ts,tsx}', '!**/tests/**', '!dist/**'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime'] },
  });
  await vite.listen();
  // Safari has no scroll anchoring that would hide what moves.
  [browsers.desk, browsers.phone] = await Promise.all([chromium.launch({ channel: 'chrome' }), webkit.launch()]);
}, 90_000);
afterAll(async () => {
  await Promise.all([...Object.values(browsers).map((browser) => browser.close()), vite?.close()]);
});

type Answers = Record<string, (body?: any) => unknown>;
/** The trial page has a core of its own; what it is asked at these addresses is answered here, before it. */
async function open(at: string, on: 'desk' | 'safari' | 'phone', answers: Answers, language = 'en'): Promise<Page> {
  const page = await (await browsers[on === 'desk' ? on : 'phone']!.newContext(on === 'phone' ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1440, height: 900 } })).newPage();
  page.setDefaultTimeout(15_000);
  await page.exposeFunction('answerOf', async (way: string, body?: string) => {
    const answer = answers[way];
    return answer ? JSON.stringify(await answer(body && JSON.parse(body))) : null;
  });
  await page.addInitScript(() => {
    const { answerOf } = window as unknown as { answerOf(way: string, body?: string): Promise<string | null> };
    let own = window.fetch;
    const asked = async (input: RequestInfo | URL, init?: RequestInit) => {
      const said = await answerOf(`${init?.method ?? 'GET'} ${String(input).split('?')[0]}`, init?.body ? String(init.body) : undefined);
      if (said === null) return own(input, init);
      const { status = 200, ...body } = JSON.parse(said) as { status?: number };
      return Response.json('all' in body && Array.isArray(body.all) ? body.all : body, { status });
    };
    // The page puts its own in this place, and that one is behind ours.
    Object.defineProperty(window, 'fetch', { get: () => asked, set: (next: typeof fetch) => { own = next; } });
  });
  await page.goto(`http://localhost:${(vite.httpServer!.address() as AddressInfo).port}/frame/show.html?language=${language}&at=${encodeURIComponent(at)}`);
  await page.waitForSelector('.leaf h1');
  return page;
}
const top = async (one: Locator) => Math.round((await one.boundingBox())!.y);
const isInView = async (page: Page, one: Locator) => {
  const [box, height] = [(await one.boundingBox())!, page.viewportSize()!.height];
  return box.y >= 0 && box.y + box.height <= height;
};
const kept = (start = settings()): Answers => {
  let now = start;
  return { 'GET /api/settings': () => now, 'POST /api/settings': ({ set }) => { now = { ...now, own: ['level', 'skills'], values: { ...now.values, ...set, ...(set.skills && { level: 'own' }) } }; return { ...now, moved: null }; } };
};
const both = ['desk', 'phone'] as const;

test.each(both)('on a %s a press on the pencil of a skill opens its text and leaves the switch beside it alone', { timeout: 60_000 }, async (on) => {
  const sent: unknown[] = [];
  const page = await open('/settings/work', on, {
    ...kept(settings({ skills: settings().skills.map((skill) => ({ ...skill, edited: false })) })), 'POST /api/settings': (body) => { sent.push(body); return settings(); },
    'GET /api/settings/skills/lean': () => ({ text: 'Keep it small.', version: 'v0', edited: false }),
  });
  const pencil = page.getByRole('button', { name: 'Change Lean code' });
  await pencil.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await pencil.boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await page.getByText('Keep it small.').waitFor();
  expect(sent).toEqual([]);
  await page.context().close();
});

test.each(both)('on a %s the reason of a refusal is in view beside what was pressed, and pushes nothing', { timeout: 60_000 }, async (on) => {
  const page = await open('/settings/work', on, { ...kept(settings({ values: { ...values, caps: { goal: 0.5, chat: 0.5 } } })), 'POST /api/settings': () => ({ status: 400, error: { code: 'cannot-together', text: 'A goal cannot be given more than the whole chat it belongs to.' } }) });
  const cap = page.locator('.leaf-line', { hasText: 'Each chat' }).getByRole('button');
  await cap.scrollIntoViewIfNeeded();
  const before = await top(cap);
  await cap.click();
  await page.getByRole('menuitemradio', { name: '30%', exact: true }).click();
  const why = page.getByRole('alert').filter({ hasText: 'A goal cannot be given more' });
  await why.waitFor();
  expect(await isInView(page, why)).toBe(true);
  expect(await top(cap)).toBe(before);
  await page.context().close();
});

test.each(both)('on a %s a switch that makes the set one\'s own stays under the hand', { timeout: 60_000 }, async (on) => {
  const page = await open('/settings/work', on, kept());
  const one = page.getByRole('switch', { name: /^Explain the change/ });
  await one.scrollIntoViewIfNeeded();
  const before = await top(one);
  await one.click();
  await page.locator('.level:has(:checked)', { hasText: 'Custom' }).waitFor();
  expect(await top(one)).toBe(before);
  await page.context().close();
});

test('the name of a page and its tabs stand still from tab to tab', { timeout: 60_000 }, async () => {
  const page = await open('/settings/chat', 'desk', kept());
  const at = async () => [(await page.locator('.leaf h1').boundingBox())!.x, (await page.locator('.leaf-tabs').boundingBox())!.x, await top(page.locator('.leaf-tabs'))];
  const first = await at();
  for (const name of ['Presets', 'Quick commands']) {
    await page.locator('.leaf-tabs').getByRole('link', { name }).click();
    await page.locator('.leaf-tabs [aria-current]', { hasText: name }).waitFor();
    expect(await at(), name).toEqual(first);
  }
  await page.context().close();
});

const far = { funnel: false, address: 'https://studio.tail1234.ts.net', toEnd: 'tailscale serve --https=443 off' };
const states = { 'not installed': { state: 'not-installed', funnel: false }, 'not connected': { state: 'not-connected', funnel: false }, off: { ...far, state: 'off' }, on: { ...far, state: 'on' } };
const said = { 'not installed': /^A phone reaches this computer over Tailscale/, 'not connected': /^Tailscale is installed but not connected/, off: /^Your phone will open it at/, on: /^Your phone opens it at/ };
test.each(both.flatMap((on) => Object.keys(states).map((state) => [on, state as keyof typeof states] as const)))('on a %s nothing on the page of the devices moves when Tailscale turns out to be %s', { timeout: 60_000 }, async (on, state) => {
  let answer!: () => void;
  const waits = new Promise<void>((resolve) => { answer = resolve; });
  const page = await open('/settings/devices', on, {
    ...kept(), 'GET /api/devices': () => ({ all: [{ id: 'a', name: 'Mac', createdAt: 1, seenAt: 1, here: true, rings: false, self: true }] }),
    'GET /api/reach': () => waits.then(() => states[state]), 'GET /api/wifi': () => waits.then(() => ({ state: 'off' })),
  });
  const under = page.getByRole('heading', { name: 'Devices that are signed in' });
  await page.locator('.leaf-line', { hasText: 'Mac' }).waitFor();
  const before = await top(under);
  answer();
  await page.getByRole('button', { name: 'Open it in this Wi-Fi' }).waitFor();
  await page.getByText(said[state]).waitFor();
  expect(Math.abs((await top(under)) - before)).toBeLessThanOrEqual(22);
  // What is kept free for another answer is seen only where this way is not open: a phone that came by it sees none.
  const empty = await page.locator('.way-now').first().evaluate((it) => it.getBoundingClientRect().height - it.firstElementChild!.getBoundingClientRect().height);
  if (state === 'on') expect(empty).toBeLessThanOrEqual(12);
  await page.context().close();
});

const names = Object.keys(values) as SettingName[];
/** After the first change all of it is set by hand, so that every head and every row of the page has what it can have. */
const setsAll = (start: SettingsAnswer): Answers => {
  let now = start;
  return { 'GET /api/settings': () => now, 'POST /api/settings': ({ set }) => { now = { ...now, own: names, values: { ...now.values, ...set } }; return { ...now, moved: null }; } };
};
/** The second of the second choice: the first ones bring rows with them, which stand below. */
const aChoice = '.leaf-line .choice input >> nth=5';
/** Who commits: the agent unless somebody says otherwise, so what changes something is the app. */
const theApp = '.leaf-line .choice input >> nth=4';
/** The page and what is pressed on it. */
const pressed: [page: string, what: string][] = [
  ['work', '.leaf-switch input >> nth=-1'], ['work?in=cindertrack', '.leaf-switch input >> nth=-1'], ['projects:all', theApp], ['projects:cindertrack', theApp],
  ['tools', aChoice], ['tools?in=cindertrack', aChoice], ['chat', '.leaf-switch input >> nth=-1'], ['look', '.leaf-line .choice input >> nth=1'],
];
test.each([['phone', 'en'], ['phone', 'vi'], ['phone', 'de'], ['desk', 'en']] as const)('on a %s in %s the first change on a page moves nothing: each head and each row is as high as before', { timeout: 120_000 }, async (on, language) => {
  for (const [name, what] of pressed) {
    const ofProject = name.includes('cindertrack');
    const start = settings({ costs: { saver: 0.003, balanced: 0.008 }, ...(ofProject && { all: { ...values, caps: { goal: 0.5, chat: null } } }) });
    const page = await open(`/settings/${name}`, on, setsAll(start), language);
    const one = page.locator(what);
    await one.scrollIntoViewIfNeeded();
    // Not by a span of a drawn picture: it comes over the line, sooner or later than this looks.
    const heights = () => page.evaluate(() => [...document.querySelectorAll('.leaf-part > header, .leaf-rows > :not(.levels), .level')].map((it) => `${(it.querySelector('h2, span:not([aria-hidden] *)') ?? it).textContent}: ${Math.round(it.getBoundingClientRect().height)}`));
    const [before, at] = [await heights(), await top(one)];
    await one.click();
    await page.locator(':is(.source, .leaf-back) button').first().waitFor();
    expect(await heights(), name).toEqual(before);
    expect(await top(one), name).toBe(at);
    await page.context().close();
  }
});

test('the way back in a row covers no word and nothing one presses, also in long languages', { timeout: 60_000 }, async () => {
  for (const [on, language] of [['phone', 'de'], ['phone', 'vi'], ['desk', 'de']] as const) for (const name of ['chat', 'tools', 'look']) {
    const page = await open(`/settings/${name}`, on, { ...kept(settings({ own: names })) }, language);
    await page.locator('.leaf-back button').first().waitFor();
    // The fonts have the longest words beside them, and stand folded.
    if (name === 'look') await page.locator('.leaf > .fold > button').click();
    const covered = await page.evaluate(() => [...document.querySelectorAll('.leaf-back button svg')].flatMap((arrow) => {
      const [its, row] = [arrow.getBoundingClientRect(), arrow.closest('.leaf-line, .leaf-switch')!];
      const words = [...row.querySelectorAll('span, small')].filter((it) => !it.closest('.leaf-back, .choice, button') && it.childElementCount === 0).flatMap((it) => { const range = document.createRange(); range.selectNodeContents(it); return [...range.getClientRects()]; });
      const others = [...row.querySelectorAll('.switch > input, .leaf-line-end > *')].map((it) => it.getBoundingClientRect());
      return [...words, ...others].some((it) => it.left < its.right && it.right > its.left && it.top + 3 < its.bottom && it.bottom - 3 > its.top) ? [row.textContent] : [];
    }));
    expect(covered, `${on} ${language} ${name}`).toEqual([]);
    await page.context().close();
  }
});

const refuses: Answers = { ...kept(), 'POST /api/settings': () => ({ status: 400, error: { code: 'cannot-together', text: 'This cannot be.' } }) };
const styleOf = (one: Locator) => one.evaluate((it) => { const { position, zIndex, borderTopWidth } = getComputedStyle(it); return { position, zIndex: Number(zIndex), border: Number.parseFloat(borderTopWidth) }; });

test('only a refusal, which one can close, is held in view; what lasts stays where it stands', { timeout: 60_000 }, async () => {
  const broken = { side: 'person', place: 0, file: '/home/.claude/settings.json', isOrdered: false, version: '', rows: [], trouble: 'This file cannot be read.' };
  const page = await open('/settings/agent-claude', 'desk', { ...refuses, 'GET /api/agent-files/rules': () => ({ places: [broken] }) });
  await page.getByRole('button', { name: /^Advanced/ }).click();
  const lasting = page.getByRole('alert').filter({ hasText: 'This file cannot be read.' });
  await lasting.waitFor();
  expect((await styleOf(lasting)).position).toBe('static');
  await page.context().close();

  const work = await open('/settings/work', 'desk', refuses);
  await work.getByRole('switch', { name: /^Lean code/ }).click();
  const why = work.getByRole('alert').filter({ hasText: 'This cannot be.' });
  await why.waitFor();
  // The bar over a text one writes stays at the top as well, with 2.
  expect(await styleOf(why)).toMatchObject({ position: 'sticky', zIndex: 3, border: 0 });
  // Ground and shadow are painted away then.
  await work.emulateMedia({ forcedColors: 'active' });
  expect((await styleOf(why)).border).toBeGreaterThan(0);
  await work.context().close();
});

/** A key with a place, so that its example stands there; whatever is sent to it is refused. */
const aKey = { id: 'k', name: 'CI', projects: [], repositories: ['acme/tool'], budget: 0.05, waitMinutes: 60, free: false, push: false, endsAt: null, usedAt: null, over: false, version: 'v' };
const no = () => ({ status: 400, error: { code: 'no', text: 'This cannot be.' } });

test.each(ShapeSchema.options)('in the style %s rows pass under a table head of the same ground, and the button that copies leaves the edge of a command whole', { timeout: 60_000 }, async (shape) => {
  const worn = kept(settings({ values: { ...values, shape, colours: 'computer' } }));
  const skill = { name: 'lean', about: 'x', at: [{ path: '/s', side: 'person', link: null }], version: 'v', files: [], tokens: { listed: 1, whole: 1 }, agents: [] };
  const agent = { id: 'claude', label: 'Claude', side: 'person', instructions: true, helpers: true, skillSwitch: true, plugins: true, pluginActs: null, servers: [] };
  const desk = await open('/settings/skills', 'desk', { ...worn, 'GET /api/agent-files/skills': () => ({ all: [skill] }), 'GET /api/agent-files/agents': () => ({ all: [agent] }) });
  const head = desk.locator('.leaf-rows .seen thead th').first();
  await head.waitFor();
  const grounds = () => head.evaluate((it) => [it, it.closest('.leaf-rows')!].map((one) => getComputedStyle(one).backgroundColor));
  // The sheet of a style comes a moment after the page.
  await desk.waitForFunction((shape) => shape === 'cinder' || [...document.styleSheets].some((sheet) => [...sheet.cssRules].some((rule) => rule.cssText.includes(`[data-shape="${shape}"]`))), shape);
  for (const colorScheme of ['light', 'dark'] as const) {
    await desk.emulateMedia({ colorScheme });
    const [its, card] = await grounds();
    expect(its, colorScheme).toBe(card);
  }
  await desk.context().close();

  const phone = await open('/settings/api', 'phone', { ...worn, 'GET /api/keys': () => ({ all: [aKey] }) });
  const copy = phone.locator('.code .button').first();
  await copy.waitFor();
  expect(await copy.evaluate((it) => { const { boxShadow, backgroundColor } = getComputedStyle(it); return [boxShadow, backgroundColor]; })).toEqual(['none', 'rgba(0, 0, 0, 0)']);
  await phone.context().close();
});

test.each([
  ['a rule', '/settings/rules', { 'GET /api/rules': () => ({ rules: [], own: [] }), 'POST /api/rules': no }, async (page: Page) => { await page.getByLabel('The command begins with').fill('git push'); }, 'Add the rule'],
  ['a key', '/settings/api', { 'GET /api/keys': () => ({ all: [] }), 'POST /api/keys': no }, async (page: Page) => { await page.getByLabel('Name, to know who uses it').fill('CI'); await page.getByLabel('Repositories on GitHub').fill('acme/tool'); }, 'Make the key'],
  ['an address', '/settings/webhooks', { 'GET /api/webhooks': () => ({ hooks: [], sent: [] }), 'POST /api/webhooks': no }, async (page: Page) => { await page.getByLabel('Address').fill('https://bot.example'); }, 'Save'],
  ['an agent', '/settings/add-agent', { 'POST /api/agents/own': no }, async (page: Page) => { await page.getByLabel('Name', { exact: true }).fill('Mine'); await page.getByLabel('Command', { exact: true }).fill('mine --acp'); }, 'Try and add'],
] as [string, string, Answers, (page: Page) => Promise<void>, string][])('over the keyboard of a phone the reason why %s was refused is in view, and its button can still be reached', { timeout: 60_000 }, async (_, at, answers, fill, act) => {
  const page = await open(at, 'phone', { ...kept(), ...answers });
  await page.getByRole('button', { name: 'Add…' }).first().click();
  await fill(page);
  const left = 844 - 336;
  await page.evaluate((height) => {
    for (const it of [visualViewport!, window]) Object.defineProperty(it, it === window ? 'innerHeight' : 'height', { configurable: true, get: () => height });
    visualViewport!.dispatchEvent(new Event('resize'));
  }, left);
  await page.keyboard.press('Enter');
  const why = page.getByRole('alert').filter({ hasText: 'This cannot be.' });
  await why.waitFor();
  const seen = async (one: Locator) => { const { y, height } = (await one.boundingBox())!; return y >= 0 && y + height <= left; };
  expect(await seen(why)).toBe(true);
  const button = page.getByRole('button', { name: act, exact: true });
  await button.scrollIntoViewIfNeeded();
  // At the end of the page both are there, one under the other.
  await page.locator('.talk-body').evaluate((it) => { it.scrollTop = it.scrollHeight; });
  expect([await seen(button), await seen(why)]).toEqual([true, true]);
  expect(await button.evaluate((it) => { const { x, y, width, height } = it.getBoundingClientRect(); return it.contains(document.elementFromPoint(x + width / 2, y + height / 2)); }), 'nothing lies over it').toBe(true);
  await page.context().close();
});

test.each(both)('on a %s a very long path of the data folder stays in its card, with its buttons beside it', { timeout: 60_000 }, async (on) => {
  const page = await open('/settings/space', on, { ...kept(), 'GET /api/space': () => ({ kinds: [], folder: `/srv/${'a-name-without-a-space'.repeat(12)}/data` }) });
  const card = page.locator('.leaf-rows').first();
  const [copy, open_] = [card.getByRole('button', { name: 'Copy the path' }), card.getByRole('button', { name: 'Open', exact: true })];
  await copy.waitFor();
  const edges = (one: Locator) => one.evaluate((it) => { const { left, right } = it.getBoundingClientRect(); return [left, right] as const; });
  const [from, to] = await edges(card);
  for (const one of [card.locator('code'), copy, open_]) {
    const [left, right] = await edges(one);
    expect([left >= from, right <= to, right > left]).toEqual([true, true, true]);
  }
  expect((await edges(card.locator('code')))[1]).toBeLessThanOrEqual((await edges(copy))[0]);
  expect(await page.locator('.talk-body').evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0);
  await page.context().close();
});

/** So many that the head of their list can stand anywhere on the screen. */
const many = Array.from({ length: 30 }, (_, at) => ({ id: `d${at}`, name: `Device ${at}`, createdAt: 1, seenAt: 1, here: false, rings: false, self: at === 0 }));

/** The row that was looked for, once the list below it is there and lets it stand a third down its page. */
async function foundOn(page: Page) {
  const row = page.locator('.leaf [data-found]');
  await row.waitFor();
  const third = await page.locator('.talk-body').evaluate((it) => it.getBoundingClientRect().top + it.clientHeight / 3);
  await expect.poll(async () => Math.abs((await top(row)) - third)).toBeLessThan(2);
  return row;
}

test('whoever scrolls away from a found row is left there', { timeout: 60_000 }, async () => {
  let answer!: () => void;
  const waits = new Promise<void>((resolve) => { answer = resolve; });
  const page = await open('/settings/work', 'safari', { ...kept(), 'GET /api/devices': () => ({ all: many }), 'GET /api/wifi': () => waits.then(() => ({ state: 'failed', words: 'x '.repeat(3000) })), 'GET /api/reach': () => waits.then(() => states.off) });
  await page.getByRole('searchbox').fill('that are signed in');
  await page.keyboard.press('Enter');
  await foundOn(page);
  // As the scrollbar does it: no wheel and no pointer.
  await page.locator('.talk-body').evaluate((it) => { it.scrollTop = 0; });
  await page.waitForFunction(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))); }));
  answer();
  await page.getByText('x x x').waitFor();
  expect(await page.locator('.talk-body').evaluate((it) => it.scrollTop)).toBe(0);
  await page.context().close();
});

// Chrome holds what is read by itself, Safari does not.
test.each(['desk', 'safari'] as const)('a row that was looked for stays in view when what stands over it comes later: %s', { timeout: 60_000 }, async (on) => {
  let answer!: () => void;
  const waits = new Promise<void>((resolve) => { answer = resolve; });
  const page = await open('/settings/work', on, {
    ...kept(), 'GET /api/devices': () => ({ all: many }), 'GET /api/wifi': () => waits.then(() => ({ state: 'failed', words: 'x '.repeat(3000) })), 'GET /api/reach': () => waits.then(() => states.off),
  });
  await page.getByRole('searchbox').fill('that are signed in');
  await page.keyboard.press('Enter');
  const row = await foundOn(page);
  const before = await top(row);
  answer();
  await page.getByText('x x x').waitFor();
  await expect.poll(() => top(row)).toBe(before);
  await page.context().close();
});
