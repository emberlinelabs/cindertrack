// Things a person does, in real browsers on the made-up world: `node --test tests/demo/paths.ts` (`npm run build:web` before it). Not among the
// everyday tests. Each path looks at what the person sees and at what is on the disk. A case marked `todo` shows a fault of the app that is known.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, devices as known, webkit, type Browser, type Page } from 'playwright-core';

import { until } from '../../core/chats/tests/world.ts';
import type { Page as Rows } from '../../protocol/wire.ts';
import { agy, openAgy } from './accounts.ts';
import { signsInAs, whoFile } from './agents.ts';
import { asked, greetings, laid } from './told.ts';
import { faultsIn, isNoFault } from './faults.ts';
import { openWorld, type World } from './world.ts';

type Device = 'desk' | 'phone';
const devices: Device[] = ['desk', 'phone'];
const views = {
  desk: { viewport: { width: 1440, height: 900 }, locale: 'en-US' },
  phone: { ...known['iPhone 13'], viewport: { width: 390, height: 844 }, locale: 'en-US', deviceScaleFactor: 2 },
};
const newFolder = () => realpathSync(mkdtempSync(path.join(tmpdir(), 'ct-paths-')));
const limit = { timeout: 90_000 };

let world: World;
let browsers: Record<Device, Browser>;
const folders: string[] = [];
const board = (...names: string[]) => path.join(world.work, 'harbour-board', ...names);

before(async () => {
  browsers = { desk: await chromium.launch({ channel: 'chrome' }), phone: await webkit.launch() };
  world = await openWorld(folders[folders.push(newFolder()) - 1]!);
  // Before the first page asks: how new the agents could be is asked once a day.
  writeFileSync(path.join(world.folder, 'newest.json'), JSON.stringify({ '@anthropic-ai/claude-code': '9.1.0', '@openai/codex': '9.2.0', '@earendil-works/pi-coding-agent': '9.3.0' }));
}, limit);
after(async () => {
  await Promise.all(Object.values(browsers ?? {}).map((browser) => browser.close()));
  await world?.stop();
  // Every program of a world has its folder in its command line or stands in it.
  const all = execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n');
  assert.deepEqual(folders.flatMap((folder) => [...all.filter((line) => line.includes(folder)), ...(existsSync(folder) ? [folder] : [])]), [], 'something was left');
});

/** A new browser of its own, and what went wrong in its page. */
async function open(device: Device, address: string, work: (page: Page) => Promise<void>): Promise<void> {
  const context = await browsers[device].newContext(views[device]);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const faults: string[] = [];
  page.on('pageerror', ({ message }) => { if (!isNoFault(message)) faults.push(message); });
  try {
    await page.goto(address);
    // An iPhone is told of the Home Screen before it signs in by a link.
    if (device === 'phone' && address.includes('#in=')) await page.getByRole('button', { name: 'Sign in here instead' }).click();
    await work(page);
    assert.deepEqual(faults, []);
  } catch (error) {
    const picture = path.join(tmpdir(), `ct-path-${new URL(page.url()).pathname.replaceAll('/', '-')}-${device}.png`);
    await page.screenshot({ path: picture }).catch(() => {});
    throw new Error(`${(error as Error).message}\nAt ${page.url()}, seen in ${picture}`, { cause: error });
  } finally {
    await context.close();
  }
}

/** A path at each width, on the world that is full. */
function onBoth(name: string, work: (page: Page, device: Device) => Promise<void>): void {
  for (const device of devices) test(`${name} (${device})`, limit, async () => open(device, await world.linkTo(), (page) => work(page, device)));
}

const says = (page: Page, text: string | RegExp) => page.getByRole('region', { name: 'The talk' }).getByText(text).first().waitFor();
const box = (page: Page) => page.getByRole('combobox', { name: /^Message / });
async function send(page: Page, text: string): Promise<void> {
  await box(page).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
/** The app takes no second answer right after the first, so that a double tap answers one question. A person who sees it still there presses again. */
async function answer(page: Page, name: string): Promise<void> {
  const button = page.getByRole('button', { name });
  do await button.click();
  while (!(await button.waitFor({ state: 'detached', timeout: 1_000 }).then(() => true, () => false)));
}
/** Gives back the id of the chat. */
async function begin(page: Page, text: string): Promise<string> {
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await page.getByRole('menuitem', { name: 'harbour-board' }).click();
  await send(page, text);
  await page.waitForURL(/\/chat\/\w+/);
  return new URL(page.url()).pathname.split('/')[2]!;
}
/** What the core has kept of a chat. */
async function kept(chatId: string) {
  const { items } = await world.ask<Rows>(`/api/chats/${chatId}/items?limit=200`);
  return {
    words: items.flatMap((row) => (row.kind === 'words' ? [`${row.body.who}: ${row.body.text}`] : [])),
    turns: items.flatMap((row) => (row.kind === 'turn' ? [row.body.how] : [])),
  };
}

test('what stands small on a phone has the room of a finger, and a note the width of its form (phone)', limit, async () => open('phone', await world.linkTo(), async (page) => {
  const chatOf = (title: string) => `/chat/${world.chats().find((one) => one.title === title)!.id}`;
  const goal = world.goals().find(({ title }) => title === 'The board reads fewer rows')!;
  await page.locator('.app').waitFor();
  for (const [at, name] of [
    [`/goal/${goal.id}`, 'More about this goal'], [chatOf('odd-days'), 'subagent of'], [`${chatOf('Seeds that get too old')}/changes`, 'Mark as seen'],
    [`/settings/projects:${goal.projectId}`, 'For all projects'], ['/schedules/new', 'div.field > input'],
  ] as const) {
    await page.goto(world.address + at);
    const it = name.startsWith('div') ? page.locator('.field input') : page.locator(`:is(a, button):visible`).filter({ hasText: name }).or(page.getByRole('button', { name })).or(page.getByRole('checkbox', { name }));
    await it.first().waitFor();
    const faults = await page.evaluate(faultsIn, { isPhone: true, keys: [], foreign: [] });
    assert.deepEqual(faults.filter((fault) => fault.startsWith('small') && fault.includes(name)), [], at);
  }
  // The shortest words: there was room for what one chooses beside the note, and little for the note.
  await world.ask('/api/settings', { set: { language: 'zh-CN' } });
  try {
    await page.reload();
    assert.ok((await page.getByText('如果它请求授权').boundingBox())!.width > 250, 'the note is squeezed');
  } finally {
    await world.ask('/api/settings', { set: { language: 'en' } });
  }
}));

test('each word the search of the settings has for a page leads to a row of its own there (desk)', limit, async () => open('desk', await world.linkTo('/settings'), async (page) => {
  const texts = JSON.parse(readFileSync(new URL('../../web/words/en.json', import.meta.url), 'utf8'));
  const text = (key: string): string => key.split('.').reduce((all, name) => all[name], texts);
  const [, ...entries] = readFileSync(new URL('../../web/settings/pages.tsx', import.meta.url), 'utf8').split(/\bid: (?=')/);
  const field = page.getByRole('searchbox', { name: 'Find a setting' });
  const [none, group]: string[][] = [[], []];
  for (const entry of entries) for (const [, keys] of entry.matchAll(/\b(?:holds|ofAll): \[([^\]]*)\]/g)) for (const [, key] of keys!.matchAll(/'([\w.-]+)'/g)) {
    // Those stand there only at times: with a newer version, in an installed app and not in a checkout, a key, a call, a project whose folder is gone, or where something else is switched on.
    if (/^settings\.(work\.layers|rings\.test|agent\.rules|projects\.goneOnes|tools\.wide|api\.example|webhooks\.last|newer\.(check|checkNow|update|goBack))$|^early\.from$|^browser\.looks$/.test(key!)) continue;
    const [id, word] = [entry.split("'")[1]!, text(key!)];
    await field.fill(word);
    const hit = page.locator(`a.found[href="/settings/${id}"]`).getByText(word, { exact: true });
    if (!(await hit.count())) continue;
    await hit.first().click();
    const found = page.locator('.talk-body [data-found]');
    if (!(await found.first().waitFor({ timeout: 700 }).then(() => true, () => false))) none!.push(`${id}: ${word}`);
    // The whole group is right only for its own name.
    else if (!(await found.first().evaluate((it, word) => !it.matches('.leaf-part, .fold') || (it.querySelector('h2, .fold > button')?.textContent ?? '').includes(word), word))) group!.push(`${id}: ${word}`);
  }
  assert.deepEqual({ none, group }, { none: [], group: [] });
}));

for (const device of devices)
  test(`the first start with nothing there (${device})`, limit, async () => {
    const bare = await openWorld(folders[folders.push(newFolder()) - 1]!, { bare: true });
    try {
      await open(device, await bare.linkTo(), async (page) => {
        await page.getByRole('heading', { name: 'Welcome to CinderTrack' }).waitFor();
        const choose = page.getByRole('region', { name: 'Choose a folder' });
        await choose.getByRole('button', { name: 'work', exact: true }).click();
        await choose.getByRole('button', { name: 'harbour-board' }).click();
        await choose.getByRole('button', { name: 'Take this folder' }).click();
        await send(page, asked.hello);
        await says(page, 'The boat to Gull Island');
        const { projects } = await bare.ask('/api/projects');
        assert.deepEqual(projects.map(({ path: its }: { path: string }) => its), [path.join(bare.work, 'harbour-board')]);
        assert.equal(bare.chats().length, 1);
      });
    } finally {
      await bare.stop();
    }
  });

test('signing in on a phone by a code from the computer, which works once', limit, () =>
  world.linkTo().then((link) => open('desk', link, async (desk) => {
    await desk.getByRole('button', { name: 'Settings' }).click();
    await desk.getByRole('link', { name: 'Devices and people' }).click();
    await desk.getByRole('button', { name: 'Show a code for another device' }).click();
    const code = await desk.getByText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/).innerText();
    const before = (await world.ask<object[]>('/api/devices')).length;
    const enter = async (phone: Page) => {
      await phone.getByRole('textbox', { name: 'Code' }).fill(code);
      await phone.getByRole('button', { name: 'Go in' }).click();
      // On an iPhone the Home Screen comes first: only from there it can ring.
      await phone.getByRole('button', { name: 'Sign in here instead' }).click();
    };
    await open('phone', world.address, async (phone) => {
      await enter(phone);
      await phone.getByRole('link', { name: 'A quicker board' }).waitFor();
      await phone.reload();
      await phone.getByRole('link', { name: 'A quicker board' }).waitFor();
      await desk.getByRole('button', { name: /iPhone/ }).waitFor();
      assert.equal((await world.ask<object[]>('/api/devices')).length, before + 1);
    });
    await open('phone', world.address, async (stranger) => {
      await enter(stranger);
      await stranger.getByText('This code does not work').waitFor();
      assert.equal(await stranger.getByRole('link', { name: 'A quicker board' }).count(), 0);
    });
    assert.equal((await world.ask<object[]>('/api/devices')).length, before + 1);
  })));

onBoth('a new chat, a message, the answer', async (page) => {
  const id = await begin(page, asked.hello);
  await says(page, 'The boat to Gull Island');
  await world.atRest(id);
  await page.reload();
  await says(page, 'The boat to Gull Island');
  assert.deepEqual(await kept(id), { words: [`person: ${asked.hello}`, 'agent: The boat to Gull Island, at **06:40** from pier A.'], turns: ['done'] });
});

onBoth('a permission allowed and one refused', async (page) => {
  rmSync(board('boats.txt'), { force: true });
  const id = await begin(page, asked.allow);
  await page.getByText('node today.js > boats.txt').first().waitFor();
  assert.equal(existsSync(board('boats.txt')), false, 'nothing is done before the yes');
  await answer(page, 'Run it once');
  await says(page, 'The boats of today stand in');
  assert.match(readFileSync(board('boats.txt'), 'utf8'), /06:40 Gull Island/);
  await world.atRest(id);

  await send(page, asked.refuse);
  await page.getByText('rm data/timetable.json').first().waitFor();
  await answer(page, 'Refuse');
  await says(page, 'Then the timetable stays as it is.');
  assert.ok(existsSync(board('data/timetable.json')));
  rmSync(board('boats.txt'));
});

onBoth('Stop, then going on', async (page) => {
  const id = await begin(page, asked.long);
  await says(page, 'First there was only a sandbank.');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await says(page, /You stopped this turn/);
  await world.atRest(id);
  await send(page, asked.goOn);
  await says(page, 'After the ice house came the ferry');
  await world.atRest(id);
  const { words, turns } = await kept(id);
  assert.deepEqual(turns, ['stopped', 'done']);
  assert.equal(words[1]!.trim(), 'agent: First there was only a sandbank.', 'what it had said by then is kept, and no more');
  assert.equal(words.length, 4);
});

onBoth('a question answered', async (page) => {
  rmSync(board('board.css'), { force: true });
  await begin(page, asked.choose);
  await page.getByText('Which colour is easiest to read on the quay?').first().waitFor();
  await answer(page, 'Amber on black');
  await says(page, 'The board has its colour now');
  await says(page, 'Amber on black');
  assert.match(readFileSync(board('board.css'), 'utf8'), /#ffb000/);
  rmSync(board('board.css'));
});

onBoth('a goal from the wish to landing its changes', async (page, device) => {
  const git = (...words: string[]) => execFileSync('git', words, { cwd: board(), encoding: 'utf8' }).trim();
  const title = greetings[device];
  const file = `src/${device}.js`;
  const id = await begin(page, asked.goal[device]);
  await says(page, 'The greeting is there.');
  const goal = () => world.goals().find((one) => one.leadChatId === id);
  await page.getByRole('link', { name: new RegExp(`^${title}`) }).first().click();
  const [yes, passed] = [page.getByRole('button', { name: 'Allow this command' }), page.getByText('3 tests passed').filter({ visible: true }).first()];
  // The command of a proof is agreed to once for the project.
  await yes.or(passed).first().waitFor();
  if (await yes.isVisible()) await yes.click();
  await passed.waitFor();
  assert.equal(git('status', '--porcelain'), `?? ${file}`);
  await page.getByRole('button', { name: 'Commit on main and push' }).click();
  await until('the end of the goal', () => goal()?.state === 'done');
  await page.getByText('Landed in main and pushed to origin/main.').filter({ visible: true }).first().waitFor();
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('--git-dir', path.join(world.folder, 'servers/harbour-board.git'), 'show', `main:${file}`), `export const greeting = '${title}';`, 'it is on the server');
});

onBoth('a workflow of one’s own: its question comes once the tests have passed, waits while the core is killed, and a yes makes the goal ready', async (page, device) => {
  const { id: project } = (await world.ask<{ projects: { id: string; name: string }[] }>('/api/projects')).projects.find(({ name }) => name === 'harbour-board')!;
  const workflow = { id: 'laid', name: 'Ask before it lands', uses: [], steps: [{ kind: 'run', id: 'a', command: 'node --test' }, { kind: 'ask', id: 'b', question: 'Does the greeting stand where you want it?' }, { kind: 'land', id: 'c', how: 'merge' }] };
  await world.ask('/api/settings', { set: { workflows: [workflow] } });
  await world.ask('/api/settings', { project, set: { workflow } });
  const id = await begin(page, asked.laid[device]);
  await says(page, 'It waits for your word.');
  const goal = () => world.goals().find((one) => one.leadChatId === id)!;
  assert.deepEqual([goal().state, goal().question?.text], ['needs-you', 'Does the greeting stand where you want it?']);
  await world.kill('SIGKILL');
  await world.begin();
  await page.getByRole('link', { name: new RegExp(`^${laid[device]}`) }).first().click();
  await page.getByRole('heading', { name: 'Ask before it lands' }).filter({ visible: true }).first().waitFor();
  await answer(page, 'Go on');
  await until('the goal is ready', () => goal().state === 'ready');
  assert.equal(goal().known.find(({ kind }) => kind === 'tests')?.ok, true);
  // The others of this project go on as before.
  await world.ask('/api/settings', { project, set: {}, giveBack: ['level'] });
  await world.ask('/api/settings', { set: { workflows: [] } });
});

onBoth('"Plan and delegate" from a new chat: it asks for the models first, is then used, outlives the core, and its models can be changed', async (page) => {
  const now = async () => (await world.ask<{ values: { workflow: { agent: object; builders: object[] } | null; workflows: object[] } }>('/api/settings')).values;
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await page.getByRole('menuitem', { name: 'harbour-board' }).click();
  await page.locator('.pick:has(.lucide-gauge)').filter({ visible: true }).first().click();
  await page.getByText('Plan and delegate…').filter({ visible: true }).click();
  const use = page.getByRole('button', { name: 'Use for all projects' });
  await use.waitFor();
  assert.equal(await use.isDisabled(), true);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await use.waitFor({ state: 'detached' });
  await page.getByRole('radio', { name: /^Plan and delegate/ }).click();
  const choose = async (at: number) => {
    await page.getByRole('button', { name: /: Choose a model$/ }).first().click();
    await page.getByRole('tab').filter({ visible: true }).nth(1).click();
    await page.locator('.model-sheet [role="menuitemradio"]').filter({ visible: true }).nth(at).click();
    await page.keyboard.press('Escape');
    await page.locator('.model-sheet').filter({ visible: true }).waitFor({ state: 'detached' });
  };
  await choose(0);
  await page.getByText('1 model still to choose').waitFor();
  await choose(1);
  await use.click();
  const row = page.getByRole('radio', { name: /^Plan and delegate.*Plan: .*Build: / });
  await row.waitFor();
  await until('it is used', async () => (await now()).workflow !== null);
  await world.kill('SIGKILL');
  await world.begin();
  await page.reload();
  await row.waitFor();
  assert.equal(await row.isChecked(), true);
  await page.getByRole('button', { name: 'Change Plan and delegate' }).click();
  await page.locator('.workflow-card', { hasText: 'Review the parts' }).waitFor();
  assert.equal((await now()).workflow!.builders.length, 1);
  await world.ask('/api/settings', { set: { level: 'balanced' } });
  await world.ask('/api/settings', { set: { workflows: [] } });
});

onBoth('the workflow of one chat is changed before it begins and while it is there, outlives the core, and the project keeps its own', async (page) => {
  const workflow = { id: 'laid', name: 'Ask before it lands', uses: [], steps: [{ kind: 'run', id: 'a', command: 'node --test' }, { kind: 'ask', id: 'b', question: 'Good?' }, { kind: 'land', id: 'c', how: 'merge' }] };
  await world.ask('/api/settings', { set: { workflows: [workflow], workflow } });
  const ofChat = async (id: string) => (await world.ask<{ workflow: { name: string; steps: { kind: string }[] } }>(`/api/chats/${id}/workflow`)).workflow;
  const card = (name: string) => page.locator('.workflow-steps .workflow-card', { hasText: name }).filter({ visible: true });
  const drop = async (name: string) => {
    await card(name).first().click();
    await page.getByRole('button', { name: 'Remove', exact: true }).filter({ visible: true }).click();
    await card(name).waitFor({ state: 'detached' });
  };
  const use = page.getByRole('button', { name: 'Use for this chat' });
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await page.getByRole('menuitem', { name: 'harbour-board' }).click();
  const layNew = async () => {
    await page.locator('.pick:has(.lucide-gauge)').filter({ visible: true }).first().click();
    await page.getByText('Workflow for this chat…').filter({ visible: true }).click();
    await use.waitFor();
  };
  await layNew();
  assert.equal(await use.isDisabled(), true);
  // Words that are half written stay with Escape too, and the list it was opened from opens again.
  await card('Good?').click();
  await page.locator('.chat-workflow').getByRole('textbox').filter({ visible: true }).fill('Good now?');
  await page.keyboard.press('Escape');
  // On a phone the settings of a step lie over the steps, and go first.
  if (await page.locator('.workflow[data-way="down"]').count()) await page.keyboard.press('Escape');
  await use.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement!.matches('.pick')), true, 'the keys go on where it was opened');
  await layNew();
  await card('Good now?').waitFor();
  // A press on its empty ground is none beside it.
  const box = (await page.locator('.chat-workflow').boundingBox())!;
  await page.mouse.click(box.x + 4, box.y + box.height - 8);
  assert.equal(await use.isVisible(), true);
  await drop('Good now?');
  await use.click();
  await use.waitFor({ state: 'detached' });
  await send(page, 'Say that you are here');
  await page.waitForURL(/\/chat\/\w+/);
  const id = new URL(page.url()).pathname.split('/')[2]!;
  assert.deepEqual((await ofChat(id)).steps.map(({ kind }) => kind), ['run', 'land']);

  const lay = async () => {
    await page.locator('.talk header [aria-haspopup="menu"]').filter({ visible: true }).last().click();
    await page.getByRole('menuitem', { name: 'More…' }).click();
    await page.getByRole('menuitem', { name: 'Workflow for this chat…' }).click();
  };
  await lay();
  await page.getByRole('button', { name: /^Workflow: / }).click();
  await page.getByRole('menuitemradio', { name: 'Thorough' }).click();
  await drop('Tries to break it');
  // The way back closes only what lies over the chat, and what was laid is still there.
  await page.evaluate(() => history.back());
  await use.waitFor({ state: 'detached' });
  await lay();
  await use.waitFor();
  assert.equal(await card('Tries to break it').count(), 0);
  await use.click();
  await use.waitFor({ state: 'detached' });
  assert.equal(new URL(page.url()).pathname, `/chat/${id}`, 'the chat never left the screen');
  await world.kill('SIGKILL');
  await world.begin();
  const now = await ofChat(id);
  assert.deepEqual([now.name, ...now.steps.map(({ kind }) => kind)], ['Thorough', 'run', 'check', 'land']);
  const { values } = await world.ask<{ values: { workflow: { steps: object[] }; workflows: object[] } }>('/api/settings');
  assert.deepEqual([values.workflow.steps.length, values.workflows.length], [3, 1], 'what stands in the settings is as it was');
  await world.ask('/api/settings', { set: { level: 'balanced' } });
  await world.ask('/api/settings', { set: { workflows: [] } });
});

test('a workflow is laid with the mouse: a step onto the line between two others, a preset as one, and all of it is kept (desk)', limit, async () => open('desk', await world.linkTo('/settings/work'), async (page) => {
  const kept = async () => (await world.ask<{ values: { workflows: { uses: string[]; steps: { kind: string; who?: string }[] }[] } }>('/api/settings')).values.workflows[0]!;
  await world.ask('/api/agents/presets', { name: 'Careful reader', note: '', adapter: 'claude', model: null, effort: null, permission: 'ask' });
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.getByRole('menuitem', { name: /^Frugal/ }).click();
  await page.locator('.workflow').waitFor();
  const drag = async (chip: string, onto: string) => {
    await page.locator('.workflow-shelf').getByRole('button', { name: chip }).hover();
    await page.mouse.down();
    await page.mouse.move(600, 700, { steps: 4 });
    await page.locator(onto).first().hover();
    await page.mouse.up();
  };
  await drag('Ask me', '.workflow-place:has(> .put)');
  await until('the step stands there', async () => (await kept()).steps.map(({ kind }) => kind).join() === 'ask,run,land');
  await drag('@careful-reader', '.workflow-place:has(> .put)');
  await until('the preset stands there', async () => (await kept()).steps[0]!.who === 'careful-reader');
  await page.reload();
  await page.getByRole('button', { name: /^Ask me/ }).last().waitFor();
  await world.ask('/api/settings', { set: { workflows: [] } });
}));

onBoth('helpers at work, and one that asks', async (page) => {
  const id = await begin(page, asked.crew);
  await page.getByRole('link', { name: 'page-look The page has a title and a table.' }).waitFor();
  await page.getByRole('link', { name: /^pier-look .*asks you$/ }).waitFor();
  await page.getByText('node bench/rows.js').first().waitFor();
  await answer(page, 'Run it once');
  await says(page, 'Both have looked, and the pier is settled.');
  await world.atRest(id);
  const helpers = world.chats().filter((chat) => chat.parentChatId === id);
  assert.deepEqual(helpers.map(({ helper }) => [helper!.name, helper!.how]).sort(), [['page-look', 'done'], ['pier-look', 'done']]);
  assert.match((await kept(helpers.find(({ helper }) => helper!.name === 'pier-look')!.id)).words.at(-1)!, /Pier A matters most/);
});

onBoth('a subagent opened beside its chat: one of the agent’s own is read, one with a chat is written to, also after the core was killed', async (page, device) => {
  const id = await begin(page, asked.own);
  await page.locator('.ask-card').waitFor();
  await page.locator('.background').getByRole('link', { name: /^How the rows are read/ }).click();
  await page.getByText('once more for the heading').filter({ visible: true }).waitFor();
  const at = () => new URL(page.url()).pathname;
  assert.match(at(), device === 'phone' ? new RegExp(`^/chat/${id}/agent/.`) : new RegExp(`^/chat/${id}/agent$`));
  if (device === 'phone') await page.goBack();
  assert.equal(await page.locator('.ask-card').filter({ visible: true }).count(), 1, 'what the other one asks stands once');
  await answer(page, 'Run it once');
  await says(page, 'Pier A, by far.');
  await world.atRest(id);
  if (device === 'phone') return;
  await page.getByRole('button', { name: 'How the rows are read, Choose another subagent' }).click();
  await page.getByRole('menuitemradio', { name: /page-look/ }).click();
  const panel = page.locator('.panel:not([hidden])');
  await panel.getByText('The page has a title and a table.').waitFor();
  await world.kill('SIGKILL');
  await world.begin();
  await panel.getByRole('combobox', { name: /^Message / }).fill(asked.round);
  await panel.getByRole('button', { name: 'Send', exact: true }).click();
  await panel.getByText('Twelve boats leave today.').waitFor();
  const its = world.chats().find((chat) => chat.parentChatId === id)!;
  await world.atRest(its.id);
  assert.deepEqual(await Promise.all([its.id, id].map(async (one) => (await kept(one)).words.includes(`person: ${asked.round}`))), [true, false]);
});

onBoth('a subagent that was stopped goes on with one press, also after the core was killed, and its chat hears of its end', async (page, device) => {
  const name = device === 'desk' ? 'odd-days' : 'edited-file';
  const its = () => world.chats().find((chat) => chat.helper?.name === name)!;
  const parent = its().parentChatId!;
  // It is signed in.
  await page.getByRole('button', { name: 'New chat', exact: true }).waitFor();
  await page.goto(new URL(`/chat/${parent}`, page.url()).href);
  await page.locator('.background .helper-row').filter({ hasText: name }).getByRole('button', { name: 'Stop', exact: true }).click();
  await until('it is stopped', () => its().helper!.how === 'stopped');
  const goOn = page.locator('.act-row.helper-row').filter({ hasText: name }).getByRole('button', { name: 'Go on', exact: true });
  await goOn.waitFor();
  await pictured(page, `stopped-${device}`);
  if (device === 'desk') {
    await world.kill('SIGKILL');
    await world.begin();
  }
  await goOn.dblclick();
  await until('it is through', () => its().helper!.how === 'done');
  await goOn.waitFor({ state: 'hidden' });
  await pictured(page, `went-on-${device}`);
  const { words } = await kept(its().id);
  assert.equal(words.filter((text) => text.includes('You were stopped, and the person')).length >= 1, true, words.join('\n'));
  await until('its chat hears', async () => (await kept(parent)).words.some((text) => text.includes(`your helper "${name}"`) && !text.includes('the person has stopped')));
});

onBoth('a preset named in a message, which two subagents then work by', async (page, device) => {
  const one = { adapter: 'claude', model: null, effort: null, permission: 'read' };
  // The second device finds it there.
  if (device === 'desk') await world.ask('/api/agents/presets', { name: 'Boat check', note: 'Only reads', ...one, others: [one] });
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await page.getByRole('menuitem', { name: 'harbour-board' }).click();
  await box(page).pressSequentially('@boa');
  const offered = page.getByRole('option', { name: /Boat check/ });
  await offered.waitFor();
  const seen = (name: string) => pictured(page, `${name}-${device}`);
  await seen('offered');
  await offered.click();
  await box(page).pressSequentially('look at the page');
  assert.equal(await box(page).inputValue(), asked.named);
  assert.equal(await page.locator('.signs [data-is="mention"]').textContent(), '@boat-check');
  await seen('written');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.waitForURL(/\/chat\/\w+/);
  const id = new URL(page.url()).pathname.split('/')[2]!;
  await says(page, 'preset Boat check.md');
  await says(page, 'Both agree on the page.');
  assert.equal(await page.getByRole('region', { name: 'The talk' }).locator('.command-tag').first().textContent(), '@boat-check');
  await seen('sent');
  await world.atRest(id);
  assert.deepEqual(world.chats().filter((chat) => chat.parentChatId === id).map(({ helper }) => [helper!.name, helper!.how]).sort(), [['boat-check', 'done'], ['boat-check-2', 'done']]);
});

onBoth('a schedule made and run once', async (page, device) => {
  const name = `Boats of today, ${device}`;
  await page.getByRole('button', { name: 'Schedules' }).click();
  await page.getByRole('button', { name: 'New schedule' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('textbox', { name: 'Prompt' }).fill(asked.round);
  await page.getByRole('button', { name: 'Save, leave it off' }).click();
  await page.getByRole('heading', { name }).waitFor();
  await page.getByRole('button', { name: 'Run it now' }).click();
  await page.getByText('Twelve boats leave today.').first().waitFor();
  const { schedules } = await world.ask('/api/rounds');
  const its = schedules.filter((one: { name: string }) => one.name === name);
  assert.deepEqual(its.map((one: any) => [one.isOn, one.runs, one.last?.how]), [[false, 1, 'done']]);
  assert.deepEqual((await kept(its[0].last.chatId)).words.at(-1), 'agent: Twelve boats leave today.');
});

onBoth('the core killed in the middle of an answer and started again', async (page) => {
  world.holdAgain('killed-1', 'killed-2');
  const id = await begin(page, asked.killed);
  await says(page, 'Six forty, Gull Island.');
  await world.kill('SIGKILL');
  // The agent goes on while there is no core.
  world.go('killed-1');
  await world.begin();
  await says(page, /Six forty, Gull Island\. Seven fifteen, Old Mill\./);
  world.go('killed-2');
  const whole = 'Six forty, Gull Island. Seven fifteen, Old Mill. Eight oh five, Gull Island.';
  await says(page, whole);
  await world.atRest(id);
  assert.equal(await page.getByRole('region', { name: 'The talk' }).getByText('Six forty').count(), 1);
  assert.deepEqual(await kept(id), { words: [`person: ${asked.killed}`, `agent: ${whole}`], turns: ['done'] });
});

onBoth('questions beside a chat at work: a second one knows the first, a picture goes along, and a new page and a killed core lose nothing', async (page) => {
  world.holdAgain('killed-1', 'killed-2');
  const id = await begin(page, asked.killed);
  await says(page, 'Six forty, Gull Island.');
  const { aside, ask } = await openAside(page);
  await aside.locator('input[type="file"]').setInputFiles('docs/pictures/control-night.webp');
  await aside.locator('.attachments img').waitFor();
  await ask('Which pier is that?');
  await aside.locator('.prose', { hasText: 'Which pier is that?' }).waitFor();
  await aside.locator('.with-words img').waitFor();
  const sides = () => sidesOf(id);
  await until('it is out of the list', () => sides().length === 1 && sides()[0]!.archivedAt !== null);
  assert.deepEqual(sides().map(({ isBeside, options }) => [isBeside, options.permission]), [[true, 'read']]);
  await ask(asked.killed);
  await aside.getByText('Six forty, Gull Island.').waitFor();
  await page.reload();
  await aside.getByText('Six forty, Gull Island.').waitFor();
  await world.kill('SIGKILL');
  world.go('killed-1');
  world.go('killed-2');
  await world.begin();
  await aside.getByText(/Eight oh five, Gull Island\./).waitFor();
  await aside.locator('.prose', { hasText: 'Which pier is that?' }).waitFor();
  await until('it is out of the list again', () => sides().every(({ archivedAt }) => archivedAt !== null));
  await world.atRest(id);
  assert.deepEqual(await kept(id), { words: [`person: ${asked.killed}`, 'agent: Six forty, Gull Island. Seven fifteen, Old Mill. Eight oh five, Gull Island.'], turns: ['done'] });
  await aside.getByRole('button', { name: 'Drop' }).click();
  await aside.waitFor({ state: 'detached' });
});

/** Opens the small chat beside the open one. */
async function openAside(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('a');
  const aside = page.getByRole('region', { name: 'Side question' });
  return {
    aside,
    async ask(words: string) {
      await aside.getByRole('textbox').fill(words);
      await aside.getByRole('button', { name: 'Ask', exact: true }).click();
    },
  };
}
const sidesOf = (id: string) => world.chats().filter((chat) => chat.cameFrom?.chatId === id);

test('the small chat beside a chat, with the keyboard of a phone open: a quote, a picture and a long text leave its field and its buttons in reach (phone)', limit, async () => open('phone', await world.linkTo(), async (page) => {
  const id = await begin(page, asked.hello);
  await world.atRest(id);
  const { aside, ask } = await openAside(page);
  await ask('Which pier is that?');
  await aside.locator('.prose', { hasText: 'Which pier is that?' }).waitFor();
  // A quote as the menu over marked words puts it there.
  await page.evaluate((chat) => {
    const name = `cindertrack.aside.${chat}`;
    localStorage.setItem(name, JSON.stringify({ ...JSON.parse(localStorage.getItem(name)!), about: 'The boat to Gull Island leaves at 06:40 from pier A. '.repeat(8) }));
  }, id);
  await page.reload();
  await aside.locator('input[type="file"]').setInputFiles('docs/pictures/control-night.webp');
  await aside.locator('.attachments img').waitFor();
  await aside.getByRole('textbox').fill('A line of a long question\n'.repeat(12));
  await page.setViewportSize({ width: 390, height: 430 });
  // What one writes comes into view by itself.
  await aside.getByRole('textbox').press('End');
  await page.keyboard.type('and more');
  await page.screenshot({ path: path.join(tmpdir(), 'ct-aside-keyboard.png') });
  const outer = (await aside.boundingBox())!;
  for (const button of await aside.getByRole('button').filter({ visible: true }).all()) {
    await button.scrollIntoViewIfNeeded();
    const its = (await button.boundingBox())!;
    assert.ok(its.y >= outer.y && its.y + its.height <= outer.y + outer.height, `${await button.getAttribute('aria-label') ?? await button.textContent()} is cut off`);
  }
}));

onBoth('a question beside a chat that cannot be sent keeps its words and its picture, and goes once the core is back', async (page) => {
  const id = await begin(page, asked.hello);
  await world.atRest(id);
  const { aside, ask } = await openAside(page);
  await aside.locator('input[type="file"]').setInputFiles('docs/pictures/control-night.webp');
  await aside.locator('.attachments img').waitFor();
  await world.kill('SIGKILL');
  await page.getByText(/No connection/).filter({ visible: true }).first().waitFor();
  await ask('Which pier is that?');
  await aside.getByRole('alert').or(aside.locator('.notice')).first().waitFor();
  assert.equal(await aside.getByRole('textbox').inputValue(), 'Which pier is that?');
  assert.equal(await aside.locator('.attachments li').count(), 1);
  await world.begin();
  await page.getByText(/No connection/).filter({ visible: true }).first().waitFor({ state: 'detached' });
  await aside.getByRole('button', { name: 'Ask', exact: true }).click();
  await aside.locator('.prose', { hasText: 'Which pier is that?' }).waitFor();
  await aside.locator('.with-words img').waitFor();
  assert.equal(await aside.getByRole('textbox').inputValue(), '');
  assert.equal(sidesOf(id).length, 1);
});

onBoth('a question beside a chat that the plan holds says so, is in the list still, and is answered when the chat goes on', async (page) => {
  await world.ask('/api/settings', { set: { goOnAfterLimit: true } });
  const id = await begin(page, asked.hello);
  await world.atRest(id);
  const { aside, ask } = await openAside(page);
  await ask(asked.full);
  await aside.getByText(/This chat goes on by itself at/).waitFor();
  assert.equal(await aside.getByText('The agent answered nothing').count(), 0);
  assert.equal(sidesOf(id)[0]!.archivedAt, null);
  await world.kill('SIGKILL');
  world.pass(2.5);
  await world.begin();
  await aside.getByText('Four thousand boats leave in a year.').waitFor();
  await until('it is put away', () => sidesOf(id).every(({ archivedAt }) => archivedAt !== null));
  await aside.getByRole('button', { name: 'Drop' }).click();
  await aside.waitFor({ state: 'detached' });
  await world.ask('/api/settings', { set: { goOnAfterLimit: false } });
});

test('a question beside a chat that somebody writes to on another device is theirs: it stays, and the small chat closes', limit, async () => open('desk', await world.linkTo(), async (page) => {
  world.holdAgain('killed-1', 'killed-2');
  const id = await begin(page, asked.hello);
  await world.atRest(id);
  const { aside, ask } = await openAside(page);
  await ask(asked.killed);
  await aside.getByText('Six forty, Gull Island.').waitFor();
  const side = sidesOf(id)[0]!.id;
  await open('phone', await world.linkTo(`/chat/${side}`), async (phone) => {
    await says(phone, 'Six forty, Gull Island.');
    await box(phone).fill('And the boat after that?');
    await phone.getByRole('button', { name: 'Send into this turn', exact: true }).click();
    await aside.waitFor({ state: 'detached' });
    await world.act({ type: 'stop', chatId: side });
    await until('it has stopped', () => !['working', 'asking'].includes(sidesOf(id)[0]!.state));
  });
  assert.deepEqual(sidesOf(id).map(({ archivedAt, isBeside }) => [archivedAt, isBeside]), [[null, undefined]]);
}));

onBoth('a plan that is used up: the chat goes on then once somebody says so, also when the core was killed meanwhile', async (page) => {
  const id = await begin(page, asked.full);
  await page.getByText(/^Claude has reached its limit\. It can be used again at/).waitFor();
  await page.getByRole('button', { name: 'Go on at that time' }).click();
  await page.getByText(/This chat goes on by itself at/).waitFor();
  await world.kill('SIGKILL');
  world.pass(2.5);
  await world.begin();
  await says(page, 'Four thousand boats leave in a year.');
  await world.atRest(id);
  assert.deepEqual((await kept(id)).turns, ['failed', 'done']);
});

onBoth('a message that was read waits no more', async (page) => {
  world.holdAgain('late-1', 'late-2');
  const id = await begin(page, asked.late);
  await until('the turn', () => world.chat(id)?.state === 'working');
  world.go('late-1');
  try {
    while ((await kept(id)).words.length === 0);
    await page.getByRole('region', { name: 'Waiting messages' }).waitFor({ state: 'detached', timeout: 3_000 });
  } finally {
    world.go('late-2');
  }
});

const versions = async () => (await world.ask<{ agents: { newest: string | null; waits: string | null }[] }>('/api/agents/versions')).agents;
/** Agents are found once a page asks for them, and only those are looked at. */
async function versionsAreKnown(page: Page): Promise<void> {
  await page.locator('.app').waitFor();
  for (const end = Date.now() + 20_000; (await versions()).filter(({ newest }) => newest).length < 3; await page.waitForTimeout(100)) if (Date.now() > end) assert.fail('the newest versions were never known');
}

onBoth('newer versions of agents: one line, all of them with one press, one after the other, and the line stays away', async (page, device) => {
  await versionsAreKnown(page);
  await page.goto(world.address);
  const line = page.getByText('Updates for 2 agents');
  await line.waitFor();
  await page.getByRole('button', { name: 'Have a look' }).click();
  const part = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Versions of your agents' }) });
  await part.getByText('1.8.0 → 9.2.0').waitFor();
  await part.getByText('/usr/local/bin/claude update').waitFor();
  const shells = async () => (await world.ask<{ id: string; name: string }[]>('/api/shells')).filter(({ name }) => name.startsWith('Update ')).map(({ id }) => id);
  const before = await shells();
  await part.getByRole('button', { name: 'Update all' }).click();
  // These commands lead nowhere in the made-up world, so each of them fails, and the next one runs all the same.
  while ((await shells()).filter((id) => !before.includes(id)).length < 2) await page.waitForTimeout(100);
  await part.getByText(/The shell “Update pi” says why/).waitFor();
  await part.getByText(/The shell “Update claude” says why/).waitFor();
  await page.goto(world.address);
  await page.locator('.list').first().waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(await line.count(), 0, `${device}: it was heard`);
});

onBoth('updates of agents that wait until nothing is at work wait on after the core was killed, and are called off', async (page) => {
  await versionsAreKnown(page);
  await page.goto(`${world.address}/settings/server`);
  const part = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Versions of your agents' }) });
  await part.getByRole('button', { name: 'When nothing is at work' }).click();
  await part.getByText('Waits until nothing is at work').nth(1).waitFor();
  await world.kill('SIGKILL');
  await world.begin();
  await page.reload();
  await part.getByText('Waits until nothing is at work').nth(1).waitFor();
  await part.getByRole('button', { name: 'Not any more' }).click();
  await part.getByRole('button', { name: 'Update all' }).waitFor();
  assert.deepEqual((await versions()).filter(({ waits }) => waits), []);
});

onBoth('an agent is signed out by its own command, in a terminal one sees and only after a yes', async (page) => {
  await page.locator('.app').waitFor();
  await page.goto(`${world.address}/settings/agent-claude`);
  const part = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Account' }) });
  const shells = async () => (await world.ask<{ name: string }[]>('/api/shells')).filter(({ name }) => name === 'Claude').length;
  await part.getByRole('button', { name: 'Sign out…' }).click();
  const question = page.getByRole('dialog', { name: 'Sign out of Claude?' });
  await question.getByText('It holds for Claude in your own terminal too').waitFor();
  await question.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await shells(), 0);
  await part.getByRole('button', { name: 'Sign out…' }).click();
  // Two quick presses are one.
  await question.getByRole('button', { name: 'Sign out' }).dblclick();
  await part.getByText('Claude signs out here, by its own command').waitFor();
  assert.equal(await shells(), 1);
  // The page asks by itself whether it is done, and offers the way back in; the terminal is gone with the account.
  await page.getByText('Installed, but not signed in').waitFor();
  while (await shells() > 0) await page.waitForTimeout(50);
  assert.equal(await part.count(), 0);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await part.getByRole('button', { name: 'Sign out…' }).waitFor();
  while (await shells() > 0) await page.waitForTimeout(50);
});

test('signing an agent out leaves its chat at work alone, and one that is told so can be signed in again (desk)', limit, async () => open('desk', await world.linkTo('/settings/agent-codex'), async (page) => {
  const atWork = () => world.chats().find(({ title }) => title === 'Captions for the kites')!.state;
  assert.equal(atWork(), 'working');
  await page.getByRole('button', { name: 'Sign out…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await page.getByText('Installed, but not signed in').waitFor();
  assert.equal(atWork(), 'working');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out…' }).waitFor();
}));

test('⌘K leads to a setting by the keyboard alone, and a guest is led to nothing that is the owner’s (desk)', limit, async () => {
  const field = (page: Page) => page.getByRole('combobox', { name: /^Find chats/ });
  /** Types it and waits until this stands among what is found. */
  const finds = async (page: Page, word: string, name: string) => {
    await field(page).fill(word);
    await page.locator('[role="option"]', { hasText: name }).first().waitFor();
  };
  const begin = async (page: Page) => {
    await page.getByRole('heading', { name: 'Workflow' }).waitFor();
    await page.keyboard.press('ControlOrMeta+k');
  };
  await open('desk', await world.linkTo('/settings/work'), async (page) => {
    await begin(page);
    await finds(page, 'data folder', 'Space');
    await finds(page, 'switch account', 'Claude');
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/settings\/agent-/);
  });
  const { link } = await world.ask<{ link: string }>('/api/people', { name: 'Kim', terminal: true, asks: false });
  await open('desk', link, async (page) => {
    await page.getByRole('heading', { name: 'Welcome to CinderTrack' }).waitFor();
    await page.goto(`${world.address}/settings/work`);
    await begin(page);
    for (const word of ['data folder', 'invite']) {
      // By then the pages of the settings are there to be found.
      await finds(page, 'theme', 'Appearance');
      await field(page).fill(word);
      await page.locator('[role="option"]', { hasText: 'Appearance' }).first().waitFor({ state: 'detached' });
      assert.deepEqual((await page.locator('[role="option"]').allTextContents()).filter((one) => /Space|People/.test(one)), [], word);
    }
  });
});

onBoth('a page loaded anew in the middle of a save, and while an undo is offered, shows what the core has kept', async (page, device) => {
  await page.locator('.app').waitFor();
  const kept = async () => (await world.ask<{ values: { level: string } }>('/api/settings')).values.level;
  await page.goto(`${world.address}/settings/work`);
  await page.getByRole('switch', { name: /^Lean code/ }).click();
  await page.getByRole('radio', { name: /^Custom/, checked: true }).waitFor();
  await page.getByText('Thorough', { exact: true }).click();
  await page.getByText('Your custom set was replaced').waitFor();
  await page.reload();
  await page.getByRole('radio', { name: /^Thorough/, checked: true }).waitFor();
  assert.equal(await kept(), 'thorough');
  assert.equal(await page.getByRole('button', { name: 'Undo' }).count(), 0);

  const project = await world.project('paper-kites');
  await page.goto(`${world.address}/settings/projects:${project}`);
  const field = page.getByLabel('Name', { exact: true });
  await field.fill(`kites-${device}`);
  await field.press('Enter');
  await page.reload();
  const name = (await world.ask<{ projects: { id: string; name: string }[] }>('/api/projects')).projects.find(({ id }) => id === project)!.name;
  assert.match(name, /^(paper-kites|kites-\w+)$/);
  await page.waitForFunction((name) => [...document.querySelectorAll('input')].some(({ value }) => value === name), name);
  await world.ask(`/api/projects/${project}`, { name: 'paper-kites' });
  await world.ask('/api/settings', { set: { level: 'balanced' } });
});

onBoth('an API key keeps its change, also when the core is killed right after it', async (page, device) => {
  await page.locator('.app').waitFor();
  await world.ask('/api/keys', { name: `Night shift ${device}`, projects: [await world.project('harbour-board')], repositories: [], budget: null, waitMinutes: 60, push: false, endsAt: null });
  await page.goto(`${world.address}/settings/api`);
  await page.getByRole('button', { name: `More for Night shift ${device}` }).click();
  await page.getByRole('menuitem', { name: 'Change' }).click();
  await page.getByLabel('Name, to know who uses it').fill(`Day shift ${device}`);
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText(`Day shift ${device}`).waitFor();
  await world.kill('SIGKILL');
  await world.begin();
  await page.reload();
  await page.getByText(`Day shift ${device}`).waitFor();
});

onBoth('a place taken out of an API key while its goal is at work: the goal goes on, and the key carries it on no more', async (page, device) => {
  await page.locator('.app').waitFor();
  const name = `Bot ${device}`;
  const { secret } = await world.ask<{ secret: string }>('/api/keys', { name, projects: [await world.project('harbour-board'), await world.project('seed-ledger')], repositories: [], budget: null, waitMinutes: 60, push: false, endsAt: null });
  const { goalId } = await world.ask<{ goalId: string }>('/api/v1/goals', { project: 'harbour-board', wish: 'Wait here', provider: 'codex' }, secret);
  await page.goto(`${world.address}/settings/api`);
  await page.getByRole('button', { name: `More for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Change' }).click();
  await page.locator('.leaf-form .leaf-line').filter({ hasText: 'harbour-board' }).getByRole('button', { name: 'Leave out' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  const line = page.locator('.leaf-line').filter({ hasText: name });
  await line.waitFor();
  assert.doesNotMatch((await line.textContent())!, /harbour-board/);
  assert.equal((await world.ask(`/api/v1/goals/${goalId}`, undefined, secret)).goalId ?? goalId, goalId);
  await assert.rejects(world.ask(`/api/v1/goals/${goalId}/send-back`, { text: 'Once more' }, secret), /place-closed|goal-state/);
  await assert.rejects(world.ask(`/api/v1/goals/${goalId}/land`, {}, secret), /place-closed/);
});

/** For whoever wants to look at it: into the folder `PICTURES`, by day and by night. */
async function pictured(page: Page, name: string): Promise<void> {
  if (!process.env.PICTURES) return;
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({ path: path.join(process.env.PICTURES, `${name}-${colorScheme}.png`) });
  }
}

for (const device of devices) test(`a second account: signed in here, chosen for one chat, kept when the core is killed, and gone with its folder (${device})`, limit, async () => {
  const { world: its, project } = await openAgy(folders[folders.push(newFolder()) - 1]!);
  try {
    await open(device, await its.linkTo(), async (page) => {
      await page.locator('.app').waitFor();
      const sheetOf = async () => { await page.goto(`${its.address}/new?in=${project}`); await page.locator('.model-pick').click(); await page.getByRole('tab', { name: 'Antigravity' }).click(); await page.getByRole('menuitemradio', { name: 'Gemini' }).click(); };
      await sheetOf();
      assert.equal(await page.locator('.model-sheet .head .button').count(), 0, 'with one there is nothing to choose');

      await page.goto(`${its.address}/settings/agent-${agy}`);
      const part = page.locator('.leaf-part').filter({ has: page.getByRole('heading', { name: 'Account' }) });
      await part.getByRole('button', { name: 'Add…' }).click();
      await page.getByLabel('Name', { exact: true }).fill('Work');
      await page.getByRole('button', { name: 'Sign in…' }).click();
      await part.getByText('mai@harbour.example').waitFor();
      await page.locator('.agent-sign-in').waitFor({ state: 'detached' });
      await part.getByText('robin@quay.example').waitFor();

      await sheetOf();
      await page.locator('.model-sheet .head .button').click();
      await page.getByRole('menuitemradio', { name: /^Work/ }).click();
      await page.keyboard.press('Escape');
      await page.getByPlaceholder('Message Antigravity, Work…').waitFor();
      await send(page, 'Which tide is it?');
      await says(page, 'Which tide is it?');
      const chat = await until('the chat', () => its.chats().find(({ options }) => options.account !== undefined));
      const { id: work } = (await its.ask('/api/agents')).agents.find(({ id }: { id: string }) => id === agy).accounts[1];
      assert.equal(chat.options.account, work);
      await its.atRest(chat.id);

      await its.kill('SIGKILL');
      await its.begin();
      await page.goto(`${its.address}/chat/${chat.id}`);
      await send(page, 'And now?');
      await until('the second answer', () => its.chat(chat.id)?.queue.length === 0 && its.chat(chat.id)?.state === 'resting');
      assert.equal(its.chat(chat.id)!.options.account, work);
      await page.locator('.model-pick').click();
      assert.equal(await page.locator('.model-sheet .head').first().innerText().then((text) => text.replace(/\s+/g, ' ')), 'Antigravity Work');
      assert.equal(await page.locator('.model-sheet .head .button').count(), 0, 'it keeps its own');

      // The first one is signed out, elsewhere: this chat goes on, a new one with that account can sign it in.
      const personsHome = path.join(its.folder, 'home');
      const lookedAt = () => its.ask('/api/agents/look-again', { id: agy });
      rmSync(path.join(personsHome, whoFile));
      await lookedAt();
      await page.goto(`${its.address}/chat/${chat.id}`);
      await send(page, 'Is it high now?');
      await says(page, 'Is it high now?');
      await its.atRest(chat.id);
      await page.goto(`${its.address}/settings/agent-${agy}`);
      await part.getByText('not signed in').waitFor();
      await pictured(page, `account-out-settings-${device}`);
      await page.goto(`${its.address}/new?in=${project}`);
      await page.getByText('Antigravity is not signed in on this computer.').waitFor();
      await pictured(page, `account-out-new-${device}`);
      await page.locator('.blocked').getByRole('button', { name: 'Sign in' }).click();
      await page.getByText('Antigravity is not signed in on this computer.').waitFor({ state: 'detached' });
      assert.ok(existsSync(path.join(personsHome, whoFile)), 'it was the first one that was signed in');
      execFileSync('/bin/sh', ['-c', signsInAs('robin@quay.example', 0.61)], { cwd: personsHome });
      await lookedAt();

      await page.goto(`${its.address}/settings/agent-${agy}`);
      await page.getByRole('button', { name: 'More for Work' }).click();
      await page.getByRole('menuitem', { name: 'Remove…' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
      await page.getByText('Signed in: robin@quay.example').waitFor();
      // Its processes end first, so that none writes its sign-in there once more.
      await until('its folder to go', () => !existsSync(path.join(its.data, 'accounts', agy, work)));
      await page.goto(`${its.address}/chat/${chat.id}`);
      await send(page, 'Still there?');
      await says(page, /account of this chat was removed/);
    });
  } finally {
    await its.stop();
  }
});

test('what only Linen shows: the card of a long absence outlives a killed core until it was seen, and another style takes the turns away without a trace (desk)', limit, async () => {
  await world.ask('/api/settings', { set: { shape: 'affect' } });
  try {
    await open('desk', await world.linkTo(), async (page) => {
      await page.locator('.app').waitFor();
      await page.goto('about:blank');
      await world.pass(3);
      await page.goto(`${world.address}/new`);
      const card = page.getByRole('region', { name: 'While you were away' });
      const first = await card.getByRole('listitem').first().innerText();
      await world.kill('SIGKILL');
      await world.begin();
      await page.reload();
      assert.equal((await card.getByRole('listitem').first().innerText()).split('\n')[0], first.split('\n')[0]);
      await card.getByRole('button', { name: 'All seen' }).click();
      await card.waitFor({ state: 'detached' });
      await page.reload();
      await page.getByRole('combobox', { name: /^Message / }).waitFor();
      assert.equal(await card.count(), 0);

      await page.goto(`${world.address}/chat/${world.chats().find(({ title }) => title === 'Seeds that get too old')!.id}/changes`);
      await page.getByRole('radio', { name: 'Turns' }).click({ force: true });
      const turns = page.getByRole('region', { name: 'What each turn changed' });
      await turns.getByText('4 changed files').waitFor();
      await world.ask('/api/settings', { set: { shape: 'cinder' } });
      await turns.waitFor({ state: 'detached' });
      assert.equal(await page.getByRole('radio', { name: 'Turns' }).count(), 0);
      await page.getByRole('radio', { name: 'Commits' }).waitFor({ state: 'attached' });
      await world.ask('/api/settings', { set: { shape: 'affect' } });
      await turns.getByText('4 changed files').waitFor();
    });
  } finally {
    await world.ask('/api/settings', { set: { shape: 'cinder' } });
  }
});
