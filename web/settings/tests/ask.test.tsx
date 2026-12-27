import { act as inReact, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { useSettings } from '../ask.ts';
import { coreOf, keepsSettings } from './help.ts';

beforeEach(() => void openLive({ open: openFake }));
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});

test('two quick presses do not undo each other', async () => {
  const sent = coreOf(keepsSettings());
  const { result } = renderHook(() => useSettings(null));
  await waitFor(() => expect(result.current.answer).not.toBe(null));
  const { change } = result.current;
  await inReact(async () => {
    await Promise.all([
      change(({ skills }) => ({ set: { skills: { ...skills, explain: true } } })),
      change(({ skills }) => ({ set: { skills: { ...skills, lean: false } } })),
    ]);
  });
  expect(sent.map(({ body }) => body.set.skills)).toMatchObject([{ lean: true, explain: true }, { lean: false, explain: true }]);
  expect(result.current.answer!.values.skills).toMatchObject({ lean: false, explain: true });
});

test('a change that is refused leaves things as they were, says why, and the next one goes through', async () => {
  const core = keepsSettings();
  let isBroken = true;
  coreOf({ ...core, 'POST /api/settings': (body: object) => (isBroken ? Response.json({ error: { code: 'busy', text: 'The disk is full' } }, { status: 500 }) : core['POST /api/settings'](body)) });
  const { result } = renderHook(() => useSettings(null));
  await waitFor(() => expect(result.current.answer).not.toBe(null));
  await inReact(() => result.current.change({ set: { level: 'balanced' } }));
  expect(result.current).toMatchObject({ trouble: 'The disk is full', answer: { values: { level: 'saver' } } });
  isBroken = false;
  await inReact(() => result.current.change({ set: { level: 'balanced' } }));
  expect(result.current).toMatchObject({ trouble: null, answer: { values: { level: 'balanced' } } });
});
