import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { fieldsOf, type Fields } from '../profile.ts';

/**
 * Antigravity's own program tells here what it does, by its hooks (https://antigravity.google/docs/hooks), and how it stands, by the command for the title of
 * its window (https://antigravity.google/docs/cli/commands/title). Both can only start a program, so a small one of ours hands on what they say. For as long as
 * its chat lives, on this computer only.
 */
export type Event = 'PreToolUse' | 'PostToolUse' | 'PreInvocation' | 'Stop';

export interface HookInput extends Fields {
  conversationId: string;
  /** Of a subagent that of its agent. */
  rootConversationId?: string;
}

/** What a script for the status line is given: https://antigravity.google/docs/cli/statusline */
export interface Standing {
  conversation_id?: string;
  agent_state?: string;
  cycle_mode?: string;
  tool_confirmation_pending?: boolean;
  task_count?: number;
  subagents?: { status?: string }[];
  model?: { id?: string } | null;
  context_window?: { context_window_size?: number; current_usage?: Record<string, number> | null } | null;
}

/** Seconds. A question waits for the person however long that takes. */
const patience = 7 * 24 * 60 * 60;

/** A hook that fails lets the call pass, so this one never does: about whatever nobody could be asked is refused. */
const script = `import { readFileSync } from 'node:fs';
import { request } from 'node:http';
const [, , event] = process.argv;
const at = Date.now();
const end = (said) => process.stdout.write(event === 'state' ? '' : said, () => process.exit(0));
const alone = () => end(event === 'PreToolUse' ? '{"decision":"deny","reason":"CinderTrack could not be asked about this."}' : '{}');
process.on('uncaughtException', alone);
let given = '';
for await (const part of process.stdin.setEncoding('utf8')) given += part;
const { port, token } = JSON.parse(readFileSync(new URL('door.json', import.meta.url), 'utf8'));
request({ host: '127.0.0.1', port, path: '/' + event, method: 'POST', headers: { authorization: 'Bearer ' + token, 'x-at': at } }, async (answer) => {
  let said = '';
  for await (const part of answer.setEncoding('utf8')) said += part;
  if (answer.statusCode === 200) end(said); else alone();
}).on('error', alone).end(given);
`;

const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** `hear`: its answer goes to the program as it is. `gone`: the program waits for it no more. `stand`: with the moment for which it holds. */
export async function openHooks(folder: string, { hear, stand }: { hear(event: Event, input: HookInput, gone: AbortSignal): Promise<object> | object; stand(standing: Standing, at: number): void }) {
  const token = Buffer.from(randomBytes(32).toString('base64url'));
  const isToken = (given: string) => Buffer.byteLength(given) === token.length && timingSafeEqual(Buffer.from(given), token);
  const server = createServer(async (request, response) => {
    if (!isToken(request.headers.authorization?.replace(/^Bearer /, '') ?? '')) return void response.writeHead(401).end();
    const gone = new AbortController();
    response.on('close', () => response.writableFinished || gone.abort());
    try {
      let body = '';
      for await (const part of request.setEncoding('utf8')) body += part;
      const input = fieldsOf(JSON.parse(body));
      const event = request.url!.slice(1);
      let answer: object = {};
      if (event === 'state') stand(input as Standing, Number(request.headers['x-at']));
      else if (typeof input.conversationId === 'string') answer = await hear(event as Event, input as HookInput, gone.signal);
      if (!response.destroyed) response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
    } catch (error) {
      console.error('A hook of Antigravity could not be answered:', error);
      if (!response.destroyed) response.writeHead(500).end();
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const file = path.join(folder, 'hook.mjs');
  writeFileSync(file, script, { mode: 0o600 });
  writeFileSync(path.join(folder, 'door.json'), JSON.stringify({ port: (server.address() as AddressInfo).port, token: token.toString() }), { mode: 0o600 });
  const command = (event: string) => `${quoted(process.execPath)} ${quoted(file)} ${event}`;
  const handler = (event: Event) => ({ type: 'command', command: command(event), timeout: patience });
  return {
    /** For its `hooks.json`. */
    hooks: {
      cindertrack: {
        PreToolUse: [{ matcher: '*', hooks: [handler('PreToolUse')] }], PostToolUse: [{ matcher: '*', hooks: [handler('PostToolUse')] }],
        PreInvocation: [handler('PreInvocation')], Stop: [handler('Stop')],
      },
    },
    /** For the title in its settings. */
    title: { type: 'command', command: command('state') },
    close(): void {
      server.close();
      server.closeAllConnections();
    },
  };
}
