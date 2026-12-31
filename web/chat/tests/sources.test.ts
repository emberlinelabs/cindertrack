import { expect, test } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import { sourcesIn } from '../sources.tsx';

const fetched = (address: string, state = 'ok') => ({ kind: 'act', itemId: address, body: { act: { kind: 'fetch', address }, state } }) as unknown as Item;

test('a page that was read is named once, one that failed or is no page of the web is not', () => {
  const seen = sourcesIn([fetched('https://www.example.org/a'), fetched('https://example.net/b'), fetched('https://www.example.org/a'), fetched('https://example.com', 'failed'), fetched('about:blank'), fetched('mailto:a@example.org')]);
  expect(seen).toEqual([{ href: 'https://www.example.org/a', host: 'example.org' }, { href: 'https://example.net/b', host: 'example.net' }]);
});
