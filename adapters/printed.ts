import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { Printed } from '../protocol/commands.ts';
import { childrenOfAll, processesBelow } from './processes.ts';

const most = 64 * 1024;

/** What is known of a command that runs behind the turn. */
export interface Behind {
  /** Where its agent gathers what it prints. */
  file?: string | undefined;
  /** What it has printed, for an agent that tells it. */
  text?: string | undefined;
  /** Its shell. Left out: whoever prints into `file`. */
  pid?: number | undefined;
}

/** What it has printed so far. A command may send its words into another file, where its agent sees nothing of them: then they are read there. Null: nothing is known. */
export async function printedOf({ file, text, pid }: Behind): Promise<Printed | null> {
  const own = text === undefined ? file === undefined ? null : endOf(file) : { text };
  if (!own && pid === undefined) return null;
  const other = await otherFile(pid, file, Boolean(own?.text.trim()));
  return other === null ? own : { ...(endOf(other) ?? { text: '' }), file: other };
}

const logs = /\.(log|out|output|err|txt)$/i;
/** The log a command names and somebody has written into since it began: one that only waits for the work of others prints nothing itself. Null: there is none. */
export function namedIn(command: string, folder: string, since: number): Printed | null {
  const names = new Set(command.split(/[\s'"`;|&<>()=]+/).filter((word) => logs.test(word)));
  const found = [...names].flatMap((name) => {
    const file = path.resolve(folder, name.replace(/^~(?=\/)/, os.homedir()));
    const its = fs.statSync(file, { throwIfNoEntry: false });
    return its?.isFile() && its.mtimeMs >= since ? [{ file, at: its.mtimeMs }] : [];
  }).sort((one, other) => other.at - one.at)[0];
  const end = found && endOf(found.file);
  return end ? { ...end, file: found.file } : null;
}

/** The shell below this process that was given this line, for an agent that does not tell its number. */
export function shellOf(above: number, command: string): number | undefined {
  // `ps` writes what is no plain letter in ways of its own.
  const plain = (text: string) => text.replace(/\\\d{3}/g, '').replace(/[^\x21-\x7e]/g, '');
  const ps = spawnSync('ps', ['-Awwo', 'pid=,args='], { encoding: 'utf8', timeout: 5_000, maxBuffer: 64 * 1024 * 1024 });
  const wanted = plain(command);
  const theirs = new Set((ps.stdout ?? '').split('\n').filter((line) => plain(line).includes(wanted)).map((line) => Number.parseInt(line, 10)));
  return processesBelow(above).find((pid) => theirs.has(pid));
}

/** The end of a file, from the beginning of a line on. Null: it cannot be read. */
export function endOf(file: string): Printed | null {
  let handle: number | undefined;
  try {
    handle = fs.openSync(file, 'r');
    const { size } = fs.fstatSync(handle);
    let from = Math.max(0, size - most);
    let bytes = Buffer.alloc(size - from);
    bytes = bytes.subarray(0, fs.readSync(handle, bytes, 0, bytes.length, from));
    // A picture or a film: nobody reads that as words.
    if (bytes.includes(0)) return { text: '' };
    const line = from > 0 ? bytes.indexOf(10) + 1 : 0;
    from += line;
    return { text: bytes.toString('utf8', line), ...(from > 0 && { cut: from }) };
  } catch {
    // It is gone, or was never there: the same to whoever looks.
    return null;
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
  }
}

/** Where a process prints: `key` is the same for two that share it. */
interface Out { key: string; file: string | null }

/**
 * The file that the command itself prints into, in the place of where its shell prints. The system is asked for it: a line such as `make > "$LOG"`
 * does not say it. Only a process that prints where the shell does speaks for it; behind a pipe or a file of its own begins what is not its words.
 */
async function otherFile(pid: number | undefined, own: string | undefined, hasWords: boolean): Promise<string | null> {
  const holders = pid === undefined ? await holdersOf(own!) : [pid];
  if (holders.length === 0) return null;
  const children = childrenOfAll();
  const inside = new Set(holders.flatMap((one) => children.get(one) ?? []));
  const shells = holders.filter((one) => !inside.has(one));
  const home = (await outsOf(shells)).get(shells[0]!);
  if (!home) return null;
  // The only command of a shell takes its place.
  if (home.file && home.file !== own) return home.file;
  for (let level = shells, depth = 1; level.length > 0 && (depth === 1 || !hasWords); depth++) {
    const next = level.flatMap((one) => children.get(one) ?? []);
    const theirs = await outsOf(next);
    for (const one of next) {
      const out = theirs.get(one);
      if (out?.file && out.key !== home.key) return out.file;
    }
    level = next.filter((one) => theirs.get(one)?.key === home.key);
  }
  return null;
}

async function holdersOf(file: string): Promise<number[]> {
  return (await lsof('-d', '1', '-Fp', '--', file)).filter((line) => line.startsWith('p')).map((line) => Number(line.slice(1)));
}

async function outsOf(pids: number[]): Promise<Map<number, Out>> {
  const outs = new Map<number, Out>();
  if (pids.length === 0) return outs;
  let pid = 0;
  let kind = '';
  let key = '';
  for (const line of await lsof('-p', pids.join(), '-d', '1', '-FtdDin')) {
    if (line.startsWith('p')) [pid, kind, key] = [Number(line.slice(1)), '', ''];
    else key += `${line}\n`;
    if (line.startsWith('t')) kind = line.slice(1);
    if (line.startsWith('n')) outs.set(pid, { key, file: kind === 'REG' ? line.slice(1) : null });
  }
  return outs;
}

// shortcut: `lsof` is on every Mac and most Linux machines; Windows and a bare Linux show what the agent keeps until somebody runs it there.
function lsof(...words: string[]): Promise<string[]> {
  // It ends with 1 when some of what was asked for is not there any more, and has told the rest.
  return new Promise((resolve) => execFile('lsof', ['-nP', '-w', '-a', ...words], { timeout: 4_000 }, (_, out) => resolve(out.split('\n').filter(Boolean))));
}
