import { spawn, type ChildProcess } from 'node:child_process';
import { globSync, rmSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { newId } from '../../protocol/ids.ts';
import type { Clone, Project } from '../../protocol/services.ts';
import { insist, type Grounds } from '../files/grounds.ts';
import { refusalOf } from '../files/places.ts';
import { foreign, ours } from '../git/run.ts';
import { trueGit } from '../git/true-git.ts';
import { folderAt, nameOf, refuse } from './projects.ts';
import { whyOf } from '../../adapters/why.ts';

interface Running {
  line: Clone;
  child: ChildProcess | null;
}

/** Fetches repositories from an address, each into a new folder, which becomes a project once it is whole. */
export function createClones({ home, grounds, add, news }: { home: string; grounds: Grounds; add(folder: string): Promise<Project>; news(): void }) {
  // A core that was killed may have left the password of a clone behind.
  for (const left of globSync('clone-*', { cwd: home })) rmSync(path.join(home, left), { force: true });
  const all = new Map<string, Running>();
  const working = new Set<Promise<void>>();

  function tell(one: Running, part: Partial<Clone>): void {
    const next = { ...one.line, ...part };
    const isNews = next.state !== one.line.state || Math.round((next.share ?? 0) * 100) !== Math.round((one.line.share ?? 0) * 100);
    one.line = next;
    if (isNews) news();
  }

  async function begin(given: string, parent: string, name: string | null): Promise<Clone> {
    const { address, secret } = addressOf(given);
    const here = placeHere(address);
    if (here !== null) insist(grounds, here);
    const folder = path.join(await folderAt(parent, grounds), nameOf(name ?? nameIn(address)));
    // Made by us and empty: so all that is in it later may be taken away again.
    await mkdir(folder).catch((error) => { throw refusalOf(error, folder); });
    const id = newId();
    const one: Running = { line: { id, address, path: folder, state: 'running', share: null, text: '', projectId: null }, child: null };
    all.set(id, one);
    news();
    const work = fetchInto(one, secret).catch((error) => {
      console.error(`Cloning ${address} failed:`, error);
      tell(one, { state: 'failed', text: whyOf(error) });
    });
    working.add(work);
    void work.then(() => working.delete(work));
    return one.line;
  }

  async function fetchInto(one: Running, secret: string | null): Promise<void> {
    const { id, address, path: folder } = one.line;
    const keyFile = path.join(home, `clone-${id}`);
    try {
      // Git reads the password from a file that only the person can open: in its words it would stand in the list of processes, and later in the repository.
      if (secret) await writeFile(keyFile, `${secret}\n`, { mode: 0o600, flag: 'wx' });
      // The empty one switches the person's own helpers off: they would answer first, with another password, and keep this one.
      const helper = secret ? ['-c', 'credential.helper=', '-c', `credential.helper=store --file='${keyFile.replaceAll("'", "'\\''")}'`] : [];
      const ended = one.line.state === 'running' ? await run(one, [...ours, ...helper, 'clone', '--progress', '--', address, folder]) : null;
      await rm(keyFile, { force: true });
      if (ended === 0) {
        const project = await add(folder);
        return tell(one, { state: 'done', share: 1, projectId: project.id });
      }
      await rm(folder, { recursive: true, force: true });
      if (one.line.state === 'running') tell(one, { state: 'failed' });
      else all.delete(id), news();
    } finally {
      // Also when it could not even be begun.
      await rm(keyFile, { force: true });
    }
  }

  function run(one: Running, words: string[]): Promise<number | null> {
    const own = Object.entries(process.env).filter(([name]) => !foreign.test(name));
    // Nobody sits before it: what would ask fails at once, in words. Empty, GIT_ASKPASS also silences a window the person has set up.
    const env = { ...Object.fromEntries(own), LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' };
    const child = spawn(trueGit(), words, { cwd: path.dirname(one.line.path), env, detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
    one.child = child;
    let rest = '';
    /** What it said besides how far it is: if it fails, the reason stands there, often over a few lines. */
    let said: string[] = [];
    const hear = (text: string) => {
      if (!text.trim()) return;
      if (!text.includes('%')) said = [...said.slice(-4), text.trim().slice(0, 500)];
      tell(one, { text: text.trim().slice(0, 500), share: shareIn(text) ?? one.line.share });
    };
    child.stderr.setEncoding('utf8').on('data', (piece: string) => {
      const lines = (rest + piece).split(/[\r\n]+/);
      rest = lines.pop()!.slice(-4096);
      lines.forEach(hear);
    });
    return new Promise((resolve) => {
      child.once('error', (error) => {
        tell(one, { text: whyOf(error) });
        resolve(null);
      });
      child.once('close', (code) => {
        hear(rest);
        if (code !== 0) tell(one, { text: said.filter((text) => !text.startsWith('Cloning into')).join('\n') });
        one.child = null;
        resolve(code);
      });
    });
  }

  function cancel(id: string): void {
    const one = all.get(id) ?? refuse(404, 'not-found', 'There is no such clone.');
    if (one.line.state !== 'running') {
      if (one.line.state !== 'cancelled') all.delete(id);
      return news();
    }
    tell(one, { state: 'cancelled' });
    end(one);
  }

  function end({ child }: Running): void {
    if (!child?.pid) return;
    try {
      // With all it started, such as ssh.
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // It has ended.
    }
  }

  return {
    list: (): Clone[] => [...all.values()].map(({ line }) => line),
    begin,
    cancel,
    /** Ends those that run and waits until what they wrote is gone. */
    async close(): Promise<void> {
      for (const one of all.values()) {
        if (one.line.state !== 'running') continue;
        one.line = { ...one.line, state: 'cancelled' };
        end(one);
      }
      await Promise.all(working);
    },
  };
}

/** What Git may be given: no other way of writing an address, some of which would run a command. */
const allowed = /^(?:https?|ssh|git|file):\/\/[^\s]+$|^[\w.-]+@[\w.-]+:[^\s]+$|^\/.+$/i;

/** The folder of this computer an address leads to, null for one that leads elsewhere. */
function placeHere(address: string): string | null {
  if (address.startsWith('/')) return address;
  return /^file:/i.test(address) ? decodeURIComponent(new URL(address).pathname) : null;
}

/** The address without what lets one in, and that for a file of Git's `credential-store`. */
export function addressOf(given: string): { address: string; secret: string | null } {
  const plain = given.trim();
  if (!allowed.test(plain) || /[\0\r\n]/.test(plain)) refuse(400, 'bad-address', 'This is no address of a repository. It looks like https://…, ssh://… or git@host:name.');
  if (!/^[a-z]+:\/\//i.test(plain)) return { address: plain, secret: null };
  const url = URL.parse(plain) ?? refuse(400, 'bad-address', 'This address cannot be read.');
  const { username, password, host, protocol } = url;
  if (!username && !password) return { address: plain, secret: null };
  url.password = '';
  // The name is what ssh signs in with. With http it is as often the key itself.
  if (!/^https?:$/.test(protocol)) return { address: url.href, secret: null };
  url.username = '';
  return { address: url.href, secret: `${protocol}//${username}:${password}@${host}` };
}

function nameIn(address: string): string {
  const last = address.replace(/[/\\]+$/, '').split(/[/\\:]/).at(-1)!.replace(/\.git$/i, '');
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** Most of the time goes into receiving; the rest is the working out of what came. */
function shareIn(text: string): number | null {
  const [, step, percent] = text.match(/^(Receiving objects|Resolving deltas):\s+(\d+)%/) ?? [];
  if (!step) return null;
  return step === 'Receiving objects' ? (Number(percent) / 100) * 0.9 : 0.9 + Number(percent) / 1000;
}
