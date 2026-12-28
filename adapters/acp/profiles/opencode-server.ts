import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';

import { endWithAllBelow, processesBelow, signal } from '../../processes.ts';
import { whyOf } from '../../why.ts';
import { fieldsOf, trouble, type Fields } from '../profile.ts';
import { atMost, hideKeys, limits, within } from '../wire.ts';

/** An `opencode serve` of one chat, over its public interface (`GET /openapi.json` of it says what there is). */

export interface News { type: string; /** By the clock of this computer. */ created: number; data: Fields }

export interface OpenCodeServer {
  url: string;
  password: string;
  /** What it answers, without the shell of `data` around it. Rejects with its own words and their `tag`, or with `agent-gone`. */
  call(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: object): Promise<any>;
  /** Ends it with everything it has started. */
  end(): Promise<void>;
}

/** Whole events of a stream, one after the other. */
async function* newsIn(body: AsyncIterable<Uint8Array>): AsyncGenerator<News> {
  const letters = new TextDecoder();
  let rest = '';
  for await (const part of body) {
    rest += letters.decode(part, { stream: true });
    const whole = rest.split('\n\n');
    rest = whole.pop()!;
    for (const one of whole) {
      const text = one.split('\n').flatMap((line) => (line.startsWith('data:') ? [line.slice(5)] : [])).join('\n');
      try {
        const { type, created, data } = fieldsOf(JSON.parse(text));
        if (typeof type === 'string') yield { type, created: Number(created), data: fieldsOf(data) };
      } catch { /* not for us */ }
    }
  }
}

/** `ended` is called once, when it is gone or has fallen silent. */
export async function startServer(
  { program, label, folder, environment }: { program: string; label: string; folder: string; environment: NodeJS.ProcessEnv },
  hear: { news(news: News): void; ended(why: Error): void },
): Promise<OpenCodeServer> {
  const password = randomBytes(32).toString('base64url');
  // As `opencode acp` starts its own: it takes a port by itself, says which, and goes when its input ends, so also when this process was killed.
  const child = spawn(program, ['serve', '--stdio', '--port', '0'], { cwd: folder, env: { ...environment, OPENCODE_PASSWORD: password }, stdio: 'pipe' });
  let last = '';
  child.stderr.setEncoding('utf8').on('data', (text: string) => (last = (last + text).slice(-4096)));
  child.stdin.on('error', () => {});
  const gone = new Promise<Error>((resolve) => {
    const isOver = (how: string) => {
      const line = hideKeys(last.trim().split('\n').at(-1) ?? '').slice(0, 500);
      resolve(trouble('agent-gone', `${label} has ended (${how})${line && `: ${line}`}`));
    };
    child.once('exit', (code, name) => isOver(code === null ? String(name) : `code ${code}`));
    child.once('error', (error) => child.pid === undefined && resolve(trouble('not-installed', `${label} could not be started: ${whyOf(error)}`)));
  });
  const isLost = gone.then((why): never => { throw why; });
  isLost.catch(() => {});

  let ending: Promise<void> | null = null;
  const deaf = new AbortController();
  const end = async () => {
    deaf.abort();
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
    // Whose parent ends first is no longer below it, so they are counted before.
    const below = processesBelow(child.pid);
    const over = once(child, 'exit');
    child.stdin.end();
    await atMost(2_000, over);
    await endWithAllBelow(child);
    for (const pid of below) signal(pid, 'SIGKILL');
  };

  const headers = { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`, 'content-type': 'application/json' };
  let url = '';
  const ask = (method: string, path: string, body?: object, stop?: AbortSignal) =>
    fetch(url + path, { method, headers, ...(body && { body: JSON.stringify(body) }), ...(stop && { signal: stop }) }).catch(async () => { throw await gone; });
  const server: OpenCodeServer = {
    get url() { return url; },
    password,
    async call(method, path, body) {
      const answer = await ask(method, path, body);
      const text = await answer.text().catch(() => isLost);
      const said = text ? fieldsOf(JSON.parse(text)) : {};
      if (!answer.ok) throw Object.assign(trouble('agent-error', String(said.message ?? `${label} answers ${answer.status}`)), { tag: said._tag });
      return 'data' in said ? said.data : said;
    },
    end: () => (ending ??= end()),
  };
  try {
    const first = new Promise<string>((resolve) => {
      let said = '';
      child.stdout.setEncoding('utf8').on('data', (text: string) => {
        said += text;
        if (said.includes('\n')) resolve(said.slice(0, said.indexOf('\n')));
      });
    });
    const said = await within(limits.initialize, label, Promise.race([first, isLost]));
    // Version 1 has neither these words nor this interface.
    if (!said.startsWith('{')) throw trouble('too-old', `This ${label} is too old to share its terminal with a chat. Update it.`);
    url = String(fieldsOf(JSON.parse(said)).url);
    const { body } = await Promise.race([ask('GET', '/api/event', undefined, deaf.signal), isLost]);
    // shortcut: what is told while nobody hears is not told again, so a stream that breaks ends the server; take it up from its log once that is no experiment any more.
    void (async () => {
      for await (const news of newsIn(body!)) hear.news(news);
    })().catch(() => {}).then(async () => {
      if (!ending) await atMost(1_000, gone);
      await server.end();
      hear.ended(await gone);
    });
  } catch (error) {
    await server.end();
    throw error;
  }
  return server;
}
