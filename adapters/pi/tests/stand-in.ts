import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

/** One answer of the model: what it thinks, says and calls, or how it fails. The next step follows once the calls have their results. */
export type Step = {
  think?: string;
  say?: string;
  calls?: { name: string; input: unknown; id?: string }[];
  fail?: { status: number; text: string };
  cut?: boolean;
  /** Says `say` and then never ends. */
  hang?: boolean;
  tokens?: { input: number; output: number; cached: number };
};

export interface StandIn {
  /** For `StartInput.environment`, `find` and `models`. */
  environment: Record<string, string>;
  /** A temporary folder that stands for the person's home. */
  home: string;
  folder: string;
  /** The words of every message the model was asked with, in order. */
  asked: string[];
  /** The whole bodies of what the model was asked, in order. */
  bodies: any[];
  /** Everything that was asked and that no test had foreseen, also of other servers. Must stay empty. */
  strange: string[];
  /** Resolves when the model has been asked `count` times. */
  untilAsked(count: number): Promise<void>;
  close(): Promise<void>;
}

const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => part?.text ?? '').join('') : '';

/**
 * A server that speaks the public chat completions API, and a home in which Pi knows only this server. `answers` maps the words of a person
 * to the steps of the model; `foreseen` answers what Pi asks in words of its own. A program that asks for another host is sent here too, as to a proxy, and is noted in `strange`.
 */
export async function standIn(answers: Record<string, Step[]>, more: { models?: object[]; settings?: object; foreseen?: (words: string) => Step | undefined } = {}): Promise<StandIn> {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'pi-stand-in-')));
  const home = path.join(root, 'home');
  const folder = path.join(root, 'project');
  const agent = path.join(home, '.pi', 'agent');
  mkdirSync(agent, { recursive: true });
  mkdirSync(folder);

  const asked: string[] = [];
  const bodies: any[] = [];
  const strange: string[] = [];
  const wakes = new Set<() => void>();
  let calls = 0;

  const server = http.createServer(async (request, response) => {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part);
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      strange.push(`${request.method} ${request.url}`);
      response.writeHead(404).end();
      return;
    }
    const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
    const last = body.messages.findLastIndex((message: any) => message.role === 'user');
    const words = textOf(body.messages[last]?.content);
    const done = body.messages.slice(last).filter((message: any) => message.role === 'assistant').length;
    const step = answers[words]?.[done] ?? more.foreseen?.(words);
    asked.push(words);
    bodies.push(body);
    for (const wake of wakes) wake();
    if (!step) {
      strange.push(`"${words}", step ${done}`);
      response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'the test did not foresee this' } }));
      return;
    }
    if (step.fail) {
      response.writeHead(step.fail.status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: step.fail.text } }));
      return;
    }
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = (delta: object, end: string | null = null) =>
      `data: ${JSON.stringify({ id: 'answer', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [{ index: 0, delta, finish_reason: end }] })}\n\n`;
    let stream = chunk({ role: 'assistant', content: '' });
    for (const letter of step.think ?? '') stream += chunk({ reasoning_content: letter });
    for (const letter of step.say ?? '') stream += chunk({ content: letter });
    if (!step.hang) {
      for (const [index, call] of (step.calls ?? []).entries()) {
        const id = call.id ?? `call_${++calls}`;
        stream += chunk({ tool_calls: [{ index, id, type: 'function', function: { name: call.name, arguments: '' } }] });
        stream += chunk({ tool_calls: [{ index, function: { arguments: JSON.stringify(call.input) } }] });
      }
      stream += chunk({}, step.cut ? 'length' : step.calls ? 'tool_calls' : 'stop');
      const { input, output, cached } = step.tokens ?? { input: 100, output: 10, cached: 0 };
      stream += `data: ${JSON.stringify({ id: 'answer', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [], usage: { prompt_tokens: input, completion_tokens: output, total_tokens: input + output, prompt_tokens_details: { cached_tokens: cached } } })}\n\ndata: [DONE]\n\n`;
    }
    // Pieces of odd sizes, so that letters and records are cut in the middle; larger ones for a long answer.
    const bytes = Buffer.from(stream);
    const size = bytes.length > 100_000 ? 4099 : 7;
    for (let at = 0; at < bytes.length; at += size) response.write(bytes.subarray(at, at + size));
    if (!step.hang) response.end();
  });
  server.on('connect', (request, socket) => {
    strange.push(`CONNECT ${request.url}`);
    // The program may be gone before it reads the refusal.
    socket.on('error', () => {}).end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  writeFileSync(path.join(agent, 'models.json'), JSON.stringify({
    providers: {
      house: {
        baseUrl: `${address}/v1`,
        api: 'openai-completions',
        apiKey: 'none',
        models: more.models ?? [
          { id: 'small', name: 'Small', reasoning: true, contextWindow: 200000, maxTokens: 8000, cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, thinkingLevelMap: { minimal: null, max: 'max' } },
          { id: 'plain', name: 'Plain', reasoning: false, contextWindow: 100000, maxTokens: 8000, cost: { input: 5, output: 9, cacheRead: 0, cacheWrite: 0 } },
        ],
      },
    },
  }));
  writeFileSync(path.join(agent, 'settings.json'), JSON.stringify({ defaultProvider: 'house', defaultModel: 'small', ...more.settings }));

  return {
    environment: {
      HOME: home, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1', PI_CODING_AGENT_SESSION_DIR: '',
      HTTP_PROXY: address, HTTPS_PROXY: address, http_proxy: address, https_proxy: address, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1',
    },
    home, folder, asked, bodies, strange,
    async untilAsked(count) {
      while (asked.length < count) await new Promise<void>((resolve) => { wakes.add(resolve); });
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      rmSync(root, { recursive: true, force: true });
    },
  };
}
