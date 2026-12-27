import { expect, test } from 'vitest';
import { wordsOf } from '../notes.tsx';

test('each note goes into the message with its number, what it is about, and which picture is its own', () => {
  const thing = { name: 'button Buy', words: 'I point at this on http://localhost:3000/', picture: { name: 'picked.png', mime: 'image/png', path: '/files/a/k3/picked-2.png', bytes: 1 } };
  const drawing = { name: 'Drawn', words: 'Drawn on http://localhost:3000/', picture: new File([], 'drawn-x.png') };
  expect(wordsOf([{ ...thing, id: '1', says: ' Too small\n' }, { ...drawing, id: '2', says: '' }, { id: '3', name: 'p', words: 'I point at that', picture: null, says: 'Why?' }]).split('\n\n').map((one) => one.split('\n'))).toEqual([
    ['1. Too small', 'I point at this on http://localhost:3000/', expect.stringContaining('picked-2.png')],
    ['2.', 'Drawn on http://localhost:3000/', expect.stringContaining('drawn-x.png')],
    ['3. Why?', 'I point at that'],
  ]);
});
