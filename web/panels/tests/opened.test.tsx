import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { setLanguage } from '../../words/words.ts';
import { useOpened } from '../opened.tsx';

test('a list that cannot be read says why and can be tried again; it is not shown as an empty one', async () => {
  await setLanguage('en');
  let isBroken = true;
  const read = async () => {
    if (isBroken) throw new Error('No line');
    return ['a.txt'];
  };
  function Page() {
    const bin = useOpened(read);
    return <><button onClick={bin.open}>open</button>{bin.trouble}{bin.list && <p>{bin.list.length} deleted</p>}</>;
  }
  render(<Page />);
  await userEvent.click(screen.getByRole('button', { name: 'open' }));
  expect((await screen.findByRole('alert')).textContent).toContain('No line');
  expect(screen.queryByText(/deleted/)).toBe(null);
  isBroken = false;
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('1 deleted')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBe(null);
});
