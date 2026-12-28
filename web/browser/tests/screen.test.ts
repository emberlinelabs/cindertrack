import { afterEach, expect, test, vi } from 'vitest';
import type { PictureWords } from '../../../protocol/browser.ts';
import { openScreen } from '../screen.ts';

const line = vi.hoisted(() => ({ said: [] as string[], printed: (_: Uint8Array<ArrayBuffer>) => {} }));
vi.mock('../../shells/link.ts', () => ({
  lineTo: (_: string, parts: { printed(bytes: Uint8Array<ArrayBuffer>): void }) => {
    line.printed = parts.printed;
    return { say: (text: string) => void line.said.push(text), close() {} };
  },
}));
afterEach(() => vi.unstubAllGlobals());

const message = (words: PictureWords) => {
  const text = new TextEncoder().encode(JSON.stringify(words));
  const bytes = new Uint8Array(4 + text.length);
  new DataView(bytes.buffer).setUint32(0, text.length);
  bytes.set(text, 4);
  return bytes;
};

test('a picture of the window before is not drawn over the new one, whether it was being read or still on its way', async () => {
  const reads: (() => void)[] = [];
  vi.stubGlobal('createImageBitmap', () => new Promise((done) => reads.push(() => done({ close() {} }))));
  const drawn: number[] = [];
  const screen = openScreen('/live/browser', { hear() {}, state() {} });
  screen.show((_, { n }) => void drawn.push(n));
  const comes = (n: number, window?: number) => line.printed(message({ n, width: 1, height: 1, ...(window && { window }) }));
  screen.look(1);
  comes(1, 1);
  comes(2, 1);
  reads[0]!();
  await vi.waitFor(() => expect(drawn).toEqual([1]));
  screen.look(2);
  comes(3, 1);
  comes(4, 2);
  // One of a core that does not say it yet.
  comes(5);
  reads.slice(1).forEach((read) => read());
  await vi.waitFor(() => expect(drawn).toEqual([1, 4, 5]));
  // Each is answered, or the next one would never come.
  await vi.waitFor(() => expect(line.said.filter((text) => text.includes('got'))).toHaveLength(5));
  screen.close();
});

test('nothing is filmed for a panel that is not on the screen, and the same window is once it is back', () => {
  line.said = [];
  const screen = openScreen('/live/browser', { hear() {}, state() {} });
  screen.look(7);
  screen.rest(true);
  screen.rest(false);
  expect(line.said.map((text) => JSON.parse(text).window)).toEqual([7, null, 7]);
  screen.close();
});
