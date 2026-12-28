import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

import type { Limit, PlanSaid } from '../contract.ts';
import { limitOf, whenOf } from '../limits.ts';
import { lookFor } from './programs.ts';

const longest = 15_000;

// ---- Antigravity

const BucketSchema = z.object({ id: z.string(), window: z.string().nullish(), remaining_fraction: z.number().nullish(), reset_time: z.union([z.string(), z.number()]).nullish() });
const UsageSchema = z.object({ status: z.string().optional(), command: z.object({ data: z.object({ groups: z.array(z.object({ name: z.string(), buckets: z.array(BucketSchema).default([]) })) }) }) });

/** The names our meters have for a time. */
const spanOf = (window: string): string | null =>
  /^(?:5 ?h|five|session|rolling)/i.test(window) ? '5h' : /^(?:7 ?d|week)/i.test(window) ? '7d' : /^(?:30 ?d|month)/i.test(window) ? '30d' : /^(?:1 ?d|24 ?h|da)/i.test(window) ? '1d' : null;

/** What `agy usage --json` prints. A bucket that says neither how much is left nor when it begins anew says nothing; with only the second, nothing is left. */
export function antigravityLimits(printed: string): Limit[] {
  const { command: { data: { groups } } } = UsageSchema.parse(JSON.parse(printed));
  return groups.flatMap(({ name, buckets }) => buckets.flatMap(({ id, window, remaining_fraction: left, reset_time: reset }) => {
    const resetsAt = whenOf(reset);
    const span = spanOf(window ?? '') ?? spanOf(id);
    const share = typeof left === 'number' ? 1 - left : resetsAt !== null ? 1 : null;
    return limitOf(span ? `${name}:${span}` : `${name}: ${id}`, share, resetsAt);
  }));
}

export async function readAntigravity(environment: NodeJS.ProcessEnv): Promise<PlanSaid> {
  const program = lookFor('agy', environment);
  if (!program) return { limits: [] };
  const printed = await new Promise<string>((resolve, reject) => {
    execFile(program, ['--log-file', '/dev/null', 'usage', '--json'], { env: { ...environment, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }, timeout: longest, maxBuffer: 1024 * 1024 }, (error, out) => (error ? reject(new Error(error.killed ? 'No answer in time' : `agy ended with ${error.code}`)) : resolve(out)));
  });
  return { limits: antigravityLimits(printed) };
}

// ---- OpenCode Go

export const openCodeAddress = 'https://opencode.ai/inference/go/v1/usage';
const WindowSchema = z.object({ percent: z.number(), resetsAt: z.union([z.string(), z.number()]).nullish() }).nullish();
const GoSchema = z.object({ usage: z.object({ rolling: WindowSchema, weekly: WindowSchema, monthly: WindowSchema }) });
const KeySchema = z.object({ key: z.string().min(1) });

/** OpenCode's own key for its plan "Go", as it keeps it itself. Null: this person has none. It is read each time, and kept and written nowhere. */
export function keyOfGo(environment: NodeJS.ProcessEnv): string | null {
  const folder = path.join(environment.XDG_DATA_HOME || path.join(environment.HOME ?? environment.USERPROFILE ?? '', '.local/share'), 'opencode');
  const file = path.join(folder, 'opencode.db');
  if (existsSync(file)) {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 2_000 });
    try {
      // Before version 2 there was no such table.
      if (db.prepare(`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'credential'`).get()) {
        const row = db.prepare(`SELECT value FROM credential WHERE integration_id = 'opencode-go' AND active = 1`).get();
        return row ? (KeySchema.safeParse(asJson(String(row.value))).data?.key ?? null) : null;
      }
    } finally {
      db.close();
    }
  }
  const older = path.join(folder, 'auth.json');
  const known = existsSync(older) ? (asJson(readFileSync(older, 'utf8')) as Record<string, unknown> | null) : null;
  return KeySchema.safeParse(known?.['opencode-go']).data?.key ?? null;
}
/** Never what it says that is wrong: that would be a piece of the text. */
function asJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** `address` is another one for tests only: the key goes nowhere else, and follows no redirect. */
export async function readOpenCodeGo(environment: NodeJS.ProcessEnv, address = openCodeAddress): Promise<PlanSaid> {
  const key = keyOfGo(environment);
  if (key === null) return { limits: [] };
  const answer = await fetch(address, { headers: { authorization: `Bearer ${key}`, 'user-agent': 'CinderTrack' }, redirect: 'error', signal: AbortSignal.timeout(longest) })
    // What failed may name the request, so none of it goes on.
    .catch((error: Error) => { throw new Error(error.name === 'TimeoutError' ? 'No answer in time' : 'opencode.ai could not be reached'); });
  if (!answer.ok) throw new Error(`opencode.ai answered with ${answer.status}`);
  const read = GoSchema.safeParse(await answer.json().catch(() => null));
  if (!read.success) throw new Error('opencode.ai answered with something unknown');
  const { rolling, weekly, monthly } = read.data.usage;
  return { limits: ([['5h', rolling], ['7d', weekly], ['30d', monthly]] as const).flatMap(([id, window]) => (window ? limitOf(id, window.percent / 100, whenOf(window.resetsAt)) : [])), plan: 'OpenCode Go' };
}
