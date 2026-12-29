import { act as inReact, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { closeLive, openLive } from '../here.ts';
import { OnScreen } from '../on-screen.ts';
import { useAsked } from '../use-asked.ts';
import { FakeSocket, openFake } from './help.ts';

const shape = z.object({ n: z.number() });
let count = 0;
const asked = () => vi.mocked(fetch).mock.calls.filter(([where]) => where === '/api/goals/g').length;
beforeEach(() => {
  count = 0;
  vi.stubGlobal('fetch', vi.fn(async (where: string) => Response.json(where === '/api/goals/g' ? { n: ++count } : { door: '', now: 0, machines: [] })));
  openLive({ open: openFake });
  FakeSocket.last.greets();
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('a panel nobody sees asks nothing; seen again it asks once if something has changed meanwhile, and not at all if nothing has', async () => {
  let seen: number | undefined;
  const Shows = ({ stamp }: { stamp: number }) => {
    seen = useAsked(shape, '/api/goals/g', stamp).value?.n;
    return null;
  };
  const drawn = (isOn: boolean, stamp: number) => <OnScreen value={isOn}><Shows stamp={stamp} /></OnScreen>;
  const { rerender } = render(drawn(true, 1));
  await waitFor(() => expect(seen).toBe(1));
  rerender(drawn(false, 1));
  rerender(drawn(true, 1));
  expect(asked()).toBe(1);
  for (const stamp of [2, 3, 4]) rerender(drawn(false, stamp));
  expect([asked(), seen], 'what stood there stays').toEqual([1, 1]);
  rerender(drawn(true, 4));
  await waitFor(() => expect(seen).toBe(2));
  expect(asked()).toBe(2);
});

test('when the line is back it is asked again, for nobody knows what was missed', async () => {
  let seen: number | undefined;
  const Shows = () => {
    seen = useAsked(shape, '/api/goals/g').value?.n;
    return null;
  };
  render(<Shows />);
  await waitFor(() => expect(seen).toBe(1));
  inReact(() => FakeSocket.last.close());
  inReact(() => void window.dispatchEvent(new Event('online')));
  inReact(() => void FakeSocket.last.greets());
  await waitFor(() => expect(seen).toBe(2));
});
