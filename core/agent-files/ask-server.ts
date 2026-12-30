import { spawn } from 'node:child_process';
import { endWithAllBelow, signal } from '../../adapters/processes.ts';
import { isFields, type Server } from '../../adapters/server-forms.ts';
import type { Fields } from '../../adapters/places.ts';
import type { Heard } from '../../protocol/agent-files.ts';
import { plain } from '../plain.ts';
import { version } from '../version.ts';
import { without } from './secrets.ts';
import { tokensOf } from './texts.ts';

/** Asks a tool server whether it answers: starts it, reads its list of tools, and stops it. Only when a person has pressed the button for it. */

const newest = '2025-11-25';
const mostBytes = 4 * 1024 * 1024;
const hello = { protocolVersion: newest, capabilities: {}, clientInfo: { name: 'cindertrack', version } };

class Silent extends Error {
  needsSignIn: boolean;
  constructor(text: string, needsSignIn = false) {
    super(text);
    this.needsSignIn = needsSignIn;
  }
}

type Ask = (method: string, params: Fields) => Promise<Fields>;
interface Line {
  ask: Ask;
  tell(method: string): Promise<void> | void;
  close(): Promise<void>;
}

/** `folder`: where the chat would run. `time`: milliseconds for all of it. */
export async function askServer(server: Server, { folder, environment, time = 10_000 }: { folder: string; environment: NodeJS.ProcessEnv; time?: number }): Promise<Heard> {
  const fill = (text: string) => text.replace(/\$\{(\w+)(?::-([^}]*))?\}/g, (_, name: string, other?: string) => environment[name] || (other ?? ''));
  const filled = (values: Record<string, string> = {}) => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, fill(value)]));
  const end = AbortSignal.timeout(time);
  let line: Line | null = null;
  try {
    if (server.stream) throw new Silent(`An address over "${server.stream}" cannot be asked here.`);
    line =
      server.command !== undefined
        ? program(fill(server.command), (server.args ?? []).map(fill), fill(server.folder ?? folder), { ...withoutOurs(environment), ...filled(server.env) }, end)
        : address(fill(server.address!), filled(server.headers), end);
    const { serverInfo } = await line.ask('initialize', hello);
    await line.tell('notifications/initialized');
    const tools: Heard['tools'] = [];
    for (let cursor: unknown; ; ) {
      const page = await line.ask('tools/list', cursor === undefined ? {} : { cursor });
      for (const tool of Array.isArray(page.tools) ? page.tools : []) {
        if (!isFields(tool)) continue;
        // What a model is given of it.
        const { name, description, inputSchema } = tool;
        tools.push({ name: plain(String(name), 100), about: plain(String(description ?? ''), 300), tokens: tokensOf(JSON.stringify([name, description, inputSchema])) });
      }
      if (typeof page.nextCursor !== 'string' || page.nextCursor === cursor || tools.length > 1000) break;
      cursor = page.nextCursor;
    }
    const who = isFields(serverInfo) ? plain(`${serverInfo.name ?? ''} ${serverInfo.version ?? ''}`, 100) : null;
    return { ok: true, who, tools, tokens: tools.reduce((sum, { tokens }) => sum + tokens, 0), text: null, needsSignIn: false };
  } catch (error) {
    const said = end.aborted ? `It did not answer within ${Math.round(time / 1000)} seconds.` : error instanceof Silent ? error.message : 'It could not be reached.';
    const known = { ...server, args: server.args?.map(fill), env: filled(server.env), headers: filled(server.headers) };
    const text = plain(without(without(said, server), known), 600);
    return { ok: false, who: null, tools: [], tokens: 0, text, needsSignIn: error instanceof Silent && error.needsSignIn };
  } finally {
    await line?.close();
  }
}

/** Our own doors and secrets are none of its business. */
const withoutOurs = (environment: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(environment).filter(([name]) => !name.startsWith('CINDERTRACK_')));

function resultOf(message: Fields): Fields {
  if (isFields(message.error)) throw new Silent(`It answered with an error: ${String(message.error.message ?? message.error.code)}`);
  return isFields(message.result) ? message.result : {};
}

/** Four sentences: each has another place for its values in another language. */
function endOf(code: number | null, said: string): string {
  if (code === null) return said ? `It ended before it answered. It said: ${said}` : 'It ended before it answered.';
  return said ? `It ended with ${code} before it answered. It said: ${said}` : `It ended with ${code} before it answered.`;
}

/** What it said last, or from the line on that names the error: behind that stands only where in its code it happened. */
function gistOf(said: string): string {
  const most = 400;
  const named = said.length > most ? said.search(/^.*(?:\bError\b|\w+Error:|[Cc]annot |[Nn]ot found).*$/m) : -1;
  return named < 0 ? said.slice(-most) : said.slice(named, named + most);
}

function program(command: string, args: string[], folder: string, environment: NodeJS.ProcessEnv, end: AbortSignal): Line {
  const child = spawn(command, args, { cwd: folder, env: environment, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  const waiting = new Map<number, { resolve(message: Fields): void; reject(error: Error): void }>();
  let last = 0;
  let over: Error | null = null;
  let said = '';
  let rest = '';
  let bytes = 0;
  const fail = (error: Error) => {
    over ??= error;
    for (const one of waiting.values()) one.reject(over);
    waiting.clear();
  };
  child.on('error', (error: NodeJS.ErrnoException) => fail(new Silent(error.code === 'ENOENT' ? `"${command}" is not there, or its folder is not.` : 'It could not be started.')));
  // "close", not "exit": what it said last is still on its way.
  child.on('close', (code) => fail(new Silent(endOf(code, gistOf(said.trim())))));
  child.stdin.on('error', () => {});
  child.stderr.setEncoding('utf8').on('data', (text: string) => (said = (said + text).slice(-4000)));
  child.stdout.setEncoding('utf8').on('data', (text: string) => {
    bytes += text.length;
    if (bytes > mostBytes) return fail(new Silent('It said too much.'));
    const lines = (rest + text).split('\n');
    rest = lines.pop()!;
    for (const one of lines) hear(one);
  });
  end.addEventListener('abort', () => fail(new Silent('Too late.')));
  const send = (message: Fields) => void (child.stdin.writable && child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`));

  function hear(text: string): void {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      return; // Some print a greeting there.
    }
    if (!isFields(message)) return;
    // It may ask something itself, and wait for the answer before it goes on.
    if (message.method !== undefined && message.id !== undefined) {
      const answer = message.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Not here' } };
      return send({ id: message.id, ...answer });
    }
    waiting.get(Number(message.id))?.resolve(message);
    waiting.delete(Number(message.id));
  }
  return {
    async ask(method, params) {
      if (over) throw over;
      const id = ++last;
      const answer = new Promise<Fields>((resolve, reject) => waiting.set(id, { resolve, reject }));
      send({ id, method, params });
      return resultOf(await answer);
    },
    tell: (method) => send({ method }),
    async close() {
      await endWithAllBelow(child);
      // One that ended by itself has left what it started: that is still in the group.
      if (child.pid && process.platform !== 'win32') signal(-child.pid, 'SIGKILL');
    },
  };
}

/** "Streamable HTTP": each message is a request, the answer is JSON or a stream with it. */
function address(url: string, headers: Record<string, string>, end: AbortSignal): Line {
  let session: string | null = null;
  let spoken = newest;
  let last = 0;
  async function post(message: Fields): Promise<Fields> {
    const response = await fetch(url, {
      method: 'POST',
      signal: end,
      // A header with a key must not follow to another place.
      redirect: 'manual',
      headers: {
        ...headers,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(last > 1 && { 'mcp-protocol-version': spoken }),
        ...(session && { 'mcp-session-id': session }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
    });
    session ??= response.headers.get('mcp-session-id');
    if (response.status === 401) throw new Silent('It wants a sign-in. The agent does that itself.', true);
    if (response.status >= 300 && response.status < 400) throw new Silent('It sends on to another address.');
    if (!response.ok) throw new Silent(`It answered with ${response.status}.`);
    if (message.id === undefined || !response.body) {
      await response.body?.cancel();
      return {};
    }
    const isStream = response.headers.get('content-type')?.startsWith('text/event-stream');
    let text = '';
    for await (const piece of response.body.pipeThrough(new TextDecoderStream())) {
      text += piece;
      if (text.length > mostBytes) throw new Silent('It said too much.');
      if (!isStream) continue;
      const events = text.replaceAll('\r\n', '\n').split('\n\n');
      text = events.pop()!;
      for (const event of events) {
        const answer = read(event.split('\n').filter((one) => one.startsWith('data:')).map((one) => one.slice(5)).join('\n'));
        if (answer?.id === message.id) return answer;
      }
    }
    return read(text) ?? fail();
  }
  const read = (text: string): Fields | null => {
    try {
      const message: unknown = JSON.parse(text);
      return isFields(message) ? message : null;
    } catch {
      return null;
    }
  };
  const fail = (): never => {
    throw new Silent('Its answer is none of an MCP server.');
  };
  return {
    async ask(method, params) {
      const result = resultOf(await post({ id: ++last, method, params }));
      if (method === 'initialize' && typeof result.protocolVersion === 'string') spoken = result.protocolVersion;
      return result;
    },
    async tell(method) {
      last++;
      await post({ method });
    },
    async close() {
      if (!session) return;
      const signal = AbortSignal.timeout(1_000);
      await fetch(url, { method: 'DELETE', headers: { ...headers, 'mcp-session-id': session }, signal, redirect: 'manual' }).then((one) => one.body?.cancel(), () => {});
    },
  };
}
