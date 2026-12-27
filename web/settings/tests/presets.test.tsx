import { act as inReact, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Agents, Preset } from '../../../protocol/services.ts';
import { lastNote, takeBack } from '../../list/way-back.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { Presets } from '../presets.tsx';
import { agent, agentsOf, coreOf } from './help.ts';

beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
  inReact(() => void FakeSocket.last.greets());
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

test('presets are made, renamed, changed and deleted on one page, and a deleted one comes back', async () => {
  const user = userEvent.setup();
  let now: Agents = { ...agentsOf(agent('a', 'Ay')), presets: [] };
  const keep = (next: Preset[]) => (now = { ...now, presets: next });
  coreOf({
    '/api/agents': () => now,
    'POST /api/agents/presets': (wish: Preset) => keep([...now.presets, { ...wish, id: `p${now.presets.length}` }]),
    'POST /api/agents/presets/p0': (wish: Preset) => keep([{ ...wish, id: 'p0', gone: 'model' }]),
    'DELETE /api/agents/presets/p0': () => keep([]),
  });
  render(<Presets />);
  await screen.findByText('No presets yet');
  await user.click(screen.getByRole('button', { name: 'Add' }));
  await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Quick');
  await user.type(screen.getByRole('textbox', { name: 'What it is for' }), 'Small mends');
  await user.click(screen.getByRole('button', { name: /^Model/ }));
  await user.click(await screen.findByRole('menuitemradio', { name: /^Ay Small/ }));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Ay, Ay Small, Ask first, Small mends')).toBeTruthy();
  expect(now.presets).toEqual([{ id: 'p0', name: 'Quick', note: 'Small mends', adapter: 'a', model: 'a-small', effort: null, permission: 'ask' }]);

  await user.click(screen.getByRole('button', { name: 'Change Quick' }));
  await user.type(screen.getByRole('textbox', { name: 'Name' }), 'er{Enter}');
  expect(await screen.findByText('Quicker')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('Its model is not offered any more. Press to change it');
  await user.click(screen.getByRole('button', { name: 'Delete Quicker' }));
  await screen.findByText('No presets yet');
  expect(lastNote()?.text).toBe('Quicker deleted');
  await inReact(() => takeBack(lastNote()!, String));
  await waitFor(() => expect(now.presets.map(({ name, model }) => [name, model])).toEqual([['Quicker', 'a-small']]));
});
