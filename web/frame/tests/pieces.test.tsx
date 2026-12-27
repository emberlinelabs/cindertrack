import { render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { setLanguage } from '../../words/words.ts';
import { fetchAhead, fetchTrack, Piece } from '../pieces.tsx';

vi.mock('../../settings/settings.tsx', () => ({ Settings: () => <p>the settings</p> }));
let line = Promise.resolve();
vi.mock('../../layouts/track.tsx', async () => { await line; return { Track: () => <p>the line</p> }; });

test('whoever wears the line has it in the first drawing, and without a connection the page does not wait for it', async () => {
  await setLanguage('en');
  let comes = () => {};
  line = new Promise((resolve) => (comes = resolve));
  // Would never end if it waited for the file.
  await fetchTrack(0);
  comes();
  await fetchTrack();
  render(<Piece is="Track" chatId="c" openId={null} isPhone head={() => {}} />);
  expect(screen.getByText('the line')).toBeTruthy();
});

test('the settings stand there at the first press: they take the whole window, which would be empty until they came', async () => {
  await setLanguage('en');
  await fetchAhead();
  render(<Piece is="Settings" page={undefined} />);
  expect(screen.getByText('the settings')).toBeTruthy();
});
