import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** What the model says and calls when it is asked for the n-th time after these words of a person. */
export interface Reply {
  say?: string;
  think?: string;
  call?: { name: string; input: unknown };
  /** Several at once. */
  calls?: { name: string; input: unknown }[];
  /** Begins to answer and never ends. */
  hang?: boolean;
}

export interface ModelServer {
  address: string;
  /** Every body it was asked with, in order. */
  asked: any[];
  /** Requests that are not for a model: a program that wanted to go elsewhere. */
  strange: string[];
  close(): Promise<void>;
}

const textOf = (content: any): string => (typeof content === 'string' ? content : (content ?? []).map((part: any) => part.text ?? '').join('\n'));

/** A model on this machine that speaks the public chat completions API, so that a real agent can be run without anybody's account. */
export async function modelServer(replies: Record<string, Reply[]>): Promise<ModelServer> {
  const asked: any[] = [];
  const strange: string[] = [];
  const server = http.createServer(async (request, response) => {
    let text = '';
    for await (const part of request.setEncoding('utf8')) text += part;
    if (!request.url?.endsWith('/chat/completions')) {
      strange.push(`${request.method} ${request.url}`);
      return void response.writeHead(404).end();
    }
    const body = JSON.parse(text);
    asked.push(body);
    const isAsk = (message: any) => message.role === 'user' && Object.keys(replies).some((words) => textOf(message.content).split('\n').includes(words));
    const at = body.messages.findLastIndex(isAsk);
    const words = Object.keys(replies).find((one) => at >= 0 && textOf(body.messages[at].content).split('\n').includes(one));
    const turn = body.messages.slice(at).filter((message: any) => message.role === 'assistant').length;
    const reply: Reply = (words !== undefined && replies[words]?.[turn]) || { say: 'ok' };
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const piece = (delta: object, end: string | null = null) =>
      response.write(`data: ${JSON.stringify({ id: 'a', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [{ index: 0, delta, finish_reason: end }] })}\n\n`);
    piece({ role: 'assistant', content: '' });
    if (reply.think) piece({ reasoning_content: reply.think });
    for (const letter of reply.say ?? '') piece({ content: letter });
    if (reply.hang) return;
    const { call, calls = call ? [call] : [] } = reply;
    if (calls.length) piece({ tool_calls: calls.map(({ name, input }, index) => ({ index, id: `call_${asked.length}${index || ''}`, type: 'function', function: { name, arguments: JSON.stringify(input) } })) });
    piece({}, calls.length ? 'tool_calls' : 'stop');
    response.end(`data: ${JSON.stringify({ id: 'a', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [], usage: { prompt_tokens: 120, prompt_tokens_details: { cached_tokens: 100 }, completion_tokens: 8, completion_tokens_details: { reasoning_tokens: 3 }, total_tokens: 128 } })}\n\ndata: [DONE]\n\n`);
  });
  server.on('connect', (request, socket) => {
    strange.push(`CONNECT ${request.url}`);
    // The program may be gone before it reads the refusal.
    socket.on('error', () => {}).end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    strange,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
