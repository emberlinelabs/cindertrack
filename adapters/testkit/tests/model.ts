import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { StartInput } from '../../../protocol/commands.ts';
import type { Ask } from '../../../protocol/events.ts';
import type { Script } from '../scripted.ts';
import type { Situations } from '../suite.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cindertrack-testkit-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

export function startInput(change: Partial<StartInput> = {}): StartInput {
  return {
    chatId: 'c1', adapter: 'scripted', folder: fs.mkdtempSync(path.join(root, 'work-')),
    options: { model: null, effort: null, permission: 'ask', fast: false },
    resume: null, skills: [], helpers: false, tools: null, preface: null, moreFolders: [], environment: {}, ...change,
  };
}

const permission: Ask = {
  kind: 'permission', act: { kind: 'run', command: 'rm x' }, fields: [],
  choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }],
};
const says = 'Crêpes, 🌧️ then crème';

/** A well-behaved agent: it has a process of its own, and one more for its running act. */
export const model: Script = {
  talk: [
    { type: 'turn-began', turnId: 't{n}' },
    { step: 'person' },
    { type: 'thought', itemId: 'h{n}', add: 'Hm' },
    // Cut in the middle of the emoji too.
    ...[says.slice(0, 2), says.slice(2, 9), says.slice(9)].map((add) => ({ type: 'words' as const, itemId: 'w{n}', who: 'agent' as const, add })),
    { type: 'words', itemId: 'w{n}', who: 'agent', full: says },
    { type: 'turn-over', turnId: 't{n}', how: 'done' },
  ],
  act: [
    { type: 'turn-began', turnId: 't{n}' },
    { type: 'act', itemId: 'a{n}', act: { kind: 'run', command: 'ls' }, state: 'running' },
    { type: 'act', itemId: 'a{n}', act: { kind: 'run', command: 'ls' }, state: 'ok', output: { text: 'x', exitCode: 0 } },
    { type: 'turn-over', turnId: 't{n}', how: 'done' },
  ],
  hang: [
    { type: 'turn-began', turnId: 't{n}' },
    { step: 'process', command: ['sleep', '1000'], agent: true },
    { step: 'process', command: ['sh', '-c', 'sleep 1000; true'], detached: true },
    { type: 'act', itemId: 'a{n}', act: { kind: 'run', command: 'sleep 1000' }, state: 'running' },
    { step: 'await', command: 'fold' },
  ],
  ask: [
    { type: 'turn-began', turnId: 't{n}' },
    { type: 'ask', askId: 'q{n}', ask: permission },
    { step: 'await', command: 'answer' },
    { type: 'turn-over', turnId: 't{n}', how: 'done' },
  ],
  unknown: [
    { type: 'turn-began', turnId: 't{n}' },
    { type: 'act', itemId: 'a{n}', act: { kind: 'other', name: 'teleport', input: { to: 'café' } }, state: 'ok' },
    { type: 'turn-over', turnId: 't{n}', how: 'done' },
  ],
};

export const situations: Situations = {
  start: () => startInput(),
  talk: { text: 'talk', says },
  act: 'act',
  hang: 'hang',
  ask: { text: 'ask', answer: { kind: 'choice', choiceId: 'yes' } },
  unknownTool: { text: 'unknown', name: 'teleport' },
};
