import { render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import type { FilesDesk, Tab } from '../desk.ts';
import { SheetView } from '../sheet-view.tsx';

vi.mock('../sheet.ts', async (whole) => ({ ...(await whole<object>()), rowsOf: async () => { throw new Error('Too many quotes'); } }));

test('a table that cannot be read says so and does not go on reading for ever', async () => {
  const desk = { editorOf: () => ({ text: () => 'a,b\n' }) } as unknown as FilesDesk;
  render(<SheetView desk={desk} tab={{ path: 'a.csv', opened: null } as Tab} />);
  expect(await screen.findByText('Too many quotes')).toBeTruthy();
  expect(document.querySelector('[aria-busy]')).toBe(null);
});
