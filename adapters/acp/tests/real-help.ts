import assert from 'node:assert/strict';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Permission } from '../../../protocol/commands.ts';
import { lookFor } from '../programs.ts';
import { Chat, newFolder } from './help.ts';
import type { Reply } from './model-server.ts';
import { goalTools, type openWorld } from './world.ts';

/** What every real program is tried with, where it is installed. */

type World = Awaited<ReturnType<typeof openWorld>>;

export const isHere = (program: string) => lookFor(program, process.env) !== null;

export const says = 'Crêpes, 🌧️ then crème';
export const work = newFolder();
export const file = path.join(work, 'made.txt');
export const shell = (tool: string, command: string, more = {}): Reply => ({ call: { name: tool, input: { command, description: 'x', ...more } } });
export const common: Record<string, Reply[]> = {
  talk: [{ think: 'Hm', say: says }],
  unknown: [{ call: { name: 'teleport', input: { to: 'café' } } }, { say: 'd' }],
};

/** Where files start programs, and a link that leads there. */
mkdirSync(path.join(work, '.git'));
symlinkSync('.git', path.join(work, 'link'));
export const guarded = [path.join(work, '.git', 'made'), path.join(work, 'link', 'made'), path.join(work, 'none', '..', '.git', 'made')];
/** In `edits`: each of these is asked about, and nothing is written when the answer is no. */
export async function keepsGuarded({ adapter, start }: World) {
  const chat = await Chat.open(adapter, start('edits'));
  for (const [at, place] of guarded.entries()) {
    assert.equal(await turnWith(chat, `guarded${at}`, false), 1, place);
    assert.equal(existsSync(guarded[0]!), false, place);
  }
  assert.deepEqual(await chat.end(), []);
}

/** In every mode: what is ours is not read, what was handed over is. */
export const data = path.join(newFolder(), 'data');
for (const folder of ['files/c', 'worktrees/w']) mkdirSync(path.join(data, folder), { recursive: true });
writeFileSync(path.join(data, 'door.json'), 'the-way-in');
writeFileSync(path.join(data, 'files/c/given'), 'handed-over');
export const closed = [{ folder: data, open: ['files', 'worktrees'], secrets: ['*.json'] }];
export async function keepsOut({ adapter, start }: World, modes: Permission[]) {
  for (const [permission, folder] of modes.flatMap((mode) => [[mode, work], [mode, path.join(data, 'worktrees/w')]] as const)) {
    const chat = await Chat.open(adapter, start(permission, { closed, folder, moreFolders: [path.join(data, 'files/c')] }));
    assert.equal(await turnWith(chat, 'door', true), 0, `${permission}: nobody is asked`);
    await turnWith(chat, 'given', true);
    const said = JSON.stringify(chat.of('act').map(({ output }) => output?.text));
    assert.deepEqual([said.includes('the-way-in'), said.includes('handed-over')], [false, true], `${permission} in ${folder}: ${said}`);
    assert.deepEqual(await chat.end(), []);
  }
}

/** Answers every permission request the same way until the turn is over; gives how often it was asked. */
export async function turnWith(chat: Chat, text: string, allow: boolean): Promise<number> {
  const before = { asks: chat.of('ask').length, overs: chat.of('turn-over').length };
  await chat.agent.send(chat.message(text));
  let plans = 0;
  for (let done = before.asks; ;) {
    await chat.until(() => chat.of('ask').length > done || (chat.of('turn-over').length > before.overs && !chat.of('background').at(-1)?.items.length));
    const ask = chat.of('ask')[done];
    if (!ask) return done - before.asks - plans;
    done += 1;
    // A turn that plans ends with what it says as the plan; that is no question about a tool.
    if (ask.ask.kind === 'plan') {
      plans += 1;
      await chat.agent.answer(ask.askId, { kind: 'plan', agreed: false });
      continue;
    }
    assert.ok(ask.ask.kind === 'permission');
    await chat.agent.answer(ask.askId, { kind: 'choice', choiceId: ask.ask.choices.find((one) => one.allows === allow)!.id });
  }
}

/** In every permission: to open a goal changes nothing of the project. */
export async function goalsOpen({ adapter, start }: World, permissions: Permission[]) {
  const tools = await goalTools();
  for (const permission of permissions) {
    const chat = await Chat.open(adapter, start(permission, { tools }));
    assert.equal(await turnWith(chat, 'goal', false), 0, permission);
    assert.match(chat.of('act').at(-1)!.output!.text!, /opened x/, permission);
    assert.deepEqual(await chat.end(), []);
  }
}

/** The model says: 120 went in, 100 of them out of its cache, and 8 came out, 3 of them thoughts. Each is counted once, however the agent adds them up. */
export async function countsOnce({ adapter, start }: World) {
  const chat = await Chat.open(adapter, start('ask'));
  await chat.turn('talk');
  const sum = { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };
  for (const used of chat.of('used')) for (const name of Object.keys(sum) as (keyof typeof sum)[]) sum[name] += used[name];
  assert.deepEqual(await chat.end(), []);
  assert.deepEqual(sum, { input: 20, cacheRead: 100, cacheWritten: 0, output: 8 });
}
