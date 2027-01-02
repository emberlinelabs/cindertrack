// The page of the files on a real core and a real folder, in real browsers.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, webkit, type Page } from 'playwright-core';
import { openHouse, until, type House } from '../core/tests/house.ts';
import { builtWeb } from './built-web.ts';

let web: Awaited<ReturnType<typeof builtWeb>>;
let house: House;
let folder: string;
const at = (name: string) => path.join(folder, name);
const put = (name: string, text: string | Buffer) => {
  mkdirSync(path.dirname(at(name)), { recursive: true });
  writeFileSync(at(name), text);
};
const onDisk = (name: string) => {
  try {
    return readFileSync(at(name), 'utf8');
  } catch {
    return null;
  }
};
const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

before(async () => {
  web = await builtWeb();
  house = await openHouse({ webFolder: web.folder, act: async (action) => void (action.type === 'draft' && house.store.drafts.set(action.chatId, { text: action.text, files: [], at: Date.now() })) });
  house.store.settings.set('all', 'push-manner', { language: 'en' });
  folder = path.join(house.folder, 'work');
  put('src/a.ts', 'const one = 1\nconst two = 2\n');
  put('src/deep/b.ts', 'export {}\n');
  put('docs/note.md', '# One\n\n> [!NOTE]\n> A word\n\n## Two\n\nsee [a](../src/a.ts)\n\n## Three\n');
  put('dot.png', dot);
  put('.gitignore', 'left-out\n');
  put('left-out/x', 'x');
  for (let n = 0; n < 3000; n++) put(`many/file ${n}.txt`, '');
  put('large.log', Array.from({ length: 400_000 }, (_, n) => `line ${n + 1} of a large file`).join('\n'));
  put('data.csv', `name;city;note\n${Array.from({ length: 50_000 }, (_, n) => `person ${n};"Café ""Nord"" ${n}";x`).join('\n')}`);
  put('big.csv', `n,text\n${Array.from({ length: 200_000 }, (_, n) => `${n},a text long enough to make this file a large one`).join('\n')}`);
  put('book.ipynb', JSON.stringify({ nbformat: 4, metadata: { language_info: { name: 'python' } }, cells: [
    { cell_type: 'markdown', source: '# A study' },
    { cell_type: 'code', execution_count: 7, source: 'show(table)', outputs: [
      { output_type: 'stream', text: 'counted 3\n' },
      { output_type: 'execute_result', data: { 'text/plain': 'the table', 'text/html': '<b>bold</b><script>try { parent.document.title = "out" } catch {} try { top.escaped = true } catch {}</script>' } },
      { output_type: 'display_data', data: { 'image/png': dot.toString('base64') } },
      { output_type: 'error', ename: 'E', evalue: 'no', traceback: ['\u001b[31mbroken\u001b[0m'] },
    ] },
  ] }));
  put('drawn.md', 'Look\n\n```mermaid\nflowchart LR\n  A[Ask] --> B["Answer <img src=x onerror=alert(1)>"]\n```\n\n```mermaid\nno diagram at all\n```\n');
  execFileSync('python3', ['-I', '-c', 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1], "w"); z.writestr("in/one.txt", "12345"); z.close()', at('packed.zip')]);
  const git = (...words: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...words], { stdio: 'pipe' });
  git('init', '-qb', 'main');
  git('add', '-A');
  git('commit', '-qm', 'one');
  put('src/new.ts', 'let x\n');
  house.store.projects.add({ id: 'q', name: 'Work', path: folder, missing: false });
  house.addChat('c', { projectId: 'q', folder });
  house.tell('c', { type: 'turn-began', turnId: 't' }, { type: 'act', itemId: 'a', act: { kind: 'change', files: [{ path: 'src/new.ts', how: 'new', diff: '@@ -0,0 +1 @@\n+let x\n' }] }, state: 'ok' }, { type: 'used', model: 'Model 9', input: 1, cacheRead: 0, cacheWritten: 0, output: 1 }, { type: 'turn-over', turnId: 't', how: 'done' });
});
after(() => {
  house.close();
  web.close();
});

const text = (page: Page) => page.locator('.cm-content').innerText();

for (const [name, browserType, options] of [
  ['Chrome', chromium, { viewport: { width: 1440, height: 900 } }],
  ['WebKit on a phone', webkit, { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true }],
] as const) {
  test(`${name}: folders, finding, reading, editing beside an agent, and a way back`, { skip: !existsSync(browserType.executablePath()) && 'this browser is not installed', timeout: 120_000 }, async () => {
    const browser = await browserType.launch();
    try {
      const page = await browser.newPage(options);
      const faults: string[] = [];
      page.on('pageerror', (error) => faults.push(error.message));
      const isPhone = 'isMobile' in options;
      put('src/a.ts', 'const one = 1\nconst two = 2\n');
      await page.goto(`${house.address}/chat/c/files?path=src/a.ts:2#in=${house.door.linkIn().split('#in=')[1]}`);
      const row = (file: string) => page.getByRole('treeitem', { name: new RegExp(`^${file.replace('.', '\\.')}`) });
      const tree = page.getByRole('tree', { name: 'Folders' });

      // The way to the file is open, what is new says so, what Git ignores is there and dim.
      await row('a.ts').and(page.locator('[aria-selected=true]')).waitFor();
      await row('new.ts').getByText('new', { exact: true }).waitFor();
      // How much room it has, and that it stands beside the text where there is room for both, hangs on this.
      assert.deepEqual(await tree.evaluate((it) => [it.parentElement!.className, it.nextElementSibling?.className]), ['files-body', 'file-open'], 'nothing stands between the folders and the page');
      await tree.focus();
      await page.keyboard.press('Home');
      await row('docs').and(page.locator('[data-at]')).waitFor();
      await page.keyboard.type('l');
      await page.locator('[data-ignored][data-at]', { hasText: 'left-out' }).waitFor();
      await page.keyboard.press('ArrowRight');
      await row('x').waitFor();
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.type('m');
      await page.keyboard.press('ArrowRight');
      await row('file 2.txt').waitFor();
      assert.ok((await tree.getByRole('treeitem').count()) < 80, 'only the rows that are seen are in the page');
      await page.keyboard.press('End');
      await row('package|src|large|\\.gitignore|dot').first().waitFor();
      await tree.focus();
      await page.keyboard.press('Home');
      await page.keyboard.type('m');
      await page.keyboard.press('ArrowLeft');

      // Edited here, and saved by itself.
      const editor = page.locator('.cm-content');
      await editor.click();
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+End' : 'Control+End');
      await page.keyboard.type('const three = 3');
      await page.getByRole('button', { name: 'Save', exact: true }).waitFor();
      await until(() => onDisk('src/a.ts') === 'const one = 1\nconst two = 2\nconst three = 3', 'the saving by itself');
      await page.getByRole('button', { name: 'Save', exact: true }).waitFor({ state: 'detached' });

      // An agent changes it: followed as long as nothing is unsaved.
      writeFileSync(at('src/a.ts'), 'const one = 1\nconst two = 22\nconst three = 3\n');
      await page.locator('.cm-line', { hasText: 'const two = 22' }).waitFor();
      await page.getByText('just changed elsewhere').waitFor();
      // At the same moment as the person: nothing is written over, and the person says which one.
      await editor.click();
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+End' : 'Control+End');
      await page.keyboard.type('mine');
      appendFileSync(at('src/a.ts'), 'theirs\n');
      await page.getByText('was changed elsewhere while you were writing').waitFor();
      assert.ok(onDisk('src/a.ts')!.endsWith('theirs\n'));
      await page.getByRole('button', { name: 'See the one on the disk' }).click();
      await page.locator('.theirs', { hasText: 'theirs' }).waitFor();
      await page.getByRole('button', { name: 'Keep mine' }).click();
      await until(() => onDisk('src/a.ts')!.endsWith('mine'), 'mine');

      // A line into the message box.
      await page.locator('.cm-lineNumbers .cm-gutterElement', { hasText: /^2$/ }).click();
      await page.getByRole('button', { name: 'Ask about this line' }).click();
      const draft = () => house.ports.lists().chats.find(({ id }) => id === 'c')?.draft?.text ?? '';
      await until(() => draft().endsWith('src/a.ts:2\n```ts\nconst two = 22\n```'), 'the line in the message box');

      // Found by name and by text.
      await page.getByRole('button', { name: 'Find a file' }).click();
      const field = page.getByRole('textbox', { name: 'Find a file' });
      await field.fill('dee b');
      await page.getByRole('option', { name: /b\.ts/ }).waitFor();
      await field.press('Enter');
      await page.locator('.cm-line', { hasText: 'export {}' }).waitFor();
      await page.getByRole('button', { name: 'Find a file' }).click();
      await page.getByRole('radio', { name: 'Text in files' }).check({ force: true });
      await page.getByRole('textbox', { name: 'Find text in files' }).fill('A word');
      await page.getByRole('option', { name: /note\.md:4/ }).click();
      await page.locator('.cm-line', { hasText: '> A word' }).waitFor();
      await page.getByRole('button', { name: 'See it as a page' }).click();
      await page.getByText('Note', { exact: true }).waitFor();
      await page.getByRole('navigation', { name: 'Contents' }).getByRole('button', { name: 'Three' }).waitFor();
      await page.locator('.markdown-page').getByRole('link', { name: 'a', exact: true }).click();
      await page.locator('.cm-line', { hasText: 'const one = 1' }).waitFor();

      // A picture with its size, and a large file in parts, of which one line is asked for.
      const reach = async (where: string) => {
        await page.evaluate((to) => {
          history.pushState({}, '', to);
          dispatchEvent(new PopStateEvent('popstate'));
        }, `/chat/c/files?path=${encodeURIComponent(where)}`);
      };
      await reach('dot.png');
      await page.getByText('1 × 1').waitFor();
      const began = performance.now();
      await reach('large.log:300000');
      await page.locator('.cm-line', { hasText: 'line 300000 of a large file' }).waitFor();
      assert.ok(performance.now() - began < 5_000, 'a place far down in a large file is there at once');
      await page.locator('.cm-lineNumbers', { hasText: '300000' }).waitFor();
      await page.getByRole('button', { name: 'Part before' }).click();
      await page.locator('.cm-line', { hasText: 'line 300000 of a large file' }).waitFor({ state: 'detached' });

      // New, deleted, and back.
      const made = `made-${isPhone}.ts`;
      await row('src').first().click({ position: { x: 60, y: 10 } });
      if ((await row('src').first().getAttribute('aria-expanded')) === 'false') await row('src').first().click({ position: { x: 60, y: 10 } });
      await row('src').first().getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: 'New file…' }).click();
      await page.getByRole('textbox', { name: 'Name of the new file in src' }).fill(made);
      await page.keyboard.press('Enter');
      await until(() => onDisk(`src/${made}`) === '', 'the new file');
      await row(made).getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: 'Delete' }).click();
      await until(() => onDisk(`src/${made}`) === null, 'the deletion');
      await page.getByRole('button', { name: 'Undo' }).click();
      await until(() => onDisk(`src/${made}`) === '', 'the way back');

      // Dropped onto a folder, or chosen on a phone; a name that is taken is asked about.
      if (isPhone) {
        await row(made).click();
        await row(made).getByRole('button', { name: 'More' }).click();
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: 'Upload files…' }).click()]);
        await chooser.setFiles(['a.ts', 'dropped.txt'].map((file) => ({ name: file, mimeType: 'text/plain', buffer: Buffer.from('dropped') })));
      } else {
        await page.evaluate(() => {
          const data = new DataTransfer();
          data.items.add(new File(['dropped'], 'a.ts'));
          data.items.add(new File(['dropped'], 'dropped.txt'));
          const folderRow = document.querySelector('.file-row[data-path="src"]')!;
          for (const type of ['dragover', 'drop']) folderRow.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
        });
      }
      await page.getByText(/There is a file named a\.ts already/).waitFor();
      await until(() => onDisk('src/dropped.txt') === 'dropped', 'what was dropped');
      assert.ok(onDisk('src/a.ts')!.startsWith('const one'));
      await page.getByRole('button', { name: 'Skip' }).click();
      rmSync(at('src/dropped.txt'));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing sticks out sideways');
      assert.deepEqual(faults, []);
    } catch (error) {
      if (process.env.SHOTS) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(process.env.SHOTS, `files-${name}.png`) });
      throw error;
    } finally {
      await browser.close();
    }
  });
}

for (const [name, browserType, options] of [
  ['Chrome', chromium, { viewport: { width: 1440, height: 900 } }],
  ['WebKit on a phone', webkit, { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true }],
] as const) {
  test(`${name}: a table, a notebook, an archive and a diagram`, { skip: !existsSync(browserType.executablePath()) && 'this browser is not installed', timeout: 120_000 }, async () => {
    const browser = await browserType.launch();
    try {
      const page = await browser.newPage(options);
      const faults: string[] = [];
      page.on('pageerror', (error) => faults.push(error.message));
      const strange: string[] = [];
      page.on('request', (request) => void (/^(?:data|blob):/.test(request.url()) || request.url().startsWith(house.address) || strange.push(request.url())));
      await page.goto(`${house.address}/chat/c/files?path=data.csv#in=${house.door.linkIn().split('#in=')[1]}`);
      const reach = (where: string) => page.evaluate((to) => {
        history.pushState({}, '', to);
        dispatchEvent(new PopStateEvent('popstate'));
      }, `/chat/c/files?path=${encodeURIComponent(where)}`);

      await page.getByRole('columnheader', { name: 'city' }).waitFor();
      await page.getByRole('cell', { name: 'Café "Nord" 0', exact: true }).waitFor();
      await page.getByText('50,000 rows, 3 columns').waitFor();
      assert.ok((await page.getByRole('row').count()) < 80, 'only the rows that are seen are in the page');
      const table = page.getByRole('table', { name: 'data.csv' });
      await table.evaluate((element) => { element.scrollTop = element.scrollHeight; });
      await page.getByRole('cell', { name: 'person 49999' }).waitFor();
      // Over 5 MB only a part of it is a text to read; the table has all of it.
      await reach('big.csv');
      await page.getByText('200,000 rows, 2 columns').waitFor();

      await reach('book.ipynb');
      await page.getByRole('heading', { name: 'A study' }).waitFor();
      await page.getByText('counted 3').waitFor();
      await page.getByText('broken').waitFor();
      await page.locator('.notebook img').waitFor();
      assert.equal(await page.locator('iframe').count(), 0, 'no page of a stranger opens by itself');
      await page.getByRole('button', { name: 'Show the page' }).click();
      await page.frameLocator('.notebook iframe').getByText('bold').waitFor();
      assert.deepEqual(await page.evaluate(() => ['escaped' in window, document.title === 'out']), [false, false]);

      await reach('packed.zip');
      await page.getByRole('cell', { name: 'in/one.txt' }).waitFor();
      await page.getByRole('cell', { name: '5 B' }).waitFor();

      // Who wrote a line: an agent that was seen to, or what Git says.
      await reach('src/a.ts:1');
      await page.locator('.cm-line', { hasText: 'const one = 1' }).waitFor();
      await page.getByRole('button', { name: /open files, and what to do/ }).click();
      await page.getByRole('menuitemradio', { name: 'Say who wrote the line I am on' }).click();
      await page.getByText(/^Line 1: T, .*, one$/).waitFor();
      await reach('src/new.ts:1');
      await page.getByText(/^Line 1: Model 9, /).waitFor();

      await reach('drawn.md');
      const drawing = page.getByRole('button', { name: 'Open the diagram larger' });
      await drawing.waitFor();
      assert.ok(await drawing.locator('img').evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth > 50)));
      await page.getByText('This diagram cannot be drawn').waitFor();
      await page.getByText('no diagram at all').waitFor();
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `diagram-${name}.png`) });
      await drawing.click();
      await page.locator('dialog[open] img').waitFor();
      assert.deepEqual(strange, [], 'nothing is fetched from elsewhere');
      assert.deepEqual(faults, []);
    } catch (error) {
      if (process.env.SHOTS) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(process.env.SHOTS, `kinds-${name}.png`) });
      throw error;
    } finally {
      await browser.close();
    }
  });
}
