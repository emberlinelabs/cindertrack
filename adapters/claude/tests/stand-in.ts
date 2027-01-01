import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { newId } from '../../../protocol/ids.ts';

/**
 * Stands in for Anthropic: the public Messages API with streaming, enough of it for the real `claude` to run without an account.
 *
 * A prompt is a script, one step a line; each request gets the next step:
 *   `run: <command>`            a call of Bash
 *   `call: <Tool> <json>`       a call of any tool
 *   `calls: [["Tool", {…}], …]` several calls in one reply
 *   `think: <words>`            a thought before the step that follows
 *   `long`, `long: <n>`         200 or n words, one event each
 *   `hang`                      begins to speak and never ends
 *   `say: <words>`, or anything else: said back
 *
 * `PLANFILE` in a step stands for the file the program told Claude to write its plan to. The check of a `/goal` gets the next of `verdicts`.
 */

/** `empty`: the credits of the key are used up. */
export type Failure = 401 | 404 | 429 | 529 | 'broken' | 'empty';

/** One request for words, as it came in. */
export interface Asked {
  model: string;
  /** How it was signed: the value of the key or of the bearer. */
  key: string | null;
  bearer: string | null;
  tools: string[];
  system: string;
  prompt: string;
  /** Which step of the script it got. */
  step: number;
  body: Record<string, unknown>;
}

export interface StandIn {
  address: string;
  /** Requests for words, oldest first. */
  asked: Asked[];
  /** Everything a program tried to reach through the proxy instead of here: must stay empty. */
  strayed: string[];
  /** What the next checks of a goal say; met, when there is none. */
  verdicts: Array<{ met: boolean; reason: string }>;
  /** Headers of every answer from here on, such as those that tell the plan's limits. */
  headers: Record<string, string>;
  /** The keys it takes for the list of models. */
  keys: Set<string>;
  /** What each answer says it used. */
  usage: Record<string, unknown>;
  /** Called with every request for words before it is answered: what is to happen in the middle of a turn, and how it fails, if it does. */
  before: ((asked: Asked) => Promise<Failure | void> | Failure | void) | null;
  /** Words of its own for a request, in place of the next step of the script. */
  words: ((asked: Asked) => string | undefined) | null;
  /** The next `times` requests fail like this. */
  fail(how: Failure, times?: number): void;
  /** Whatever was still to fail does not. */
  settled(): void;
  close(): Promise<void>;
}

type Block = { type: string; text?: string; content?: unknown };
type Message = { role: string; content: string | Block[] };
type Reply = { thought?: string; words?: string[]; calls?: Array<[string, unknown]>; hangs?: true };

const usage = { input_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 10, output_tokens: 20, cache_creation: { ephemeral_1h_input_tokens: 10, ephemeral_5m_input_tokens: 0 } };

const blocksOf = (message: Message): Block[] =>
  typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;

/** What was said last. A message nobody has answered stands in one with the next, block after block. */
function wordsOf(message: Message): string {
  const words = blocksOf(message).map((block) =>
    (block.type === 'text' ? (block.text ?? '') : '')
      .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
      .replace(/^\[Request interrupted by user.*\]$/gm, '')
      .trim(),
  );
  return words.findLast(Boolean) ?? '';
}

/** News of background work reaches Claude inside a reminder, so it would be cut out with the others. */
const newsOf = (message: Message) => /<task-notification>[\s\S]*?<summary>([\s\S]*?)<\/summary>/.exec(JSON.stringify(message))?.[1];

/** What stands beside a result was slipped in by the program, unless a new prompt followed a stopped call. */
const isResult = (message: Message) =>
  blocksOf(message).some((block) => block.type === 'tool_result') && !JSON.stringify(message).includes('[Request interrupted by user');

/** The last thing a person (or the program for them) said, and how many replies it has had. */
function whereAreWe(messages: Message[]): { prompt: string; step: number } {
  let step = 0;
  for (let at = messages.length - 1; at >= 0; at--) {
    const message = messages[at]!;
    const news = message.role === 'assistant' ? undefined : newsOf(message);
    if (news) return { prompt: `news: ${news}`, step };
    if (message.role === 'assistant') step++;
    else if (message.role === 'user' && !isResult(message) && wordsOf(message)) return { prompt: wordsOf(message), step };
  }
  return { prompt: '', step };
}

function replyTo(prompt: string, step: number): Reply {
  const lines = prompt.split('\n').map((line) => line.trim()).filter(Boolean);
  const steps: Reply[] = [];
  let thought: string | undefined;
  for (const line of lines) {
    const [, word, rest = ''] = /^(run|call|calls|think|long|say):\s*(.*)$/.exec(line) ?? [];
    if (word === 'think') {
      thought = rest;
      continue;
    }
    let reply: Reply;
    if (word === 'run') reply = { calls: [['Bash', { command: rest, description: 'Asked by the script' }]] };
    else if (word === 'call') reply = { calls: [[rest.split(' ')[0]!, JSON.parse(rest.slice(rest.indexOf(' ') + 1))]] };
    else if (word === 'calls') reply = { calls: JSON.parse(rest) };
    else if (word === 'long' || line === 'long') reply = { words: Array.from({ length: Number(rest || 200) }, (_, at) => `word${at} `) };
    else if (word === 'say') reply = { words: [rest] };
    // Claude Code puts the words of a `/goal` into a sentence of its own.
    else if (line === 'hang' || line.includes('condition: "hang"')) reply = { words: ['hanging '], hangs: true };
    else continue;
    steps.push({ ...reply, thought });
    thought = undefined;
  }
  return steps[step] ?? { thought, words: [steps.length > 0 ? 'done' : `said: ${prompt.slice(0, 2000)}`] };
}

export async function startStandIn(): Promise<StandIn> {
  const asked: Asked[] = [];
  const strayed: string[] = [];
  const failures: Failure[] = [];
  const verdicts: StandIn['verdicts'] = [];
  const headers: Record<string, string> = {};
  const keys = new Set<string>();
  const it: Pick<StandIn, 'usage' | 'before' | 'words'> = { usage: { ...usage }, before: null, words: null };
  /** A letter of more than one byte is sent in two pieces, as it happens on a real line. */
  const send = (response: ServerResponse, event: { type: string; [key: string]: unknown }) => {
    const bytes = Buffer.from(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    const cut = bytes.findIndex((byte) => byte > 127) + 1;
    response.write(bytes.subarray(0, cut || bytes.length));
    if (cut) response.write(bytes.subarray(cut));
  };

  function speak(response: ServerResponse, model: string, reply: Reply, broken: boolean) {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'request-id': `req_${newId()}`, ...headers });
    send(response, {
      type: 'message_start',
      message: { id: `msg_${newId()}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { ...it.usage, output_tokens: 1 } },
    });
    let index = 0;
    const block = (start: object, deltas: object[]) => {
      send(response, { type: 'content_block_start', index, content_block: start });
      for (const delta of deltas) send(response, { type: 'content_block_delta', index, delta });
      send(response, { type: 'content_block_stop', index: index++ });
    };
    if (reply.thought) {
      block({ type: 'thinking', thinking: '', signature: '' }, [
        { type: 'thinking_delta', thinking: reply.thought },
        { type: 'signature_delta', signature: 'c2lnbmVk' },
      ]);
    }
    if (reply.hangs || broken) {
      send(response, { type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
      send(response, { type: 'content_block_delta', index, delta: { type: 'text_delta', text: broken ? 'half ' : reply.words![0] } });
      if (broken) response.destroy();
      return;
    }
    if (reply.words) {
      const pieces = reply.words.flatMap((text) => text.match(/.{1,40}/gsu) ?? []);
      block({ type: 'text', text: '' }, pieces.map((text) => ({ type: 'text_delta', text })));
    }
    for (const [name, input] of reply.calls ?? []) {
      block({ type: 'tool_use', id: `toolu_${newId()}`, name, input: {} }, JSON.stringify(input).match(/.{1,200}/gsu)!.map((partial_json) => ({ type: 'input_json_delta', partial_json })));
    }
    const reason = reply.calls ? 'tool_use' : 'end_turn';
    send(response, { type: 'message_delta', delta: { stop_reason: reason, stop_sequence: null }, usage: it.usage });
    send(response, { type: 'message_stop' });
    response.end();
  }

  function refuse(response: ServerResponse, status: number, message = `The stand-in says ${status}`) {
    const type = status === 400 ? 'invalid_request_error' : { 401: 'authentication_error', 429: 'rate_limit_error', 529: 'overloaded_error' }[status] ?? 'not_found_error';
    // Without the header the program would wait for its own, longer time before it tries again.
    response.writeHead(status, { 'content-type': 'application/json', ...(status === 401 ? {} : { 'retry-after': '0' }), ...headers });
    response.end(JSON.stringify({ type: 'error', error: { type, message } }));
  }

  async function answer(request: IncomingMessage, response: ServerResponse) {
    let text = '';
    for await (const piece of request) text += piece;
    const path = request.url!.split('?')[0];
    if (request.method === 'GET' && path === '/v1/models') {
      if (!keys.has(request.headers['x-api-key'] as string)) return refuse(response, 401);
      response.writeHead(200, { 'content-type': 'application/json' });
      return void response.end(JSON.stringify({ data: [], has_more: false }));
    }
    if (request.method !== 'POST' || !path!.startsWith('/v1/messages')) return refuse(response, 404);
    const body = JSON.parse(text) as { model: string; messages: Message[]; tools?: Array<{ name: string }>; system?: string | Block[]; stream?: boolean };
    if (path !== '/v1/messages') {
      response.writeHead(200, { 'content-type': 'application/json' });
      return void response.end(JSON.stringify({ input_tokens: 100 }));
    }
    const at = whereAreWe(body.messages);
    const judging = text.includes('"json_schema"');
    if (judging) at.prompt = 'judge';
    asked.push({
      model: body.model,
      key: (request.headers['x-api-key'] as string) ?? null,
      bearer: request.headers.authorization?.replace(/^Bearer /, '') ?? null,
      tools: (body.tools ?? []).map((tool) => tool.name),
      system: typeof body.system === 'string' ? body.system : (body.system ?? []).map((block) => block.text).join('\n'),
      ...at,
      body,
    });
    const failure = (await it.before?.(asked.at(-1)!)) ?? failures.shift();
    if (failure === 'empty') return refuse(response, 400, 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.');
    if (typeof failure === 'number') return refuse(response, failure);
    const { met, reason } = (judging ? verdicts.shift() : null) ?? { met: true, reason: 'it is so' };
    const own = it.words?.(asked.at(-1)!);
    const planFile = /[^\s"\\]+\/plans\/[^\s"\\]+\.md/.exec(text)?.[0] ?? 'PLANFILE';
    const reply = own !== undefined ? { words: [own] } : judging
      ? { words: [JSON.stringify({ parts: [], failing: met ? '' : reason, ok: met, reason })] }
      : replyTo(at.prompt.replaceAll('PLANFILE', planFile), at.step);
    if (body.stream) return void speak(response, body.model, reply, failure === 'broken');
    // A new model is tried with one short request that does not stream.
    const content = [{ type: 'text', text: reply.words?.join('') ?? '' }];
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ id: `msg_${newId()}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: 'end_turn', stop_sequence: null, usage: it.usage }));
  }

  const server = createServer((request, response) => {
    if (request.url!.startsWith('http')) {
      strayed.push(request.url!);
      return refuse(response, 404);
    }
    answer(request, response).catch((error: unknown) => response.destroy(error as Error));
  });
  server.on('connect', (request, socket) => {
    strayed.push(request.url!);
    // The program may be gone before it reads the refusal.
    socket.on('error', () => {}).end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return Object.assign(it, {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    strayed,
    verdicts,
    headers,
    keys,
    fail: (how: Failure, times = 1) => void failures.push(...Array<Failure>(times).fill(how)),
    settled: () => void (failures.length = 0),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  });
}
