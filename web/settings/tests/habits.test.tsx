import { act as inReact, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { go } from '../../frame/place.ts';
import { world } from '../../goals/tests/world.tsx';
import { FakeSocket } from '../../live/tests/help.ts';
import { HabitsPart } from '../habits.tsx';
import { agent } from './help.ts';

const page = world();

test('the page of an agent changes one of its own settings at a time, and an agent without any shows nothing', async () => {
  const sent: object[] = [];
  let habits: object = { file: '/h/settings.json', style: { now: 'Mine', names: ['default', 'Concise'] }, sandbox: false, foldAt: { now: null, least: 100_000 }, reserve: ['x-old', 'claude-small'] };
  page.core([], { '/api/agent-files/habits?agent=pi': { habits: null } });
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (how?.method === 'POST' && where.includes('/habits')) {
      const { set } = JSON.parse(String(how.body));
      sent.push(set);
      if (set.style !== undefined) habits = { ...habits, style: { now: set.style, names: ['default', 'Concise'] } };
      return Response.json({});
    }
    return where.includes('habits?agent=claude') ? Response.json({ habits }) : others(where, how);
  });
  const { container } = render(<HabitsPart agent={agent('pi', 'Pi')} />);
  render(<HabitsPart agent={agent('claude', 'Claude')} />);
  page.shows([]);

  await userEvent.click(await screen.findByRole('button', { name: 'Mine' }));
  // One whose file is gone can still be seen, and left.
  expect(screen.getAllByRole('menuitemradio').map((one) => one.textContent)).toEqual(['The usual one', 'Mine', 'Concise']);
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'The usual one' }));
  await screen.findByRole('button', { name: 'The usual one' });
  await userEvent.click(screen.getByRole('button', { name: 'x-old, Claude Small' }));
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'Claude Big' }));
  // A sign that stands between no thousands is no such sign: 200000.5 is not two million and five.
  const foldAt = screen.getByRole('textbox', { name: 'Compacts its context at' });
  await userEvent.type(foldAt, '200000.5{Enter}');
  expect(screen.getByText(/100,000.*10,000,000/)).toBeTruthy();
  await userEvent.clear(foldAt);
  await userEvent.type(foldAt, '200.000{Enter}');
  await userEvent.click(screen.getByRole('switch', { name: /sandbox/ }));
  await waitFor(() => expect(sent).toEqual([{ style: null }, { reserve: ['x-old', 'claude-small', 'claude-big'] }, { foldAt: 200_000 }, { sandbox: true }]));
  expect(container.textContent).toBe('');
});

test('what is refused stands behind the last row; a check of the agent says in which project it runs', async () => {
  page.core([], { '/api/agent-files/habits?agent=claude': { habits: { file: '/h/settings.json', style: null, sandbox: false, foldAt: null, reserve: null }, checkup: true } });
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => (how?.method === 'POST' && where.includes('/habits') ? Response.json({ error: { code: 'failed', text: 'The file is locked' } }, { status: 500 }) : others(where, how)));
  go({ view: 'settings', page: 'agent-claude', project: 'p' });
  render(<HabitsPart agent={agent('claude', 'Claude')} />);
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'shop', path: '/shop', missing: false }], chats: [], goals: [], gone: [] }));
  await userEvent.click(await screen.findByRole('switch', { name: /sandbox/ }));
  const why = await screen.findByRole('alert');
  expect(why.textContent).toContain('The file is locked');
  const check = screen.getByRole('button', { name: 'Check' });
  expect(check.compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(check.closest('.leaf-line')!.textContent).toMatch(/In shopCheck$/);
  go({ view: 'new' });
});
