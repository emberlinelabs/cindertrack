import { beforeEach, expect, test, vi } from 'vitest';
import type { Action, ClientFrame, ServerFrame } from '../../../protocol/wire.ts';
import { createSurfaces } from '../surfaces.ts';

let sent: ClientFrame[];
/** What the core was asked, and how it answers each. */
let asked: { action: Action; done(): void; fails(code: string): void }[];
let surfaces: ReturnType<typeof createSurfaces>;
const told = (note: string) => surfaces.hear({ type: 'surface', surfaceId: 's', whole: true, version: 1, body: { kind: 'drawing', parts: {} }, set: { '/note': note }, bindings: [] } as unknown as Extract<ServerFrame, { type: 'surface' }>);
const watching = () => sent.map((frame) => (frame as Extract<ClientFrame, { type: 'watch-surface' }>).on);
const settled = () => new Promise((done) => setImmediate(done));

beforeEach(() => {
  [sent, asked] = [[], []];
  surfaces = createSurfaces({
    send: (frame) => sent.push(frame),
    act: (action) => new Promise((done, fail) => asked.push({ action, done, fails: (code) => fail(Object.assign(new Error(code), { code })) })),
  });
});

test('what was typed without a line outlives leaving the surface, and goes with the next one', async () => {
  const leave = surfaces.watch('s');
  told('old');
  surfaces.fill('s', '/note', 'an hour of notes');
  leave();
  asked[0]!.fails('away');
  await settled();
  expect(watching()).toEqual([true]);

  // Back before there is a line: it stands there.
  const leaveAgain = surfaces.watch('s');
  expect(surfaces.now('s')!.data).toEqual({ note: 'an hour of notes' });
  leaveAgain();
  asked[1]!.fails('away');
  await settled();

  expect(surfaces.again()).toEqual([{ type: 'watch-surface', surfaceId: 's', on: true }]);
  told('old');
  expect(asked[2]!.action).toMatchObject({ type: 'surface-fill', surfaceId: 's', set: { '/note': 'an hour of notes' } });
  asked[2]!.done();
  await settled();
  // The core has it, nobody looks: nothing of it is kept.
  expect([surfaces.now('s'), watching().at(-1), surfaces.again()]).toEqual([null, false, []]);
});

test('a surface that was left with nothing unsent is let go at once, one that is gone or signed out in any case', async () => {
  surfaces.watch('s')();
  expect(watching()).toEqual([true, false]);
  for (const end of [() => surfaces.forget('s'), () => surfaces.clear()]) {
    const leave = surfaces.watch('s');
    told('old');
    surfaces.fill('s', '/note', 'new');
    leave();
    asked.at(-1)!.fails('away');
    await settled();
    end();
    expect([surfaces.now('s'), surfaces.again()]).toEqual([null, []]);
  }
});

test('typed again while the first words are on their way, both arrive', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const leave = surfaces.watch('s');
  told('old');
  surfaces.fill('s', '/note', 'one');
  vi.runAllTimers();
  surfaces.fill('s', '/note', 'two');
  leave();
  vi.useRealTimers();
  expect(asked.map(({ action }) => 'set' in action && action.set)).toEqual([{ '/note': 'one' }, { '/note': 'two' }]);
  asked[0]!.done();
  await settled();
  expect(surfaces.again()).toHaveLength(1);
  asked[1]!.done();
  await settled();
  expect(surfaces.again()).toEqual([]);
});
