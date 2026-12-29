import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as pause } from 'node:timers/promises';

import type { Outgoing } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import type { Fields } from '../chat-files.ts';
import { isFields } from './acts.ts';
import type { Heard } from './course.ts';
import { blocksOf, resultsOf, telling, type Live } from './outside.ts';

/** So long after the end of a turn Claude takes up what waited meanwhile; if it does not, the person has taken it back over there. */
const takesUpWithin = 3_000;

const writesWithin = 1_000;

export const bare = (words: string) => words.replace(/\s+/g, '');

/**
 * What happens in Claude's own program, read from the file it writes the chat into, from where that stood when the program was begun. When a turn is
 * over no line says: that is told by hooks.
 */
export function courseOf({ tell, onResults }: { tell(event: AgentEvent): void; /** The calls that have come to their end. */ onResults(callIds: string[]): void }) {
  let file = '';
  let at = 0;
  let half = '';
  let decoder = new StringDecoder('utf8');
  let live: Live;
  /** Given to Claude and not read yet, by the words it was given. */
  let given: { words: string; message: Outgoing | null }[] = [];
  let work = Promise.resolve();
  let isEnding = false;
  /** Calls whose line was read. */
  const called = new Set<string>();
  let tasks: Heard | null = null;
  let ending: NodeJS.Timeout | undefined;

  const pass = (events: AgentEvent[]) => { for (const event of events) tell(event); };

  /** A word more may stand there, such as the name of a file. */
  const own = (words: string): Outgoing | null | undefined => {
    const index = given.findIndex((one) => bare(one.words) === bare(words));
    if (index < 0) return undefined;
    const [{ message }] = given.splice(index, 1) as [(typeof given)[number]];
    return message;
  };

  async function take(value: Fields): Promise<void> {
    if (value.isSidechain === true) return;
    const line = { place: at, value };
    // Also of a goal that was set or cleared over there, by a command that is no turn of the chat.
    const goal = value.type === 'attachment' && isFields(value.attachment) && value.attachment.type === 'goal_status' ? value.attachment : null;
    if (goal) return pass(live.hear({ type: 'active_goal', value: goal.met === true ? null : { condition: goal.condition, iterations: goal.sentinel ? 0 : 1, last_reason: goal.reason } } as Heard));
    pass(live.take(line));
    pass((await live.beside?.(line) ?? []).map(({ event }) => event));
    if (value.type === 'assistant') for (const { type, id } of blocksOf(value)) if (type === 'tool_use') called.add(String(id));
    const results = resultsOf(value);
    if (results.length > 0) onResults(results);
    // What waited was read: the turn goes on with it.
    if (isEnding && given.length === 0) isEnding = false;
    // Of a stop nothing else comes, unless it was only to read what waits.
    if (live.isOver && given.length === 0) finish();
  }

  /** All that was written since the last look. Half a line waits for its other half. */
  async function read(): Promise<void> {
    const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    if (size <= at) return;
    const handle = fs.openSync(file, 'r');
    try {
      const bytes = Buffer.alloc(size - at);
      const count = fs.readSync(handle, bytes, 0, bytes.length, at);
      at += count;
      half += decoder.write(bytes.subarray(0, count));
    } finally {
      fs.closeSync(handle);
    }
    const lines = half.split('\n');
    half = lines.pop() ?? '';
    for (const line of lines) {
      let value: Fields;
      try {
        value = JSON.parse(line);
      } catch {
        // One odd line must not end the chat.
        continue;
      }
      await take(value);
    }
  }

  function finish(): void {
    clearTimeout(ending);
    isEnding = false;
    pass(live.end('goesOn'));
    // A stop ends the turn alone, and what works behind it goes on.
    if (tasks) pass(live.hear(tasks));
  }

  /** One after the other: a look, and what a hook has told in the meantime. */
  const inTurn = (next: () => Promise<void> | void): Promise<void> => (work = work.then(next).catch((error) => console.error('A line of Claude could not be told:', error)));

  const it = {
    /** From the end of this file on, or all of one that is new. The one before is left. */
    follow: (next: string, isNew = false) => inTurn(() => {
      file = next;
      at = isNew ? 0 : (fs.statSync(next, { throwIfNoEntry: false })?.size ?? 0);
      half = '';
      decoder = new StringDecoder('utf8');
      live = telling({ file }, own);
    }),
    look: () => inTurn(read),
    /** The line of a call may be written a moment after it is asked about, and what was said before it with it. */
    async untilCalled(callId: string): Promise<void> {
      for (const until = Date.now() + writesWithin; !called.has(callId) && Date.now() < until; await pause(15)) await it.look();
    },
    /** These words are on their way to Claude: the line that has them is this message. */
    expect(words: string, message: Outgoing | null): void { given.push({ words, message }); },
    /** This one did not get there, or none of them. */
    forget(one?: { message: Outgoing | null }): void { given = one ? given.filter(({ message }) => message !== one.message) : []; },
    waits: () => [...given],
    get turn() { return live.turn; },
    get prints() { return live.prints; },
    /** Something works behind the turns, which would end with the program. */
    get isBehind() { return tasks !== null && 'tasks' in tasks && (tasks.tasks as unknown[]).length > 0; },
    hear: (heard: Heard) => inTurn(() => pass(live.hear(heard))),
    /** What works behind the turns: always all of it. */
    behind: (now: Heard) => inTurn(() => { tasks = now; pass(live.hear(now)); }),
    grows: (id: string, add: string) => inTurn(async () => { await read(); pass(live.grows(id, add)); }),
    tell: (event: AgentEvent) => inTurn(() => tell(event)),
    /** The turn has ended over there. What still waits is read in a moment, and belongs to it. */
    over: ({ isStopped = false, last = '' } = {}) => inTurn(async () => {
      // Its last lines may be written a moment after the hook.
      const isWritten = () => (isStopped ? live.turn === null : !last || bare(live.lastText) === bare(last));
      for (const until = Date.now() + writesWithin; await read(), !isWritten() && Date.now() < until; ) await pause(15);
      if (!live.turn) return;
      if (isStopped) live.stop();
      if (given.length === 0) return finish();
      isEnding = true;
      clearTimeout(ending);
      ending = setTimeout(() => void inTurn(() => { if (isEnding) finish(); }), takesUpWithin);
    }),
    /** One that no line tells of, such as `/config`: it was read all the same. */
    pretend: (id: string, message: Outgoing | null) => inTurn(async () => {
      await read();
      if (live.turn || !given.some((one) => one.message === message)) return;
      given = given.filter((one) => one.message !== message);
      pass([...live.hear({ type: 'handed', uuid: id, message }), ...live.end('goesOn')]);
    }),
    /** The program is gone, or the turn is cut off and no line says so. */
    gone: (closed: boolean, error: { code: string; text: string } | null = null) => inTurn(async () => {
      clearTimeout(ending);
      await read();
      pass(live.hear({ type: 'gone', closed, error }));
    }),
  };
  return it;
}
