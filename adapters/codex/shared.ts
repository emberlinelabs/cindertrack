import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { setTimeout as pause } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { z } from 'zod';

import type { Permission, StartInput } from '../../protocol/commands.ts';
import { permissionIn } from './options.ts';
import type { News } from './events.ts';

/** One `codex app-server` with two clients: the chat, and Codex's own program in the terminal beside it (`Abilities.sharesTerminal`). */

/** A socket's path may have 103 bytes on macOS and 107 on Linux. */
const longestPath = 103;
const opensWithin = 15_000;

/** Where it listens: in the folder of this chat, or, where the way there is too long, in one of its own that nobody else can enter. */
export function placeFor(scratch: string | undefined): { socket: string; clear(): void } {
  const near = scratch === undefined ? '' : path.join(scratch, 'codex');
  if (near && Buffer.byteLength(near) <= longestPath) return { socket: near, clear: () => rmSync(near, { force: true }) };
  const folder = mkdtempSync('/tmp/cindertrack-');
  return { socket: path.join(folder, 'codex'), clear: () => rmSync(folder, { recursive: true, force: true }) };
}

/** The way to a server that listens there, as the two streams of one that speaks over its input and output. `isGone`: it will not come any more. */
export async function connectTo(socket: string, isGone: () => boolean): Promise<{ input: Writable; output: PassThrough; close(): void }> {
  const until = Date.now() + opensWithin;
  for (; ; await pause(20)) {
    const line = existsSync(socket) ? new WebSocket('ws://localhost/', { createConnection: () => createConnection(socket), maxPayload: 0 }) : null;
    const isOpen = line && (await new Promise<boolean>((resolve) => line.once('open', () => resolve(true)).once('error', () => resolve(false))));
    if (line && isOpen) {
      const output = new PassThrough();
      line.on('message', (data) => output.write(`${String(data)}\n`)).on('error', () => {});
      return {
        output,
        input: new Writable({ decodeStrings: false, write: (text, _, done) => line.send(String(text).trimEnd(), () => done()) }),
        close: () => line.close(),
      };
    }
    if (isGone() || Date.now() > until) throw Object.assign(new Error('Codex did not open the way to its own program'), { code: 'no-terminal' });
  }
}

const SettingsSchema = z.object({
  threadId: z.string(),
  threadSettings: z.looseObject({
    model: z.string(), effort: z.string().nullish(), serviceTier: z.string().nullish(), approvalPolicy: z.unknown(), approvalsReviewer: z.string().nullish(),
    sandboxPolicy: z.looseObject({ type: z.string() }), activePermissionProfile: z.looseObject({ id: z.string() }).nullish(), collaborationMode: z.looseObject({ mode: z.string() }).nullish(),
  }),
});
export interface Standing { model: string; effort: string | null; fast: boolean; permission: Permission }

/** How the thread stands now, whoever has set it so. Null: this is no news of that. */
export function standingIn({ method, params }: News, thread: string): Standing | null {
  if (method !== 'thread/settings/updated') return null;
  const read = SettingsSchema.safeParse(params);
  if (!read.success || read.data.threadId !== thread) return null;
  const { model, effort, serviceTier, ...rest } = read.data.threadSettings;
  return { model, effort: effort ?? null, fast: serviceTier === 'priority' || serviceTier === 'fast', permission: permissionIn(rest) };
}

const BegunSchema = z.object({ thread: z.looseObject({ id: z.string(), ephemeral: z.boolean().optional(), threadSource: z.string().nullish() }) });
/** The conversation the person has begun over there, as with `/new`: what is said in it is none of this chat's. Null: none. */
export function leavesFor({ method, params }: News, thread: string): string | null {
  if (method !== 'thread/started') return null;
  const read = BegunSchema.safeParse(params);
  if (!read.success) return null;
  const { id, ephemeral, threadSource } = read.data.thread;
  return id !== thread && ephemeral !== true && threadSource === 'user' ? id : null;
}

/** Codex's own program on this thread. It takes the folder as the chat does (`args`), and does not ask for that itself. */
export const programOn = (file: string, args: string[], socket: string, thread: string, environment: StartInput['environment']) => ({ program: file, words: [...args, 'resume', '--remote', `unix://${socket}`, thread], environment });
