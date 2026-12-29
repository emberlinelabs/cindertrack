import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import { handIsAt, InFocus } from '../in-focus.ts';
import { useKey } from '../keys.ts';

afterEach(() => handIsAt(null));

test('of a talk and the subagent beside it the one the hand is at hears the keys, and nothing is drawn anew when it moves', async () => {
  const heard: string[] = [];
  let drawn = 0;
  function One({ name }: { name: string }) {
    drawn++;
    useKey('N', () => void heard.push(name));
    return <button type="button">{name}</button>;
  }
  render(<><InFocus value="talk"><One name="talk" /></InFocus><aside className="panel"><InFocus value="panel"><One name="its" /></InFocus></aside><InFocus value={false}><One name="other" /></InFocus><InFocus value="covered"><One name="under it" /></InFocus></>);
  // Safari brings what has the focus into view a moment later, and gives that up when a talk is put back to its place meanwhile.
  const first = drawn;
  for (const at of ['talk', 'its', 'talk']) {
    handIsAt(screen.getByRole('button', { name: at }));
    await userEvent.keyboard('n');
  }
  expect(heard).toEqual(['talk', 'its', 'talk']);
  expect(drawn).toBe(first);
});
