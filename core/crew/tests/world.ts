// A core with real runners whose scripted agents work in a real repository. A script speaks of a message by its words, so a helper does what its task is called.
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { TestContext } from 'node:test';

import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import type { Permission } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import type { Way } from '../../../protocol/goals.ts';
import type { Clock } from '../../chats/clock.ts';
import { openWorld, options, until } from '../../chats/tests/world.ts';
import { commit, newFolder, sh } from '../../git/tests/repositories.ts';
import { standard } from '../../settings.ts';

export const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
export const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
export const person: Step = { step: 'person' };
export const says = (text: string): AgentEvent => ({ type: 'words', itemId: 'w{n}', who: 'agent', full: text });
export const wants = (id: string, ask: Extract<AgentEvent, { type: 'ask' }>['ask']): Step[] => [{ type: 'ask', askId: id, ask }, { step: 'await', command: 'answer' }];
export const permission = { kind: 'permission' as const, act: { kind: 'run' as const, command: 'rm x' }, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' as const }] };
export const question = { kind: 'question' as const, questions: [{ id: 'colour', text: 'Which colour?', options: [{ id: 'r', label: 'Red' }, { id: 'b', label: 'Blue' }], many: false, free: false }] };
/** It is told as the act of a call that waited and has its answer. */
export const waited = (state: 'running' | 'ok', nth = 0): AgentEvent => ({ type: 'act', itemId: `wait-${nth}-{n}`, act: { kind: 'other', name: 'mcp__cindertrack__helper_wait', input: {} }, state });

/** The clock of the computer, but it can be set forward. */
function forwardClock(): Clock & { skip(ms: number): void } {
  let ahead = 0;
  const open = new Set<() => void>();
  const now = () => Date.now() + ahead;
  return {
    now,
    at(time, work) {
      let timer: NodeJS.Timeout;
      const look = () => {
        clearTimeout(timer);
        if (now() < time) return void (timer = setTimeout(look, Math.min(time - now(), 2 ** 30)));
        open.delete(look);
        work();
      };
      timer = setTimeout(look, 0);
      open.add(look);
      return () => {
        clearTimeout(timer);
        open.delete(look);
      };
    },
    skip(ms) {
      ahead += ms;
      for (const look of [...open]) look();
    },
  };
}

export async function crewWorld(t: TestContext, { script = {}, delegation = { how: 'same' }, git = true, permission: mode = 'free' }: { script?: Record<string, Step[]>; delegation?: Partial<Way['delegation']>; git?: boolean; permission?: Permission } = {}) {
  const signals = newFolder('signals');
  const file = (name: string) => path.join(signals, name);
  /** A step `go` on one of these goes on once `go(name)` was called. */
  const all: Script = {
    lead: [began, person, { step: 'go', file: file('lead') }, over],
    // One that hears what is sent into its turn.
    listen: [began, person, { step: 'await', command: 'steer' }, person, { step: 'go', file: file('lead') }, over],
    long: [began, person, { step: 'go', file: file('long') }, says('The long one is done'), over],
    quick: [began, person, says('The quick one is done'), over],
    ...Object.fromEntries(Object.entries(script).map(([name, steps]) => [name, JSON.parse(JSON.stringify(steps).replaceAll('$SIGNALS', signals))])),
  };
  const clock = forwardClock();
  const w = await openWorld(t, all, { clock });
  if (git) {
    sh(w.work, 'init', '-q');
    commit(w.work, 'first', { 'a.txt': 'one\n' });
  }
  w.core.settings.change('all', { delegation: { ...standard.delegation, atOnce: 3, ...delegation } as Way['delegation'], surfaces: false });
  const never = new AbortController().signal;
  const call = async (chatId: string, name: string, input: object = {}, gone = never) => (await w.core.desk.call(chatId, name, input, gone))!;
  const c = {
    w, clock, call,
    go: (name: string) => writeFileSync(file(name), ''),
    has: (name: string) => existsSync(file(name)),
    file,
    /** A chat in the middle of a turn, which ends at `go('lead')`. */
    async lead(words = 'lead') {
      const chatId = await w.begin(words, { options: { ...options, permission: mode } });
      await until('its turn', () => w.chat(chatId).turnId);
      return chatId;
    },
    /** Asks for a helper that has to be let begin, and gives its id. */
    async start(chatId: string, input: { task: string } & Record<string, unknown>) {
      const { ok, text } = await call(chatId, 'helper_start', input);
      const id = /\((\w{12})\)/.exec(text)?.[1];
      if (!ok || !id) throw new Error(text);
      return id;
    },
    row: (id: string) => w.store.helpers.get(id)!,
    async ended(id: string) {
      await until(`the end of ${id}`, () => c.row(id).state === 'ended');
      return c.row(id);
    },
    helpers: (chatId: string) => w.store.helpers.ofParent(chatId),
    /** What was brought to a chat of its helpers, as it read it. */
    told: (chatId: string) => w.of(chatId, 'words').filter(({ body }) => body.from === 'app').map(({ body }) => body.text),
  };
  return c;
}
