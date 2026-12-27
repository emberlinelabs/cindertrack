// @vitest-environment node
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { chromium, webkit, type Page } from 'playwright-core';
import { expect, test } from 'vitest';

const code = stripTypeScriptTypes(readFileSync(path.join(import.meta.dirname, '../stay.ts'), 'utf8'));

/** A bare page that does what a transcript has to: `change` puts other rows there, `onscroll` hears the hand. */
const page = `<!doctype html><style>
  body { margin: 0 } #box { height: 400px; overflow-y: scroll; overflow-anchor: none } #box div { box-sizing: border-box; border-top: 1px solid }
</style><div id="box"></div><script type="module">${code}
  const box = document.getElementById('box');
  const place = () => ({ top: box.scrollTop, height: box.scrollHeight, view: box.clientHeight });
  let rows = [], follows = true, was = place();
  const hear = () => { const now = place(); follows = followsAfter(follows, was, now); was = now; };
  box.onscroll = hear;
  window.change = (after, holds) => {
    const top = placeAfter({ before: rows, after, top: box.scrollTop, view: box.clientHeight, follows, holds });
    if (holds) follows = false;
    rows = after;
    box.replaceChildren(...after.map(({ id, height }) => Object.assign(document.createElement('div'), { id, textContent: id, style: 'height:' + height + 'px' })));
    box.scrollTop = top;
    was = place();
  };
  window.rowsNow = () => rows;
  window.state = () => ({ follows, toEnd: box.scrollHeight - box.clientHeight - box.scrollTop });
  window.topOf = (id) => document.getElementById(id).getBoundingClientRect().top;
</script>`;

declare global {
  interface Window {
    change(after: { id: string; height: number }[], holds?: string): void;
    rowsNow(): { id: string; height: number }[];
    state(): { follows: boolean; toEnd: number };
    topOf(id: string): number;
  }
}
const state = (it: Page) => it.evaluate(() => window.state());
const topOf = (it: Page, id: string) => it.evaluate((name) => window.topOf(name), id);

test.each([
  ['Chrome', () => chromium.launch({ channel: 'chrome' })],
  ['WebKit', () => webkit.launch()],
])('in %s: following, leaving, reading on while all changes, and coming back', { timeout: 60_000 }, async (_, launch) => {
  const browser = await launch();
  try {
    const it = await browser.newPage({ viewport: { width: 600, height: 500 } });
    await it.setContent(page);
    await it.waitForFunction(() => 'change' in window);
    await it.evaluate(() => window.change(Array.from({ length: 30 }, (_, n) => ({ id: `r${n}`, height: 90 }))));
    expect(await state(it)).toEqual({ follows: true, toEnd: 0 });
    // The last row grows, as an answer does, one frame after the other.
    await it.evaluate(async () => {
      for (let n = 0; n < 20; n++) {
        window.change(window.rowsNow().map((row) => (row.id === 'r29' ? { ...row, height: row.height + 17 } : row)));
        await new Promise(requestAnimationFrame);
      }
    });
    expect(await state(it)).toEqual({ follows: true, toEnd: 0 });

    await it.mouse.move(300, 200);
    await it.mouse.wheel(0, -40);
    await it.waitForFunction(() => window.state().toEnd > 0 && !window.state().follows);
    await it.mouse.wheel(0, -900);
    await it.waitForFunction(() => window.state().toEnd >= 900);
    const read = await it.evaluate(() => window.rowsNow().find(({ id }) => window.topOf(id) >= 0)!.id);
    const before = await topOf(it, read);
    await it.evaluate(() => window.change([{ id: 'old', height: 777 }, ...window.rowsNow(), { id: 'new', height: 300 }]));
    expect(await topOf(it, read)).toBeCloseTo(before, 0);
    // What stands above folds into one line.
    await it.evaluate((id) => {
      const rows = window.rowsNow();
      window.change([{ id: 'line', height: 30 }, ...rows.slice(rows.findIndex((row) => row.id === id) - 3)]);
    }, read);
    expect(await topOf(it, read)).toBeCloseTo(before, 0);
    // The same line is pressed and opens above its rest.
    await it.evaluate((id) => {
      const rows = window.rowsNow();
      const index = rows.findIndex((row) => row.id === id) + 1;
      window.change([...rows.slice(0, index), { id: 'opened', height: 500 }, ...rows.slice(index)], id);
    }, read);
    expect(await topOf(it, read)).toBeCloseTo(before, 0);

    await it.mouse.wheel(0, 10_000);
    await it.waitForFunction(() => window.state().follows);
    await it.evaluate(() => window.change([...window.rowsNow(), { id: 'last', height: 200 }]));
    expect(await state(it)).toEqual({ follows: true, toEnd: 0 });
  } finally {
    await browser.close();
  }
});
