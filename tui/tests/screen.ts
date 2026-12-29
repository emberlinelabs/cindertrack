// `ct` in a terminal of its own, read as a person reads it: what it writes goes through xterm.js, and a test asks what stands on the screen.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import xterm from '@xterm/xterm';
import { spawn } from 'node-pty';

const root = path.join(import.meta.dirname, '..');
/** Nobody has to have Rust: without the program these tests are passed over. */
export const program = [process.env.CT ?? '', path.join(root, 'target/debug/ct'), path.join(root, 'target/release/ct')].find((file) => file && existsSync(file));

/** Whether one of `sources`, as Cargo lists them beside what it has built, was changed since or is gone. */
export function isOlder(built: string, list = `${built}.d`): boolean {
  if (!existsSync(list)) return false;
  const sources = readFileSync(list, 'utf8').split('\n')[0]!.replace(/^.*?: /, '').split(/(?<!\\) /).map((file) => file.replaceAll('\\ ', ' '));
  const { mtimeMs } = statSync(built);
  return sources.some((file) => (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > mtimeMs);
}
export const isOld = program !== undefined && isOlder(program);
/** Why the tests of the program are passed over. That it is old is told once, by a test of its own, and not by whatever is new in it. */
export const why = !program ? 'ct is not built: cargo build in tui/' : isOld && 'ct is older than its source';

export const keys = { enter: '\r', esc: '\x1b', tab: '\t', up: '\x1b[A', down: '\x1b[B', find: '\x0b', new: '\x0e', leave: '\x03', newLine: '\n', stopHere: '\x1a' };

/** A made-up core that has gone is no reason to start a real one in its place, which nobody would end. */
export const startsNothing = { CINDERTRACK_NODE: '/usr/bin/false' };

export type Screen = ReturnType<typeof openScreen>;
export function openScreen(home: string, { cols = 120, rows = 36, env = {} as Record<string, string>, cwd = home, args = [] as string[], command = program! } = {}) {
  const terminal = new xterm.Terminal({ cols, rows, allowProposedApi: true });
  const its = spawn(command, args, { cols, rows, name: 'xterm-256color', cwd, env: { PATH: process.env.PATH!, HOME: home, CINDERTRACK_HOME: home, TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: 'en_US.UTF-8', ...startsNothing, ...env } });
  let raw = '';
  let ended: { exitCode: number; signal?: number } | null = null;
  its.onData((data) => { raw += data; terminal.write(data); });
  its.onExit((end) => (ended = end));
  terminal.onData((data) => { if (!ended) its.write(data); });
  const line = (y: number) => terminal.buffer.active.getLine(terminal.buffer.active.baseY + y)?.translateToString(true) ?? '';
  const text = () => Array.from({ length: terminal.rows }, (_, y) => line(y)).join('\n');
  return {
    its, terminal, text, line,
    /** All that was written so far. */
    raw: () => raw,
    ended: () => ended,
    press(...some: string[]) { for (const one of some) its.write(one); },
    resize(cols: number, rows: number) { terminal.resize(cols, rows); its.resize(cols, rows); },
    /** Waits for what a person would see, never for a time. */
    async sees(what: string | RegExp | (() => boolean), giveUpAfter = 20_000): Promise<void> {
      const holds = typeof what === 'function' ? what : () => (typeof what === 'string' ? text().includes(what) : what.test(text()));
      const giveUp = performance.now() + giveUpAfter;
      while (!holds()) {
        if (performance.now() > giveUp) assert.fail(`This never came: ${what}\n${text()}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    },
    close() { if (!ended) its.kill('SIGKILL'); terminal.dispose(); },
  };
}
