import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import { TakenOutSchema } from '../../../protocol/talk.ts';
import { chatLine } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { takeIn, takeOut } from '../take-out.ts';
import { writer } from './rows.ts';

const chat = chatLine('c', { title: 'Café path: a/b', adapter: 'claude', folder: '/p' });
const kept = '/home/files/aaaaaaaaaaaa/bbbbbbbbbbbb.png';
let asked: string[] = [];

function world(pages: Item[][], epochs: number[] = []) {
  vi.stubGlobal('fetch', async (where: string) => {
    asked.push(where);
    if (where.includes('/items?')) {
      const before = Number(new URL(where, 'http://x').searchParams.get('before'));
      const index = pages.findLastIndex((page) => page[0]!.firstSeq < before);
      return Response.json({ items: pages[index], epoch: epochs.shift() ?? 0, more: index > 0 });
    }
    if (where.includes('gone')) return new Response('{}', { status: 404 });
    return new Response(new Blob(['PNG'], { type: 'image/png' }));
  });
}
function rows() {
  const it = writer();
  it.turn({ model: 'Opus' });
  it.asks('Look at <b>this</b>', { files: [{ name: 'shot.png', mime: 'image/png', path: kept, bytes: 3 }] });
  it.thinks('Hm');
  it.does({ kind: 'run', command: 'npm test' }, 'failed', { text: '\u001b[31mbroken\u001b[0m\n```\nfence', exitCode: 1 });
  const helper = it.does({ kind: 'helper', title: 'Look closer', wish: 'Please' });
  it.says('Helper says', { parent: helper.itemId });
  it.says('**Done**, see ![it](docs/one.png), ![gone](gone.png) and ![far](https://track.example/p.png).\n\n```ts\nconst a = 1;\n```\n\n<script>alert(1)</script>');
  return it.rows;
}
beforeEach(async () => {
  asked = [];
  await setLanguage('en');
});
afterEach(() => vi.unstubAllGlobals());

test('Markdown holds everything that was said and done, over all pages', async () => {
  const all = rows();
  world([all.slice(0, 3), all.slice(3)]);
  const { name, blob } = await takeOut(chat, 'Claude', 'markdown', true);
  expect(name).toBe('Café path a b.md');
  const text = await blob.text();
  expect(asked.filter((where) => where.includes('/items?'))).toHaveLength(2);
  expect(text).toMatch(/^# Café path: a\/b\n\n## You, /);
  expect(text).toContain('Look at <b>this</b>\n\n- shot.png');
  expect(text).toContain('<details><summary>Got an error from npm test, failed</summary>\n\n````\nbroken\n```\nfence\n````');
  expect(text).toContain('> Helper says');
  expect(text).toContain('### Claude\n\n**Done**, see ![it](docs/one.png)');
  expect((await (await takeOut(chat, 'Claude', 'markdown', false)).blob.text())).not.toContain('Hm');
});

test('a line break of an answer is one in the Markdown and on the page, and code, tables and lists stay as they were', async () => {
  const it = writer();
  it.turn();
  const rest = '- a\n  more\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |\n\n```\none\ntwo\n```\n\n$$\na\n$$';
  it.says(`item 1\n**item\n2**\nitem 3\n\n> q\n> r\n\n${rest}`);
  world([it.rows]);
  const text = await (await takeOut(chat, 'Claude', 'markdown', true)).blob.text();
  expect(text).toContain(`item 1  \n**item  \n2**  \nitem 3\n\n> q  \n> r\n\n${rest}\n`);
  const page = new DOMParser().parseFromString(await (await takeOut(chat, 'Claude', 'page', true)).blob.text(), 'text/html');
  expect([...page.querySelectorAll('.prose p')].map((one) => one.querySelectorAll('br').length)).toEqual([3, 1, 0]);
  expect(page.querySelectorAll('.prose :is(li, table, pre) br')).toHaveLength(0);
});

test('a page holds its pictures, runs nothing, loads nothing, and has no button', async () => {
  world([rows()]);
  const { blob, missing } = await takeOut(chat, 'Claude', 'page', true);
  const text = await blob.text();
  expect(missing).toBe(1);
  expect(asked).toContain('/api/chats/aaaaaaaaaaaa/files/bbbbbbbbbbbb.png');
  const page = new DOMParser().parseFromString(text, 'text/html');
  expect(page.querySelector('meta[http-equiv]')!.getAttribute('content')).toContain("default-src 'none'");
  expect(page.querySelectorAll('script, button, iframe, link')).toHaveLength(0);
  const pictures = [...page.querySelectorAll('img')].map((one) => one.getAttribute('src')!);
  expect(pictures).toHaveLength(2);
  expect(pictures.every((src) => src.startsWith('data:image/png;base64,'))).toBe(true);
  expect(page.querySelector('a[href="https://track.example/p.png"]')).not.toBeNull();
  expect(page.body.textContent).toContain('Look at <b>this</b>');
  expect(page.body.textContent).toContain('Helper says');
  expect([...page.querySelectorAll('details')].filter((one) => one.hasAttribute('open'))).toHaveLength(2);
});

test('the pictures of a chat on another computer are asked for there', async () => {
  world([rows()]);
  await takeOut({ ...chat, id: 'mmmmmmmmmmmm~c', projectId: 'mmmmmmmmmmmm~p' }, 'Claude', 'page', true);
  expect(asked.map(decodeURIComponent)).toContain('/api/chats/mmmmmmmmmmmm~aaaaaaaaaaaa/files/bbbbbbbbbbbb.png');
});

test('the file for ourselves is what the core reads in', async () => {
  const all = rows();
  world([all]);
  const { name, blob } = await takeOut(chat, 'Claude', 'file', true);
  expect(name).toMatch(/\.cindertrack\.json$/);
  const taken = TakenOutSchema.parse(JSON.parse(await blob.text()));
  expect(taken.items).toEqual(all);
  // A path that begins in a folder means nothing elsewhere.
  expect(taken.files).toEqual([{ path: kept, name: 'shot.png', mime: 'image/png', data: btoa('PNG') }]);

  let sent: unknown;
  vi.stubGlobal('fetch', async (where: string, init: RequestInit) => ((sent = JSON.parse(init.body as string)), Response.json({ chatId: new URL(where, 'http://x').searchParams.get('chat') })));
  expect(await takeIn('p', blob)).toMatch(/^[a-z0-9]{12}$/);
  expect(sent).toEqual(taken);
  await expect(takeIn('p', new Blob(['{"a":1}']))).rejects.toThrow('it is no chat saved by CinderTrack');
});

test('a chat that is taken back while it is read is read anew, and one that cannot be read is not saved', async () => {
  const all = rows();
  world([all.slice(0, 3), all.slice(3)], [0, 1, 1, 1]);
  expect(TakenOutSchema.parse(JSON.parse(await (await takeOut(chat, 'Claude', 'file', true)).blob.text())).items).toHaveLength(all.length);
  vi.stubGlobal('fetch', async () => Response.json({ error: { code: 'x', text: 'No' } }, { status: 500 }));
  await expect(takeOut(chat, 'Claude', 'markdown', true)).rejects.toThrow('No');
});
