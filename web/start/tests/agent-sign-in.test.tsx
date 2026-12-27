import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Agent } from '../../../protocol/services.ts';
import { setLanguage } from '../../words/words.ts';
import { useInstall, useSignIn } from '../agent-sign-in.tsx';

vi.mock('../../frame/pieces.tsx', () => ({ Piece: ({ id }: { id: string }) => <output>{id}</output> }));

const asked: string[] = [];
beforeEach(async () => {
  asked.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('fetch', async (where: string, { method = 'GET', body }: RequestInit = {}) => {
    asked.push(`${method} ${where}${body ? ` ${body}` : ''}`);
    return Response.json(/\/(sign-in|install)$/.test(where) ? { id: 's1' } : where.includes('/shells/') ? {} : { first: null, agents: [] });
  });
  await setLanguage('en');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Line({ signedIn }: { signedIn: boolean }) {
  const { button, terminal } = useSignIn({ id: 'claude', label: 'Claude', signedIn } as Agent);
  return <>{button}{terminal}</>;
}
const press = () => act(async () => screen.getByRole('button').click());

test('the page says only which agent, asks whether it is done, and takes the terminal away once it is', async () => {
  const { rerender } = render(<Line signedIn={false} />);
  await press();
  expect(asked).toEqual(['POST /api/agents/claude/sign-in']);
  expect(screen.getByText('s1')).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(4000));
  expect(asked[1]).toBe('POST /api/agents/look-again {"id":"claude"}');
  await act(async () => rerender(<Line signedIn />));
  expect(asked.at(-1)).toBe('DELETE /api/shells/s1?force=1');
  expect(screen.queryByText('s1')).toBeNull();
  const count = asked.length;
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  expect(asked).toHaveLength(count);
});

test('leaving it ends the command', async () => {
  render(<Line signedIn={false} />);
  await press();
  await press();
  expect(asked.at(-1)).toBe('DELETE /api/shells/s1?force=1');
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
});

test('an agent is installed by the command the page shows, and the terminal goes once it is there', async () => {
  function Install({ installed }: { installed: boolean }) {
    const { button, terminal } = useInstall({ id: 'pi', label: 'Pi', installed, toDo: { command: 'get pi' } } as Agent);
    return <>{button}{terminal}</>;
  }
  const { rerender } = render(<Install installed={false} />);
  await press();
  expect(asked).toEqual(['POST /api/agents/pi/install {"command":"get pi"}']);
  await act(async () => rerender(<Install installed />));
  expect(asked.at(-1)).toBe('DELETE /api/shells/s1?force=1');
});
