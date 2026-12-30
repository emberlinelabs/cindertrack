import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { world } from '../../goals/tests/world.tsx';
import { FirstStart } from '../first-start.tsx';

const page = world();

test('where the folders cannot be loaded that is said, and one can try again and begin', async () => {
  let isBroken = true;
  page.core([]);
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (!where.includes('/api/projects')) return others(where, how);
    if (isBroken) return Response.json({ error: { code: 'broken', text: 'The disk is full.' } }, { status: 500 });
    return Response.json({ projects: [{ id: 'p', name: 'Lamp', path: '/lamp', missing: false, chats: 0, lastAt: null }], clones: [] });
  });
  const onBegun = vi.fn();
  render(<FirstStart onBegun={onBegun} />);
  expect(await screen.findByText('The disk is full.')).toBeTruthy();
  isBroken = false;
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('radio', { name: /Lamp/ });
  expect(screen.queryByText('The disk is full.')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Begin' }));
  expect(onBegun).toHaveBeenCalled();
});

test('a look for agents that comes to nothing says why, and goes when one succeeds', async () => {
  let isBroken = true;
  page.core([], { '/api/projects': { projects: [], clones: [] } });
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if (!where.includes('/look-again')) return others(where, how);
    return isBroken ? Response.json({ error: { code: 'broken', text: 'The disk is full.' } }, { status: 500 }) : Response.json({ agents: [], first: null });
  });
  render(<FirstStart onBegun={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Look again' }));
  expect(await screen.findByText('The disk is full.')).toBeTruthy();
  isBroken = false;
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('button', { name: 'Look again' });
  expect(screen.queryByText('The disk is full.')).toBeNull();
});

test('for code that lies on another computer the way leads to those', async () => {
  page.core([], { '/api/projects': { projects: [], clones: [] } });
  render(<FirstStart onBegun={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Work on another computer…' }));
  expect(location.pathname).toBe('/settings/machines');
});
