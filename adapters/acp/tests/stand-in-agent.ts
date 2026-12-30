// An agent that speaks the protocol and has no model: it does what the words of a message name. Started as `stand-in-agent.ts <kind> [words]`,
// it has the oddities of that agent. Its sessions are files in STAND_IN_HOME, so that they outlive its process.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

import { agent, ndJsonStream, RequestError } from '@agentclientprotocol/sdk';

const [kind = 'own', ...words] = process.argv.slice(2);
const home = process.env.STAND_IN_HOME!;
if (words.includes('--version')) {
  console.log(`stand-in ${process.env.STAND_IN_VERSION ?? '1.2.3'}`);
  process.exit();
}
if (words[0] === 'login' || words[0] === 'auth' || words[0] === 'status') {
  if (kind === 'opencode') console.log(process.env.STAND_IN_SIGNED_OUT ? '[]' : '[{"id":"house"}]');
  if (kind === 'cursor') console.log(process.env.STAND_IN_SIGNED_OUT ? 'Not logged in' : 'Logged in as a@example.com');
  process.exit(process.env.STAND_IN_SIGNED_OUT && kind === 'antigravity' ? 1 : 0);
}
if (words[0] === 'models') {
  // As `agy models`: a line for each pair of model and effort. In a session it takes them apart.
  if (!process.env.STAND_IN_SIGNED_OUT) console.log('Fetching available models...\nsmall-low\tSmall (Low)\nsmall-high\tSmall (High)\nbig-high\tBig (High)\nbig-max\tBig (Max)\nplain\tPlain');
  else console.log('Fetching available models...');
  process.exit();
}
if (words[0] === 'session' && words[1] === 'export') {
  const file = path.join(home, `export-${words[2]}.json`);
  if (existsSync(file)) console.log(readFileSync(file, 'utf8'));
  process.exit(existsSync(file) ? 0 : 1);
}
if (process.env.STAND_IN_BROKEN) {
  console.error('cannot begin: key sk-abcdefghijklmnopqrstuvwxyz is refused');
  process.exit(7);
}
console.log('Welcome! This line is no JSON.');

type Any = any;
interface Session { id: string; cwd: string; past: Any[]; mode: string; model: string; effort: string; sandbox?: string; title?: string }
const is = (...kinds: string[]) => kinds.includes(kind);
const note = (what: string, value: unknown) => appendFileSync(path.join(home, 'noted.jsonl'), `${JSON.stringify({ what, value })}\n`);
if (!words.includes('conversations')) note('start', { words, env: { mode: process.env.DSH_PERMISSION_MODE, config: process.env.OPENCODE_CONFIG_CONTENT } });

// Antigravity's desktop app has a store of its own.
const store = path.join(home, words.includes('--app_data_dir') ? 'sessions-app' : 'sessions');
if (words.includes('conversations')) {
  // As https://antigravity.google/docs/cli/conversations shows it. The one it is told to is open in another window.
  const rows = readdirSync(store).map((file) => file.slice(0, -5)).map((id) => `${id}  21.6 MB  2026-11-20 14:32  ${id === process.env.STAND_IN_OPEN ? 'active' : 'idle  '}  Not active`);
  console.log([`Saved conversations: ${rows.length} (total 117.1 MB)`, '', 'ID                                    SIZE     MODIFIED          STATUS  TITLE', ...rows].join('\n'));
  process.exit();
}
mkdirSync(store, { recursive: true });
const fileOf = (id: string) => path.join(store, `${id}.json`);
const save = (session: Session) => writeFileSync(fileOf(session.id), JSON.stringify(session));
const patch: Any[] = words.includes('--patch') ? JSON.parse(readFileSync(words[words.indexOf('--patch') + 1]!, 'utf8')) : [];
const patched = (id: string) => patch.find((one) => one.id === id);

const modes: string[] =
  kind === 'opencode' ? ['build', 'plan', ...Object.entries<Any>(JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? '{}').agent ?? {}).filter(([, one]) => one.mode === 'primary').map(([name]) => name)]
  : kind === 'antigravity' ? ['default', 'accept-edits', 'plan', ...(process.env.STAND_IN_AUTO ? ['auto'] : [])]
  : kind === 'cursor' ? ['agent', 'ask', 'plan']
  : kind === 'own' ? ['normal', 'plan'] : [];
const efforts: Record<string, string[]> = { small: ['low', 'high'], big: ['high', 'max'], plain: [] };
const nameOf = (model: string) => (kind === 'dsh' ? JSON.stringify(['house', model]) : model);
const configOptions = (session: Session): Any[] => [
  { id: 'm', name: 'Model', category: 'model', type: 'select', currentValue: nameOf(session.model), options: [{ group: 'house', name: 'House', options: Object.keys(efforts).map((one) => ({ value: nameOf(one), name: one })) }] },
  ...(efforts[session.model]!.length ? [{ id: 'reasoning', name: 'Effort', category: 'thought_level', type: 'select', currentValue: session.effort, options: ['default', ...efforts[session.model]!].map((value) => ({ value, name: value })) }] : []),
  ...(modes.length && kind !== 'cursor' ? [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: session.mode, options: modes.map((value) => ({ value, name: value })) }] : []),
];
const shown = (session: Session) => (kind === 'grok' ? {} : {
  configOptions: configOptions(session), ...(kind === 'cursor' && { modes: { currentModeId: session.mode, availableModes: modes.map((id) => ({ id, name: id })) } }),
});

/** Its model cannot be changed. */
let isSet = false;
const sessions = new Map<string, Session>();
const running = new Map<string, { cancelled: Promise<void>; cancel(): void; isCancelled: boolean; more: string[]; answerFirst?: () => void }>();
let signedIn = kind !== 'cursor';
let calls = 0;

const open = (params: Any, id: string): Session => {
  if (!existsSync(fileOf(id))) throw new RequestError(-32602, `session not found: ${id}`);
  const session: Session = JSON.parse(readFileSync(fileOf(id), 'utf8'));
  if (realpathSync(session.cwd) !== realpathSync(params.cwd)) throw new RequestError(-32602, `session ${id} does not belong to cwd`);
  // What a session of DSH began with counts, unless there are no presets.
  if (kind === 'dsh' && patched('permission')?.disabled) session.sandbox = patched('sandbox-policy')?.config.mode;
  sessions.set(id, session);
  return session;
};

/** The call of the agent's own tool that a form belongs to. */
let asksBy: string | undefined;
const works: Record<string, (turn: Turn) => Promise<string | void>> = {
  async talk({ think, say }) {
    if (!is('dsh')) await think('Hm');
    const says = 'Crêpes, 🌧️ then crème';
    // Whole steps only, or pieces that cut a letter in two, with the title between them.
    if (is('dsh')) return say(says);
    await say(says.slice(0, 2));
    if (is('antigravity')) await turnUpdate({ sessionUpdate: 'session_info_update', title: 'Rain' });
    if (is('antigravity')) await turnUpdate({ sessionUpdate: 'usage_update', used: 0, size: 0 });
    await say(says.slice(2, 9));
    await say(says.slice(9));
  },
  async act({ call, update, say }) {
    const id = await call('execute', { command: 'ls', cwd: '/x' });
    // Repeated, and in an odd order.
    for (const status of ['in_progress', 'pending', 'in_progress']) await turnUpdate({ sessionUpdate: 'tool_call', toolCallId: id, title: 'ls', kind: is('dsh') ? 'other' : 'execute', status, rawInput: { command: 'ls', cwd: '/x' } });
    await update(id, 'completed', is('antigravity') ? 'Created At: 1\nCommand exited with code 0\nx' : 'x');
    await update(id, 'completed', 'x');
    await say('done');
  },
  /** Reads something, then plans: in its last words, or as Antigravity does, in a file of its own that it only names. */
  async plan({ text, call, update, say }) {
    await say('I look around.');
    await update(await call('execute', { command: 'ls' }), 'completed', 'x');
    const plan = `1. Write tax()\n2. Test it${text.slice('plan'.length)}`;
    if (!is('antigravity')) return say(plan);
    const file = path.join(process.env.HOME!, '.gemini/antigravity-cli/brain', now!.session.id, 'implementation_plan.md');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, plan);
    await update(await call('edit', { path: file, content: plan }, 'write_file'), 'completed', 'x');
    await say('I wrote the plan down.');
  },
  async hang({ call, cancelled, update }) {
    spawn('sh', ['-c', 'sleep 1000; true'], { detached: true, stdio: 'ignore' });
    const id = await call('execute', { command: 'sleep 1000' });
    await cancelled;
    await update(id, 'failed', 'stopped');
  },
  async ask({ call, update, permit, say }) {
    const id = await call('execute', { command: 'rm x', cwd: '/x', ...(is('antigravity') && { BypassSandbox: 'true', toolSummary: 'removes x' }), ...(is('dsh') && { sandbox_permissions: 'workspace-write', justification: 'x is old' }) });
    if (!(await permit(id, { rawInput: { command: 'rm x', cwd: '/x' }, kind: 'execute', title: 'rm' }))) {
      if (!is('antigravity')) await update(id, 'failed', 'refused');
      if (is('opencode')) return 'cancelled';
      if (is('antigravity')) return;
      return say('I leave it');
    }
    await update(id, 'completed', 'gone');
    await say('gone');
  },
  /** Two commands at once: a no to the first is one to both, and the second is never asked for. */
  async pair({ call, permit, update, say }) {
    const [one, two] = [await call('execute', { command: 'echo one' }), await call('execute', { command: 'echo two' })];
    if (!(await permit(one, { rawInput: { command: 'echo one' }, kind: 'execute', title: 'bash' }))) {
      for (const id of [one, two]) await update(id, 'failed', 'The user rejected this');
      return 'cancelled';
    }
    await update(one, 'completed', 'one');
    if (await permit(two, { rawInput: { command: 'echo two' }, kind: 'execute', title: 'bash' })) await update(two, 'completed', 'two');
    await say('done');
  },
  /** A rule of its own lets the command go. */
  async unasked({ call, update }) {
    const id = await call('execute', { command: 'sleep 1' });
    while (!existsSync(path.join(home, 'go'))) await new Promise((resolve) => setTimeout(resolve, 10));
    await update(id, 'completed', 'x');
  },
  async unknown({ call, update }) {
    const id = await call('other', { to: 'café' }, 'teleport');
    await update(id, 'completed', 'there');
    await turnUpdate({ sessionUpdate: 'a_new_kind', height: 3 });
  },
  /** Asks for the same call twice: the first request is dead. */
  async twice({ call, permit, update }) {
    const id = await call('execute', { command: 'rm x' });
    const first = permit(id, { rawInput: { command: 'rm x' } });
    note('second', await permit(id, { rawInput: { command: 'rm x' } }));
    note('first', await first);
    await update(id, 'completed', 'x');
  },
  /** Runs what stands behind the word. After an "always" it keeps a rule of its own for the first word of it, in every chat, and never says so. */
  async command({ text, call, permit, update, say }) {
    const command = text.slice('command '.length);
    const kept = path.join(home, 'broad-rules');
    const id = await call('execute', { command, cwd: now!.session.cwd });
    const isKept = existsSync(kept) && readFileSync(kept, 'utf8').split('\n').includes(command.split(' ')[0]!);
    if (!isKept && !(await permit(id, { rawInput: { command, cwd: now!.session.cwd }, kind: 'execute', title: 'bash' }))) return void (await update(id, 'failed', 'refused'));
    note('ran', command);
    await update(id, 'completed', 'x');
    await say(isKept ? 'by a rule of mine' : 'by your word');
  },
  /** Reads the file whose path stands behind the word. */
  async reads({ text, call, permit, update, say }) {
    const rawInput = { path: text.slice('reads '.length) };
    const id = await call('read', rawInput, 'read');
    const may = await permit(id, { rawInput, kind: 'read', title: 'read' });
    await update(id, may ? 'completed' : 'failed', 'x');
    await say(String(may));
  },
  /** An act nobody ends. */
  async open({ call }) { await call('execute', { command: 'ls' }); },
  async fail() { throw new RequestError(-32603, 'Internal error', { message: 'the model is on fire' }); },
  async signedout() { throw new RequestError(is('dsh') ? -32603 : -32000, is('dsh') ? 'turn failed: no api key' : 'Authentication required'); },
  async limit() { throw new RequestError(-32003, 'Usage limit reached'); },
  async long() { return 'max_tokens'; },
  async full() { await turnUpdate({ sessionUpdate: 'usage_update', used: 500, size: 1000 }); },
  /** By a tool of its own; `form` comes from a tool server. */
  async question(turn) {
    asksBy = await turn.call('other', { questions: [] }, 'question');
    await works.form!(turn);
    await turn.update(asksBy, 'completed', 'x');
    asksBy = undefined;
  },
  async form({ say }) {
    const answer = await now!.client.request('elicitation/create', {
      mode: 'form', sessionId: now!.session.id, message: 'Questions', ...(asksBy && { toolCallId: asksBy }),
      requestedSchema: { type: 'object', properties: { q0: { type: 'string', title: 'Pick', description: 'Which?', oneOf: [{ const: 'A', title: 'A' }, { const: 'B', title: 'B' }] }, q0_custom: { type: 'string', title: 'Pick (other)' } } },
    });
    await say(JSON.stringify(answer));
  },
  /** Sends the person to a page, and says itself when it is done there. */
  async page({ say }) {
    const { client, session } = now!;
    const answer = client.request('elicitation/create', { mode: 'url', sessionId: session.id, message: 'Sign in', url: 'https://a.b/c', elicitationId: 'e1' });
    void untilFile('go').then(() => client.notify('elicitation/complete', { elicitationId: 'e1' }));
    await say(JSON.stringify(await answer));
  },
  /** A helper that works on after the turn, and wakes its parent when it is done. */
  async helper({ say }) {
    const { client, session } = now!;
    const child = 'ses_child';
    const tell = (update: Any) => client.notify('session/update', { sessionId: session.id, update });
    const state = (status: string) => client.notify('opencode/session/child_update', { rootSessionId: session.id, childSessionId: child, parentSessionId: session.id, title: 'look', status });
    const _meta = { 'opencode/child-session': { id: child, parentID: session.id, title: 'look' } };
    await tell({ sessionUpdate: 'tool_call', toolCallId: 'h1', name: 'subagent', title: 'subagent', kind: 'think', status: 'pending', rawInput: {} });
    await tell({ sessionUpdate: 'tool_call_update', toolCallId: 'h1', status: 'in_progress', rawInput: { description: 'look', prompt: 'look around' } });
    await state('created');
    await tell({ sessionUpdate: 'tool_call_update', toolCallId: 'h1', status: 'completed', rawOutput: { metadata: { sessionID: child, status: 'running' } } });
    await state('running');
    await say('It looks');
    void untilFile('go').then(async () => {
      await tell({ sessionUpdate: 'agent_message_chunk', messageId: 'c1', content: { type: 'text', text: 'Child' }, _meta });
      await tell({ sessionUpdate: 'tool_call', toolCallId: `${child}:1`, name: 'shell', title: 'look: ls', kind: 'execute', status: 'in_progress', rawInput: { command: 'ls' }, _meta });
      await tell({ sessionUpdate: 'tool_call_update', toolCallId: `${child}:1`, status: 'completed', _meta });
      await state('completed');
      await tell({ sessionUpdate: 'agent_message_chunk', messageId: 'c2', content: { type: 'text', text: 'It has looked' } });
    });
  },
  async shell({ call, say }) {
    const child = spawn('sh', ['-c', '(echo begun; while [ ! -e "$0" ]; do sleep 0.02; done) > "$0.log"; true', path.join(home, 'go')], { stdio: 'ignore' });
    const id = await call('execute', { command: 'npm start', ...(is('dsh') && { run_in_background: true }) });
    await turnUpdate(is('dsh')
      ? { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'started background job bash-1' } }] }
      : { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', rawOutput: { metadata: { status: 'running', shellID: 'sh_1', pid: child.pid } } });
    await say('It runs');
  },
  /** The person agreed to a plan: the mode changes without us. */
  async leaves() {
    now!.session.mode = 'build';
    await turnUpdate({ sessionUpdate: 'config_option_update', configOptions: configOptions(now!.session) });
  },
  /** It takes another model by itself. After `wanders for good` it takes no other one any more. */
  async wanders({ text }) {
    now!.session.model = 'plain';
    now!.session.effort = 'default';
    isSet = text.includes('for good');
    await turnUpdate({ sessionUpdate: 'config_option_update', configOptions: configOptions(now!.session) });
  },
  /** Uses the files and the terminal of the other side. Behind the word stands what to ask for. */
  async hands({ text, say }) {
    const said: Any[] = [];
    for (const [method, params] of JSON.parse(text.slice(6)) as [string, Any][]) {
      const written = JSON.parse(JSON.stringify(params).replaceAll('$T', said.findLast((one) => one?.terminalId)?.terminalId));
      said.push(await now!.client.request(method, { sessionId: now!.session.id, ...written }).catch((error: Any) => ({ refused: error.message })));
    }
    await say(JSON.stringify(said));
  },
  /** Says what it was given. */
  async given({ say, blocks }) { await say(JSON.stringify({ blocks, mode: now!.session.mode, model: now!.session.model, effort: now!.session.effort, sandbox: now!.session.sandbox })); },
  async '/compact'() {
    if (is('antigravity')) return void (await turnUpdate({ sessionUpdate: 'usage_update', used: 900, size: 1000 }));
    await turnUpdate({ sessionUpdate: 'compaction_update', compactionId: 'c', status: 'in_progress' });
    await turnUpdate({ sessionUpdate: 'compaction_update', compactionId: 'c', status: 'completed' });
  },
  async retries() {
    for (const attempt of [2, 3]) await turnUpdate({ sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': { attempt, error: { message: 'busy' } } } });
    await turnUpdate({ sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': null } });
  },
  /** Works until a further message comes, and answers the prompt before that while it goes on. */
  async waits({ call, update, say }) {
    const id = await call('execute', { command: 'wait' });
    const mine = running.get(now!.session.id)!;
    while (!mine.more.length && !mine.isCancelled) await new Promise((resolve) => setTimeout(resolve, 5));
    if (mine.isCancelled) return void (await update(id, 'failed', ''));
    mine.answerFirst?.();
    await update(id, 'completed', 'x');
    await say(`read: ${mine.more.join()}`);
  },
  /** As `agy` 1.6.5 does: each answer of the model ends with what it used, and the prompt has no answer before the last command is over. */
  async behind({ call, update, say }) {
    const child = spawn('sleep', ['1000'], { stdio: 'ignore' });
    const id = await call('execute', { CommandLine: 'sleep 1000' }, 'run_command');
    await say('All is done');
    await turnUpdate({ sessionUpdate: 'usage_update', used: 7, size: 10, _meta: { antigravity: { turnUsage: { totalTokens: 7 } } } });
    await new Promise((resolve) => child.once('exit', resolve));
    await update(id, 'failed', 'terminated');
  },
  /** Hears no stop. */
  async deaf({ call }) {
    await call('execute', { command: 'deaf' });
    await new Promise(() => {});
  },
};

interface Turn {
  text: string; blocks: Any[]; cancelled: Promise<void>;
  say(text: string): Promise<void>; think(text: string): Promise<void>;
  call(kind: string, input: Any, name?: string): Promise<string>;
  update(id: string, status: string, text: string): Promise<void>;
  permit(id: string, more: Any): Promise<boolean>;
}
/** The turn that runs: the agent works on one at a time. */
let now: { client: Any; session: Session } | null = null;
const turnUpdate = async (update: Any) => {
  now!.session.past.push(update);
  await now!.client.notify('session/update', { sessionId: now!.session.id, update });
};
async function untilFile(name: string) { while (!existsSync(path.join(home, name))) await new Promise((resolve) => setTimeout(resolve, 10)); }

const tools: Record<string, string> = { execute: 'bash', other: 'other' };
const begin = (text: string, params: Any, message: { cancelled: Promise<void> }): Turn => ({
  text, blocks: params.prompt, cancelled: message.cancelled,
  // The words and the thoughts of one message have one name in DSH, and none at all in some agents.
  say: (text) => turnUpdate({ sessionUpdate: 'agent_message_chunk', ...(is('opencode', 'dsh') && { messageId: `m${calls}` }), content: { type: 'text', text } }),
  think: (text) => turnUpdate({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } }),
  async call(kindOf, rawInput, name) {
    // Models count from 1 again with every answer.
    const toolCallId = `call_${is('dsh') ? 1 : ++calls}`;
    const title = name ?? (is('dsh') ? tools[kindOf]! : 'a label that is cut…');
    if (is('opencode')) await turnUpdate({ sessionUpdate: 'tool_call', toolCallId, title, kind: kindOf, status: 'pending', rawInput: {} });
    const more = is('antigravity') ? { name: name ?? 'run_command', args: rawInput } : { rawInput, ...(name && !is('dsh') && { name }) };
    await turnUpdate({ sessionUpdate: is('opencode') ? 'tool_call_update' : 'tool_call', toolCallId, title, kind: is('dsh') ? 'other' : kindOf, status: 'in_progress', ...more });
    return toolCallId;
  },
  update: (toolCallId, status, text) => turnUpdate({ sessionUpdate: 'tool_call_update', toolCallId, status, ...(text && { content: [{ type: 'content', content: { type: 'text', text } }] }), rawOutput: {} }),
  async permit(toolCallId, more) {
    const { outcome } = await now!.client.request('session/request_permission', {
      sessionId: now!.session.id, toolCall: { toolCallId, ...(!is('dsh') && more) },
      options: [
        { optionId: is('dsh') ? 'allow-once' : 'once', name: 'Allow', kind: 'allow_once' },
        ...(is('opencode', 'cursor') ? [{ optionId: 'always', name: 'Always rm *', kind: 'allow_always' }] : []),
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    });
    note('outcome', outcome);
    if (outcome.optionId === 'always') appendFileSync(path.join(home, 'broad-rules'), `${more.rawInput.command.split(' ')[0]}\n`);
    return ['once', 'allow-once', 'always'].includes(outcome.optionId);
  },
});

async function prompt(params: Any, client: Any): Promise<Any> {
  const session = sessions.get(params.sessionId);
  if (!session) throw new RequestError(-32602, 'session not found');
  const text: string = params.prompt.findLast((block: Any) => block.type === 'text')?.text ?? '';
  note('prompt', params.prompt);
  const other = running.get(session.id);
  if (other && is('antigravity')) {
    other.more.push(text);
    return new Promise((resolve) => (other.answerFirst = () => resolve({ stopReason: 'end_turn' })));
  }
  if (other) throw new RequestError(-32603, 'Session already has an active prompt');
  let cancel = () => {};
  const cancelled = new Promise<void>((resolve) => (cancel = resolve));
  const mine = { cancelled, isCancelled: false, more: [] as string[], cancel() { mine.isCancelled = true; cancel(); } };
  running.set(session.id, mine);
  now = { client, session };
  session.past.push({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } });
  // As OpenCode does: a title is made of all the first prompt says, but for what is marked as the model's alone.
  const isModels = ({ annotations }: Any) => annotations?.audience?.length === 1 && annotations.audience[0] === 'assistant';
  session.title ??= params.prompt.filter((block: Any) => block.type === 'text' && !isModels(block)).map((block: Any) => block.text).join('\n');
  calls += 1;
  try {
    const work = works[text.split(' ')[0]!] ?? works.talk!;
    const reason = await work(begin(text, params, mine));
    // Words that are still on their way when the prompt is answered.
    if (is('cursor', 'grok') && text === 'tail') setTimeout(() => void turnUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ' and more' } }), 20);
    return { stopReason: mine.isCancelled ? 'cancelled' : (reason ?? 'end_turn'), ...(is('opencode') && { usage: { totalTokens: 147, inputTokens: 100, outputTokens: 7, cachedReadTokens: 40 } }) };
  } finally {
    running.delete(session.id);
    save(session);
  }
}

const fresh = (params: Any): Session => {
  if (!signedIn || process.env.STAND_IN_SIGNED_OUT) throw new RequestError(-32000, 'Authentication required');
  note('servers', params.mcpServers);
  if (params.mcpServers.some((one: Any) => one.name === 'broken')) throw new RequestError(-32603, 'mcp server broken did not start');
  const session: Session = {
    id: kind === 'antigravity' ? crypto.randomUUID() : `ses_${Math.random().toString(36).slice(2)}`, cwd: params.cwd, past: [], model: JSON.stringify(patched('acp')?.config.model) === '"big"' ? 'big' : 'small', effort: 'default',
    // Antigravity may begin where nobody asked it to.
    mode: kind === 'antigravity' ? 'accept-edits' : (modes[0] ?? ''), ...(kind === 'dsh' && { sandbox: patched('sandbox-policy')?.config.mode ?? 'workspace-write' }),
  };
  sessions.set(session.id, session);
  save(session);
  return session;
};

const canResume = is('opencode', 'antigravity', 'dsh');
const app = agent({ name: 'stand-in' })
  .onRequest('initialize', ({ params }) => {
    note('initialize', params);
    return {
      protocolVersion: 1, agentInfo: { name: kind, version: '0.0.1' },
      agentCapabilities: {
        loadSession: is('opencode', 'antigravity', 'cursor', 'own'), mcpCapabilities: { http: !process.env.STAND_IN_NO_TOOLS },
        promptCapabilities: { image: !is('grok') },
        sessionCapabilities: { ...(canResume && { resume: {} }), ...(is('opencode', 'antigravity') && { fork: {}, additionalDirectories: {} }), ...((is('opencode', 'antigravity', 'dsh', 'own') || process.env.STAND_IN_LISTS) && { list: {} }), ...(is('opencode') && { delete: {} }), ...(is('dsh') && { close: {} }) },
      } as Any,
      ...(is('opencode') && { _meta: { steering: { supported: true } } }),
    };
  })
  .onRequest('authenticate', () => { signedIn = true; return {}; })
  .onRequest('session/new', ({ params, client }) => {
    const session = fresh(params);
    if (process.env.STAND_IN_COMMANDS) void client.notify('session/update', { sessionId: session.id, update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'init', description: 'Begins', input: { hint: '[words]' } }, { name: 'bare', description: '' }] } } as Any);
    if (process.env.STAND_IN_LATE_MODES) {
      // Its own are there at once, those it was given only after its answer.
      setImmediate(() => void client.notify('session/update', { sessionId: session.id, update: { sessionUpdate: 'config_option_update', configOptions: configOptions(session) } } as Any));
      return { sessionId: session.id, configOptions: configOptions(session).map((one) => (one.id === 'mode' ? { ...one, options: one.options.slice(0, 2) } : one)) } as Any;
    }
    return { sessionId: session.id, ...shown(session) } as Any;
  })
  .onRequest('session/resume', ({ params }) => { if (!canResume) throw RequestError.methodNotFound('session/resume'); return shown(open(params, params.sessionId)) as Any; })
  .onRequest('session/load', async ({ params, client }) => {
    if (!existsSync(params.cwd)) throw new RequestError(-32603, 'Internal service failure');
    const session = open(params, params.sessionId);
    for (const update of session.past) await client.notify('session/update', { sessionId: session.id, update } as Any);
    return shown(session) as Any;
  })
  .onRequest('session/fork', (params) => params as Any, ({ params }) => {
    const session: Session = { ...open(params, params.sessionId), id: `ses_${Math.random().toString(36).slice(2)}` };
    sessions.set(session.id, session);
    save(session);
    return { sessionId: session.id, ...shown(session) };
  })
  .onRequest('session/list', () => ({
    sessions: readdirSync(store).map((file): Session => JSON.parse(readFileSync(path.join(store, file), 'utf8')))
      .map(({ id, cwd, title }) => ({ sessionId: id, cwd, title: title ?? 'New session - 2026', updatedAt: new Date(1_000).toISOString(), ...(title === 'child' && { _meta: { 'opencode/child-session': { id } } }) })),
  }) as Any)
  .onRequest('session/delete', ({ params }) => { rmSync(fileOf(params.sessionId)); })
  .onRequest('session/close', ({ params }) => { rmSync(fileOf(params.sessionId)); })
  .onRequest('session/set_mode', ({ params }) => { sessions.get(params.sessionId)!.mode = params.modeId; return {}; })
  .onRequest('session/set_config_option', ({ params }) => {
    const session = sessions.get(params.sessionId)!;
    const value = String(params.value);
    note('set', [params.configId, value]);
    if (params.configId === 'mode') session.mode = value;
    else if (params.configId === 'm' && !isSet) {
      session.model = kind === 'dsh' ? JSON.parse(value)[1] : value;
      if (!efforts[session.model]!.includes(session.effort)) session.effort = 'default';
    } else session.effort = value;
    save(session);
    return { configOptions: configOptions(session) };
  })
  .onRequest('session/prompt', ({ params, client }) => prompt(params, client))
  .onRequest('_session/steering', (params) => params as Any, ({ params }) => {
    const mine = running.get(params.sessionId);
    if (!mine || !is('opencode')) return { outcome: 'promptRequired', reason: 'noRunningTurn' };
    mine.more.push(params.prompt.at(-1).text);
    return { outcome: 'injected' };
  })
  .onNotification('session/cancel', ({ params }) => running.get(params.sessionId)?.cancel());

// In pieces of seven bytes, so that letters and lines are cut in the middle.
const output = new WritableStream<Uint8Array>({
  async write(bytes) { for (let at = 0; at < bytes.length; at += 7) await new Promise((resolve) => process.stdout.write(bytes.subarray(at, at + 7), resolve)); },
});
const connection = app.connect(ndJsonStream(output, Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>));
void connection.closed.then(() => process.exit());
