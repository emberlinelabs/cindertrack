// Copilot without a model: what `copilot` 1.0.129 said on 2027-01-01, shortened. `--headless`: as the server its maker's SDK speaks with. Else over ACP, where
// the words of a message name what it does. STAND_IN_HOME holds `account.json` for the first, and hears in `noted.jsonl` what was set.
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';

import { agent, ndJsonStream } from '@agentclientprotocol/sdk';

type Any = any;
const home = process.env.STAND_IN_HOME!;
const words = process.argv.slice(2);
if (words.includes('--version')) {
  console.log("GitHub Copilot CLI 1.0.129.\nRun 'copilot update' to check for updates.");
  process.exit();
}
if (words.includes('--headless')) headless();
else acp();

function headless(): void {
  const answers = JSON.parse(readFileSync(path.join(home, 'account.json'), 'utf8')) as Record<string, Any>;
  const put = async (message: object) => {
    const body = Buffer.from(JSON.stringify(message));
    const whole = Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]);
    // In pieces that cut heads and letters.
    for (let at = 0; at < whole.length; at += 11) await new Promise((resolve) => process.stdout.write(whole.subarray(at, at + 11), resolve));
  };
  let heard = '';
  process.stdin.setEncoding('utf8').on('data', async (part: string) => {
    heard += part;
    for (let end; (end = heard.indexOf('\r\n\r\n')) >= 0;) {
      const length = Number(/\d+/.exec(heard.slice(0, end))![0]);
      const { id, method } = JSON.parse(heard.slice(end + 4, end + 4 + length));
      heard = heard.slice(end + 4 + length);
      if (method in answers === false) process.exit(4);
      await put({ jsonrpc: '2.0', method: 'session.lifecycle', params: { é: 1 } });
      await put({ jsonrpc: '2.0', id, ...(answers[method].error ? { error: { code: -32603, message: answers[method].error } } : { result: answers[method] }) });
    }
  }).on('end', () => process.exit());
}

function acp(): void {
  const note = (what: string, value: unknown) => appendFileSync(path.join(home, 'noted.jsonl'), `${JSON.stringify({ what, value })}\n`);
  const mode = (name: string) => `https://agentclientprotocol.com/protocol/session-modes#${name}`;
  const now: Record<string, string> = { mode: mode('agent'), model: 'auto', allow_all: 'off' };
  const select = (id: string, category: string, values: string[]) => ({ id, category, name: id, type: 'select', currentValue: now[id], options: values.map((value) => ({ value, name: value.split('#').at(-1) })) });
  const shown = () => ({ configOptions: [select('mode', 'mode', ['agent', 'plan', 'autopilot'].map(mode)), select('model', 'model', ['auto', 'auto']), select('allow_all', 'permissions', ['off', 'auto', 'on'])] });
  // As it is there: the sum of all that this process has asked its model for.
  const sum = { inputTokens: 0, outputTokens: 0, totalTokens: 0, thoughtTokens: 0, cachedReadTokens: 0, cachedWriteTokens: 0 };
  let events: string[] = [];

  const app = agent({ name: 'Copilot' })
    .onRequest('initialize', ({ params }) => {
      events = (params as Any).clientCapabilities._meta['github.com/copilot'].events;
      note('initialize', params);
      return { protocolVersion: 1, agentCapabilities: { loadSession: true, mcpCapabilities: { http: true }, promptCapabilities: { image: true }, sessionCapabilities: { close: {}, list: {} } }, _meta: { steering: { supported: true } } } as Any;
    })
    .onRequest('session/new', () => ({ sessionId: 's1', ...shown() }) as Any)
    .onRequest('session/close', () => ({}))
    .onRequest('session/set_config_option', ({ params }) => {
      note('set', [params.configId, String(params.value).split('#').at(-1)]);
      now[params.configId] = String(params.value);
      return shown() as Any;
    })
    .onRequest('session/prompt', async ({ params, client }) => {
      const update = (one: Any) => client.notify('session/update', { sessionId: 's1', update: one });
      const event = (type: string, data: object, agentId?: string) => (events.includes(type) ? client.notify('github.com/copilot/sessionEvent' as Any, { sessionId: 's1', type, data, ...(agentId && { agentId }) } as Any) : undefined);
      const said = async (text: string, more: object = { messageId: 'm' }) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, ...more });
      /** One request to the model: 3,725 in, 3,584 of them out of the cache, 5 out. */
      const think = async (agentId?: string) => {
        sum.inputTokens += 3725; sum.cachedReadTokens += 3584; sum.outputTokens += 5; sum.totalTokens += 3730;
        await event('session.usage_info', { tokenLimit: 922_000, currentTokens: agentId ? 90 : 3755 }, agentId);
        await update({ sessionUpdate: 'usage_update', used: agentId ? 90 : 3755, size: 922_000 });
        await event('assistant.usage', {
          model: 'mai-code-2-flash', inputTokens: 3725, outputTokens: 5, cacheReadTokens: 3584, cacheWriteTokens: 0, reasoningTokens: 0, cost: 1, cacheTtlSeconds: 1800, isByok: false, aiCreditsStatus: 'complete',
          copilotUsage: { totalNanoAiu: 5_244_000 }, quotaSnapshots: { chat: { entitlementRequests: 200, remainingPercentage: 99.5, resetDate: '2027-02-01T00:00:00Z' }, premium_interactions: { entitlementRequests: 0, remainingPercentage: 0 } },
        }, agentId);
      };
      const text = (params.prompt.at(-1) as Any).text as string;
      if (text === '/compact') {
        await event('session.compaction_start', { compactionAttemptId: 'c' });
        await event('session.compaction_complete', { compactionAttemptId: 'c', success: true, summaryContent: 'All of it', compactionTokensUsed: { model: 'mai-code-2-flash', inputTokens: 50, outputTokens: 9, copilotUsage: { totalNanoAiu: 1_000_000 } } });
        await said('Compacted conversation history and removed 5 messages and 36 tokens.', {});
        return { stopReason: 'end_turn', usage: sum } as Any;
      }
      if (text.startsWith('fail ')) {
        await event('session.error', { errorType: text.slice('fail '.length), message: 'It did not go' });
        await said('Error: It did not go', {});
        return { stopReason: 'end_turn' };
      }
      if (text.startsWith('cat ')) {
        await update({ sessionUpdate: 'tool_call', toolCallId: 't2', title: text, kind: 'execute', status: 'pending', rawInput: { command: text, description: 'x' } });
        // As it is there: the places a command names outside the project are one string.
        const place = text.slice('cat '.length).split(' ').join(', ');
        const { outcome } = await client.request('session/request_permission', {
          sessionId: 's1', toolCall: { toolCallId: 't2', title: 'Access paths outside trusted directories', kind: 'read', status: 'pending', rawInput: { path: place }, locations: [{ path: place }] },
          options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }],
        } as Any) as Any;
        await said(outcome.optionId);
        await update({ sessionUpdate: 'tool_call_update', toolCallId: 't2', status: outcome.optionId === 'yes' ? 'completed' : 'failed' });
        return { stopReason: 'end_turn' } as Any;
      }
      if (text === 'recover') await event('session.error', { errorType: 'capacity', message: 'Too many ask' });
      await said('Warning: 54 of 76 skills exceeded the 15,000-character skill prompt budget.', {});
      if (text === 'help') {
        await update({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'look', kind: 'other', status: 'pending', rawInput: { description: 'look', prompt: 'find it', agent_type: 'explore', mode: 'sync' } });
        await event('subagent.started', { toolCallId: 't1', agentDescription: 'look' }, 'a1');
        await think('a1');
        await said('found', { messageId: 'h', _meta: { 'github.com/copilot': { agentId: 'a1' } } });
        await event('subagent.completed', { toolCallId: 't1' }, 'a1');
        await update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'found' } }] });
      }
      await think();
      await said('ok');
      return { stopReason: 'end_turn', usage: sum } as Any;
    });
  void app.connect(ndJsonStream(Writable.toWeb(process.stdout) as WritableStream<Uint8Array>, Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>)).closed.then(() => process.exit());
}
