import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { setLanguage } from '../../words/words.ts';
import { LostForGood } from '../../live/until-there.ts';
import { Held } from '../held.tsx';

beforeEach(() => setLanguage('en'));

test('a page that breaks says so in its place and can be tried again; the rest stays', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let isBroken = true;
  const Page = () => {
    if (isBroken) throw new Error('no such field');
    return <p>the page</p>;
  };
  const { rerender } = render(<><p>beside it</p><Held of="a"><Page /></Held></>);
  expect(screen.getByRole('alert').textContent).toContain('no such field');
  expect(screen.getByText('beside it')).toBeTruthy();
  isBroken = false;
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByText('the page')).toBeTruthy();
  isBroken = true;
  rerender(<><p>beside it</p><Held of="a"><Page /></Held></>);
  expect(screen.getByRole('alert')).toBeTruthy();
  isBroken = false;
  // Another chat is another page.
  rerender(<><p>beside it</p><Held of="b"><Page /></Held></>);
  expect(screen.getByText('the page')).toBeTruthy();
});

test('one whose file never comes has the page loaded anew: nothing else brings it', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const reload = vi.fn();
  vi.stubGlobal('location', { ...location, reload });
  const Page = () => { throw new LostForGood('Load the page again.'); };
  render(<Held of="a"><Page /></Held>);
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(reload).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});
