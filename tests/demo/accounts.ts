// Antigravity with two accounts, for pictures and for `paths.ts`: in a world with nothing else in it, for only this agent can have several.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { until } from '../../core/chats/tests/world.ts';
import type { Agents, Plan } from '../../protocol/services.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import { signsInAs } from './agents.ts';
import type { Known } from './screens.ts';
import { openWorld } from './world.ts';

export const agy = 'antigravity';
const first = 'Tide times for the winter';

/** One account, as everybody has it at first. */
export async function openAgy(folder: string) {
  const world = await openWorld(folder, { bare: true, more: true });
  try {
    execFileSync('/bin/sh', ['-c', signsInAs('robin@quay.example', 0.61)], { cwd: path.join(world.folder, 'home') });
    const { project } = await world.ask<{ project: ProjectLine }>('/api/projects', { kind: 'folder', path: path.join(world.work, 'harbour-board') });
    const agent = async () => (await world.ask<Agents>('/api/agents/look-again', { id: agy })).agents.find(({ id }) => id === agy)!;
    await until('Antigravity to be there', async () => (await agent()).signedIn);
    // Without a chat every page is the one of the first start.
    const chatId = await world.beginChat(project.id, agy, first, { options: { model: 'gemini', effort: 'medium', permission: 'ask' } });
    await world.atRest(chatId);
    await world.act({ type: 'name', chatId, title: first });
    return { world, project: project.id, agent };
  } catch (error) {
    await world.stop();
    throw error;
  }
}

/** What `screens.ts` shows of it: two accounts, one of them for the project, and a chat of each. */
export async function openAccounts(folder: string): Promise<Known> {
  const { world, project, agent } = await openAgy(folder);
  try {
    const { ask, act, beginChat } = world;
    await ask(`/api/agents/${agy}/accounts/own`, { name: 'Personal' });
    const { id: work } = await ask<{ id: string }>(`/api/agents/${agy}/accounts`, { name: 'Work' });
    execFileSync('/bin/sh', ['-c', `mkdir -p "${path.join(world.data, 'accounts', agy, work)}"; cd "${path.join(world.data, 'accounts', agy, work)}"; ${signsInAs('mai@harbour.example', 0.12)}`]);
    await until('both to be signed in', async () => (await agent()).accounts?.every(({ signedIn }) => signedIn));
    await ask(`/api/agents/${agy}/start`, { account: work, project });
    await until('both plans', async () => (await ask<Plan>('/api/plan')).agents[0]?.accounts?.[0]?.meters.length);
    const title = 'A sign for the new pier';
    const chatId = await beginChat(project, agy, title, { options: { model: 'gemini', effort: 'medium', permission: 'ask', account: work } });
    await world.atRest(chatId);
    await act({ type: 'name', chatId, title });
    return { world, chat: (title) => world.chats().find((one) => one.title === title)!.id, goal: () => '', project: () => project, schedule: '' };
  } catch (error) {
    await world.stop();
    throw error;
  }
}
