import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import type { Outgoing, RunnerCommand, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import type { Adapter, Beside, LiveAgent, OneQuestion } from '../contract.ts';
import { behind, inFence, withFence } from '../fence.ts';
import { endWithAllBelow } from '../processes.ts';

/**
 * An agent that does what a script says, for every test above the adapters. In a runner's process it is the adapter `scripted`: put the
 * environment of `scriptedEnvironment(file, script)` into `StartInput.environment`.
 *
 * An event stands for itself and is told as it is. `{n}` in a script becomes the number of the message it answers, for ids that differ; when a
 * chat goes on in a later run, something of that run stands before the number. `{scratch}` becomes `StartInput.scratch`.
 */
export type Step =
  | AgentEvent
  /** Goes on once such a command has come. A stop that is awaited is the script's to answer; any other ends the turn by itself. */
  | { step: 'await'; command: RunnerCommand['type'] }
  /** Tells the last message as the words of the person, with its id. */
  | { step: 'person' }
  /** Says the last message back. */
  | { step: 'echo' }
  /** Goes on once this file is there: the test makes it. */
  | { step: 'go'; file: string }
  /** Works as an agent does, a piece of an answer every so many milliseconds and now and then a command, until that file is there. Each piece says when it was told: `[1766650000000]`. */
  | { step: 'flow'; everyMs: number; until: string }
  /** From here on this never comes back. `open` counts as the first step only. */
  | { step: 'hang'; command: RunnerCommand['type'] | 'open' | 'close' }
  /** Calls one of the tools the chat was given, and tells it as an act with what came back. */
  | { step: 'tool'; name: string; input: Record<string, unknown> }
  /** Runs a command to its end in the chat's folder and tells it as an act, in `fenced` behind the fence. */
  | { step: 'run'; command: string }
  /** Starts a process, as an agent does for a command. `agent`: it is the agent itself, and its end is a crash. */
  | { step: 'process'; command: [string, ...string[]]; agent?: boolean; detached?: boolean }
  /** `agent`: its process is gone, the adapter lives. `runner`: SIGKILL for the whole process. `code`: a mistake in the adapter. */
  | { step: 'crash'; of: 'agent' | 'runner' | 'code' };

/**
 * A list is played from the moment the chat is opened. A record is an agent that answers by the words of the message, and says who it is when
 * it is opened. `*` is for all other messages. A message no script speaks of, also one after the end of a list, is said back in a turn of its own.
 */
export type Script = Step[] | Record<string, Step[]>;

const echo: Step[] = [
  { type: 'turn-began', turnId: 'echo-turn-{n}' },
  { step: 'person' },
  { step: 'echo' },
  { type: 'turn-over', turnId: 'echo-turn-{n}', how: 'done' },
];

export function scriptedAdapter(script: Script = {}): Adapter {
  return {
    id: 'scripted',
    label: 'Scripted',
    abilities: {
      steer: true, now: true, takesBack: true, resume: true, branch: true, cutBack: true, images: true, changeInChat: true, fold: true, nativeGoal: true, handsOff: true,
      permissions: withFence(['ask', 'edits', 'auto', 'free', 'read', 'plan'], 'ours'), fence: 'ours', asks: ['permission', 'question', 'plan'],
      ownHelpers: 'can-switch-off', skills: 'per-chat', tools: 'mcp', beginsAs: true, suggests: true, notesAhead: true, copyInTerminal: 'echo a copy of {session}', signOut: false, sharesTerminal: true,
    },
    find: async () => ({ installed: true, version: '1', path: null, signedIn: true, toDo: null }),
    models: async () => [
      { id: 'small', label: 'Small', efforts: ['low'], defaultEffort: 'low', fast: false, context: 100_000, rank: 1 },
      { id: 'big', label: 'Big', efforts: ['low', 'high'], defaultEffort: 'high', fast: true, context: 200_000, rank: 2 },
    ],
    agents: async () => [{ name: 'explorer', about: 'Looks around and changes nothing' }, { name: 'writer', about: 'Another one' }],
    open: (start, tell) => openScripted(script, start, tell),
    answerOnce: (_, question, stop) => answerOnce(script, question, stop),
  };
}

/** The adapter of a runner's process: its script comes from the file the environment names. */
export const scripted: Adapter = {
  ...scriptedAdapter(),
  answerOnce: ({ CINDERTRACK_TEST_SCRIPT: file }, question, stop) => answerOnce(file ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}, question, stop),
  open: (start, tell, beside) => {
    const file = start.environment.CINDERTRACK_TEST_SCRIPT;
    // It calls no tool by itself: a test does it in its place, over the way it was given.
    if (file && start.tools && start.scratch) {
      fs.mkdirSync(start.scratch, { recursive: true });
      fs.writeFileSync(path.join(start.scratch, 'tools.json'), JSON.stringify(start.tools), { mode: 0o600 });
    }
    return openScripted(file ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}, start, tell).then((live) => (beside ? besideCat(live, start, beside) : live));
  },
};

/** In the terminal its own program is `cat`: what the chat is told stands there too, and ⌃D ends it. */
function besideCat(live: LiveAgent, start: StartInput, beside: Beside): LiveAgent {
  void beside.show({ program: '/bin/sh', words: ['-c', 'echo ready; exec cat'], environment: start.environment }).catch(() => {});
  return {
    ...live,
    async send(message) {
      // It may not have begun yet, or never could.
      for (let tries = 0; tries < 100 && !(await beside.press(`${message.text}\r`)); tries++) await pause(20);
      await live.send(message);
    },
    async close() {
      await live.close();
      await beside.end();
    },
  };
}

/** Under `once` a script has what is answered beside the chats: its words, after a step `go` before them. Without it there is no answer. */
async function answerOnce(script: Script, { model, text }: OneQuestion, stop: AbortSignal): Promise<string> {
  const steps = Array.isArray(script) ? [] : (script.once ?? []);
  for (const step of steps) {
    if ('step' in step && step.step === 'go') while (!fs.existsSync(step.file)) await pause(5, undefined, { signal: stop });
    // So a test can see what was asked, and of whom.
    if ('type' in step && step.type === 'words') return (step.full ?? '').replace('{model}', String(model)).replace('{text}', text);
  }
  throw trouble('no-answer', 'The script has no answer to this');
}

export function scriptedEnvironment(file: string, script: Script): Record<string, string> {
  // A runner that begins while it is written anew finds the one before or this one, never half of it.
  fs.writeFileSync(`${file}.new`, JSON.stringify(script));
  fs.renameSync(`${file}.new`, file);
  return { PATH: process.env.PATH ?? '', CINDERTRACK_TEST_ADAPTERS: '1', CINDERTRACK_TEST_SCRIPT: file };
}

const never = () => new Promise<never>(() => {});
const trouble = (code: string, text: string) => Object.assign(new Error(text), { code });

async function openScripted(script: Script, start: StartInput, pass: (event: AgentEvent) => void): Promise<LiveAgent> {
  if (!fs.existsSync(start.folder)) throw trouble('no-folder', `There is no folder ${start.folder}`);
  const first = Array.isArray(script) ? script[0] : undefined;
  if (first && 'step' in first && first.step === 'hang' && first.command === 'open') return never();

  let state: 'open' | 'crashed' | 'closed' = 'open';
  let turnId: string | null = null;
  const acts = new Map<string, Extract<AgentEvent, { type: 'act' }>>();
  const asks = new Set<string>();
  let background: Extract<AgentEvent, { type: 'background' }>['items'] = [];
  const processes: ChildProcess[] = [];
  const hanging = new Set<string>();

  /** What has come and no step has taken yet. */
  let come: { type: RunnerCommand['type']; message?: Outgoing }[] = [];
  let awaited: RunnerCommand['type'] | null = null;
  let heard: Outgoing = { id: '', text: '', files: [] };
  let count = 0;
  const run = start.resume ? `${newId()}-` : '';
  /** The turn was stopped: nothing more of the script counts until the next message. */
  let skipping = false;
  let wake = () => {};

  const tell = (event: AgentEvent) => {
    if (state !== 'open') return;
    if (event.type === 'turn-began') turnId = event.turnId;
    if (event.type === 'turn-over') turnId = null;
    if (event.type === 'act') event.state === 'running' ? acts.set(event.itemId, event) : acts.delete(event.itemId);
    if (event.type === 'ask') asks.add(event.askId);
    if (event.type === 'ask-over') asks.delete(event.askId);
    if (event.type === 'background') background = event.items;
    pass(event);
  };
  const endTurn = (how: 'stopped' | 'failed', error?: { code: string; text: string }) => {
    for (const act of [...acts.values()]) {
      if (!background.some((item) => item.itemId === act.itemId)) tell({ ...act, state: 'failed' });
    }
    for (const askId of [...asks]) tell({ type: 'ask-over', askId, answer: null });
    if (turnId) tell({ type: 'turn-over', turnId, how, ...(error && { error }) });
  };
  const leave = (next: 'crashed' | 'closed') => {
    if (state !== 'open') return;
    if (background.length) tell({ type: 'background', items: [] });
    if (next === 'crashed') endTurn('failed', { code: 'agent-gone', text: 'The process of the agent has ended' });
    else endTurn('stopped');
    state = next;
    wake();
  };

  /** False: the turn was stopped or the agent is gone before such a command came. */
  const take = async (type: RunnerCommand['type']): Promise<boolean> => {
    awaited = type;
    for (;;) {
      const at = come.findIndex((command) => command.type === type);
      if (state !== 'open' || (skipping && type !== 'send')) break;
      if (at < 0) {
        await new Promise<void>((resolve) => (wake = resolve));
        continue;
      }
      const [command] = come.splice(at, 1);
      if (type === 'send') {
        skipping = false;
        count += 1;
      }
      heard = command?.message ?? heard;
      awaited = null;
      return true;
    }
    awaited = null;
    return false;
  };

  const callTool = async (name: string, input: Record<string, unknown>) => {
    const call = { type: 'act' as const, itemId: `tool-${newId()}`, act: { kind: 'other' as const, name: `mcp__cindertrack__${name}`, input } };
    tell({ ...call, state: 'running' });
    const { address, token } = start.tools ?? { address: '', token: '' };
    const answer = await fetch(address, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }),
    }).then((it) => it.json(), (error: Error) => ({ error }));
    const text = answer.result?.content?.map((part: { text?: string }) => part.text ?? '').join('\n') ?? answer.error?.message;
    tell({ ...call, state: answer.result && !answer.result.isError ? 'ok' : 'failed', output: { text } });
  };

  const runToEnd = async (command: string) => {
    const call = { type: 'act' as const, itemId: `run-${newId()}`, act: { kind: 'run' as const, command } };
    tell({ ...call, state: 'running' });
    const fence = start.options.permission === 'fenced' ? start.fence : undefined;
    const { program, words } = fence ? behind(fence, '/bin/sh', ['-c', command]) : { program: '/bin/sh', words: ['-c', command] };
    const child = spawn(program, words, { cwd: start.folder, env: fence ? inFence(fence, start.environment) : start.environment, stdio: ['ignore', 'pipe', 'pipe'] });
    processes.push(child);
    let text = '';
    for (const pipe of [child.stdout, child.stderr]) pipe.on('data', (piece) => (text += piece));
    const [exitCode] = await once(child, 'close');
    tell({ ...call, state: exitCode === 0 ? 'ok' : 'failed', output: { text, exitCode } });
  };

  const flow = async (everyMs: number, file: string) => {
    const began = performance.now();
    for (let told = 0; !skipping && state === 'open'; ) {
      // What came late comes at once, as from a network.
      for (const due = (performance.now() - began) / everyMs; told < due; told++) {
        const row = Math.floor(told / 60);
        const act = { type: 'act' as const, itemId: `flow-act-${run}${count}-${row}`, act: { kind: 'run' as const, command: `npm test ${row}` } };
        if (told % 60 === 58) tell({ ...act, state: 'running' });
        else if (told % 60 === 59) tell({ ...act, state: 'ok', output: { text: 'passed\n'.repeat(40), exitCode: 0 } });
        else tell({ type: 'words', itemId: `flow-${run}${count}-${row}`, who: 'agent', add: `ships in the harbour [${Date.now()}] ` });
      }
      if (fs.existsSync(file)) return;
      await pause(Math.max(1, told * everyMs - (performance.now() - began)));
    }
  };

  const doStep = async (step: Exclude<Step, AgentEvent>) => {
    if (step.step === 'await') await take(step.command);
    else if (step.step === 'person') tell({ type: 'words', itemId: heard.id, who: 'person', full: heard.text, ...(heard.files.length && { files: heard.files }) });
    else if (step.step === 'echo') tell({ type: 'words', itemId: `echo-${newId()}`, who: 'agent', full: heard.text });
    else if (step.step === 'go') while (!fs.existsSync(step.file) && !skipping && state === 'open') await pause(5);
    else if (step.step === 'flow') await flow(step.everyMs, step.until);
    else if (step.step === 'hang') hanging.add(step.command);
    else if (step.step === 'tool') await callTool(step.name, step.input);
    else if (step.step === 'run') await runToEnd(step.command);
    else if (step.step === 'process') {
      const child = spawn(step.command[0], step.command.slice(1), { cwd: start.folder, detached: step.detached, stdio: 'ignore' });
      processes.push(child);
      if (step.agent) child.once('exit', () => leave('crashed'));
      await once(child, 'spawn');
    } else if (step.of === 'agent') leave('crashed');
    else if (step.of === 'runner') process.kill(process.pid, 'SIGKILL');
    else setImmediate(() => { throw new Error('A mistake in the adapter'); });
  };
  const play = async (steps: Step[]) => {
    for (const written of steps) {
      if (state !== 'open') return;
      const step: Step = JSON.parse(JSON.stringify(written).replaceAll('{n}', `${run}${count}`).replaceAll('{scratch}', start.scratch ?? ''));
      const isSend = 'step' in step && step.step === 'await' && step.command === 'send';
      if (skipping && !isSend) continue;
      if ('step' in step) await doStep(step);
      else tell(step);
    }
  };
  const live = async () => {
    if (Array.isArray(script)) await play(script);
    else tell({ type: 'identity', agentSession: start.resume && !start.resume.asNew ? start.resume.agentSession : newId() });
    while (await take('send')) await play((!Array.isArray(script) && (script[heard.text] ?? script['*'])) || echo);
  };
  // What a list tells first is told before `open` comes back, as the contract allows.
  void live();

  const arrive = async (type: RunnerCommand['type'], message?: Outgoing) => {
    if (state !== 'open') throw trouble('agent-gone', 'The agent is gone');
    if (hanging.has(type)) return never();
    come.push({ type, ...(message && { message }) });
    wake();
  };

  return {
    send: (message) => arrive('send', message),
    steer: (message) => arrive('steer', message),
    now: () => arrive('now'),
    change: () => arrive('change'),
    // As a message, so that a script can say back what it was told to keep.
    fold: (keep = '') => arrive('fold', { id: newId(), text: keep, files: [] }),
    cap: () => arrive('cap'),
    async takeBack(messageId) {
      const before = come.length;
      come = come.filter((command) => command.message?.id !== messageId);
      return come.length < before;
    },
    async stop() {
      if (state !== 'open' || awaited === 'stop' || hanging.has('stop')) return arrive('stop');
      come = come.filter((command) => command.type !== 'send');
      skipping = true;
      endTurn('stopped');
      wake();
    },
    async answer(askId, answer) {
      if (!asks.has(askId)) throw trouble('ask-gone', `Nothing asks ${askId} any more`);
      if (hanging.has('answer')) return never();
      tell({ type: 'ask-over', askId, answer });
      await arrive('answer');
    },
    async stopBackground(backgroundId) {
      const item = background.find((one) => one.id === backgroundId);
      if (!item) throw trouble('background-gone', `Nothing runs as ${backgroundId}`);
      const act = item.itemId === undefined ? undefined : acts.get(item.itemId);
      if (act) tell({ ...act, state: 'failed' });
      tell({ type: 'background', items: background.filter((one) => one !== item) });
      await arrive('stop-background');
    },
    async printed(backgroundId) {
      const item = background.find((one) => one.id === backgroundId);
      return item ? { text: acts.get(item.itemId ?? '')?.output?.text ?? `${item.title}\n` } : null;
    },
    async close() {
      if (hanging.has('close')) return never();
      leave('closed');
      await Promise.all(processes.map(endWithAllBelow));
    },
  };
}
