import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { fieldsOf, type Fields } from '../profile.ts';

export interface GeminiServer {
  address: string;
  /** What the person said last at each request, with the model, its effort and the tools it had. */
  asked: { words: string; turn: number; model: string; effort: string; tools: string[]; whole: string }[];
  /** Requests that are not for a model: a program that wanted to go elsewhere. */
  strange: string[];
  /** Lets those answers end that were held back with `hold`. */
  go(): void;
  close(): Promise<void>;
}

type Part = { text?: string; thought?: true; functionCall?: { name: string; args: object }; functionResponse?: object };

/**
 * The Gemini API on this machine, so that Antigravity's real program can be run without anybody's account. It does what the person's words say:
 * `say: x`, `run: command`, `write: path`, `call: tool {json}`, `help: words for a subagent`, `ask: question`, `grow: x` letter by letter, `hold: x` until `go`, `fail: x`,
 * `both: command && command` at once, `think: x`.
 * A subagent is told `<run: command>`, for its words come wrapped in others.
 */
export async function geminiServer(): Promise<GeminiServer> {
  const asked: GeminiServer['asked'] = [];
  const strange: string[] = [];
  const held = new Set<() => void>();
  const verbs = 'say|run|write|call|help|ask|grow|hold|fail|plan|both|think';
  const server = http.createServer(async (request, response) => {
    let whole = '';
    for await (const part of request.setEncoding('utf8')) whole += part;
    const [, model] = /models\/([^/:]+):(?:stream)?[gG]enerateContent/.exec(request.url ?? '') ?? [];
    if (!model) {
      strange.push(`${request.method} ${request.url}`);
      return void response.writeHead(404).end();
    }
    const body = JSON.parse(whole) as Fields;
    const contents = (body.contents ?? []) as { role: string; parts?: Part[] }[];
    const wordsOf = (parts: Part[] = []) => parts.flatMap(({ text = '' }) => /<USER_REQUEST>\n([\s\S]*?)\n<\/USER_REQUEST>/.exec(text)?.[1] ?? /<((?:run|write): [^>]*)>/.exec(text)?.[1] ?? []).at(-1) ?? parts.findLast(({ text }) => /^(?:say|call|run|write): /.test(text ?? ''))?.text;
    const at = contents.findLastIndex(({ role, parts }) => role === 'user' && wordsOf(parts) !== undefined);
    const all = (at < 0 ? '' : wordsOf(contents[at]!.parts)!).replace(/^\/plan /, '');
    // The app may have told it something before, and nothing stands between the two.
    const words = new RegExp(`(?:^|\\n|>)((?:${verbs}): [\\s\\S]*)$`).exec(all)?.[1] ?? all;
    const turn = contents.slice(at).filter(({ role }) => role === 'model').length;
    const tools = ((body.tools ?? []) as { functionDeclarations?: { name: string }[] }[]).flatMap(({ functionDeclarations = [] }) => functionDeclarations.map(({ name }) => name));
    if (tools.length) asked.push({ words, turn, model, effort: String(fieldsOf(fieldsOf(body.generationConfig).thinkingConfig).thinkingLevel ?? '').toLowerCase(), tools, whole: JSON.stringify(body) });
    const [, verb = 'say', rest = 'ok'] = new RegExp(`^(${verbs}): ?([\\s\\S]*)$`).exec(words) ?? [];
    const call = (name: string, args: object): Part[] => [{ functionCall: { name, args } }];
    const [, tool = '', args = '{}'] = /^(\S+) ?(.*)$/s.exec(rest) ?? [];
    const parts: Part[] =
      turn > 0 || verb === 'grow' || verb === 'hold' ? [{ text: 'done' }]
      : verb === 'run' ? call('run_command', { CommandLine: rest, WaitMsBeforeAsync: 5_000, toolSummary: 'as asked' })
      : verb === 'both' ? rest.split(' && ').flatMap((one) => call('run_command', { CommandLine: one, WaitMsBeforeAsync: 5_000, toolSummary: 'as asked' }))
      : verb === 'think' ? [{ text: 'Hm', thought: true }, { text: rest }]
      : verb === 'write' ? call('write_file', { Path: rest, Content: 'x', Overwrite: true })
      : verb === 'plan' ? call('write_file', { Path: rest, Content: '# The plan', Overwrite: true, ArtifactMetadata: { UserFacing: true, RequestFeedback: true, Summary: 'a plan' } })
      : verb === 'call' ? call(tool, JSON.parse(args))
      : verb === 'help' ? call('invoke_subagent', { TypeName: 'self', Role: 'Helper', Prompt: `<${rest}>` })
      : verb === 'ask' ? call('ask_question', { questions: [{ question: rest, options: ['red', 'blue'] }] })
      : [{ text: rest }];
    if (verb === 'fail' && tools.length) return void response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 400, message: rest, status: 'INVALID_ARGUMENT' } }));
    const piece = (some: Part[], isLast = false) => JSON.stringify({
      candidates: [{ index: 0, content: { role: 'model', parts: some }, ...(isLast && { finishReason: 'STOP' }) }],
      usageMetadata: { promptTokenCount: 120, cachedContentTokenCount: 100, candidatesTokenCount: 8, totalTokenCount: 128 }, modelVersion: model, responseId: `r${asked.length}`,
    });
    if (!request.url!.includes('stream')) return void response.writeHead(200, { 'content-type': 'application/json' }).end(piece(parts, true));
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const say = (some: Part[], isLast = false) => response.write(`data: ${piece(some, isLast)}\n\n`);
    if (turn === 0 && (verb === 'grow' || verb === 'hold')) {
      for (const letter of rest) say([{ text: letter }]);
      if (verb === 'hold') await new Promise<void>((resolve) => {
        const free = () => { held.delete(free); resolve(); };
        held.add(free);
        response.on('close', free);
      });
      say([{ text: '' }], true);
    } else say(parts, true);
    response.end();
  });
  server.on('connect', (request, socket) => {
    strange.push(`CONNECT ${request.url}`);
    socket.on('error', () => {}).end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    strange,
    go() { for (const free of [...held]) free(); },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
