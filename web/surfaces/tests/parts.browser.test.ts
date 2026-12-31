// @vitest-environment node
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import type { Page } from 'playwright-core';
import { browsers, openStage } from './browsers.ts';

let stage: Awaited<ReturnType<typeof openStage>>;
beforeAll(async () => void (stage = await openStage()), 60_000);
afterAll(() => stage.close());

const settled = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const lines = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => `line ${from + index}`).join('\n') + '\n';

for (const [name, launch] of browsers) {
  test(`in ${name}: 10,000 rows, a log that grows under a reader, and no way off the side of a phone`, { timeout: 90_000 }, async () => {
    const browser = await launch();
    try {
      const rows = Array.from({ length: 10_000 }, (_, index) => ({ no: (index * 7919) % 10_000, name: `Row ${index}` }));
      const table = await stage.agent('put', { title: 'Rows', drawing: { table: '{/rows}', filter: true }, data: { rows } });
      const page = await stage.open(browser, table);
      await page.getByRole('cell', { name: 'Row 0', exact: true }).waitFor();
      const drawn = () => page.locator('tbody tr').count();
      expect(await drawn()).toBeLessThan(80);
      // The columns stand where they are while other rows come into sight.
      const edges = () => page.locator('th').evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().left)));
      const before = await edges();
      await page.getByRole('region', { name: 'Table' }).focus();
      await page.keyboard.press('End');
      await page.getByRole('cell', { name: 'Row 9999', exact: true }).waitFor();
      expect(await edges()).toEqual(before);
      expect(await drawn()).toBeLessThan(80);
      await page.getByRole('columnheader', { name: 'no' }).getByRole('button').click();
      await page.keyboard.press('Tab');
      await page.getByRole('searchbox').fill('row 123');
      await page.getByText(/^\d\d of 10,000 rows$/).waitFor();
      // In the order of the numbers.
      const numbers = await page.locator('tbody tr:not([aria-hidden]) td:first-child').allTextContents();
      expect(numbers.map((text) => Number(text.replace(',', '')))).toEqual(numbers.map((text) => Number(text.replace(',', ''))).toSorted((a, b) => a - b));

      const log = await stage.agent('put', { title: 'Log', drawing: { log: '{/text}', label: 'Server' }, data: { text: lines(0, 500) } });
      await page.goto(`${stage.address}/surface/${log}`);
      const box = page.locator('.surface-log pre');
      await box.getByText('line 499').waitFor();
      const place = () => box.evaluate((it) => ({ top: it.scrollTop, toEnd: it.scrollHeight - it.clientHeight - it.scrollTop }));
      expect((await place()).toEnd).toBeLessThan(2);
      await stage.agent('set', log, { '/text': lines(0, 520) });
      await box.getByText('line 519').waitFor();
      expect((await place()).toEnd).toBeLessThan(2);
      // Somebody reads further up and has marked a word.
      await box.evaluate((it) => it.scrollTo(0, 300));
      await settled(page);
      await box.evaluate((it) => getSelection()!.selectAllChildren(it.querySelector('.block span')!));
      const marked = () => page.evaluate(() => getSelection()!.toString().length);
      const was = await marked();
      expect(was).toBeGreaterThan(100);
      const { top } = await place();
      // A window on a file loses its first lines, too.
      await stage.agent('set', log, { '/text': lines(0, 560) });
      await page.getByRole('button', { name: '40 new lines' }).waitFor();
      await stage.agent('set', log, { '/text': lines(100, 900) });
      await page.getByRole('button', { name: 'There are new lines' }).waitFor();
      expect((await place()).top).toBe(top);
      expect(await marked()).toBe(was);
      await page.getByRole('button', { name: 'There are new lines' }).click();
      await box.getByText('line 899').waitFor();
      expect((await place()).toEnd).toBeLessThan(2);

      // A phone, in the longest words and from right to left.
      const wide = await stage.agent('put', {
        title: 'A name that is much longer than the room it has to stand in, by many words', data: { a: 3 },
        drawing: [
          { row: [{ text: 'https://example.com/a/very/long/path/that/has/no/place/at/all/where/a/line/could/break.html' }, { state: 'working', label: 'ThisNameHasNoSpaceInItAnywhereSoItHasToBreakSomewhereInside' }] },
          { chart: Array.from({ length: 40 }, (_, x) => ({ x, one: x, two: x * 2 })) }, { table: [{ a: 'x'.repeat(200), b: 1 }] }, { slider: 'Drag', at: '/a' }, { field: 'Text', at: '/b' }, { date: 'Day', at: '/c', time: true },
          { choice: ['One long choice', 'Another long choice', 'The third choice'], at: '/d' }, { code: 'npm run '.repeat(30) }, { steps: ['The first step has a very long name, to see how it breaks on a phone'] },
        ],
      });
      for (const dir of ['ltr', 'rtl']) {
        const phone = await stage.open(browser, wide, { width: 375, height: 700, dir });
        await settled(phone);
        expect(await phone.locator('.surface > .made').evaluate((it) => it.scrollWidth - it.clientWidth)).toBeLessThanOrEqual(0);
        const small = await phone.locator('.surface :is(button, select, input:not([type="radio"], [type="checkbox"]))').evaluateAll((all) => all.filter((one) => one.checkVisibility() && one.getBoundingClientRect().height < 44 && !one.closest('.choice, .field')).map((one) => one.outerHTML.slice(0, 80)));
        expect(small).toEqual([]);
        await phone.context().close();
      }
    } finally {
      await browser.close();
    }
  });

  test(`in ${name}: two screens of one surface, and a full one that can always be left`, { timeout: 60_000 }, async () => {
    const browser = await launch();
    try {
      const id = await stage.agent('put', { title: 'Two', drawing: [{ field: 'Name', at: '/name' }, { slider: 'Size', at: '/size', to: 10, step: 1 }], data: { name: 'a', size: 2 } });
      const [one, other] = [await stage.open(browser, id), await stage.open(browser, id)];
      await one.getByRole('textbox', { name: 'Name' }).fill('from here');
      await vi.waitFor(async () => expect(await other.getByRole('textbox', { name: 'Name' }).inputValue()).toBe('from here'));
      await other.getByLabel('Size').focus();
      await other.keyboard.press('ArrowRight');
      await vi.waitFor(async () => expect(await one.getByLabel('Size').inputValue()).toBe('3'));
      expect(await one.getByRole('textbox', { name: 'Name' }).inputValue()).toBe('from here');

      await one.getByRole('button', { name: 'Full screen' }).click();
      await vi.waitFor(() => expect(one.url()).toContain('/full'));
      const box = (await one.locator('.surface').boundingBox())!;
      expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, 1200, 800]);
      expect(await one.getByRole('textbox', { name: 'Name' }).inputValue()).toBe('from here');
      await one.keyboard.press('Escape');
      await vi.waitFor(() => expect(one.url()).not.toContain('/full'));
    } finally {
      await browser.close();
    }
  });
}
