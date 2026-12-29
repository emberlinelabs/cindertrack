import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

import { isFields, type Fields } from './acts.ts';

/** Claude's own program tells here what it does, and asks before it does something, by the hooks of its settings. For as long as its chat lives, on this computer only. */

/** A tool may bring a whole file along. */
const mostBody = 64 * 1024 * 1024;
/** Seconds. A question waits for the person however long that takes; Claude gives up on a hook after ten minutes otherwise. */
const patience = 7 * 24 * 60 * 60;

export interface HookInput extends Fields {
  hook_event_name: string;
  session_id: string;
}

/** A hook that fails lets the call pass, so about whatever nobody could be asked is refused. */
const unasked = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'CinderTrack could not be asked about this.' } };

export async function openHooks(hear: (input: HookInput, gone: AbortSignal) => Promise<object> | object) {
  const token = Buffer.from(randomBytes(32).toString('base64url'));
  const isToken = (given: string) => Buffer.byteLength(given) === token.length && timingSafeEqual(Buffer.from(given), token);
  const server = createServer(async (request, response) => {
    if (!isToken(request.headers.authorization?.replace(/^Bearer /, '') ?? '')) return void response.writeHead(401).end();
    const gone = new AbortController();
    response.on('close', () => response.writableFinished || gone.abort());
    // Named beside the body, which may be what cannot be read.
    let answer: object = request.headers['x-event'] === 'PreToolUse' ? unasked : {};
    try {
      const body = await bodyOf(request);
      const input: unknown = body && JSON.parse(body);
      if (isFields(input) && typeof input.hook_event_name === 'string') answer = await hear(input as HookInput, gone.signal);
    } catch (error) {
      console.error('A hook of Claude could not be answered:', error);
    }
    if (!response.destroyed) response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/claude`;
  return {
    url,
    /** What the settings of Claude say for these. */
    settings: (names: readonly string[]) => Object.fromEntries(names.map((name) => [name, [{ hooks: [{ type: 'http', url, timeout: patience, headers: { Authorization: `Bearer ${token.toString()}`, 'x-event': name } }] }]])),
    close(): void {
      server.close();
      server.closeAllConnections();
    },
  };
}

/** Null: too large. It is read to its end all the same, for a client that still sends hears no answer. */
async function bodyOf(request: IncomingMessage): Promise<string | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length;
    if (size <= mostBody) parts.push(part);
    else parts.length = 0;
  }
  return size > mostBody ? null : Buffer.concat(parts).toString();
}
