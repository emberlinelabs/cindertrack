import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { takeUp } from '../asides.ts';
import { draftOf, forgetDrafts, writeDraft } from '../draft.ts';

const file = { name: 'a.png', mime: 'image/png', path: '/f/aside/a.png', bytes: 1 };
const aside = { id: 'asideaaaaaaa', projectId: 'p', text: 'for later', files: [file], at: 1 };

beforeEach(() => {
  localStorage.clear();
  forgetDrafts();
  writeDraft('new:p', () => ({ text: 'typed since', files: [] }));
});
afterEach(() => void vi.unstubAllGlobals());

test('a draft that is taken up stands in the box before the core lets go of it, and stays when the line breaks', async () => {
  const seen: string[] = [];
  vi.stubGlobal('fetch', async () => {
    seen.push(draftOf('new:p').text);
    throw new TypeError('Failed to fetch');
  });
  await takeUp('new:p', aside);
  expect(seen).toEqual(['for later\n\ntyped since']);
  expect(draftOf('new:p')).toMatchObject({ text: 'for later\n\ntyped since', files: [file] });
});

test('one that somebody else has taken up already goes out of the box again', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ error: { code: 'not-found', text: 'This draft was taken up already.' } }, { status: 404 }));
  await expect(takeUp('new:p', aside)).rejects.toMatchObject({ code: 'not-found' });
  expect(draftOf('new:p')).toMatchObject({ text: 'typed since', files: [] });
});
