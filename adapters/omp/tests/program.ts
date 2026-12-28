/**
 * A program that speaks as `omp --mode rpc` does and asks no model: what it says to a message stands in `scenes.json` of its world, step by step,
 * or in a recording of the real one. Everything it is told it writes into `heard.jsonl`.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { readRecords } from '../../pi/wire.ts';

const [world, ...words] = process.argv.slice(2) as [string, ...string[]];
type Row = Record<string, any>;
const wordAfter = (name: string) => (words.includes(name) ? words[words.indexOf(name) + 1] : undefined);
const readJson = (name: string, otherwise: any = {}): any => (existsSync(path.join(world, name)) ? JSON.parse(readFileSync(path.join(world, name), 'utf8')) : otherwise);
const recorded = (name: string): Row[] => readFileSync(path.join(import.meta.dirname, 'recordings', `${name}.ndjson`), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
/** As it is set by the test: `isHeld`, `silent` (kinds it never answers), `version`, `signedOut`, `fails`, `frame`, `late` (what it still says after Stop), `commands`, `goal` (the one it finds in a chat it takes up). */
const mood: Row = readJson('mood.json');
const commands: Row[] = mood.commands ?? [{ name: 'usage', source: 'builtin', description: 'Show usage' }, { name: 'compact', source: 'builtin', input: { hint: '[focus]' } }];

if (words[0] === '--version') {
  console.log(`omp/${mood.version ?? '19.8.11'}`);
  process.exit(0);
}
appendFileSync(path.join(world, 'heard.jsonl'), `${JSON.stringify({ type: 'started', words, folder: process.cwd() })}\n`);
if (mood.signedOut) {
  console.error('No default model selected. Use /login, set an API key environment variable, or select a local model with /model or --model.\n\nSet an API key');
  process.exit(1);
}

// The real one says it so when a flag names a chat whose model is gone.
if (mood.fails) {
  console.log(JSON.stringify({ type: 'notice', level: 'error', message: mood.fails, source: 'session-model-restore' }));
  process.exit(1);
}

/** In pieces of odd sizes, so that letters and records are cut in the middle; a long record as OMP does it. */
let waiting = Promise.resolve();
const write = (row: Row) => {
  const bytes = Buffer.from(`${JSON.stringify(row)}\n`);
  waiting = waiting.then(async () => {
    for (let at = 0; at < bytes.length; at += bytes.length > 20_000 ? 4099 : 97) await new Promise((resolve) => process.stdout.write(bytes.subarray(at, at + (bytes.length > 20_000 ? 4099 : 97)), resolve));
  });
};
const say = (row: Row) => {
  const bytes = Buffer.from(JSON.stringify(row));
  const frame: number = mood.frame ?? 1024 * 1024;
  if (bytes.length < frame || !speaksChunks) return write(row);
  const count = Math.ceil(bytes.length / frame);
  for (let index = 0; index < count; index++) write({ type: 'rpc_chunk', chunkId: `c${row.id}`, index, count, byteLength: bytes.length, data: bytes.subarray(index * frame, (index + 1) * frame).toString('base64') });
};
let speaksChunks = false;

const { models }: { models: Row[] } = JSON.parse(readFileSync(path.join(import.meta.dirname, 'recordings/models.json'), 'utf8'));
const modelOf = (name: string) => models.find((one) => `${one.provider}/${one.id}` === name);
const sessions = path.join(process.env.PI_CODING_AGENT_DIR || path.join(process.env.HOME!, '.omp/agent'), 'sessions', '-project');
let session = { id: crypto.randomUUID() as string, file: '', count: 0 };
session.file = path.join(sessions, `2026-12-23T05-36-41-266Z_${session.id}.jsonl`);
let model = modelOf(wordAfter('--model') ?? '') ?? models[0]!;
let level = wordAfter('--thinking') ?? 'low';

let command: ChildProcess | null = null;
let hasJob = false;
/** The message whose scene runs, and those that wait to be read by it. */
let prompt: { id: string; wake(row: Row | null): void } | null = null;
let steered: Row[] = [];
/** Came when the turn it was for was all but over: the real one begins another with it. */
let missed: Row[] | null = null;
const openCalls = new Map<string, string>();

const keep = () => {
  mkdirSync(sessions, { recursive: true });
  if (!existsSync(session.file)) writeFileSync(session.file, `${JSON.stringify({ type: 'title', v: 1, title: '' })}\n${JSON.stringify({ type: 'session', version: 3, id: session.id, timestamp: new Date().toISOString(), cwd: process.cwd() })}\n`);
  session.count++;
};

/** `hold`: what it waits for before it goes on: `answer`, `steer`, `stop`, or a file with the name `go` in its world. `misses`: what is steered from here on comes too late. */
async function play(row: Row, steps: Row[]): Promise<void> {
  let woken: (row: Row | null) => void = () => {};
  const its = (prompt = { id: row.id, wake: (heard) => woken(heard) });
  const until = () => new Promise<Row | null>((resolve) => (woken = resolve));
  for (const step of steps) {
    if (step.hold === 'go') while (!existsSync(path.join(world, 'go'))) await new Promise((resolve) => setTimeout(resolve, 5));
    else if (step.hold) await until();
    else if (step.misses) missed = [];
    else if (step.job !== undefined) hasJob = step.job;
    else if (step.exit !== undefined) { await waiting; process.exit(step.exit); }
    else if (step.moves) session = { id: step.moves, file: path.join(sessions, `2026-12-23T06-00-00-000Z_${step.moves}.jsonl`), count: 1 };
    else if (step.runs) command = spawn('sleep', ['600'], { stdio: 'ignore' });
    else {
      if (step.type === 'tool_execution_start') openCalls.set(step.toolCallId, step.toolName);
      if (step.type === 'tool_execution_end') openCalls.delete(step.toolCallId);
      say(step.id === '$' ? { ...step, id: row.id } : step);
      // The real one waits here too: nothing more comes before the answer.
      if (step.type === 'extension_ui_request' && step.method === 'select' && !step.goesOn) await until();
    }
    if (prompt !== its) return;
  }
  prompt = null;
  const late = missed ?? [];
  missed = null;
  late.forEach(onPrompt);
}

const isOver = (row: Row) => row.type === 'session_settled' || row.type === 'prompt_result' || row.data?.agentInvoked === false || row.success === false;
/** What a test leaves out of a scene: that the message is taken, and that all is over. */
function whole(steps: Row[]): Row[] {
  const taken = steps.some((step) => step.command === 'prompt') ? [] : [{ id: '$', type: 'response', command: 'prompt', success: true }, { type: 'agent_start' }, { type: 'message_start', message: { role: 'user', content: [], attribution: 'user' } }];
  return [...taken, ...steps, ...(steps.some((step) => isOver(step) || step.exit !== undefined) ? [] : [{ type: 'prompt_result', id: '$', agentInvoked: true, status: 'completed', sessionSettled: true }, { type: 'session_settled' }])];
}
const playing = (name: string) => recorded(name).map((row) => (row.id === 'p' ? { ...row, id: '$' } : row));

function onPrompt(row: Row): void {
  if (row.streamingBehavior === 'steer' && prompt && missed) {
    missed.push(row);
    return prompt.wake(row);
  }
  if (row.streamingBehavior === 'steer' && prompt) {
    say({ id: row.id, type: 'response', command: 'prompt', success: true });
    steered.push(row);
    return prompt.wake(row);
  }
  const scenes: Record<string, Row[]> = readJson('scenes.json');
  const text = row.message.split('\n\n').at(-1);
  const steps = scenes[text] ?? (text.startsWith('play ') ? playing(text.slice(5)) : [{ id: '$', type: 'response', command: 'prompt', success: false, error: `the test did not foresee "${text}"` }]);
  if (!whole(steps).some((step) => step.data?.agentInvoked === false || step.success === false)) keep();
  void play(row, whole(steps));
}

function stop(row: Row): void {
  const its = prompt;
  prompt = null;
  steered = [];
  command?.kill('SIGKILL');
  command = null;
  if (mood.silent?.includes('abort_and_restore_queue')) return;
  mood.late?.forEach(say);
  for (const [toolCallId, toolName] of openCalls) say({ type: 'tool_execution_end', toolCallId, toolName, result: { content: [{ type: 'text', text: '[aborted]' }], details: {}, isError: true }, isError: true });
  openCalls.clear();
  if (its && !hasJob) say({ type: 'message_end', message: { role: 'assistant', content: [], stopReason: 'aborted', errorMessage: 'Interrupted by user', provider: model.provider, model: model.id } });
  say({ id: row.id, type: 'response', command: row.type, success: true, data: { steering: [], followUp: [] } });
  if (its && !hasJob) say({ type: 'prompt_result', id: its.id, agentInvoked: true, status: 'aborted', sessionSettled: true });
  if (its && !hasJob) say({ type: 'session_settled' });
}

const answers: Record<string, (row: Row) => object | void | string> = {
  negotiate_protocol: () => { speaksChunks = true; return { protocolVersion: 2 }; },
  set_event_filter: ({ events, messageUpdates }) => ({ events, messageUpdates }),
  get_state: () => ({ model, thinkingLevel: level, sessionId: session.id, sessionFile: session.file, isStreaming: prompt !== null, isSettled: prompt === null && !hasJob, hasPendingAsyncWork: hasJob, messageCount: session.count, goal: mood.goal ? { enabled: true, mode: 'active', goal: mood.goal } : null }),
  get_available_models: () => ({ models: mood.noModels ? [] : models }),
  get_available_commands: () => ({ commands }),
  get_session_lease: ({ sessionIds }) => ({ held: mood.isHeld ? sessionIds : [], unknown: [] }),
  switch_session({ sessionPath, sessionId, provider, modelId }) {
    if (mood.lostModel && !provider) return `Could not restore model ${mood.lostModel}`;
    if (!sessionPath) return `Session "${sessionId}" not found`;
    if (provider) model = modelOf(`${provider}/${modelId}`)!;
    if (!model) return `Model not found: ${provider}/${modelId}`;
    session = { id: /_([^_]+)\.jsonl$/.exec(sessionPath)![1]!, file: sessionPath, count: 3 };
    // Of one without a goal the real one says nothing.
    if (mood.goal) say({ type: 'goal_updated', goal: mood.goal });
    return { cancelled: false };
  },
  set_model({ provider, modelId }) {
    const wanted = modelOf(`${provider}/${modelId}`);
    if (!wanted) return `Model not found: ${provider}/${modelId}`;
    model = wanted;
    return wanted;
  },
  set_thinking_level: ({ level: wanted }) => void (level = model.thinking?.efforts.includes(wanted) ? wanted : 'low'),
  remove_queued_message({ message }) {
    const at = steered.findIndex((one) => one.message === message);
    if (at >= 0) steered.splice(at, 1);
    return { removed: at >= 0 };
  },
  compact() {
    say({ type: 'manual_compaction_start' });
    const result = mood.compacts ? { summary: 'It was about fruit.', tokensBefore: 48210 } : undefined;
    say({ type: 'manual_compaction_end', aborted: false, ...(result ? { result } : { skipped: true, errorMessage: 'Nothing to compact (session too small)' }) });
    return result ?? 'Nothing to compact (session too small)';
  },
};

readRecords(process.stdin, (row: Row) => {
  appendFileSync(path.join(world, 'heard.jsonl'), `${JSON.stringify(row)}\n`);
  if (row.type === 'extension_ui_response') return prompt?.wake(row);
  if (row.type === 'prompt') return onPrompt(row);
  if (row.type === 'abort_and_restore_queue') return stop(row);
  if (mood.silent?.includes(row.type)) return;
  const answer = answers[row.type]!(row);
  say({ id: row.id, type: 'response', command: row.type, ...(typeof answer === 'string' ? { success: false, error: answer } : { success: true, ...(answer && { data: answer }) }) });
});
process.stdin.on('end', () => {
  command?.kill('SIGKILL');
  void waiting.then(() => process.exit(0));
});
if (!mood.silent?.includes('ready')) say({ type: 'ready', protocolVersion: 1, supportedProtocolVersions: mood.isOld ? [1] : [1, 2], maxFrameBytes: 1048576 });
// The real one says it unasked, before it answers anything.
if (!mood.silent?.includes('available_commands_update')) say({ type: 'available_commands_update', commands });
