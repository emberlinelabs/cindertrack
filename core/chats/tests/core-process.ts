// A core in a process of its own, for tests that kill it. It takes what a person does over the channel to its parent, and answers like the door.
import { appendFileSync } from 'node:fs';
import path from 'node:path';

import type { Action } from '../../../protocol/wire.ts';
import { createCore } from '../../core.ts';

export interface Setup {
  home: string;
  work: string;
  environment: Record<string, string>;
  restMs: number;
  /** It ends itself with SIGKILL `before 3` or `after 3`: around the third note of a landing, or of what takes one back; `before delete` or `after delete` too. */
  cut?: string;
  /** The same around what is written down of helpers. */
  cutHelpers?: string;
}
export type Frame = { id: string } & (
  | { act: Action; by: string }
  | { look: string }
  /** What an agent does with its tools. */
  | { tool: string; chatId: string; input: object }
  /** A goal opened. */
  | { goal: string }
  | { goals: true }
  /** Answered once it holds its runners again. */
  | { recovered: true }
  | { close: true }
);
export interface Reply {
  id: string;
  value?: unknown;
  error?: { code: string; text: string };
}

const { home, work, environment, restMs, cut, cutHelpers }: Setup = JSON.parse(process.argv[2]!);
const core = createCore({ home, environment: () => environment, address: 'http://127.0.0.1:1/mcp', timing: { restMs } });
if (core.store.projects.list().length === 0) core.store.projects.add({ id: 'p', name: 'P', path: work, missing: false });

const { settings, deleted } = core.store;
const { delete: remove } = deleted;
deleted.delete = (...given) => {
  if (cut === 'before delete') process.kill(process.pid, 'SIGKILL');
  remove(...given);
  if (cut === 'after delete') queueMicrotask(() => process.kill(process.pid, 'SIGKILL'));
};

const { set } = settings;
let notes = 0;
settings.set = (scope, name, value) => {
  const isNote = (name === 'landing' || name === 'backing') && value !== null;
  if (isNote && cut === `before ${++notes}`) process.kill(process.pid, 'SIGKILL');
  if (isNote) appendFileSync(path.join(home, 'steps'), `${(value as { step?: string }).step ?? 'back'}\n`);
  set(scope, name, value);
  // Once the transaction it stands in is through.
  if (isNote && cut === `after ${notes}`) queueMicrotask(() => process.kill(process.pid, 'SIGKILL'));
};

let written = 0;
const { helpers } = core.store;
for (const name of ['add', 'change', 'addNews', 'changeNews'] as const) {
  const real = helpers[name] as (...given: unknown[]) => void;
  Object.assign(helpers, {
    [name](...given: unknown[]) {
      if (cutHelpers === `before ${++written}`) process.kill(process.pid, 'SIGKILL');
      if (cutHelpers) appendFileSync(path.join(home, 'helper-steps'), `${name} ${JSON.stringify(given).slice(0, 120)}\n`);
      real(...given);
      if (cutHelpers === `after ${written}`) queueMicrotask(() => process.kill(process.pid, 'SIGKILL'));
    },
  });
}

async function answer(frame: Frame): Promise<unknown> {
  if ('act' in frame) return core.act(frame.act, frame.by, frame.id);
  if ('tool' in frame) return core.desk.call(frame.chatId, frame.tool, frame.input, new AbortController().signal);
  if ('goal' in frame) return core.goal(frame.goal);
  if ('goals' in frame) return core.goals.lines();
  if ('recovered' in frame) return void (await core.recovered);
  if ('close' in frame) return core.close();
  const [line] = core.store.chats.lines([frame.look]);
  return line ? { line, rows: core.store.olderRows(frame.look, Number.MAX_SAFE_INTEGER, 100_000).items, untold: core.store.outbox.toTell(frame.look).length } : null;
}

const say = (reply: Reply) => void process.send?.(reply);
process.on('message', async (frame: Frame) => {
  const { id } = frame;
  try {
    say({ id, value: await answer(frame) });
    if ('close' in frame) process.disconnect?.();
  } catch (error) {
    const { code = 'failed', text = String(error) } = error as { code?: string; text?: string };
    say({ id, error: { code, text } });
  }
});
// Whoever started this is gone.
process.on('disconnect', () => process.exit());
