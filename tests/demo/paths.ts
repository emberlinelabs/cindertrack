// Ten things a person does, in real browsers on the made-up world: `node --test tests/demo/paths.ts` (`npm run build:web` before it). Not among the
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
import { asked, greetings } from './told.ts';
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
    [`/goal/${goal.id}`, 'More about this goal'], [chatOf('odd-days'), 'subagent of'], [`${chatOf('Seeds that get too old')}/changes`, 'Mark as seen'], ['/schedules/new', 'div.field > input'],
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

onBoth('a preset named in a message, which two subagents then work by', async (page, device) => {
  const one = { adapter: 'claude', model: null, effort: null, permission: 'read' };
  // The second device finds it there.
  if (device === 'desk') await world.ask('/api/agents/presets', { name: 'Boat check', note: 'Only reads', ...one, others: [one] });
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await page.getByRole('menuitem', { name: 'harbour-board' }).click();
  await box(page).pressSequentially('@boa');
  const offered = page.getByRole('option', { name: /Boat check/ });
  await offered.waitFor();
  const seen = async (name: string) => {
    if (!process.env.PICTURES) return;
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: path.join(process.env.PICTURES, `${name}-${device}-${colorScheme}.png`) });
    }
  };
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
