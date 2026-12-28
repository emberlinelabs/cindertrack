// Types into a real shell and reads from it on the page of the terminal, in real browsers.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, webkit, type Page } from 'playwright-core';
import { endShells, newHome } from '../core/shells/tests/help.ts';
import { openHouse, until, type House } from '../core/tests/house.ts';
import type { OpenTerminal } from '../web/shells/terminal.ts';
import { builtWeb } from './built-web.ts';

const home = newHome();
let web: Awaited<ReturnType<typeof builtWeb>>;
let house: House;

before(async () => {
  web = await builtWeb();
  house = await openHouse({ webFolder: web.folder, act: async (action) => void (action.type === 'draft' && house.store.drafts.set(action.chatId, { text: action.text, files: [], at: Date.now() })) });
  house.store.settings.set('all', 'language', 'en');
  mkdirSync(path.join(house.folder, 'work'));
  writeFileSync(path.join(house.folder, 'work/long'), Array.from({ length: 200 }, (_, n) => `row ${n} of the file`).join('\n'));
  writeFileSync(path.join(house.folder, 'work/a.ts'), '1\n2\n3\n');
  house.addChat('c', { folder: path.join(house.folder, 'work') });
  house.addChat('d', { folder: path.join(house.folder, 'work') });
});
after(() => {
  endShells(house.folder);
  house.close();
  web.close();
  // A shell that is just ending may still write its history there.
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

type Place = HTMLElement & { terminal: OpenTerminal };
const text = (page: Page) => page.evaluate(() => (document.querySelector('.terminal-place') as Place).terminal.recentText());
async function shows(page: Page, form: RegExp): Promise<void> {
  await page
    .waitForFunction((source) => new RegExp(source).test((document.querySelector('.terminal-place') as Place | null)?.terminal?.recentText() ?? ''), form.source, { timeout: 20_000 })
    .catch(async () => assert.fail(`${form} is not in ${JSON.stringify(await text(page))}`));
}
async function enter(page: Page, line: string): Promise<void> {
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
}
/** Where the text stands in the window: the middle of its first letter. */
const placeOf = (page: Page, wanted: string) =>
  page.evaluate((found) => {
    const { terminal } = document.querySelector('.terminal-place') as Place;
    terminal.find(found);
    const { left, top, width, height } = document.querySelector('.xterm-screen')!.getBoundingClientRect();
    const spot = terminal.spot()!;
    terminal.endFind();
    terminal.unselect();
    return { x: left + ((spot.col + 0.5) * width) / spot.cols, y: top + ((spot.row + 0.5) * height) / spot.rows };
  }, wanted);
/** One finger, which Playwright cannot move by itself. */
const finger = (page: Page, name: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', x: number, y: number) =>
  page.evaluate(([event, left, top]) => document.querySelector('.terminal-place .xterm-screen')!.dispatchEvent(new PointerEvent(event, { pointerId: 7, pointerType: 'touch', clientX: left, clientY: top, bubbles: true, cancelable: true })), [name, x, y] as const);

for (const [name, browserType, options] of [
  ['Chrome', chromium, { viewport: { width: 1440, height: 800 } }],
  ['WebKit on a phone', webkit, { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true }],
] as const) {
  test(`${name}: types, reads, pastes, finds, follows a path, hands lines to the chat, and lives through a new page`, { skip: !existsSync(browserType.executablePath()) && 'this browser is not installed', timeout: 90_000 }, async () => {
    const browser = await browserType.launch();
    try {
      const page = await browser.newPage(options);
      const faults: string[] = [];
      page.on('pageerror', (error) => faults.push(error.message));
      const address = `${house.address}/chat/c/terminal`;
      const isPhone = 'isMobile' in options;
      await page.goto(`${address}#in=${house.door.linkIn().split('#in=')[1]}`);
      await page.getByRole('button', { name: 'Open a terminal' }).click();
      await shows(page, /^> $/m);
      const again = async () => {
        await page.goto(address);
        await shows(page, /> $/);
        await page.evaluate(() => (document.querySelector('.terminal-place') as Place).terminal.focus());
      };
      await page.evaluate(() => (document.querySelector('.terminal-place') as Place).terminal.focus());

      await enter(page, 'echo hello é 🎄 | tr a-z A-Z');
      await shows(page, /\nHELLO .*🎄/);

      const paste = (words: string) =>
        page.evaluate((pasted) => {
          const clipboardData = new DataTransfer();
          clipboardData.setData('text/plain', pasted);
          document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
        }, words);
      await enter(page, 'cat > pasted-$$; wc -l < pasted-$$');
      const list = page.getByRole('button', { name: /change the terminal/ });
      await shows(page, /wc -l < pasted-\$\$\n$/);
      // The shell takes its own mark for pastes back when it starts a program: then a person is asked first.
      await paste('alpha\nbeta\ngamma\n');
      const dialog = page.getByRole('dialog', { name: 'Paste this?' });
      await dialog.getByText('alpha').waitFor();
      await dialog.getByRole('button', { name: 'Paste' }).click();
      await shows(page, /\ngamma\n/);
      await page.evaluate(() => (document.querySelector('.terminal-place') as Place).terminal.focus());
      await page.keyboard.press('Control+d');
      await shows(page, /\n *3\n/);

      if (isPhone) {
        // Not before a program runs that can be ended: a ^C while the shell still starts it hits nobody.
        await enter(page, `sh -c 'echo ru""ns; exec sleep 1000'`);
        await shows(page, /\nruns\n/);
        const ctrl = page.getByRole('button', { name: 'Ctrl', exact: true });
        await ctrl.tap();
        assert.equal(await ctrl.getAttribute('aria-pressed'), 'true');
        await page.keyboard.type('c');
        await shows(page, /\^C/);
        assert.equal(await ctrl.getAttribute('aria-pressed'), 'false');
      }

      // A program asks for the cursor's place. Once is right; a page that is loaded again must not answer it once more.
      await enter(page, "clear; printf '\\033[6n'; read -rs -d R place; echo; echo asked");
      await shows(page, /\nasked\n> $/);
      const before = await text(page);
      await again();
      assert.equal(await text(page), before);

      // Its words about the file would wait for a key on a screen as narrow as a phone's.
      await enter(page, 'vim -u NONE --cmd "set shm=F" long');
      await shows(page, /row 9 of the file/);
      const middle = await page.locator('.xterm-screen').boundingBox().then((box) => ({ x: box!.x + 50, y: box!.y + box!.height / 2 }));
      if (isPhone) {
        // vim has the whole screen, so nothing here has anything to scroll: a finger is a wheel for it.
        await finger(page, 'pointerdown', middle.x, middle.y);
        // Further than the screen is high: before that only the cursor of vim moves.
        for (let step = 1; step <= 40; step++) await finger(page, 'pointermove', middle.x, middle.y - step * 30);
        // Taken away without a flick: otherwise the next touch would only stop what still runs.
        await finger(page, 'pointercancel', middle.x, middle.y - 1200);
        await page.waitForFunction(() => !/row 0 of/.test((document.querySelector('.terminal-place') as Place).terminal.recentText()));
      }
      await enter(page, ':q!');
      await shows(page, /\n> $/);

      await enter(page, 'clear; echo at a.ts:2 and none.ts:3; seq 300 | tail -3');
      await shows(page, /\n300\n> $/);
      if (!isPhone) {
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+f' : 'Control+Shift+F');
        await page.getByRole('textbox', { name: 'Find in the terminal' }).fill('29');
        await page.getByText('1/2').waitFor();
        await page.keyboard.press('Enter');
        await page.getByText('2/2').waitFor();
        await page.keyboard.press('Escape');
      }
      const number = await placeOf(page, '299');
      if (isPhone) {
        await finger(page, 'pointerdown', number.x, number.y);
        await page.getByRole('toolbar', { name: 'Selected text' }).waitFor();
        await finger(page, 'pointerup', number.x, number.y);
        assert.equal(await page.locator('.terminal-handle:visible').count(), 2);
      } else {
        await page.mouse.dblclick(number.x, number.y);
      }
      await page.getByRole('toolbar', { name: 'Selected text' }).getByRole('button', { name: 'Put into the chat' }).click();
      await until(() => house.ports.lists().chats.find(({ id }) => id === 'c')?.draft?.text.endsWith('```\n299\n```') ?? false, 'the lines in the message box');

      const file = await placeOf(page, 'a.ts:2');
      if (isPhone) await page.touchscreen.tap(file.x, file.y);
      else {
        await page.mouse.move(file.x + 2, file.y);
        await page.locator('.xterm-cursor-pointer').waitFor();
        await page.mouse.click(file.x + 2, file.y);
      }
      await page.waitForURL(/\/chat\/c\/files\?path=a\.ts%3A2$/);
      await again();

      await enter(page, 'exit 4');
      await page.getByText('Ended with code 4').waitFor();
      await page.keyboard.press('Enter');
      await page.getByText('Ended with code 4').waitFor({ state: 'detached' });
      await shows(page, /\n> $/);
      // Not before it runs: a shell that has only read the line has nothing to lose, and is closed without a question.
      await enter(page, `sh -c 'echo a""sleep; exec sleep 1000'`);
      await shows(page, /\nasleep\n$/);
      await list.click();
      await page.getByRole('menuitem', { name: 'Close the terminal' }).click();
      await page.getByRole('dialog', { name: /^Close/ }).getByRole('button', { name: 'Close and stop' }).click();
      await page.getByRole('button', { name: 'Open a terminal' }).waitFor();
      assert.deepEqual(faults, []);
    } finally {
      await browser.close();
    }
  });
}

for (const [name, browserType] of [['Chrome', chromium], ['WebKit', webkit]] as const) {
  test(`${name}: a terminal stands there as it was left when one comes back from another chat, with what it printed meanwhile`, { skip: !existsSync(browserType.executablePath()) && 'this browser is not installed' }, async () => {
    const browser = await browserType.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 800 } });
      const to = (chatId: string) => page.locator(`.list a[href="/chat/${chatId}"]`).first().click();
      const seen = () => page.locator('.panel:not([hidden]) .terminal-place');
      await page.goto(`${house.address}/chat/c/terminal#in=${house.door.linkIn().split('#in=')[1]}`);
      await page.getByRole('button', { name: 'Open a terminal' }).click();
      await seen().waitFor();
      await seen().click();
      await enter(page, "seq 1 100; (while [ ! -e go ]; do sleep 0.1; done; echo la''ter) &");
      await shows(page, /\n100\n/);
      await seen().evaluate((place) => { place.dataset.same = ''; });
      const [box, before] = [await seen().boundingBox(), await text(page)];

      await to('d');
      await page.waitForFunction(() => document.querySelector('.terminal-place[data-same]')?.closest('[hidden]'));
      writeFileSync(path.join(house.folder, 'work/go'), '');
      await to('c');
      await seen().waitFor();
      assert.equal(await seen().getAttribute('data-same'), '');
      assert.deepEqual(await seen().boundingBox(), box);
      await shows(page, /later/);
      assert.ok((await text(page)).startsWith(before.trimEnd()));
      await seen().click();
      await enter(page, 'echo ty""ped');
      await shows(page, /\ntyped\n> $/);
      await page.getByRole('button', { name: /change the terminal/ }).click();
      await page.getByRole('menuitem', { name: 'Close the terminal' }).click();
      await page.getByRole('button', { name: 'Open a terminal' }).waitFor();
    } finally {
      rmSync(path.join(house.folder, 'work/go'), { force: true });
      await browser.close();
    }
  });
}

for (const [name, browserType, options] of [
  ['Chrome', chromium, { viewport: { width: 1440, height: 800 } }],
  ['WebKit on a phone', webkit, { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true }],
] as const) {
  test(`${name}: a command of the person's own runs in a project, and what listens then is stopped`, { skip: (process.platform === 'win32' && 'nobody can tell there') || (!existsSync(browserType.executablePath()) && 'this browser is not installed'), timeout: 90_000 }, async () => {
    const browser = await browserType.launch();
    try {
      const page = await browser.newPage(options);
      const faults: string[] = [];
      page.on('pageerror', (error) => faults.push(error.message));
      writeFileSync(path.join(house.folder, 'home/commands.json'), JSON.stringify({ commands: [{ name: 'Serve', command: `node -e "require('node:http').createServer().listen(0)"` }] }));
      await page.goto(`${house.address}/chat/c/terminal#in=${house.door.linkIn().split('#in=')[1]}`);
      const isFirst = name === 'Chrome';
      if (isFirst) await page.getByRole('list', { name: 'Quick commands' }).getByRole('button', { name: 'Serve' }).click();
      else {
        // The one of before is lost and stands there still. A long command is seen as a whole before it runs.
        await page.getByRole('button', { name: 'New terminal' }).click();
        await page.getByRole('menuitem', { name: /^Serve/ }).click();
        await page.getByRole('dialog', { name: 'Run “Serve”?' }).getByRole('button', { name: 'Run' }).click();
      }
      const stop = page.getByRole('list', { name: 'Open ports' }).getByRole('button', { name: /^Stop node on :\d+…$/ });
      await stop.waitFor();
      await stop.click();
      const dialog = page.getByRole('dialog', { name: 'Stop node?' });
      await dialog.getByText(/It listens on port \d+/).waitFor();
      await dialog.getByRole('button', { name: 'Stop it' }).click();
      await page.getByText(/^Stopped node, port \d+ is free/).waitFor();
      await page.getByRole('list', { name: 'Open ports' }).waitFor({ state: 'detached' });
      // The shell it ran in is still there.
      await shows(page, /> $/);
      assert.deepEqual(faults, []);
    } catch (error) {
      if (process.env.SHOTS) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(process.env.SHOTS, `ports-${name}.png`) });
      throw error;
    } finally {
      await browser.close();
      rmSync(path.join(house.folder, 'home/commands.json'), { force: true });
      endShells(house.folder);
    }
  });
}
