import { expect, test } from 'vitest';
import { pageOf } from '../shown-page.tsx';

test('a page and a whole drawing can be looked at, other code cannot', () => {
  expect(pageOf('<p>x</p>', 'html')).toBe('<p>x</p>');
  for (const language of ['svg', 'xml', 'html']) expect(pageOf('<?xml version="1.0"?>\n<svg viewBox="0 0 1 1"></svg>', language)).toMatch(/<\/style>\s*<svg/);
  expect(pageOf('<svg viewBox', 'svg')).toBeNull();
  expect(pageOf('<note/>', 'xml')).toBeNull();
  expect(pageOf('a < b', 'html')).toBeNull();
  expect(pageOf('<p>x</p>', 'jsx')).toBeNull();
});
