import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { FolderPicker } from '../folder-picker.tsx';
import { SignIn } from '../sign-in.tsx';

// There before the page is, as the window of the app sees to it.
const bridge = vi.hoisted(() => {
  const its = { signIn: async () => 'K7Q4-M2XP', chooseFolder: async (): Promise<string | null> => '/Users/me/Café project' };
  Object.assign(window, { cindertrack: its });
  return its;
});

const asked: string[] = [];
beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal('fetch', async (where: string, init?: RequestInit) => {
    asked.push(`${where} ${init?.body ?? ''}`.trim());
    if (where.startsWith('/api/folders')) return Response.json({ path: '/Users/me', home: '/Users/me', parent: '/Users', folders: [], more: false });
    return Response.json({ device: { id: 'd', name: 'Mac' } });
  });
  openLive({ open: () => ({ close() {}, send() {}, readyState: 0 }) as unknown as WebSocket, page: async () => ({ items: [], epoch: 0, more: false }) });
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('in the window of the app nobody types a code; only when that fails the door is shown', async () => {
  const { unmount } = render(<SignIn wasIn={false} />);
  expect(screen.queryByRole('textbox')).toBeNull();
  await waitFor(() => expect(asked).toEqual([expect.stringMatching(/^\/api\/pair .*K7Q4-?M2XP/)]));
  unmount();
  bridge.signIn = () => Promise.reject(new Error('no'));
  render(<SignIn wasIn={false} />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'Code' })).toBeTruthy();
});

test('another folder is looked for beside the project one is in', async () => {
  render(<FolderPicker beside="/Users/me/work/app" onChosen={() => {}} />);
  await waitFor(() => expect(asked).toContain(`/api/folders?path=${encodeURIComponent('/Users/me/work')}`));
});

test('a folder can be chosen in the window of the system; to leave it changes nothing', async () => {
  render(<FolderPicker onChosen={() => {}} onClose={() => {}} />);
  const button = await screen.findByRole('button', { name: /window of the system/ });
  await userEvent.click(button);
  await waitFor(() => expect(asked).toContain(`/api/folders?path=${encodeURIComponent('/Users/me/Café project')}`));
  const before = asked.length;
  bridge.chooseFolder = async () => null;
  await userEvent.click(button);
  expect(asked).toHaveLength(before);
});
