import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { newId } from '../../../protocol/ids.ts';

/** What the stand-in answers to one request of Codex. Several parts of one answer come in this order: thought, words, calls. */
export interface Reply {
  thought?: string;
  words?: string;
  /** Looks for tools that were not named in the request, by these words. */
  search?: string;
  /** `custom`: a tool that takes free text, such as `apply_patch`. */
  calls?: { name: string; namespace?: string; input: object | string }[];
  /** The answer begins and never ends. */
  hang?: true;
  fail?: { status: number; code: string; message: string };
  tokens?: { input: number; cached: number; output: number };
}

/** Codex's own tool for commands. */
export const command = (cmd: string, more: object = {}) => ({ name: 'exec_command', input: { cmd, ...more } });

/** One question to the model, as Codex sends it. */
export interface Asked {
  model: string;
  input: { type?: string; role?: string; content?: unknown; output?: unknown }[];
  tools?: { type: string; name?: string }[];
  instructions?: string;
  reasoning?: { effort?: string };
  service_tier?: string;
}

/** The replies to a message, in order: the second is the answer to the results of the first one's calls, and so on. The last one is repeated. */
export type Course = Reply[] | ((asked: Asked) => Reply[]);

const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => part.text ?? '').join('') : '';
/** What a person, a goal, a request to Codex's judge or the chat above a helper says; null for anything else. */
const messageIn = ({ type, role, content }: Asked['input'][number]): string | null => {
  // The task of a helper goes through the provider, which would encrypt it.
  if (type === 'agent_message') return Array.isArray(content) ? content.at(-1)?.encrypted_content ?? null : null;
  if (role !== 'user') return null;
  const text = textOf(content);
  if (text.includes('>>> APPROVAL REQUEST END')) return 'judge';
  return text.startsWith('<codex_internal_context source="goal">') ? 'goal' : text;
};

/**
 * A model provider that speaks the public Responses API and answers by the words of the last message. It is also the proxy of that Codex:
 * whatever Codex wants from anywhere else is refused here and stands in `elsewhere`.
 */
export async function standIn(courses: Record<string, Course>) {
  const asked: Asked[] = [];
  const bearers: (string | undefined)[] = [];
  const elsewhere: string[] = [];
  const open = new Set<http.ServerResponse>();
  let count = 0;

  const server = http.createServer(async (request, response) => {
    if (!request.url?.startsWith('/v1/')) {
      elsewhere.push(`${request.method} ${request.url}`);
      return void response.writeHead(403).end();
    }
    // At OpenAI itself it first asks for a line that stays open.
    if (request.headers.upgrade) return void response.writeHead(426).end();
    if (request.url !== '/v1/responses') return void response.writeHead(404).end();
    const pieces: Buffer[] = [];
    for await (const piece of request) pieces.push(piece);
    const question: Asked = JSON.parse(Buffer.concat(pieces).toString());
    asked.push(question);
    bearers.push(request.headers.authorization);
    const isOutput = (item: Asked['input'][number]) => item.type?.endsWith('_output') ?? false;
    const at = question.input.findLastIndex((item) => Object.hasOwn(courses, messageIn(item) ?? ''));
    const course = at < 0 ? [{ words: 'ok' }] : courses[messageIn(question.input[at]!)!]!;
    const replies = typeof course === 'function' ? course(question) : course;
    // Several calls of one answer come back together: count the answers, not the results.
    const step = question.input.slice(at + 1).filter((item, index, all) => isOutput(item) && !isOutput(all[index + 1] ?? {})).length;
    const reply = replies[Math.min(step, replies.length - 1)]!;
    if (reply.fail) {
      response.writeHead(reply.fail.status, { 'content-type': 'application/json' });
      return void response.end(JSON.stringify({ error: { code: reply.fail.code, type: reply.fail.code, message: reply.fail.message } }));
    }

    const id = `resp-${++count}-${newId()}`;
    const tell = (type: string, more: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
    const items: object[] = [];
    const item = (added: object, grow: (itemId: string, index: number) => void, done: object) => {
      const [itemId, index] = [`item-${newId()}`, items.length];
      tell('response.output_item.added', { output_index: index, item: { id: itemId, ...added } });
      grow(itemId, index);
      items.push({ id: itemId, ...done });
      tell('response.output_item.done', { output_index: index, item: items.at(-1) });
    };
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    tell('response.created', { response: { id } });
    if (reply.thought !== undefined) {
      const summary = [{ type: 'summary_text', text: reply.thought }];
      item({ type: 'reasoning', summary: [] }, (item_id, output_index) => {
        tell('response.reasoning_summary_part.added', { item_id, output_index, summary_index: 0 });
        tell('response.reasoning_summary_text.delta', { item_id, output_index, summary_index: 0, delta: reply.thought });
      }, { type: 'reasoning', summary });
    }
    if (reply.words !== undefined) {
      const { words } = reply;
      item({ type: 'message', role: 'assistant', content: [] }, (item_id, output_index) => {
        for (const delta of words.match(/[\s\S]{1,7}/gu) ?? []) tell('response.output_text.delta', { item_id, output_index, content_index: 0, delta });
      }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: words, annotations: [] }] });
    }
    if (reply.search !== undefined) {
      const call = { type: 'tool_search_call', call_id: `call-${newId()}`, execution: 'client', arguments: { query: reply.search } };
      item(call, () => {}, call);
    }
    for (const { name, namespace, input } of reply.calls ?? []) {
      const call_id = `call-${newId()}`;
      const call = typeof input === 'string'
        ? { type: 'custom_tool_call', call_id, name, input }
        : { type: 'function_call', call_id, name, ...(namespace && { namespace }), arguments: JSON.stringify(input) };
      item(call, () => {}, call);
    }
    open.add(response);
    response.once('close', () => open.delete(response));
    if (reply.hang) return;
    const { input, cached, output } = reply.tokens ?? { input: 100, cached: 40, output: 10 };
    tell('response.completed', {
      response: {
        id, output: items,
        usage: { input_tokens: input, input_tokens_details: { cached_tokens: cached }, output_tokens: output, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: input + output },
      },
    });
    response.end();
  });
  server.on('connect', (request, socket) => {
    elsewhere.push(`CONNECT ${request.url}`);
    // The program may be gone before it reads the refusal.
    socket.on('error', () => {}).end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;

  const homes: string[] = [];
  return {
    asked,
    /** With which key each of them was asked. */
    bearers,
    elsewhere,
    port,
    /** A home and a project of their own, and an environment in which Codex knows only this provider. */
    home(more = '') {
      const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'codex-stand-in-')));
      homes.push(root);
      const folder = path.join(root, 'project');
      const codexHome = path.join(root, '.codex');
      // The sandbox lets a command write in TMPDIR: `root` itself has to be outside of it.
      const temporary = path.join(root, 'tmp');
      for (const made of [folder, codexHome, temporary]) mkdirSync(made);
      writeFileSync(path.join(codexHome, 'config.toml'), `
model = "gpt-5.5"
model_provider = "stand-in"
check_for_update_on_startup = false
[features]
plugins = false
apps = false
${more}
[analytics]
enabled = false
[model_providers.stand-in]
name = "stand-in"
base_url = "http://127.0.0.1:${port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`);
      const proxy = `http://127.0.0.1:${port}`;
      const environment: Record<string, string> = {
        PATH: process.env.PATH ?? '', HOME: root, CODEX_HOME: codexHome, TMPDIR: temporary, LANG: 'en_US.UTF-8',
        HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, http_proxy: proxy, https_proxy: proxy, all_proxy: proxy, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
      };
      return { root, folder, codexHome, environment };
    },
    async close() {
      for (const response of open) response.destroy();
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
      for (const root of homes) rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
