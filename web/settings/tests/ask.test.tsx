import { act as inReact, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SettingName, SettingsAnswer, SettingsWish, SettingValues } from '../../../protocol/services.ts';
import { dropAll, failed, lastNote, takeBack } from '../../list/way-back.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { useSettings } from '../ask.ts';
import { coreOf, keepsSettings, settings, values } from './help.ts';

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

test('what was refused can be put away, and refused once more it is said anew', async () => {
  let refuse!: () => void;
  coreOf({ ...keepsSettings(), 'POST /api/settings': () => new Promise((resolve) => { refuse = () => resolve(Response.json({ error: { code: 'busy', text: 'The disk is full' } }, { status: 500 })); }) });
  const { result } = renderHook(() => useSettings(null));
  await waitFor(() => expect(result.current.answer).not.toBe(null));
  const press = async () => {
    await inReact(async () => void result.current.change({ set: { level: 'balanced' } }));
    expect(result.current.trouble, 'gone while it is tried, so that it is read aloud again').toBe(null);
    await inReact(async () => refuse());
    await waitFor(() => expect(result.current.trouble).toBe('The disk is full'));
  };
  await press();
  await press();
  inReact(() => result.current.hush());
  expect(result.current.trouble).toBe(null);
});

/** The core as far as the way back needs it: a level of one's own is refused, and what is given back follows the first values. */
function givesBack(start: Partial<SettingValues>, own: SettingName[], project?: string) {
  let now = settings({ values: { ...values, ...start }, own, ...(project && { all: values }) });
  const where = `/api/settings${project ? `?project=${project}` : ''}`;
  const post = ({ set = {}, giveBack = [] }: SettingsWish) => {
    if (set.level === 'own') return Response.json({ error: { code: 'cannot-together', text: 'This level is not chosen' } }, { status: 400 });
    const first = Object.fromEntries(giveBack.map((name) => [name, values[name]]));
    now = { ...now, values: { ...now.values, ...first, ...set } as SettingValues, own: [...new Set([...now.own.filter((name) => !giveBack.includes(name)), ...(Object.keys(set) as SettingName[])])] };
    return { ...now, moved: null };
  };
  return { core: { [where]: () => now, 'POST /api/settings': post }, now: () => now, post };
}
const mine = { level: 'own', wants: ['tests', 'read'], readFrom: { lines: 9, files: 1 }, skills: { ...values.skills, explain: true }, goals: false } satisfies Partial<SettingValues>;
const names: SettingName[] = ['level', 'workflow', 'wants', 'readFrom', 'skills', 'delegation', 'goals'];

test.each([undefined, 'p'])('a set of one\'s own that one press took comes back whole, never by its name: project %s', async (project) => {
  const { core, now } = givesBack(mine, [...names, 'caps'], project);
  const sent = coreOf(core);
  const { result, unmount } = renderHook(() => useSettings(project ?? null));
  await waitFor(() => expect(result.current.answer).not.toBe(null));
  await inReact(() => result.current.change({ giveBack: names }, () => ({ names, text: 'As at first again' })));
  expect(now().own).toEqual(['caps']);
  expect(lastNote()!.text).toBe('As at first again');
  // Also from another page.
  unmount();
  await inReact(() => takeBack(lastNote()!, failed));
  const { level: _, ...parts } = mine;
  expect(sent.at(-1)!.body).toEqual({ set: { ...parts, workflow: null, delegation: values.delegation }, giveBack: [], ...(project && { project }) });
  expect(lastNote()).toBeUndefined();
});

test('a project that had nothing of its own follows all projects again', async () => {
  const sent = coreOf(givesBack({}, [], 'p').core);
  const { result } = renderHook(() => useSettings('p'));
  await waitFor(() => expect(result.current.answer).not.toBe(null));
  await inReact(() => result.current.change({ set: { level: 'thorough' } }, () => ({ names, text: 'Replaced' })));
  await inReact(() => takeBack(lastNote()!, failed));
  expect(sent.at(-1)!.body).toEqual({ set: {}, giveBack: names, project: 'p' });
});

/** As the page of the levels asks for it: only from a set of one's own there is something to take back. */
const overOwn = ({ values: { level } }: SettingsAnswer) => (level === 'own' ? { names, text: 'Replaced' } : null);

test.each(['one after the other', 'both at once'])('through two levels, as by the arrow keys, the one way back still leads to the set of one\'s own: %s', async (how) => {
  const { core, now } = givesBack(mine, names);
  coreOf(core);
  const { result } = renderHook(() => useSettings(null));
  await waitFor(() => expect(result.current.answer).not.toBe(null));
  const { change } = result.current;
  const [first, second] = [() => change({ set: { level: 'saver' } }, overOwn), () => change({ set: { level: 'balanced' } }, overOwn)];
  if (how === 'both at once') await inReact(async () => void (await Promise.all([first(), second()])));
  else { await inReact(first); await inReact(second); }
  expect(now().values.level).toBe('balanced');
  await inReact(() => takeBack(lastNote()!, failed));
  const { level: _, ...parts } = mine;
  expect(now().values).toMatchObject(parts);
  expect(lastNote(), 'and no second way back under it').toBeUndefined();
});

test('what somebody else changed between two of our levels is not written over', async () => {
  const { core, post, now } = givesBack(mine, names);
  coreOf(core);
  const { result } = renderHook(() => useSettings(null));
  await waitFor(() => expect(result.current.answer).not.toBe(null));
  await inReact(() => result.current.change({ set: { level: 'saver' } }, overOwn));
  // On another device, and this one has not heard of it.
  post({ set: { goals: true }, giveBack: [] });
  await inReact(() => result.current.change({ set: { level: 'balanced' } }, overOwn));
  await inReact(() => takeBack(lastNote()!, failed));
  expect(now().values).toMatchObject({ level: 'balanced', goals: true });
  expect(lastNote()!.text).toMatch(/changed since/);
  dropAll();
});

test('what somebody changed since is not written over by the way back', async () => {
  const { core, post, now } = givesBack(mine, names);
  const sent = coreOf(core);
  const { result } = renderHook(() => useSettings(null));
  await waitFor(() => expect(result.current.answer).not.toBe(null));
  await inReact(() => result.current.change({ giveBack: names }, () => ({ names, text: 'As at first again' })));
  // On another device.
  post({ set: { goals: false }, giveBack: [] });
  await inReact(() => takeBack(lastNote()!, failed));
  expect(sent).toHaveLength(1);
  expect(now().own).toEqual(['goals']);
  expect(lastNote()!.text).toMatch(/changed since/);
  dropAll();
});
