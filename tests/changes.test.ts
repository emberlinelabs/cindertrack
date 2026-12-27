// The page of the changes on a real core and real repositories, in real browsers.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, webkit, type Browser, type Page } from 'playwright-core';
import { openHouse, until, type House } from '../core/tests/house.ts';
import { builtWeb } from './built-web.ts';

const top = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-changes-')));
let web: Awaited<ReturnType<typeof builtWeb>>;
let house: House;

function repository(name: string, files: Record<string, string>) {
  const folder = path.join(top, name);
  const at = (file: string) => path.join(folder, file);
  const put = (file: string, text: string) => {
    mkdirSync(path.dirname(at(file)), { recursive: true });
    writeFileSync(at(file), text);
  };
  // Git may take the file away and lay it down again just now.
  const read = (file: string) => {
    try {
      return readFileSync(at(file), 'utf8');
    } catch {
      return null;
    }
  };
  const git = (...words: string[]) => execFileSync('git', ['-C', folder, ...words], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  mkdirSync(folder);
  git('init', '-qb', 'main');
  for (const [key, value] of [['user.name', 'T'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) git('config', key!, value!);
  for (const [file, text] of Object.entries(files)) put(file, text);
  git('add', '-A');
  git('commit', '-qm', 'one');
  house.store.projects.add({ id: name, name, path: folder, missing: false });
  house.store.chats.add({ id: `chat-${name}`, projectId: name, title: name, adapter: 'scripted', folder, createdAt: Date.now(), options: { model: null, effort: null, permission: 'ask', fast: false } });
  return { folder, at, put, git, read };
}

before(async () => {
  web = await builtWeb();
  house = await openHouse({ webFolder: web.folder, act: async (action) => void (action.type === 'draft' && house.store.drafts.set(action.chatId, { text: action.text, files: [], at: Date.now() })) });
  house.store.settings.set('all', 'push-manner', { language: 'en' });
});
after(() => {
  house.close();
  web.close();
  rmSync(top, { recursive: true, force: true });
});

async function open(browser: Browser, options: object, name: string, faults: string[]): Promise<Page> {
  const page = await browser.newPage(options);
  page.on('pageerror', (error) => faults.push(error.message));
  await page.goto(`${house.address}/chat/chat-${name}/changes#in=${house.door.linkIn().split('#in=')[1]}`);
  return page;
}
const scope = async (page: Page, name: string) => {
  await page.getByRole('button', { name: /which changes/ }).click();
  await page.getByRole('menuitemradio', { name }).click();
};

const long = Array.from({ length: 80 }, (_, n) => `line ${n + 1}`);
const changed = long.with(39, 'line forty, changed').join('\n') + '\n';

for (const [name, browserType, options] of [
  ['chrome', chromium, { viewport: { width: 1440, height: 900 } }],
  ['webkit', webkit, { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true }],
] as const) {
  test(`${name}: whose changes, reading, remarks, committing, discarding, branches and pushing`, { skip: !existsSync(browserType.executablePath()) && 'this browser is not installed', timeout: 120_000 }, async () => {
    const isPhone = name === 'webkit';
    const { folder, put, git, read } = repository(name, { 'src/long.ts': `${long.join('\n')}\n`, 'by-hand.txt': 'one\n', 'gone.txt': 'one\n' });
    const server = path.join(top, `${name}.git`);
    execFileSync('git', ['init', '-q', '--bare', server]);
    git('remote', 'add', 'origin', server);
    git('push', '-qu', 'origin', 'main');
    git('switch', '-qc', 'work');
    house.tell(`chat-${name}`, { type: 'turn-began', turnId: 't' }, { type: 'act', itemId: 'a', act: { kind: 'change', files: [{ path: path.join(folder, 'src/long.ts'), how: 'edit' }, { path: 'src/new.ts', how: 'new' }] }, state: 'ok' });
    // While it works nothing may be moved under its feet.
    house.tell(`chat-${name}`, { type: 'turn-over', turnId: 't', how: 'done' });
    put('src/long.ts', changed);
    put('src/new.ts', 'export {}\n');
    put('by-hand.txt', 'two\n');

    const browser = await browserType.launch();
    try {
      const faults: string[] = [];
      const page = await open(browser, options, name, faults);
      // The list of files stands there while some are chosen; else each file has its own head.
      const files = page.getByRole('list', { name: 'Changed files' });
      const file = (its: string) => page.locator('.diff-file', { hasText: its }).first();
      const draft = () => house.ports.lists().chats.find(({ id }) => id === `chat-${name}`)?.draft?.text ?? '';

      // Of the chat only what it was seen to change; the rest is a press away.
      await file('long.ts').waitFor();
      assert.equal(await page.locator('.diff-file').count(), 2);
      await page.getByText('1 other file was changed, by a command or by somebody else').click();
      await file('by-hand.txt').waitFor();

      // What is hidden opens, words are marked.
      await page.locator('ins mark', { hasText: 'forty, changed' }).waitFor();
      await page.getByRole('button', { name: '36 unchanged lines' }).waitFor();
      await page.getByRole('button', { name: '37 unchanged lines' }).click();
      await page.locator('.ln', { hasText: 'line 45' }).waitFor();

      // A remark on a run of lines, and two together.
      await page.getByRole('button', { name: 'Remark on line 41' }).click();
      await page.getByRole('button', { name: 'Remark on line 43' }).click();
      await page.getByRole('textbox', { name: 'Remark on line 41-43' }).fill('Why?');
      await page.getByRole('button', { name: 'Remark on line 40' }).first().click();
      await page.getByRole('textbox', { name: 'Remark on line 40' }).fill('Keep it');
      await page.getByText('2 remarks').waitFor();
      await page.getByRole('button', { name: 'Add all to the message' }).click();
      await until(() => draft() === 'src/long.ts:41-43\n> line 43\nWhy?\n\nsrc/long.ts:40 (old line)\n> line 40\nKeep it', `the remarks in the message box, not ${draft()}`);

      // Seen: it folds, until it changes.
      const seen = page.getByRole('checkbox', { name: /Mark as seen/ }).first();
      await seen.click();
      await page.locator('.diff-file .tick[aria-checked=true]').waitFor();

      // Two of three are committed, the third stays as it is; and it can be taken back.
      await page.getByRole('button', { name: 'Commit…' }).click();
      await files.getByRole('checkbox', { name: /by-hand/ }).click();
      await page.getByRole('textbox', { name: 'What this commit does' }).fill('Two of three');
      await page.getByRole('button', { name: /^Commit 2 files/ }).click();
      await until(() => git('log', '-1', '--format=%s') === 'Two of three', 'the commit');
      assert.equal(git('status', '--porcelain'), 'M by-hand.txt');
      const back = (said: string) => page.locator('.way-back', { hasText: said }).getByRole('button', { name: 'Undo' }).click();
      await back('Committed 2 files');
      await until(() => git('log', '-1', '--format=%s') === 'one', 'the commit taken back');
      assert.equal(read('src/new.ts'), 'export {}\n');
      await page.getByRole('button', { name: 'Commit…' }).click();
      await page.getByRole('button', { name: /^Commit 3 files|^Commit ?⌘?/ }).first().waitFor();
      assert.equal(await page.getByRole('textbox', { name: 'What this commit does' }).inputValue(), 'Two of three');
      await page.getByRole('button', { name: 'Cancel' }).click();

      // Discarded, and back.
      const handHead = file('by-hand.txt');
      await handHead.hover();
      await handHead.getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: 'Discard the changes of this file' }).click();
      await until(() => read('by-hand.txt') === 'one\n', 'the discarding');
      await handHead.waitFor({ state: 'detached' });
      await back('Discarded the changes of 1 file');
      await until(() => read('by-hand.txt') === 'two\n', 'what was discarded, back');
      // One that comes into the list only while somebody commits would be left out: nobody has seen it.
      await handHead.waitFor();

      // Committed for good, published, and another branch.
      await page.getByRole('button', { name: 'Commit…' }).click();
      await page.getByRole('textbox', { name: 'What this commit does' }).fill('All of it');
      await page.getByRole('button', { name: /^Commit(?! …)/ }).last().waitFor();
      await page.locator('.commit-box button[data-kind=main]').click();
      await page.getByText('Everything is committed').waitFor();
      await page.getByRole('button', { name: 'Push', exact: true }).click();
      await until(() => execFileSync('git', ['-C', server, 'branch', '--list', 'work'], { encoding: 'utf8' }).includes('work'), 'the branch on the server');
      await scope(page, 'The branch against main');
      await file('new.ts').waitFor();
      put('by-hand.txt', 'three\n');
      await page.locator('.branch-line').getByRole('button', { name: 'work', exact: true }).click();
      await page.getByRole('menuitemradio', { name: /^main/ }).first().click();
      await page.getByText('1 file that is not committed is in the way').waitFor();
      await page.getByRole('button', { name: 'Put aside and switch' }).click();
      await until(() => git('branch', '--show-current') === 'main', 'the other branch');
      assert.equal(read('by-hand.txt'), 'one\n');

      if (!isPhone) {
        // Two columns where there is room.
        put('src/long.ts', changed);
        await scope(page, 'All that is not committed');
        await page.locator('.panel-tools button').first().click();
        await page.locator('.pair').first().waitFor();
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing sticks out sideways');
      assert.deepEqual(faults, []);
    } catch (error) {
      if (process.env.SHOTS) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(process.env.SHOTS, `changes-${name}.png`) });
      throw error;
    } finally {
      await browser.close();
    }
  });
}

for (const [name, browserType, options] of [
  ['chrome', chromium, { viewport: { width: 1440, height: 900 } }],
  ['webkit', webkit, { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true }],
] as const) {
  test(`${name}: the history, all branches, what was put aside and the worktrees`, { skip: !existsSync(browserType.executablePath()) && 'this browser is not installed', timeout: 120_000 }, async () => {
    const { folder, put, git, read } = repository(`more-${name}`, { 'a.txt': 'one\n', 'src/b.ts': 'export {}\n' });
    house.tell(`chat-more-${name}`, { type: 'turn-began', turnId: 't' }, { type: 'act', itemId: 'a', act: { kind: 'change', files: [{ path: 'src/b.ts', how: 'edit' }] }, state: 'ok' }, { type: 'turn-over', turnId: 't', how: 'done' });
    process.env.GIT_COMMITTER_DATE = new Date(Date.now() + 60_000).toISOString();
    for (let n = 1; n <= 60; n++) git('commit', '-q', '--allow-empty', '-m', `step ${n}`);
    put('src/b.ts', 'export const b = 2\n');
    git('commit', '-qam', 'The chat did this\n\nAnd says why.');
    git('switch', '-qc', 'lost');
    git('commit', '-q', '--allow-empty', '-m', 'only here');
    git('switch', '-q', 'main');
    delete process.env.GIT_COMMITTER_DATE;

    const browser = await browserType.launch();
    try {
      const faults: string[] = [];
      const page = await open(browser, options, `more-${name}`, faults);
      const tab = (name: string) => page.getByRole('radio', { name, exact: true }).click();
      const rows = page.locator('.git-rows .row');
      const back = () => page.locator('.panel-head').getByRole('button', { name: 'Back' }).click();

      await tab('Commits');
      await rows.filter({ hasText: 'by this chat' }).getByText('The chat did this').waitFor();
      assert.deepEqual([await rows.count(), await page.locator('.git-rows .own').count()], [50, 1]);
      await page.getByRole('button', { name: 'Older commits' }).click();
      await rows.getByText('one', { exact: true }).waitFor({ state: 'attached' });
      assert.equal(await rows.count(), 62);
      await rows.getByText('The chat did this').click();
      await page.getByText('And says why.').waitFor();
      await page.locator('.ln', { hasText: 'const b = 2' }).waitFor();
      await back();
      assert.equal(await rows.count(), 62);

      // Never the open one, and never without saying what goes.
      await tab('Branches');
      const drop = async (branch: string) => {
        await page.getByRole('button', { name: `What to do with ${branch}` }).click();
        await page.getByRole('menuitem', { name: 'Delete the branch' }).click();
      };
      await drop('main');
      await page.getByText('main is the branch that is open').waitFor();
      await drop('lost');
      await page.getByText('1 commit that is only on this branch will be lost.').waitFor();
      assert.match(git('branch'), /lost/);
      await page.getByRole('button', { name: 'Delete it' }).click();
      await rows.getByText('lost').waitFor({ state: 'detached' });
      assert.doesNotMatch(git('branch'), /lost/);
      await tab('Changes');

      // Put aside, looked at, and offered on its branch; taken back, and thrown away only on a word.
      put('a.txt', 'aside\n');
      await page.getByRole('button', { name: /which changes/ }).click();
      await page.getByRole('menuitem', { name: 'Changes put aside' }).click();
      await page.getByRole('button', { name: 'Put all changes aside' }).click();
      await rows.getByText('a.txt').waitFor();
      assert.equal(read('a.txt'), 'one\n');
      await back();
      await page.getByText('There are changes put aside from main').waitFor();
      await page.getByRole('button', { name: 'See them', exact: true }).click();
      await rows.getByText('a.txt').click();
      await page.locator('.ln', { hasText: 'aside' }).waitFor();
      await page.getByRole('button', { name: 'Take back' }).click();
      await page.getByText('Nothing is put aside').waitFor();
      assert.equal(read('a.txt'), 'aside\n');
      await page.getByRole('button', { name: 'Put all changes aside' }).click();
      await rows.getByText('a.txt').click();
      await page.getByRole('button', { name: 'Throw away…' }).click();
      await page.getByText('They cannot be brought back: a.txt').waitFor();
      await page.getByRole('button', { name: 'Throw them away' }).click();
      await page.getByText('Nothing is put aside').waitFor();
      assert.equal(git('status', '--porcelain'), '');
      await back();

      // A worktree with something of its own goes only on a word; one with a chat in it has no such button.
      const tree = path.join(top, `tree-${name}`);
      git('worktree', 'add', '-q', '-b', 'side', tree);
      writeFileSync(path.join(tree, 'only here.txt'), 'x\n');
      await tab('Worktrees');
      const row = page.locator('.git-rows .tree', { hasText: `tree-${name}` });
      await row.getByText('1 file not committed').waitFor();
      // The main checkout, where the chat works, has no menu at all.
      assert.equal(await page.getByRole('button', { name: /^What to do with/ }).count(), 1);
      await row.getByRole('button', { name: /^What to do with/ }).click();
      await page.getByRole('menuitem', { name: 'Remove…' }).click();
      await page.getByText('1 file that is only here will be lost: only here.txt').waitFor();
      assert.ok(existsSync(tree));
      await page.getByRole('button', { name: 'Remove it', exact: true }).click();
      await row.waitFor({ state: 'detached' });
      assert.ok(!existsSync(tree));
      await tab('Changes');

      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing sticks out sideways');
      assert.deepEqual(faults, []);
    } catch (error) {
      if (process.env.SHOTS) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(process.env.SHOTS, `more-${name}.png`) });
      throw error;
    } finally {
      await browser.close();
    }
  });
}

test('a file of a million changed lines and a change of 2,000 files stay quick', { skip: !existsSync(chromium.executablePath()) && 'this browser is not installed', timeout: 120_000 }, async () => {
  const { put } = repository('large', { 'a.txt': 'one\n' });
  put('million.txt', Array.from({ length: 1_000_000 }, (_, n) => `line ${n}`).join('\n'));
  for (let n = 0; n < 2000; n++) put(`d${n % 20}/f${n}.ts`, `export const x${n} = ${n}\n`);
  const browser = await chromium.launch();
  try {
    const faults: string[] = [];
    const page = await open(browser, { viewport: { width: 1440, height: 900 } }, 'large', faults);
    await page.getByRole('button', { name: /See .* other changed files?/ }).click();
    await page.getByRole('list', { name: 'Changed files' }).getByRole('checkbox').first().waitFor();
    // What makes it quick, counted instead of timed: a machine with much to do is no fault of the page.
    let [asked, pending, most] = [0, 0, 0];
    page.on('request', (request) => {
      if (!request.url().includes('/git/diff')) return;
      asked++;
      most = Math.max(most, ++pending);
    });
    const over = (request: { url(): string }) => void (request.url().includes('/git/diff') && pending--);
    page.on('requestfinished', over);
    page.on('requestfailed', over);
    const rows = await page.evaluate(async () => {
      const list = document.querySelector('.diff-list')!;
      let count = 0;
      for (let step = 0; step < 60; step++) {
        list.scrollTop += 900;
        await new Promise(requestAnimationFrame);
        count = Math.max(count, list.querySelectorAll('.placed').length);
      }
      return count;
    });
    assert.ok(rows < 200, `${rows} rows are in the page at once`);
    assert.ok(most <= 4 && asked < 450, `${asked} differences were asked for, ${most} at once`);
    await page.getByRole('list', { name: 'Changed files' }).getByRole('button', { name: /^million\.txt/ }).click();
    await page.locator('.ln', { hasText: 'line 0' }).first().waitFor();
    assert.ok((await page.locator('.diff-list .placed').count()) < 200);
    assert.deepEqual(faults, []);
  } catch (error) {
    if (process.env.SHOTS) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(process.env.SHOTS, 'changes-large.png') });
    throw error;
  } finally {
    await browser.close();
  }
});
