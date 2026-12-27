// The other end of `core-process.ts`: what a page does with a core that may be gone at any moment.
import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import type { Goal, GoalLine } from '../../../protocol/goals.ts';
import { newId } from '../../../protocol/ids.ts';
import type { Item } from '../../../protocol/items.ts';
import type { Action, ChatLine } from '../../../protocol/wire.ts';
import type { Frame, Reply, Setup } from './core-process.ts';

export interface Look {
  line: ChatLine;
  rows: Item[];
  /** What the runner has not confirmed yet. */
  untold: number;
}
type Without<Union> = Union extends unknown ? Omit<Union, 'id'> : never;

/** What the core had not answered when it went is asked again of the next one, under the same id. */
export class Remote {
  #setup: Setup;
  #core: ChildProcess | null = null;
  #open = new Map<string, { frame: Frame; settle(reply: Reply): void }>();
  constructor(setup: Setup) {
    this.#setup = setup;
  }

  start(change: Partial<Setup> = {}): void {
    const file = path.join(import.meta.dirname, 'core-process.ts');
    const setup = JSON.stringify({ ...this.#setup, ...change });
    const core = fork(file, [setup], { env: { ...process.env, CINDERTRACK_TEST_ADAPTERS: '1' }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    this.#core = core;
    core.on('error', () => {});
    core.on('message', (reply: Reply) => {
      this.#open.get(reply.id)?.settle(reply);
      this.#open.delete(reply.id);
    });
    for (const { frame } of this.#open.values()) core.send(frame, () => {});
  }

  async kill(): Promise<void> {
    const core = this.#core!;
    this.#core = null;
    if (core.exitCode !== null || core.signalCode !== null) assert.fail('The core had ended by itself');
    core.kill('SIGKILL');
    await once(core, 'exit');
  }

  /** The signal the core ended itself with. */
  async ended(): Promise<string | null> {
    const core = this.#core!;
    if (core.exitCode === null && core.signalCode === null) await once(core, 'exit');
    this.#core = null;
    return core.signalCode;
  }

  get pid(): number | undefined {
    return this.#core?.pid;
  }

  #ask(what: Without<Frame>): Promise<any> {
    const frame = { ...what, id: newId() } as Frame;
    return new Promise((resolve, reject) => {
      this.#open.set(frame.id, { frame, settle: ({ value, error }) => (error ? reject(Object.assign(new Error(error.text), error)) : resolve(value)) });
      if (this.#core?.connected) this.#core.send(frame, () => {});
    });
  }
  act = (action: Action, by = 'phone'): Promise<void> => this.#ask({ act: action, by });
  look = (chatId: string): Promise<Look | null> => this.#ask({ look: chatId });
  tool = (chatId: string, tool: string, input: object = {}): Promise<{ ok: boolean; text: string }> => this.#ask({ tool, chatId, input });
  goal = (goalId: string): Promise<Goal | null> => this.#ask({ goal: goalId });
  goals = (): Promise<GoalLine[]> => this.#ask({ goals: true });
  recovered = (): Promise<void> => this.#ask({ recovered: true });
  close = (): Promise<void> => this.#ask({ close: true });

  async until(chatId: string, what: string, holds: (look: Look) => boolean): Promise<Look> {
    for (const end = Date.now() + 120_000; ; ) {
      const look = await this.look(chatId);
      if (look && holds(look)) return look;
      if (Date.now() > end) assert.fail(`never: ${what}\n${JSON.stringify(look, null, 1).slice(-6000)}`);
      await pause(15);
    }
  }
}
