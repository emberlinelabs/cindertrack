import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import { setTimeout as pause } from 'node:timers/promises';

import { client, RequestError, type AnyMessage, type InitializeResponse } from '@agentclientprotocol/sdk';

import type { Fence } from '../../protocol/commands.ts';
import { behind } from '../fence.ts';
import { processesBelow, signal } from '../processes.ts';
import { fieldsOf, trouble, type Fields, type Profile } from './profile.ts';
import { whyOf } from '../why.ts';

/** One process of an agent and the protocol over its pipes. */

export interface Wire {
  child: ChildProcess;
  answer: InitializeResponse;
  /** Rejects with `RequestError` when the agent refuses, with `code: 'agent-gone'` when it is no longer there. */
  request<Answer>(method: string, params: Fields, limitMs?: number): Promise<Answer>;
  notify(method: string, params: Fields): void;
  /** Its process has ended, with the last it wrote about it. */
  gone: Promise<string>;
  /** Comes back when nothing of it is left. */
  close(patienceMs: number): Promise<void>;
}

export interface Hearing {
  asked(method: string, params: Fields): Promise<unknown>;
  told(method: string, params: Fields): void;
}

/** `service`: for a session of an agent that may have to start its own service first, and gives that a minute. */
export const limits = { initialize: 30_000, session: 60_000, service: 90_000 };

export async function within<T>(ms: number, what: string, promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(trouble('too-slow', `${what}: no answer within ${ms / 1000} seconds.`)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Waits for `promise`, but no longer than this. */
export async function atMost(ms: number, promise: Promise<unknown>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([promise, new Promise((resolve) => (timer = setTimeout(resolve, ms)))]);
  clearTimeout(timer);
}

/** The SDK reads each `session/update` by its own list and drops what is not on it. Under another name it comes through, in its order. */
const unread = '_unread/session/update';

/** Whole lines that hold a message. A banner or a warning on the same pipe is not one. U+2028 does not end a line, so no `readline`. */
function messagesOf(output: Readable): ReadableStream<AnyMessage> {
  return new ReadableStream({
    start(controller) {
      let pieces: string[] = [];
      const finish = () => {
        const line = pieces.join('');
        pieces = [];
        try {
          const message: unknown = JSON.parse(line);
          if (message === null || typeof message !== 'object' || Array.isArray(message)) return;
          controller.enqueue({ ...message, ...('method' in message && message.method === 'session/update' && { method: unread }) } as AnyMessage);
        } catch { /* not for us */ }
      };
      output.setEncoding('utf8').on('data', (text: string) => {
        const [first = '', ...others] = text.split('\n');
        pieces.push(first);
        for (const next of others) {
          finish();
          pieces.push(next);
        }
      });
      output.once('close', () => {
        finish();
        // Whoever read it may have let go of it before the program was gone; then there is nothing to close, and that is no fault.
        try { controller.close(); } catch { /* closed already */ }
      });
    },
  });
}

/** Keys must not get into a chat or a log. */
export const hideKeys = (text: string) => text.replace(/\b(sk|key|AIza|gh[a-z]_|github_pat_)[-_A-Za-z0-9]{12,}/g, '$1…');

export async function openWire(
  program: string,
  words: readonly string[],
  place: { folder: string; environment: NodeJS.ProcessEnv; fence?: Fence },
  hearing: Hearing,
  profile: Profile,
): Promise<Wire> {
  const its = place.fence ? behind(place.fence, program, words) : { program, words };
  const child = spawn(its.program, its.words, { cwd: place.folder, env: place.environment, stdio: ['pipe', 'pipe', 'pipe'] });
  let last = '';
  child.stderr.setEncoding('utf8').on('data', (text: string) => (last = (last + text).slice(-4096)));
  // A write into a process that has just ended: its end is told by the process itself.
  child.stdin.on('error', () => {});
  const failed = once(child, 'error').then(([error]) => { throw trouble('not-installed', `${profile.label} could not be started: ${whyOf(error)}`); });
  await Promise.race([once(child, 'spawn'), failed]);
  failed.catch(() => {});

  const gone = once(child, 'exit').then(async ([code, name]) => {
    // Something it started may hold the pipe open for ever.
    if (!child.stdout.closed) await atMost(500, once(child.stdout, 'close'));
    child.stdout.destroy();
    const line = hideKeys(last.trim().split('\n').at(-1) ?? '').slice(0, 500);
    const more = line && `: ${line}`;
    return code === null ? `${profile.label} has ended (${name})${more}` : `${profile.label} has ended (code ${code})${more}`;
  });

  const link = client({ name: 'cindertrack' })
    // As they come, unread: what a newer agent adds must not cost a message.
    .onRequest('*', ({ method, params }) => hearing.asked(method, fieldsOf(params)))
    .onNotification('*', ({ method, params }) => hearing.told(method === unread ? 'session/update' : method, fieldsOf(params)))
    .connect({
      readable: messagesOf(child.stdout),
      writable: new WritableStream({ write: (message) => new Promise((resolve) => child.stdin.write(`${JSON.stringify(message)}\n`, () => resolve())) }),
    });

  // An agent that has closed its mouth and stays is of no use.
  void link.closed.then(() => pause(2_000, undefined, { ref: false })).then(() => child.kill('SIGKILL'));

  const request = async <Answer>(method: string, params: Fields, limitMs?: number): Promise<Answer> => {
    const answer = link.agent.request<Answer>(method, params).catch(async (error) => {
      if (error instanceof RequestError) throw error;
      throw trouble('agent-gone', await gone);
    });
    return limitMs === undefined ? answer : within(limitMs, `${profile.label}, ${method}`, answer);
  };

  const close = async (patienceMs: number) => {
    if (!child.pid) return;
    // Whose parent ends first is no longer below it, so they are counted before.
    const all = new Set(processesBelow(child.pid));
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) {
      await atMost(patienceMs, gone);
      for (const pid of processesBelow(child.pid)) all.add(pid);
    }
    for (const pid of all) signal(pid, 'SIGKILL');
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await gone;
    link.close();
  };

  try {
    const answer = await request<InitializeResponse>('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'cindertrack', title: 'CinderTrack', version: '2' },
      clientCapabilities: {
        // An agent that uses its own hands needs no request for a file: this is offered only where nobody knows it.
        ...(profile.hands && { fs: { readTextFile: true, writeTextFile: true }, terminal: true }),
        elicitation: { form: {}, url: {} },
        session: { compaction: {} },
        ...profile.capabilities,
      },
    }, limits.initialize);
    if (answer?.protocolVersion !== 1) throw trouble('too-old', `${profile.label} speaks version ${answer?.protocolVersion} of the protocol, not 1.`);
    return { child, answer, request, notify: (method, params) => void link.agent.notify(method, params).catch(() => {}), gone, close };
  } catch (error) {
    await close(0);
    throw error;
  }
}
