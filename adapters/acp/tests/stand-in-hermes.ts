// `hermes acp` without a model: it does what the words of a message name, and says it as version 1.0.8 does by its source. The service behind it is
// played by its store: a turn stands there until it ends, also when this process is killed.
import { appendFileSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';

import { agent, ndJsonStream, RequestError } from '@agentclientprotocol/sdk';

import { storeIn } from './hermes-store.ts';

const words = process.argv.slice(3);
const home = process.env.STAND_IN_HOME!;
const note = (what: string, value: unknown) => appendFileSync(path.join(home, 'noted.jsonl'), `${JSON.stringify({ what, value })}\n`);
note('start', { words, env: Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(HERMES_|OF_)/.test(name))) });
if (words.includes('--version')) {
  console.log(`Hermes Agent v${process.env.STAND_IN_VERSION ?? '1.0.8'} (2026.12.20)`);
  process.exit();
}

type Any = any;
const store = storeIn(process.env.HERMES_HOME!);
const { db } = store;
const is = (name: string) => existsSync(path.join(home, name));
async function until(ready: () => boolean) { while (!ready()) await new Promise((resolve) => setTimeout(resolve, 5)); }
/** As the library that Hermes speaks through sends whatever its own code throws. */
const refused = (details: string) => new RequestError(-32603, 'Internal error', { details });

interface Settings { policy: string; model: string; effort: string | null }
const settings = new Map<string, Settings>();
const efforts: Record<string, string[]> = { small: ['none', 'low', 'high'], big: ['none', 'high', 'max'], dear: ['none'] };
const models = Object.keys(efforts).map((name) => `openrouter:${name}`);
const select = (id: string, category: string, currentValue: string, options: string[]) => ({ id, name: id, category, type: 'select', currentValue, options: options.map((value) => ({ value, name: value })) });
const modes: Record<string, string> = { ask: 'default', workspace_session: 'accept_edits', session: 'dont_ask' };
const optionsOf = ({ policy, model, effort }: Settings): Any[] => [
  select('edit_approval_policy', 'mode', policy, Object.keys(modes)),
  select('model', 'model', model, models),
  select('reasoning_effort', 'thought_level', effort ?? 'default', [...(effort ? [] : ['default']), ...efforts[model.split(':')[1]!]!]),
];
const shown = (id: string) => ({ modes: { currentModeId: modes[settings.get(id)!.policy], availableModes: Object.values(modes).map((one) => ({ id: one, name: one })) }, configOptions: optionsOf(settings.get(id)!) }) as Any;
const rowOf = (id: string) => db.prepare('SELECT COALESCE(created_source, source) AS source FROM sessions WHERE id = ?').get(id) as { source: string } | undefined;
const lost = (id: string) => db.prepare("SELECT admission_id AS id FROM session_admissions WHERE target_session_id = ? AND status = 'unknown'").get(id) as { id: string } | undefined;

interface Turn { client: Any; session: string; admission: string; cancelled: Promise<void>; cancel(): void; isCancelled: boolean; more: string[]; blocks: Any[] }
/** Those of this process, the newest last. */
const running: Turn[] = [];
let calls = 0;
let cards = 0;

const tell = (turn: Pick<Turn, 'client' | 'session'>, update: Any) => turn.client.notify('session/update', { sessionId: turn.session, update });
const say = (turn: Pick<Turn, 'client' | 'session'>, text: string, messageId?: string) => tell(turn, { sessionUpdate: 'agent_message_chunk', ...(messageId && { messageId }), content: { type: 'text', text } });
const text = (value: string) => [{ type: 'content', content: { type: 'text', text: value } }];
async function begin(turn: Turn, title: string, kind: string, more: Any = {}): Promise<string> {
  const toolCallId = `call_${process.pid}_${++calls}`;
  await tell(turn, { sessionUpdate: 'tool_call', toolCallId, title, kind, status: 'pending', locations: [], ...more });
  return toolCallId;
}
const end = (turn: Turn, toolCallId: string, kind: string, status: string, value: string) => tell(turn, { sessionUpdate: 'tool_call_update', toolCallId, kind, status, content: text(value) });
const close = (turn: Pick<Turn, 'client' | 'session'>, toolCallId: string, isAllowed: boolean) => tell(turn, { sessionUpdate: 'tool_call_update', toolCallId, status: isAllowed ? 'completed' : 'failed' });

/** A request stands under a name of its own, whatever call it is about. */
async function permit(turn: Pick<Turn, 'client' | 'session'>, sign: string, toolCall: Any, isEdit = false): Promise<boolean> {
  const toolCallId = `${sign}-${++cards}`;
  const { outcome } = await turn.client.request('session/request_permission', {
    sessionId: turn.session, toolCall: { toolCallId, status: 'pending', ...toolCall },
    options: [
      { optionId: 'allow_once', kind: 'allow_once', name: 'Allow once' },
      ...(isEdit ? [] : [{ optionId: 'allow_session', kind: 'allow_always', name: 'Allow for session' }, { optionId: 'allow_always', kind: 'allow_always', name: 'Allow always' }]),
      { optionId: 'deny', kind: 'reject_once', name: 'Deny' },
      ...(isEdit ? [] : [{ optionId: 'deny_always', kind: 'reject_always', name: 'Deny always' }]),
    ],
  }).catch((error: Any) => ({ outcome: { error: error.message } }));
  note('outcome', outcome);
  await close(turn, toolCallId, outcome.optionId === 'allow_once');
  return outcome.optionId === 'allow_once';
}
const ran = (output: string, code: number) => `terminal result\n- **output:** ${output}\n- **exit_code:** ${code}`;
/** Whatever Hermes wants a yes to comes in the form of a command, also where it is none. */
const danger = (command: string, description = 'recursive delete') => ({ title: `${description}: ${command}`, kind: 'execute', content: text(`${description}\n$ ${command}`), rawInput: { command, description } });

const works: Record<string, (turn: Turn, rest: string) => Promise<void>> = {
  async talk(turn) {
    await tell(turn, { sessionUpdate: 'agent_thought_chunk', messageId: 'm1', content: { type: 'text', text: 'Hm' } });
    for (const piece of ['Cr', 'êpes, 🌧️ th', 'en crème']) await say(turn, piece, 'm1');
  },
  async act(turn) {
    const id = await begin(turn, 'terminal: ls', 'execute', { content: text('$ ls -la && pwd') });
    await end(turn, id, 'execute', 'completed', ran('a\nb', 0));
    await say(turn, 'done', 'm2');
  },
  async tools(turn) {
    const one = async (title: string, kind: string, more: Any, said: string, status = 'completed') => end(turn, await begin(turn, title, kind, more), kind, status, said);
    await one('read_file: a.md', 'read', { locations: [{ path: 'a.md' }] }, 'Read a.md\n\n```\n1|hi\n```');
    await one('search_files: tax', 'search', { content: text("Searching for 'tax' (content) in src"), locations: [{ path: 'src' }] }, 'Search results');
    await one('web_search: rain', 'fetch', { content: text('Searching the web for: rain') }, 'Web results: 0');
    await one('web_extract: https://a.b/c', 'fetch', {}, '');
    await one('delegate_task: look', 'execute', { content: text('Delegating task:\nlook around') }, 'Delegation results: 1 task');
    await one('mcp__editor_cindertrack_0a1b2c3d__goal_ready', 'other', { content: text('{}'), rawInput: {} }, 'ok');
    await one('terminal: false', 'execute', { content: text('$ false') }, ran('no', 1), 'failed');
  },
  async hang(turn) {
    const id = await begin(turn, 'terminal: sleep 1000', 'execute', { content: text('$ sleep 1000') });
    await turn.cancelled;
    await end(turn, id, 'execute', 'failed', 'interrupted');
  },
  /** Like `hang`, and it takes its time to end. */
  async slow(turn) {
    await works.hang!(turn, '');
    await new Promise((resolve) => setTimeout(resolve, 400));
  },
  async ask(turn, command) {
    const what = command || 'rm -r x';
    const id = await begin(turn, 'terminal: rm', 'execute', { content: text(`$ ${what}`) });
    const isAllowed = await permit(turn, 'perm-check', danger(what));
    await end(turn, id, 'execute', isAllowed ? 'completed' : 'failed', isAllowed ? ran('gone', 0) : 'denied');
    await say(turn, isAllowed ? 'gone' : 'I leave it', 'm3');
  },
  /** Two at once, each with a card of its own. */
  async pair(turn) {
    const ids = [await begin(turn, 'terminal: rm', 'execute', { content: text('$ rm -r x') }), await begin(turn, 'terminal: rm', 'execute', { content: text('$ rm -r x') })];
    await Promise.all(ids.map(async (id) => {
      const isAllowed = await permit(turn, 'perm-check', danger('rm -r x'));
      await end(turn, id, 'execute', isAllowed ? 'completed' : 'failed', 'x');
    }));
  },
  /** Two at once with the same words, and the second asks while the first, which was allowed, still runs. */
  async overlap(turn) {
    const ids = [await begin(turn, 'terminal: rm', 'execute', { content: text('$ rm -r x') }), await begin(turn, 'terminal: rm', 'execute', { content: text('$ rm -r x') })];
    await permit(turn, 'perm-check', danger('rm -r x'));
    const second = permit(turn, 'perm-check', danger('rm -r x'));
    await until(() => is('go'));
    await end(turn, ids[0]!, 'execute', 'completed', ran('one', 0));
    await end(turn, ids[1]!, 'execute', (await second) ? 'completed' : 'failed', ran('two', 0));
  },
  /** A model that counts its calls anew in each turn; with `hangs` it never says how the call ended. */
  async recounted(turn, rest) {
    await tell(turn, { sessionUpdate: 'tool_call', toolCallId: 'call_0', title: 'terminal: rm', kind: 'execute', status: 'pending', locations: [], content: text('$ rm -r x') });
    const isAllowed = await permit(turn, 'perm-check', danger('rm -r x'));
    if (rest !== 'hangs') await end(turn, 'call_0', 'execute', isAllowed ? 'completed' : 'failed', ran('', 0));
  },
  /** A tool wants a yes; `once`: to this one time alone, for which it offers no yes for the session. */
  async wants(turn, given) {
    const { tool, command, description, once = false, sign = 'perm-check' } = JSON.parse(given);
    const id = await begin(turn, tool, tool === 'terminal' ? 'execute' : 'other', { content: text(tool === 'terminal' ? `$ ${command}` : '{}'), ...(tool !== 'terminal' && { rawInput: { handle: 'h1' } }) });
    const isAllowed = await permit(turn, sign, danger(command, description), once);
    await end(turn, id, 'other', isAllowed ? 'completed' : 'failed', 'x');
  },
  /** Its turn is over, and later one that somebody began in another window of the session asks. */
  async later(turn) {
    void until(() => is('go')).then(async () => {
      const id = await begin(turn, 'terminal: rm', 'execute', { content: text('$ rm -r x') });
      await end(turn, id, 'execute', (await permit(turn, 'perm-check', danger('rm -r x'))) ? 'completed' : 'failed', ran('', 0));
    });
  },
  /** One that a script of its own runs: no call says so. */
  async script(turn) {
    const id = await begin(turn, 'execute_code', 'execute', { content: text('Running Python helper script:\n\n```python\nx\n```') });
    await permit(turn, 'perm-check', danger('rm -r y'));
    await end(turn, id, 'execute', 'completed', 'Exit code: 0');
  },
  async write(turn, file) {
    const id = await begin(turn, `write_file: ${file}`, 'edit', { content: text(`Preparing write to ${file}. Approval prompt shows the diff.`), locations: [{ path: file }] });
    // Its own rule, but for the temporary folder of the system, which goes too: there all of these tests are at work.
    const { cwd } = db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(turn.session) as { cwd: string };
    const isPlain = settings.get(turn.session)!.policy === 'workspace_session' && !path.relative(cwd, file).startsWith('..') && path.basename(file) !== '.env';
    const isAllowed = isPlain || await permit(turn, 'edit-approval', {
      title: `Approve edit: ${file}`, kind: 'edit', content: [{ type: 'diff', path: file, oldText: null, newText: 'hi\n' }], rawInput: { tool: 'write_file', arguments: { path: file, content: 'hi\n' } },
    }, true);
    await end(turn, id, 'edit', isAllowed ? 'completed' : 'failed', isAllowed ? `✅ write_file completed for \`${file}\`` : 'Edit approval denied');
  },
  /** One card for two files, whose names it runs together. */
  async patch(turn, files) {
    const paths = files.split(' ');
    const patch = ['*** Begin Patch', ...paths.flatMap((file) => [`*** Update File: ${file}`, '@@', '-old', '+new']), '*** End Patch'].join('\n');
    const id = await begin(turn, 'patch', 'edit', { content: text('Preparing V4A edit for patch input. Approval prompt shows the diff.') });
    const isAllowed = await permit(turn, 'edit-approval', {
      title: 'Approve edit', kind: 'edit', content: [{ type: 'diff', path: paths.join(', '), oldText: null, newText: patch }], rawInput: { tool: 'patch', arguments: { mode: 'patch', patch } },
    }, true);
    await end(turn, id, 'edit', isAllowed ? 'completed' : 'failed', 'x');
  },
  /** Nobody answers, and Hermes gives up: it closes the card, or the call that asked. */
  async expires(turn, what) {
    if (what === 'question') {
      const id = await begin(turn, 'clarify: Which?', 'other', { content: text('{"question":"Which?"}') });
      void turn.client.request('elicitation/create', form('Which?', { type: 'string' }, turn.session)).then((answer: Any) => note('late', answer), () => {});
      await until(() => is('go'));
      await end(turn, id, 'other', 'completed', 'No answer');
    } else {
      const id = await begin(turn, 'terminal: rm', 'execute', { content: text('$ rm -r x') });
      const { toolCallId, ...card } = { toolCallId: `perm-check-${++cards}`, ...danger('rm -r x') };
      void turn.client.request('session/request_permission', { sessionId: turn.session, toolCall: { toolCallId, ...card }, options: [{ optionId: 'allow_once', kind: 'allow_once', name: 'a' }, { optionId: 'deny', kind: 'reject_once', name: 'd' }] })
        .then(({ outcome }: Any) => note('late', outcome), () => {});
      await until(() => is('go'));
      await close(turn, toolCallId, false);
      await end(turn, id, 'execute', 'failed', 'timed out without user response');
    }
    await say(turn, 'I go on', 'm4');
  },
  async question(turn, kind) {
    const id = await begin(turn, 'clarify: Which?', 'other', { content: text('{"question":"Which?"}') });
    const answer = await turn.client.request('elicitation/create', form('Which?', kind === 'many' ? { type: 'array', items: { type: 'string', enum: ['A', 'B'] } } : { type: 'string' }, turn.session));
    await end(turn, id, 'other', 'completed', 'answered');
    await say(turn, JSON.stringify(answer), 'm5');
  },
  async unknown(turn) {
    const id = await begin(turn, 'teleport: café', 'other', { content: text('{\n  "to": "café"\n}'), rawInput: { to: 'café' } });
    await end(turn, id, 'other', 'completed', 'there');
  },
  /** Works until something is steered into it. */
  async waits(turn) {
    const id = await begin(turn, 'terminal: wait', 'execute', { content: text('$ wait') });
    await until(() => turn.more.length > 0 || turn.isCancelled);
    await end(turn, id, 'execute', 'completed', ran('', 0));
    await say(turn, `read: ${turn.more.join()}`, 'm6');
  },
  async notices(turn) {
    await say(turn, 'Editor MCP tools changed (servers: editor_cindertrack_0a1b2c3d); the new tool list applies from the next turn.\n');
    await say(turn, 'real words', 'm7');
  },
  async fail() { throw refused('admitted_turn_failed'); },
  async dies() { console.error('Traceback\nthe last line'); process.exit(3); },
  async given(turn) { await say(turn, JSON.stringify({ blocks: turn.blocks, ...settings.get(turn.session)! }), 'm8'); },
};
const form = (message: string, answer: Any, sessionId: string) => ({ sessionId, mode: 'form', message, requestedSchema: { type: 'object', properties: { answer }, required: ['answer'] } });

const spend = db.prepare('UPDATE sessions SET input_tokens = input_tokens + 100, output_tokens = output_tokens + 7, cache_read_tokens = cache_read_tokens + 40, message_count = message_count + 2 WHERE id = ?');
async function prompt({ sessionId: session, prompt: blocks }: Any, client: Any): Promise<Any> {
  if (!settings.has(session)) throw refused('not_found');
  const said: string = blocks.filter((block: Any) => block.type === 'text').map((block: Any) => block.text).join('\n');
  note('prompt', said);
  const here = { client, session };
  const [, command, rest = ''] = /^\/(\w+)(?: ([\s\S]*))?$/.exec(said) ?? [];
  const gone = lost(session);
  if (gone && command !== 'discard') throw refused(`unknown_execution: do not resend accepted input; a turn in this session was lost when the gateway restarted. Send \`/discard ${gone.id}\` here, then continue.`);
  if (command === 'discard') {
    db.prepare("UPDATE session_admissions SET status = 'terminal' WHERE admission_id = ?").run(rest);
    await say(here, 'Discarded the lost turn. Queued messages can continue.\n');
    return { stopReason: 'end_turn' };
  }
  if (command === 'compress') {
    await say(here, is('nothing') ? 'No changes from compression: 4 messages\n' : 'Compressed: 20 → 4 messages\nApprox request size: ~9,000 → ~900 tokens\n');
    return { stopReason: 'end_turn' };
  }
  const current = running.findLast((turn) => turn.session === session);
  if (command === 'steer') {
    if (is('refuses-steer')) throw refused('permission_denied');
    if (current && !is('too-late')) {
      current.more.push(rest);
      await say(here, `⏩ Steer queued for the active turn: ${rest.slice(0, 80)}\n`);
      return { stopReason: 'end_turn' };
    }
  }
  const admission = crypto.randomUUID();
  db.prepare("INSERT INTO session_admissions (admission_id, target_session_id, status) VALUES (?, ?, 'started')").run(admission, session);
  const { promise: cancelled, resolve } = Promise.withResolvers<void>();
  const turn: Turn = { client, session, admission, cancelled, isCancelled: false, more: [], blocks, cancel() { turn.isCancelled = true; resolve(); } };
  running.push(turn);
  const words = command === 'steer' ? rest : said.split('\n')[0]!;
  try {
    // What comes while another turn runs waits behind it.
    if (current) await until(() => !running.includes(current) || turn.isCancelled);
    if (current && turn.isCancelled) return { stopReason: 'cancelled' };
    store.message(session, 'user', words, { timestamp: Date.now() / 1000 });
    const [work = '', ...others] = words.split(' ');
    await (works[work] ?? works.talk!)(turn, others.join(' '));
    store.message(session, 'assistant', 'ok', { timestamp: Date.now() / 1000 });
    spend.run(session);
    const { input, output, cached } = db.prepare('SELECT input_tokens AS input, output_tokens AS output, cache_read_tokens AS cached FROM sessions WHERE id = ?').get(session) as Any;
    // The counts of the whole session, not of the turn.
    return { stopReason: turn.isCancelled ? 'cancelled' : 'end_turn', usage: { inputTokens: input, outputTokens: output, totalTokens: input + output + cached, cachedReadTokens: cached } };
  } finally {
    db.prepare("UPDATE session_admissions SET status = 'terminal' WHERE admission_id = ?").run(admission);
    running.splice(running.indexOf(turn), 1);
  }
}

const fresh = (cwd: string, more: Any = {}) => {
  const id = `ses_${crypto.randomUUID().slice(0, 8)}`;
  store.session(id, { cwd, message_count: 0, started_at: Date.now() / 1000, ...more });
  settings.set(id, { policy: 'ask', model: 'openrouter:small', effort: null });
  return id;
};
const app = agent({ name: 'stand-in-hermes' })
  .onRequest('initialize', ({ params }) => {
    note('initialize', params);
    return {
      protocolVersion: 1, agentInfo: { name: 'hermes-agent', version: '1.0.8' },
      // That it takes tool servers by an address it does not say.
      agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, sessionCapabilities: { close: {}, fork: {}, list: {}, resume: {} } },
      authMethods: [...(process.env.STAND_IN_SIGNED_OUT ? [] : [{ id: 'openrouter', name: 'openrouter runtime credentials' }]), { id: 'hermes-setup', name: 'Configure Hermes provider', type: 'terminal', args: ['--setup'] }],
    } as Any;
  })
  .onRequest('session/new', ({ params }) => {
    note('new', params.mcpServers);
    const id = fresh(params.cwd);
    return { sessionId: id, ...shown(id) };
  })
  .onRequest('session/resume', async ({ params, client }) => {
    const id = params.sessionId;
    note('resume', params.mcpServers);
    const row = rowOf(id);
    if (!row) throw refused('not_found');
    if (is('not-ready')) throw refused('gateway_not_ready');
    if (row.source !== 'acp' && params.mcpServers?.length) throw new RequestError(-32602, 'Invalid params', { details: 'invalid_params' });
    // A service that had died is started by this, and says then what it lost.
    if (is('died')) db.prepare("UPDATE session_admissions SET status = 'unknown' WHERE target_session_id = ? AND status = 'started'").run(id);
    // In another window a turn begins, is lost, or is there for this moment alone, just when a server is named.
    for (const [name, status] of [['begins-now', 'started'], ['lost-now', 'unknown'], ['busy-once', null]] as const) {
      if (!is(name) || !params.mcpServers?.length) continue;
      rmSync(path.join(home, name));
      if (status) store.turn(id, status);
      else throw refused('session_busy');
    }
    const isBusy = db.prepare("SELECT 1 FROM session_admissions WHERE target_session_id = ? AND status = 'started'").get(id) !== undefined;
    if ((isBusy || lost(id)) && params.mcpServers?.length) throw refused('session_busy');
    settings.set(id, { policy: 'ask', model: 'openrouter:small', effort: null });
    // The whole past again, before the answer; and what the turn over there still asks.
    const here = { client, session: id };
    await tell(here, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'OLD WORDS' } });
    await say(here, 'OLD ANSWER');
    if (isBusy) {
      void permit(here, 'perm-check', danger('rm -r old'));
      void client.request('elicitation/create', form('Old?', { type: 'string' }, id) as Any).then((answer: Any) => note('old answer', answer), (error: Any) => note('old answer', { error: error.message }));
    }
    return shown(id);
  })
  .onRequest('session/fork', (params) => params as Any, ({ params }) => {
    note('fork', params.mcpServers);
    if (!rowOf(params.sessionId)) throw refused('not_found');
    const id = fresh(params.cwd, { parent_session_id: params.sessionId, model_config: JSON.stringify({ _branched_from: params.sessionId }), message_count: 2 });
    return { sessionId: id, ...shown(id) };
  })
  .onRequest('session/set_mode', () => { throw refused('not used'); })
  .onRequest('session/set_config_option', async ({ params, client }) => {
    const { sessionId: id, configId } = params;
    const value = String(params.value);
    note('set', [configId, value]);
    const its = settings.get(id)!;
    const here = { client, session: id };
    if (configId === 'edit_approval_policy') {
      if (rowOf(id)!.source !== 'acp') throw refused('invalid_params');
      its.policy = value;
      // It says so twice, and the first time by the other name.
      await tell(here, { sessionUpdate: 'current_mode_update', currentModeId: modes[value] });
      await tell(here, { sessionUpdate: 'config_option_update', configOptions: optionsOf(its) });
    } else if (configId === 'model') {
      if (value.endsWith('dear') && !(await permit(here, 'model-confirm', {
        title: 'Expensive model: dear', kind: 'other', content: text('This model costs $75 per million tokens.'), rawInput: { model: 'dear', provider: 'openrouter', guards: ['cost'] },
      }, true))) throw refused('model_switch_cancelled');
      its.model = value;
      if (its.effort && !efforts[value.split(':')[1]!]!.includes(its.effort)) its.effort = null;
    } else its.effort = value;
    return { configOptions: optionsOf(its) } as Any;
  })
  .onRequest('session/prompt', ({ params, client }) => prompt(params, client))
  .onRequest('session/close', async ({ params }) => {
    note('close', params.sessionId);
    if (!settings.has(params.sessionId)) throw refused('not_found');
    // Only what this window sent: a turn of another one goes on.
    const its = running.filter(({ session }) => session === params.sessionId);
    for (const turn of its) turn.cancel();
    await until(() => !its.some((turn) => running.includes(turn)));
    settings.delete(params.sessionId);
    return {};
  })
  // Only the newest of them hears it.
  .onNotification('session/cancel', ({ params }) => { note('cancel', params.sessionId); running.findLast(({ session }) => session === params.sessionId)?.cancel(); });

const connection = app.connect(ndJsonStream(Writable.toWeb(process.stdout) as WritableStream<Uint8Array>, Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>));
void connection.closed.then(() => process.exit());
