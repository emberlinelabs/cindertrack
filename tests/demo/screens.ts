// Every screen of the app and the way to it, for `sheets.ts`. Found by addresses and names in the code, never by words: they are looked at in
// sixteen languages.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { newId } from '../../protocol/ids.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import type { AppUpdate } from '../../web/frame/desktop.ts';
import { showMachines, showSignedOut } from './machines.ts';
import { asked, quay } from './told.ts';
import { openWorld, type World } from './world.ts';
import { until } from '../../core/chats/tests/world.ts';

export interface Known {
  world: World;
  chat(title: string): string;
  goal(title: string): string;
  project(name: string): string;
  schedule: string;
}
export interface Screen {
  at(known: Known): string;
  /** What has to stand there before the picture is taken. */
  waits?: string;
  then?(page: Page, known: Known): Promise<unknown>;
  /** The window grows to all that can be scrolled to. */
  isTall?: true;
  /** `out`: nobody is signed in. `bare`: in a world with nothing in it. `away`: the core goes down while one looks. `ssh`: in the world of `over-ssh.ts`. `accounts`: in that of `accounts.ts`. */
  how?: 'out' | 'bare' | 'away' | 'ssh' | 'accounts';
  /** Made anew in each language, because the core writes its words down. */
  isMade?: string;
  only?: 'desk' | 'phone';
}

const press = (selector: string, which: 'first' | 'last' = 'first') => (page: Page) => page.locator(selector).filter({ visible: true })[which]().click();
const settings = (page: string): Screen => ({ at: () => `/settings/${page}`, waits: '.leaf h1', isTall: true });
async function openWorkflow(page: Page): Promise<void> {
  // In `track` the head stands on the line.
  await press(':is(.talk, .track-head) header [aria-haspopup="menu"]', 'last')(page);
  await press('[role="menuitem"]:has(.lucide-ellipsis)')(page);
  await press('[role="menuitem"]:has(.lucide-workflow)')(page);
  await page.locator('.chat-workflow .workflow-card').first().waitFor();
}
async function workflowOfGoal(page: Page): Promise<void> {
  await page.route('**/api/goals/*', async (route) => {
    const goal = await (await route.fetch()).json();
    if (!goal.proofs) return route.fulfill({ json: goal });
    const tests = goal.proofs.find((one: { kind: string }) => one.kind === 'tests') ?? { kind: 'tests', text: '', old: false, chatId: null };
    const shown = [['tests', false], ['tests', false], ['tests', true], ['read', false], ['tests', true], ['read', true]] as const;
    const proofs = shown.map(([kind, ok], at) => ({ ...tests, kind, ok, old: false, id: `p${at}`, at: at + 1, round: 1, ...(kind === 'read' && { found: 1, fixed: ok ? 1 : 0 }) }));
    await route.fulfill({ json: { ...goal, proofs, files: [...goal.files, { path: 'src/login.ts', added: 240, removed: 12 }] } });
  });
  await openWorkflow(page);
  await page.locator('.workflow-seen').first().waitFor();
  await press('.workflow-card:has(.lucide-terminal)')(page);
}
async function twoAgents(page: Page, card = '.workflow-cases .workflow-card'): Promise<void> {
  await press(card)(page);
  const picks = page.locator('.workflow-set .model-pick');
  if ((await picks.count()) === 0) await page.locator('.workflow-set .choice label').nth(1).click();
  await picks.first().waitFor();
  if ((await picks.count()) < 2) await press('.workflow-set .leaf-acts .button:has(> .lucide-plus)')(page);
  await picks.nth(1).waitFor();
}
/** One workflow of one's own, made by the first picture from the sample that is offered first. */
const workflow = (then?: (page: Page) => Promise<unknown>): Screen => ({
  ...settings('work'), waits: '.levels',
  async then(page) {
    if ((await page.locator('.level-own').count()) > 0) await press('.level-own .button')(page);
    else {
      await press('.leaf-acts .button:has(> .lucide-plus)')(page);
      await press('[role="menuitem"]')(page);
    }
    await page.locator('.workflow-cases').first().waitFor();
    await then?.(page);
  },
});
/** The same chat as it was left by the picture before: with the button that lets it go on (`plain`), or the one that takes that back (`bare`). */
const stoppedByLimit = (kind: 'plain' | 'bare'): Screen => ({
  at: ({ chat }) => `/chat/${chat('Every boat of the year')}`, waits: '.composer .blocked .button',
  async then(page) {
    const button = page.locator('.composer .blocked .button');
    if ((await button.getAttribute('data-kind')) !== kind) await button.click();
    await button.and(page.locator(`[data-kind="${kind}"]`)).waitFor();
  },
});
/** Where nothing is added, as in a new installation; `isGoal`: with the words made a goal. In a project of its own, for the box remembers both. */
const plain = (project: string, isGoal = false): Screen => ({
  at: (known) => `/new?in=${known.project(project)}`, waits: '.home-how .pick',
  async then(page) {
    await press('.home-how .pick', 'last')(page);
    await press('.pick-sheet [role="menuitemradio"]')(page);
    const button = page.locator('.composer > .place [aria-pressed]');
    if (isGoal && (await button.getAttribute('aria-pressed')) === 'false') await button.click();
    if (isGoal) await page.locator('.as-goal').waitFor();
  },
});
/** As in the window of the desktop app, which brings its own newer version; only this address is given its bridge. */
const inApp = (next: Partial<NonNullable<AppUpdate['next']>>, endsWork = false, on?: string): Screen => ({
  at: (known) => (on ? `/chat/${known.chat(on)}` : '/settings/server'), waits: on ? '.transcript' : '.leaf h1', ...(!on && { isTall: true }),
  async then(page) {
    const now: AppUpdate = { byItself: true, endsWork, next: { version: '1.0.0', step: 'ready', share: 0, why: null, ...next } };
    await page.addInitScript((now) => {
      if (location.search !== `?${now.next!.step}`) return;
      Object.assign(window, { cindertrack: { update: async () => now, rings: async () => true, count: async () => {}, notify: async () => {} } });
    }, now);
    await page.goto(new URL(`?${now.next!.step}`, page.url()).href);
    await page.getByText('1.0.0').first().waitFor();
  },
});
const beside = (title: string, view: string, waits: string, file?: string): Screen => ({ at: ({ chat }) => `/chat/${chat(title)}/${view}${file ? `?path=${encodeURIComponent(file)}` : ''}`, waits });

/** In the order of the list. */
const settingsPages = ['agent-claude', 'agent-codex', 'add-agent', 'work', 'look', 'notifications', 'chat', 'presets', 'commands', 'keys', 'projects', 'outside', 'rules', 'tools', 'skills', 'servers', 'instructions', 'helpers', 'hooks', 'plugins', 'copies', 'devices', 'people', 'machines', 'api', 'webhooks', 'server', 'space'];
/** One without a chat has no address that is known before. The panel may lie over the line that leads there, as the picture before has left it. */
const ownSubagent = (nth: number): Screen => ({ at: ({ chat }) => `/chat/${chat('The busiest pier')}`, waits: '.background', then: (page) => page.locator(`.background li:nth-child(${nth}) a.who`).dispatchEvent('click') });
/** One of the other views of Flow, in a style that has them. Each picture begins with the first again. */
const flowView = (nth: number) => async (page: Page): Promise<void> => {
  const choices = page.locator('.flow-views label');
  if (await choices.first().waitFor({ timeout: 2_000 }).then(() => true, () => false)) await choices.nth(nth).click();
};
export const scenes = ['forge', 'horizon', 'rift', 'track', 'bend', 'lagoon', 'workbench', 'none'];

export const screens: Record<string, Screen> = {
  list: { at: () => '/', waits: '.chat-line' },
  new: { at: ({ project }) => `/new?in=${project('harbour-board')}`, waits: '.composer' },
  'new-workflow': { at: ({ project }) => `/new?in=${project('harbour-board')}`, waits: '.composer', then: press('.pick:has(.lucide-gauge)') },
  'new-plain': plain('seed-ledger'),
  'new-goal': plain('paper-kites', true),
  working: { at: ({ chat }) => `/chat/${chat('A quicker board')}`, waits: '.transcript table' },
  /** Beside that chat at work: a second question after an answer, and a picture that waits for a third. */
  aside: {
    at: ({ chat }) => `/chat/${chat('A quicker board')}`, waits: '.transcript table',
    async then(page) {
      // The picture before has left one there.
      if ((await page.locator('.aside').count()) > 0) {
        await page.locator('.aside header .button').click();
        await page.locator('.aside').waitFor({ state: 'detached' });
      }
      await page.keyboard.press('a');
      const field = page.locator('.aside textarea');
      for (const question of ['Which file holds the clock of the departures?', 'And who changed it last?']) {
        await field.fill(question);
        await page.locator('.aside form .button').last().click();
        await page.locator('.aside article', { hasText: question }).last().locator('.prose').waitFor();
        await page.locator('.aside footer .button:not([aria-disabled="true"])').first().waitFor();
      }
      await field.fill('What does this picture show?');
      await page.locator('.aside input[type="file"]').setInputFiles('docs/pictures/control-night.webp');
      await page.locator('.aside .attachments img').last().waitFor();
    },
  },
  context: { at: ({ chat }) => `/chat/${chat('A quicker board')}`, waits: '.transcript table', async then(page) {
    // On a phone it stands behind the plus.
    if (await page.locator('.composer .context-word').first().isVisible()) await press('.composer .context-word')(page);
    else { await press('.composer .button:has(> .lucide-plus)')(page); await press('[role="menuitem"]:has(.lucide-gauge)')(page); }
    await page.locator('.context-card').waitFor({ timeout: 2_000 }).catch(() => {}); } },
  /** What only some styles have: in the others the page stands as it is without it. */
  now: { at: ({ chat }) => `/chat/${chat('Why the board is empty at night')}`, waits: '.transcript pre', async then(page) { if (await page.locator('.now-pill').waitFor({ timeout: 3_000 }).then(() => true, () => false)) { await press('.now-pill')(page); await page.locator('.now-card article').waitFor(); } } },
  /** Three hours later: nobody was at a screen meanwhile. */
  'new-away': { at: ({ project }) => `/new?in=${project('harbour-board')}`, waits: '.composer', async then(page, { world }) {
    if ((await page.locator('.away-card').count()) === 0) { await page.goto('about:blank'); await world.pass(3); await page.goto(`${world.address}/new`); await page.locator('.composer').waitFor(); }
    await page.locator('.away-card li').first().waitFor({ timeout: 3_000 }).catch(() => {});
  } },
  'flow-steps': { ...beside('A quicker board', 'flow', '.flow-agent'), then: flowView(1) },
  'flow-costs': { ...beside('A quicker board', 'flow', '.flow-agent'), then: flowView(2) },
  'statistics-days': { ...settings('stats'), waits: '.stats', async then(page) { const own = page.locator('.stats-choose .button:has(.lucide-calendar-days)'); if (await own.waitFor({ timeout: 2_000 }).then(() => true, () => false)) { await own.click(); await page.locator('.own-range').waitFor(); } } },
  /** Somebody else has changed two of its files by hand beside it: in the lines that the chat changed, and at the end of another. */
  worktrees: { ...beside('A quicker board', 'changes', '.git-views'), async then(page, { world }) {
    const other = path.join(world.work, 'harbour-board-by-hand');
    if (!existsSync(other)) {
      execFileSync('git', ['worktree', 'add', '-q', '-b', 'by-hand', other], { cwd: path.join(world.work, 'harbour-board') });
      writeFileSync(path.join(other, 'src/departures.js'), 'export const nextDepartures = () => [];\n');
      appendFileSync(path.join(other, 'test/rows.test.js'), '// More to come\n');
    }
    await page.locator('.git-views label:has([value="trees"])').click(); await page.locator('.git-rows .tree').first().waitFor(); await page.locator('.overlap-card').waitFor({ timeout: 2_000 }).catch(() => {});
  } },
  /** No chat of this world has many turns: the one it has comes again and again, with other numbers. */
  turns: { ...beside('Seeds that get too old', 'changes', '.git-views'), async then(page) {
    await page.route('**/api/chats/*/turns', async (route) => {
      const { turns: [one] } = await (await route.fetch()).json();
      const lines = [[31, 1], [4, 9], [0, 0], [120, 14], [12, 12], [2, 60], [45, 3], [8, 0], [0, 7]];
      await route.fulfill({ json: { turns: lines.map(([added, removed], at) => ({ ...one, id: `${one.id}${at}`, at: one.at + at * 600_000, to: one.to + at * 600_000 + at * 20_000, how: at === 5 ? 'stopped' : 'done', changes: added || removed ? one.changes : [], counts: one.changes.map(({ path }: { path: string }, nth: number) => ({ path, added: nth ? 0 : added, removed: nth ? 0 : removed })) })) } });
    });
    const its = page.locator('.git-views label:has([value="turns"])');
    if (!(await its.waitFor({ timeout: 2_000 }).then(() => true, () => false))) return;
    await its.click();
    await page.locator('.turns-page ol .fold > button').nth(1).click();
    if (await page.locator('.turns-page .steps > span').first().isVisible()) await page.locator('.turns-page .steps > span').nth(3).hover();
  } },
  done: { at: ({ chat }) => `/chat/${chat('Why the board is empty at night')}`, waits: '.transcript pre' },
  'done-open': { waits: '.turn-fold', at: ({ chat }) => `/chat/${chat('Seeds that get too old')}`, async then(page) { await press('.turn-fold .fold > button')(page); await page.locator('.turn-sum').waitFor({ timeout: 2_000 }).catch(() => {}); } },
  permission: { at: ({ chat }) => `/chat/${chat('The boats of today')}`, waits: '.ask-card' },
  choose: { at: ({ chat }) => `/chat/${chat('A colour for the board')}`, waits: '.ask-card' },
  tests: { at: ({ chat }) => `/chat/${chat('Tests of the board')}`, waits: '.background .share-bar' },
  'agent-screen': { at: () => '/', async then(page, { world }) {
    const id = world.chats().find(({ title }) => title === quay.title)?.id ?? await world.beginChat(await world.project('harbour-board'), 'claude', quay.wish);
    await world.act({ type: 'name', chatId: id, title: quay.title });
    await page.goto(new URL(`/chat/${id}`, page.url()).href);
    // Where it opens in the talk, the last one stands open by itself.
    await page.locator('.surface-mention, .surface-opened .tools').first().waitFor();
    const fold = page.locator('.surface-opened .tools .lucide-chevron-up');
    if (await fold.isVisible()) await fold.click();
    await page.locator('.surface-mention').scrollIntoViewIfNeeded();
  } },
  pictures: { at: ({ chat }) => `/chat/${chat('A picture for the front page')}`, waits: '.transcript' },
  'goal-working': { at: ({ goal }) => `/goal/${goal('The board reads fewer rows')}` },
  'goal-asks': { at: ({ goal }) => `/goal/${goal('A picture for the front page')}` },
  'goal-ready': { at: ({ goal }) => `/goal/${goal('Warn before a seed gets too old')}` },
  /** As if it had been sent back once. */
  'goal-rounds': { at: ({ goal }) => `/goal/${goal('Warn before a seed gets too old')}`, async then(page) {
    await page.route('**/api/goals/*', async (route) => {
      const goal = await (await route.fetch()).json();
      if (!goal.turns) return route.fulfill({ json: goal });
      const again = <T extends { round: number; kind?: string }>(all: T[]) => [...all, ...all.map((one) => ({ ...one, ...('id' in one && { id: `${one.id}2` }), round: 2 }))];
      await route.fulfill({ json: { ...goal, round: 2, turns: again(goal.turns), proofs: again(goal.proofs).map((one) => (one.round === 1 && one.kind === 'read' ? { ...one, ok: false, found: 2, fixed: 0 } : one)) } });
    });
    await page.reload();
    await page.locator('.goal-loop').waitFor({ timeout: 2_000 }).catch(() => {});
  } },
  goals: { at: ({ chat }) => `/chat/${chat('Seeds that get too old')}/goals` },
  all: { at: () => '/goals' },
  helper: { at: ({ chat }) => `/chat/${chat('odd-days')}` },
  subagent: { at: ({ chat }) => `/chat/${chat('A quicker board')}/agent?path=${chat('odd-days')}`, waits: '.composer' },
  'subagent-menu': { at: ({ chat }) => `/chat/${chat('A quicker board')}/agent?path=${chat('odd-days')}`, waits: '.panel .composer', then: press('.panel .panel-open'), only: 'desk' },
  'subagent-own': ownSubagent(1),
  'subagent-asks': ownSubagent(2),
  changes: beside('Seeds that get too old', 'changes', '.panel-body *'),
  /** One of its files left out. */
  commit: { ...beside('A quicker board', 'changes', '.panel-body .panel-head .button'), async then(page) {
    await press('.panel-body .panel-head > .button')(page);
    await press('.changed-files [role="checkbox"], .changed-files input')(page);
  } },
  difference: beside('Seeds that get too old', 'changes', '.panel-body *', 'src/expiry.js'),
  files: beside('Why the board is empty at night', 'files', '.panel-body *'),
  file: beside('Why the board is empty at night', 'files', '.panel-body *', 'src/departures.js'),
  terminal: beside('Why the board is empty at night', 'terminal', '.xterm'),
  flow: beside('A quicker board', 'flow', '.flow-agent'),
  schedules: { at: () => '/schedules' },
  schedule: { at: ({ schedule }) => `/schedules/${schedule}` },
  /** After many a morning: the one run it has comes again and again, with other times and ends. */
  'schedule-runs': { at: ({ schedule }) => `/schedules/${schedule}`, async then(page) {
    await page.route('**/api/rounds/*/runs*', async (route) => {
      const { runs: [one], ...rest } = await (await route.fetch()).json();
      const took = [16, 20, 90, 0, 35, 240, 60, 22, 18, 0, 130, 45, 30, 28];
      await route.fulfill({ json: { ...rest, runs: took.map((seconds, at) => ({ ...one, id: `${one.id}${at}`, dueAt: one.dueAt - at * 86_400_000, beganAt: seconds ? one.beganAt - at * 86_400_000 : null, endedAt: seconds ? one.beganAt - at * 86_400_000 + seconds * 1000 : null, how: seconds === 0 ? 'missed' : at === 5 ? 'failed' : 'done' })) } });
    });
    await page.reload();
    await page.locator('.runs .run').nth(3).waitFor();
    await page.locator('.run-line').waitFor({ timeout: 2_000 }).catch(() => {});
  } },
  'schedule-new': { at: () => '/schedules/new' },
  statistics: { ...settings('stats'), waits: '.stats' },
  finder: { at: () => '/', waits: '.chat-line', async then(page) { await page.keyboard.press('Meta+k'); await page.locator('dialog input, [popover] input').filter({ visible: true }).first().fill('board'); } },
  'chat-menu': { at: ({ chat }) => `/chat/${chat('Seeds that get too old')}`, waits: '.transcript', then: press('.talk header [aria-haspopup="menu"]', 'last') },
  'model-menu': { at: ({ chat }) => `/chat/${chat('Seeds that get too old')}`, waits: '.composer', then: press('.composer .set .over-of:nth-of-type(2) > button') },
  trust: { at: ({ project }) => `/new?in=${project('tide-clock')}`, waits: '.trust-card' },
  credits: { at: ({ chat }) => `/chat/${chat('Opening times for the winter')}`, waits: '.ask-card', isMade: asked.spent },
  limit: stoppedByLimit('plain'),
  'limit-goes-on': stoppedByLimit('bare'),
  'sign-in': { at: () => '/', waits: '.sign-in', how: 'out' },
  empty: { at: () => '/', waits: 'h1', how: 'bare' },
  'app-fetching': inApp({ step: 'fetching', share: 0.42 }),
  'app-ready': inApp({ step: 'ready' }, true),
  'app-failed': inApp({ step: 'failed', why: 'SHA256SUMS.txt: 404 Not Found' }),
  'card-fetching': inApp({ step: 'fetching', share: 0.86 }, false, 'Why the board is empty at night'),
  'card-ready': inApp({ step: 'ready' }, false, 'Why the board is empty at night'),
  away: { at: ({ chat }) => `/chat/${chat('Why the board is empty at night')}`, waits: '.transcript pre', how: 'away' },
  'ssh-way': {
    ...settings('machines'), waits: '.machine', how: 'ssh',
    async then(page) { await press('.machine [aria-haspopup="menu"]')(page); await page.locator('[role="menuitem"]').filter({ visible: true }).nth(-2).click(); await page.locator('.machine [type="radio"]').first().waitFor(); },
  },
  'ssh-new': { at: ({ project }) => `/new?in=${project('shop')}`, waits: '.home-box > small', how: 'ssh' },
  'ssh-permission': { at: ({ chat }) => `/chat/${chat('A price for each apple')}`, waits: '.ask-card', how: 'ssh' },
  'ssh-done': { at: ({ chat }) => `/chat/${chat('The cart counts')}`, waits: '.transcript', how: 'ssh' },
  'ssh-changes': { ...beside('The cart counts', 'changes', '.over-ssh'), how: 'ssh' },
  'ssh-files': { ...beside('The cart counts', 'files', '.panel-body *', 'src/cart.py'), how: 'ssh' },
  'accounts-model': {
    at: ({ project }) => `/new?in=${project('')}`, waits: '.model-pick', how: 'accounts',
    async then(page) { await press('.model-pick')(page); await press('.model-sheet .head .button')(page); },
  },
  'accounts-chat': { at: ({ chat }) => `/chat/${chat('A sign for the new pier')}`, waits: '.model-pick', then: press('.model-pick'), how: 'accounts' },
  'accounts-plans': { at: ({ chat }) => `/chat/${chat('A sign for the new pier')}`, waits: '.usage-gauge', then: press('.usage-gauge'), how: 'accounts', only: 'desk' },
  'settings-accounts': { ...settings('agent-antigravity'), how: 'accounts' },
  'settings-accounts-new': { ...settings('agent-antigravity'), then: press('.leaf-part > header .button:has(> .lucide-plus)'), how: 'accounts' },
  'settings-accounts-project': { ...settings(''), at: ({ project }) => `/settings/projects:${project('')}`, how: 'accounts' },
  'settings-accounts-stats': { ...settings('stats:antigravity'), waits: '.stats', how: 'accounts' },
  ...Object.fromEntries(settingsPages.map((page) => [`settings-${page}`, { ...settings(page), ...(page === 'keys' && { only: 'desk' as const }) }])),
  // "Plan and delegate" before anything is chosen, and with a review that still has no model.
  'settings-plan': { ...settings('work:set-up'), waits: '.plan-setup .workflow-card' },
  'settings-plan-half': {
    ...settings('work:set-up'), waits: '.plan-setup .workflow-card',
    async then(page) {
      await press('.plan-setup .model-pick')(page);
      await page.locator('.model-sheet [role="tab"]').nth(1).click();
      await page.locator('.model-sheet [role="menuitemradio"]').first().click();
      await page.keyboard.press('Escape');
      await press('.plan-setup .plan-build > .plan-more .button')(page);
      await press('.plan-setup li:not(.plan-build) > .plan-more .button')(page);
    },
  },
  // More than have room beside each other.
  'settings-plan-many': {
    ...settings('work:set-up'), waits: '.plan-setup .workflow-card',
    async then(page) { for (let more = 0; more < 4; more++) await press('.plan-setup .plan-build > .plan-more .button')(page); },
  },
  /** That of one chat alone. */
  'chat-workflow': { at: ({ chat }) => `/chat/${chat('A quicker board')}`, waits: '.transcript', then: openWorkflow },
  /** With a goal on it: as if its tests had failed twice and its review once, and its change were a large one. */
  'chat-workflow-goal': { at: ({ chat }) => `/chat/${chat('Seeds that get too old')}`, waits: '.transcript', then: workflowOfGoal },
  'chat-workflow-costs': {
    at: ({ chat }) => `/chat/${chat('Seeds that get too old')}`, waits: '.transcript',
    async then(page) { await workflowOfGoal(page); await page.locator('.flow-costs li').last().scrollIntoViewIfNeeded(); },
  },  'settings-workflow': workflow(),
  'settings-workflow-step': workflow(press('.workflow-cases .workflow-card')),
  'settings-workflow-run': workflow(press('.workflow-card:has(.lucide-terminal)')),
  'settings-workflow-branch': workflow(press('.workflow-sheet > .workflow-steps > li:has(> .workflow-cases) .workflow-card')),
  'settings-workflow-fit': { ...workflow(press('.workflow-zoom > .button')), only: 'desk' },
  // Two agents of the person's own choice at the first check, and the sheet that chooses the second one.
  'settings-workflow-agents': workflow((page) => twoAgents(page)),
  'settings-workflow-model': workflow(async (page) => { await twoAgents(page); await press('.workflow-set .model-pick', 'last')(page); await page.locator('.model-sheet .foot, .model-sheet [role="slider"]').first().waitFor(); }),
  // A branch in the second way of the branch, with a question in its first way.
  'settings-workflow-nested': workflow(async (page) => {
    if ((await page.locator('.workflow-cases .workflow-cases').count()) > 0) return;
    const second = page.locator('.workflow-cases > section').nth(1);
    const add = async (place: ReturnType<Page['locator']>, kind: string) => { await place.hover(); await place.locator('.button').click(); await page.locator(`[role="menuitem"]:has(.lucide-${kind})`).filter({ visible: true }).click(); };
    await add(second.locator('.workflow-out > .workflow-place').first(), 'split');
    await page.locator('.workflow-cases .workflow-cases').waitFor();
    await add(second.locator('.workflow-cases .workflow-out > .workflow-place').first(), 'message-circle-question-mark');
    await page.mouse.move(0, 0);
  }),
  // One step of each kind behind each other, with agents of the person's own choice.
  'settings-workflow-kinds': workflow(async (page) => {
    if ((await page.locator('.workflow-number').count()) > 0) return;
    const add = async (at: number, kind: string, which: 'first' | 'last' = 'first') => { const place = page.locator('.workflow-sheet > .workflow-steps > li > .workflow-place').nth(at); await place.hover(); await place.locator('.button').click(); await page.locator(`[role="menuitem"]:has(.lucide-${kind})`).filter({ visible: true })[which]().click(); };
    await add(1, 'message-circle-question-mark');
    await add(1, 'gauge');
    await add(1, 'users', 'last');
    await add(1, 'users');
    await page.locator('.workflow-number').first().waitFor();
    await twoAgents(page, '.workflow-sheet > .workflow-steps > li:nth-child(3) .workflow-card');
    await page.mouse.move(0, 0);
  }),
  'settings-machines': { ...settings('machines'), then: (page) => showMachines(page) },
  'settings-machine-sign-in': { ...settings('machines'), then: (page) => showMachines(page, true) },
  'settings-projects-all': settings('projects:all'),
  'settings-work-skill': { ...settings('work:lean'), waits: '.cm-editor' },
  'settings-project': { ...settings(''), at: ({ project }) => `/settings/projects:${project('harbour-board')}` },
  'settings-list': { at: () => '/settings', waits: '.settings-pages a', isTall: true, only: 'phone' },
  // What stands there only after a press: the rare rest of a page, a form for a new one, the question before signing out. In that order of a page's buttons.
  'settings-agent-claude-more': { ...settings('agent-claude'), then: press('.leaf > .fold > button') },
  'settings-agent-claude-out': { ...settings('agent-claude'), then: press('.leaf-part:nth-of-type(2) .leaf-line .button:not([data-kind="bare"])') },
  'settings-look-more': { ...settings('look'), then: press('.leaf > .fold > button') },
  'settings-api-new': { ...settings('api'), then: press('.leaf-part > header .button:has(> .lucide-plus)') },
  'settings-servers-new': { ...settings('servers'), then: press('.leaf-part > header .button:has(> .lucide-plus)') },
  'settings-projects-none': { ...settings('projects'), how: 'bare' },
  // With one project chosen: what a change holds for then.
  ...Object.fromEntries(['work', 'tools', 'skills'].map((page) => [`settings-${page}-one`, { ...settings(page), at: ({ project }: Known) => `/settings/${page}?in=${project('harbour-board')}` }])),
  'signed-out': { at: ({ project }) => `/new?in=${project('harbour-board')}`, waits: '.composer', then: showSignedOut },
};

/** The made-up world, and what else is needed to see every screen. */
export async function openFull(folder: string): Promise<Known> {
  const world = await openWorld(folder);
  try {
    const { act, ask, beginChat } = world;
    const harbour = await world.project('harbour-board');
    const named = async (title: string, project: string, adapter: string, model: string, text: string) => {
      const chatId = await beginChat(project, adapter, text, { options: { model, effort: 'medium' } });
      await until(`"${title}" asks`, () => world.chat(chatId)?.state === 'asking');
      await act({ type: 'name', chatId, title });
    };
    await named('The boats of today', harbour, 'claude', 'opus', asked.allow);
    await named('A colour for the board', harbour, 'codex', 'gpt', asked.choose);
    await named('The busiest pier', harbour, 'claude', 'opus', asked.own);
    // Of the agent that leads on no other screen: that its plan is used up stands in each of its chats.
    const full = await beginChat(harbour, 'pi', asked.full);
    await act({ type: 'send', chatId: full, message: { id: newId(), text: 'And those of the year before', files: [] } });
    await until('the end of the plan', () => world.chat(full)?.queueHeld);
    await act({ type: 'name', chatId: full, title: 'Every boat of the year' });
    const tested = await beginChat(harbour, 'claude', asked.tests);
    await until('the tests to run', () => world.chat(tested)?.background.length);
    await act({ type: 'name', chatId: tested, title: 'Tests of the board' });
    await ask('/api/credits/key', { agent: 'claude', key: 'made-up-key-7KQ2' });
    await ask('/api/credits', { agent: 'claude', how: 'ask', given: 100, bound: 40 });
    // One of each thing that is added in the settings.
    await ask('/api/agents/presets', { name: 'Careful reader', note: 'For what goes to the harbour office', adapter: 'claude', model: 'opus', effort: 'high', permission: 'ask' });
    await ask('/api/rules', { of: 'command', how: 'ask', text: 'git push', projectId: null });
    await ask('/api/rules', { of: 'file', how: 'refuse', text: '.env', projectId: harbour });
    await ask('/api/keys', { name: 'Nightly build', projects: [harbour], repositories: ['harbour/tide-tables'], budget: 0.05, waitMinutes: 60, push: true, endsAt: null });
    await ask('/api/webhooks', { id: null, address: 'http://127.0.0.1:9/hooks/harbour', events: ['needs-you', 'ready'], words: false, on: false });

    // What stands in the agents' own files, for the pages about them.
    const skill = (name: string, what: string) => `---\nname: ${name}\ndescription: ${what}\n---\n\n${what}\n`;
    const servers = { harbour: { command: 'node', args: ['/opt/harbour/server.js', '--read-only'] }, weather: { type: 'http', url: 'https://weather.example/mcp' } };
    for (const [file, text] of Object.entries({
      '.claude/skills/timetable/SKILL.md': skill('timetable', 'How the timetable is read, which pier is which, and what a new row needs before it may be added.'),
      '.claude/skills/plain-words/SKILL.md': skill('plain-words', 'Short sentences for signs and notices.'),
      '.codex/skills/timetable/SKILL.md': skill('timetable', 'How the timetable is read, which pier is which, and what a new row needs before it may be added.'),
      '.claude/agents/proof-reader.md': '---\nname: proof-reader\ndescription: Reads a text aloud and marks where one stumbles\nmodel: sonnet\n---\n\nRead slowly.\n',
      '.claude/CLAUDE.md': '# How I like it\n\nSmall steps, and say what you left out.\n',
      '.codex/AGENTS.md': '# How I like it\n\nSmall steps.\n',
      '.claude.json': JSON.stringify({ mcpServers: servers }),
      '.codex/config.toml': '[mcp_servers.harbour]\ncommand = "node"\nargs = ["/opt/harbour/server.js"]\n',
    })) {
      const at = path.join(world.folder, 'home', file);
      mkdirSync(path.dirname(at), { recursive: true });
      writeFileSync(at, text);
    }

    const clock = path.join(world.work, 'tide-clock');
    mkdirSync(path.join(clock, '.claude'), { recursive: true });
    writeFileSync(path.join(clock, '.claude/settings.json'), JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'npx prettier --write "$CLAUDE_FILE_PATH"' }] }] }, env: { TIDE_STATION: 'saltby' } }, null, 2));
    writeFileSync(path.join(clock, '.mcp.json'), JSON.stringify({ mcpServers: { tides: { command: 'node', args: ['tools/tides-server.js', '--station', 'saltby'] } } }, null, 2));
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: clock });
    await ask('/api/projects', { kind: 'folder', path: clock });

    const night = world.chats().find(({ title }) => title === 'Why the board is empty at night')!;
    await ask('/api/shells', { projectId: harbour, chatId: night.id, line: 'git log --oneline --stat | head -20' });
    const { projects } = await ask<{ projects: ProjectLine[] }>('/api/projects');
    const { schedules } = await ask<{ schedules: { id: string; name: string }[] }>('/api/rounds');
    const idOf = (what: string, one: { id: string } | undefined) => { if (!one) throw new Error(`There is no ${what} in the made-up world`); return one.id; };
    return {
      world, schedule: idOf('schedule', schedules[0]),
      chat: (title) => idOf(`chat "${title}"`, world.chats().findLast((one) => one.title === title)),
      goal: (title) => idOf(`goal "${title}"`, world.goals().find((one) => one.title === title)),
      project: (name) => idOf(`project "${name}"`, projects.find((one) => one.name === name)),
    };
  } catch (error) {
    await world.stop();
    throw error;
  }
}

/** The chat of a screen that the core has to write in the language of now. */
export async function makeChat({ world }: Known, title: string, text: string): Promise<void> {
  const before = world.chats().find((one) => one.title === title && !one.archivedAt);
  if (before) await world.act({ type: 'archive', chatId: before.id, archived: true });
  const chatId = await world.beginChat(await world.project('harbour-board'), 'claude', text, { options: { model: 'opus', effort: 'medium' } });
  await until(`"${title}" asks`, () => world.chat(chatId)?.state === 'asking');
  await world.act({ type: 'name', chatId, title });
  await until(`the name "${title}"`, () => world.chat(chatId)?.title === title);
}
