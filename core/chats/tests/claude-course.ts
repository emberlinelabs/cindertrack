// Ten chats at once with the real `claude`, on a stand-in for its provider: no account is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { startStandIn, type StandIn } from '../../../adapters/claude/tests/stand-in.ts';
import type { AgentOptions } from '../../../protocol/commands.ts';
import { newId } from '../../../protocol/ids.ts';
import type { ItemOf } from '../../../protocol/items.ts';
import type { Cast } from './course.ts';
import type { Look, Remote } from './remote.ts';

const options: AgentOptions = { model: null, effort: null, permission: 'free', fast: false };
const turnsOver = ({ rows, line }: Look) => (line.state === 'resting' ? rows.filter((row) => row.kind === 'turn' && row.body.how !== 'running').length : -1);
const isActing = ({ rows }: Look) => rows.some((row) => row.kind === 'act' && row.body.state === 'running');
const openAsk = ({ rows }: Look) => rows.find((row): row is ItemOf<'ask'> => row.kind === 'ask' && row.body.state === 'open');

/** Milliseconds from sending to the first word of the answer: with a runner and `claude` still to be started, and with both there. */
export interface FirstWords {
  cold: number[];
  warm: number[];
}

/** About two minutes with commands and one question in the middle. `seconds`: how long each of its commands takes. */
function longTurn(name: string, seconds: number): string {
  const runs = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => `run: sleep ${seconds}; echo ${name} ${from + at}`);
  const option = (label: string) => ({ label, description: label });
  const question = { questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [option('Red'), option('Green')] }] };
  // Words without a command end a turn, so they stand at its end.
  return [...runs(1, 6), `call: AskUserQuestion ${JSON.stringify(question)}`, ...runs(7, 12), 'long: 60'].join('\n');
}

export function claudeCast({ chats = 10, seconds = 9 } = {}): Cast & { firstWords: FirstWords } {
  const firstWords: FirstWords = { cold: [], warm: [] };
  let standIn: StandIn | null = null;

  /** A message to a chat at rest, and the time until its answer begins. */
  async function timed(remote: Remote, chatId: string, name: string, send: () => Promise<void>, into: number[]): Promise<void> {
    const words = (look: Look | null) => look?.rows.filter((row) => row.kind === 'words' && row.body.who === 'agent').length ?? 0;
    const before = words(await remote.look(chatId));
    const from = performance.now();
    await send();
    await remote.until(chatId, `${name}: a first word`, (look) => words(look) > before);
    into.push(Math.round(performance.now() - from));
  }

  async function talk(remote: Remote, name: string, _: number, root: string): Promise<string[]> {
    const chatId = newId();
    const { act } = remote;
    let count = 0;
    const message = (text: string) => ({ id: `${name}-${++count}`, text, files: [] });
    const send = (text: string) => act({ type: 'send', chatId, message: message(text) });
    const until = (what: string, holds: (look: Look) => boolean, id = chatId) => remote.until(id, `${name}: ${what}`, holds);

    const first = { type: 'chat-begin', chatId, projectId: 'p', adapter: 'claude', options, message: message(`say: Hello ${name}`), ownFolder: false } as const;
    await timed(remote, chatId, name, () => act(first), firstWords.cold);
    await until('the first turn', (look) => turnsOver(look) === 1);
    await timed(remote, chatId, name, () => send('say: Once more'), firstWords.warm);
    await until('two turns', (look) => turnsOver(look) === 2);

    await send(longTurn(name, seconds));
    await send('say: Wait your turn');
    const asked = openAsk(await until('its question', (look) => openAsk(look) !== undefined))!.body;
    const { questions } = asked.ask.kind === 'question' ? asked.ask : assert.fail();
    const replies = { [questions[0]!.id]: { options: [questions[0]!.options[1]!.id] } };
    await act({ type: 'answer', chatId, askId: asked.askId, answer: { kind: 'replies', replies } });
    const { rows } = await until('four turns', (look) => turnsOver(look) === 4);
    assert.equal(rows.filter((row) => row.kind === 'act' && row.body.act.kind === 'run' && row.body.state === 'ok').length, 12, `${name}: all its commands ran`);

    // Steered in while a command runs that ends when we say so.
    const go = path.join(root, `go-${name}`);
    await send(`run: until [ -e '${go}' ]; do sleep 0.1; done; echo ${name}\nsay: Heard it`);
    await until('it waits', isActing);
    await act({ type: 'steer', chatId, message: message('Remember this too') });
    await until('it has the steered words', ({ untold }) => untold === 0);
    fs.writeFileSync(go, '');
    await until('five turns', (look) => turnsOver(look) === 5);

    await act({ type: 'change', chatId, options: { permission: 'ask' } });
    await send(`run: echo ${name} > '${path.join(root, name)}'\nsay: Allowed`);
    const permission = openAsk(await until('a permission', (look) => openAsk(look) !== undefined))!.body;
    const allows = permission.ask.kind === 'permission' ? permission.ask.choices.find((choice) => choice.allows)! : assert.fail();
    await act({ type: 'answer', chatId, askId: permission.askId, answer: { kind: 'choice', choiceId: allows.id } });
    await until('six turns', (look) => turnsOver(look) === 6);

    await send('hang');
    const isSpeaking = ({ rows }: Look) => { const last = rows.at(-1); return last?.kind === 'words' && last.body.who === 'agent' && last.body.text.startsWith('hanging'); };
    await until('it hangs', isSpeaking);
    for (const text of ['say: one', 'say: two', 'say: drop']) await send(text);
    const [one, two, three] = [count - 2, count - 1, count].map((n) => `${name}-${n}`);
    await act({ type: 'queue-move', chatId, messageId: two!, to: 0 });
    await act({ type: 'queue-take-back', chatId, messageId: three! });
    await act({ type: 'stop', chatId });
    const held = await until('it is stopped', (look) => turnsOver(look) === 7);
    assert.deepEqual([held.line.queue.map(({ id }) => id), held.line.queueHeld], [[two, one], true], `${name}: the queue is held`);
    await act({ type: 'queue-go-on', chatId });
    await until('nine turns', (look) => turnsOver(look) === 9);

    const branchId = newId();
    await act({ type: 'branch', chatId, itemId: null, newChatId: branchId });
    await act({ type: 'go-back', chatId, itemId: two!, files: false });
    await send('say: Another way');
    await act({ type: 'send', chatId: branchId, message: { id: `${name}-in-branch`, text: 'say: In the branch', files: [] } });
    await until('eight turns after going back', (look) => turnsOver(look) === 8);
    await until('the branch', (look) => turnsOver(look) === 10, branchId);
    return [chatId, branchId];
  }

  return {
    firstWords,
    names: Array.from({ length: chats }, (_, n) => `c${n + 1}`),
    talk,
    life: (roll) => (roll(4) ? 1_500 + roll(9_000) : roll(600)),
    async setup(root) {
      standIn = await startStandIn();
      const home = path.join(root, 'claude');
      fs.mkdirSync(home);
      const { address } = standIn;
      const environment = {
        PATH: process.env.PATH ?? '', HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
        // Good for nothing but the stand-in, and every way out leads there.
        CLAUDE_CODE_OAUTH_TOKEN: 'only-for-the-stand-in', ANTHROPIC_BASE_URL: address, HTTPS_PROXY: address, HTTP_PROXY: address, NO_PROXY: '127.0.0.1',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_MAX_RETRIES: '2',
      };
      return { environment, restMs: 5_000 };
    },
    async close() {
      const { strayed, asked } = standIn!;
      await standIn!.close();
      assert.deepEqual(strayed, [], 'somebody else was asked');
      // Many of them start while there is no core.
      const without = asked.filter(({ tools }) => tools.length > 0 && !tools.some((name) => name.endsWith('goal_open')));
      assert.deepEqual(without.map(({ prompt }) => prompt.slice(0, 100)), [], 'every Claude has our tools');
    },
  };
}
