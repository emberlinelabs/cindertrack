// Surfaces on a store of their own behind a real door, in a process of its own, for the browser tests of the web app. Spoken to like `house-process.ts`.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Outgoing } from '../protocol/commands.ts';
import type { SurfaceAction } from '../core/chats/act.ts';
import { filesIn } from '../core/chats/files.ts';
import { createSurfaces, type Surfaces } from '../core/surfaces/surfaces.ts';
import { openHouse } from '../core/tests/house.ts';

let surfaces!: Surfaces;
const told: string[] = [];
const say = (_: string, { text }: Outgoing) => void told.push(text);
const house = await openHouse({
  act: async (action) => surfaces.act(action as SurfaceAction),
  surfaces: (store) =>
    (surfaces = createSurfaces({
      store, goals: { lines: () => [] }, files: filesIn(path.join(store.projects.list()[0]!.path, 'files')), environment: () => ({ PATH: process.env.PATH, SHELL: '/bin/sh' }), language: () => 'en', now: Date.now,
      chats: { canSteer: async () => false, steer: say, send: say, beginGoal: async () => {} },
    })),
});
house.addChat('c');

const calls: Record<string, (...args: any[]) => unknown> = {
  code: () => house.door.linkIn().split('#in=')[1],
  /** As the agent does it; gives back the id. */
  async put(input: Record<string, unknown>) {
    const { text } = await surfaces.put('c', null, input);
    return JSON.parse(text.split('\n')[0]!).surface;
  },
  set: (surface: string, set: Record<string, unknown>) => surfaces.change('c', { surface, set }),
  told: () => told,
  data: (id: string) => house.store.surfaces.data(id)?.data,
  write: (name: string, text: string) => writeFileSync(path.join(house.folder, name), text),
};
process.on('message', async ({ id, call, args }: { id: number; call: string; args: unknown[] }) => {
  process.send!({ id, result: await calls[call]!(...args) });
});
process.on('disconnect', async () => {
  await surfaces.close();
  house.close();
  process.exit();
});
process.send!({ id: 0, result: house.port });
