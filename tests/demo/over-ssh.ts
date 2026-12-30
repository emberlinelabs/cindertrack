// Another computer that is reached over ssh alone, for pictures and for `paths.ts`: an `sshd` of its own on this one, with a small shop in its home
// folder and no Node. The person's `~/.ssh` is never read.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { openSshHouse, until } from '../../core/machines/tests/ssh-house.ts';
import type { Machine } from '../../protocol/machines.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import type { Known } from './screens.ts';
import { asked } from './told.ts';
import { openWorld } from './world.ts';

const files = {
  'src/cart.py': 'def total(items):\n    """The sum of all items, in cents."""\n    result = 0\n    for item in items:\n        result += item["price"]\n    return result\n',
  'test.sh': '#!/bin/sh\nif grep -q \'"count"\' src/cart.py; then echo "2 passed"; else echo "1 failed: three apples cost as much as one"; exit 1; fi\n',
  'AGENTS.md': '# Shop\n\nRun `./test.sh` after each change. Prices are in cents.\n',
  'README.md': 'Shop\n====\n\nA small shop.\n',
};

/** The other computer, and a world with nothing in it that knows it as `box`. `folder`: a short path, for the socket of ssh lies in it. */
export async function openShop(folder: string) {
  const house = await openSshHouse();
  house.trust();
  for (const file of ['.zprofile', '.bash_profile', '.profile']) writeFileSync(path.join(house.home, file), 'export PATH=/usr/bin:/bin:/usr/sbin:/sbin\n');
  const shop = path.join(house.home, 'shop');
  mkdirSync(path.join(shop, 'src'), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(shop, name), text);
  chmodSync(path.join(shop, 'test.sh'), 0o755);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Robin Quay', '-c', 'user.email=robin@quay.example', ...args], { cwd: shop });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'The shop');
  const world = await openWorld(folder, { bare: true, ssh: house.config }).catch(async (error) => { await house.close(); throw error; });
  return { house, world, shop, stop: () => world.stop().finally(() => house.close()) };
}

/** What `screens.ts` shows of it: chosen for ssh alone, with a project and two chats. */
export async function openOverSsh(folder: string): Promise<Known & { stop(): Promise<void> }> {
  const { house, world, stop } = await openShop(folder);
  try {
    const { act, ask, beginChat } = world;
    const comesTo = (id: string, state: string) => until(`${id} is ${state}`, async () => (await ask<{ machines: Machine[] }>('/api/machines')).machines.find((one) => one.id === id)?.state === state);
    const { machine: { id: office } } = await ask<{ machine: Machine }>('/api/machines', { host: 'box' });
    await comesTo(office, 'no-app');
    await ask(`/api/machines/${office}`, { do: 'name', name: 'office-pc' });
    await ask(`/api/machines/${office}`, { do: 'way', way: 'ssh' });
    await comesTo(office, 'on');
    const { project } = await ask<{ project: ProjectLine }>(`/api/machines/${office}/projects`, { kind: 'folder', path: path.join(house.home, 'shop') });
    const begin = async (title: string, permission: 'ask' | 'free') => {
      const chatId = await beginChat(project.id, 'claude', asked.there, { options: { model: 'opus', effort: 'medium', permission } });
      await until(`"${title}" stands still`, () => world.chat(chatId)?.state === (permission === 'ask' ? 'asking' : 'resting'));
      await act({ type: 'name', chatId, title });
    };
    await begin('A price for each apple', 'ask');
    await begin('The cart counts', 'free');
    return { world, stop, chat: (title) => world.chats().find((one) => one.title === title)!.id, goal: () => '', project: () => project.id, schedule: '' };
  } catch (error) {
    await stop();
    throw error;
  }
}
