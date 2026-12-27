import { globSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** Where ssh is to go, in parts, so that none of them is ever read as an option. */
export interface Target {
  host: string;
  user: string | null;
  port: number | null;
}

const word = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const address6 = /^[0-9A-Fa-f:]+(?:%[A-Za-z0-9_-]+)?$/;

/** `host`, `person@host`, `host:22`, `[::1]:22`. Null: this names no machine, whatever else it may be. */
export function targetOf(text: string): Target | null {
  const [, user = null, inBrackets, plain, port = null] = /^(?:([^@\s]+)@)?(?:\[([^\]\s]+)\]|([^:\s]+))(?::(\d{1,5}))?$/.exec(text.trim()) ?? [];
  const host = inBrackets ?? plain;
  if (!host || !(inBrackets ? address6 : word).test(host) || host.length > 253) return null;
  if (user !== null && (!word.test(user) || user.length > 64)) return null;
  if (port !== null && (Number(port) < 1 || Number(port) > 65535)) return null;
  return { host, user, port: port === null ? null : Number(port) };
}

const mostFiles = 64;
const mostHosts = 1000;

/** The names in `~/.ssh/config` one can go to, in their order; `Include` is followed, patterns are left out. No file, no names. */
export function hostsIn(file = path.join(homedir(), '.ssh/config')): string[] {
  const names = new Set<string>();
  const read = new Set<string>();

  function look(from: string): void {
    if (read.has(from) || read.size >= mostFiles) return;
    read.add(from);
    let text;
    try {
      text = readFileSync(from, 'utf8');
    } catch {
      return;
    }
    for (const line of text.split(/\r?\n/)) {
      const [, key = '', rest = ''] = /^\s*([A-Za-z]+)(?:\s*=\s*|\s+)(.*)$/.exec(line) ?? [];
      const words = [...rest.matchAll(/"([^"]*)"|([^\s"]+)/g)].map(([, quoted, bare]) => quoted ?? bare!);
      const comment = words.findIndex((one) => one.startsWith('#'));
      if (comment >= 0) words.length = comment;
      if (key.toLowerCase() === 'host') for (const name of words) if (targetOf(name)?.host === name && names.size < mostHosts) names.add(name);
      // As ssh reads them: without a beginning they lie in `~/.ssh`, also when the file with the `Include` does not.
      if (key.toLowerCase() === 'include')
        for (const one of words) for (const found of globSync(path.resolve(homedir(), '.ssh', one.replace(/^~(?=\/)/, homedir()))).sort()) look(found);
    }
  }
  look(file);
  return [...names];
}
