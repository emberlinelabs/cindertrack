// A home of its own for real shells, and a window that behaves as the web app has to.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import type { ShellAsk, ShellPlace, ShellTell } from '../../../protocol/shells.ts';
import { foldersIn, noteIn, type Note } from '../../../shells/socket.ts';
import { until } from '../../tests/house.ts';
import type { Given } from './keeper-of-before.ts';

/** Shells started from here on read their start files from this folder and write their history there, and see what a core may be started with. */
export function newHome(): string {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-sh-')));
  // Some systems have `bash` say with each prompt and command what it is at.
  for (const file of ['.zshrc', '.bash_profile', '.profile']) writeFileSync(path.join(home, file), "unset PROMPT_COMMAND PS0\nPS1='> '\n");
  writeFileSync(path.join(home, '.inputrc'), 'set enable-bracketed-paste off\n');
  mkdirSync(path.join(home, 'work'));
  Object.assign(process.env, { HOME: home, CLAUDECODE: '1', TERM_PROGRAM: 'Apple_Terminal', TERM_SESSION_ID: 'x', npm_config_x: '1' });
  return home;
}

export function noteOf(home: string): Note {
  return JSON.parse(readFileSync(noteIn(path.join(home, 'shells')), 'utf8'));
}

/** Starts a process as an earlier version did, with these shells in it. `number`: of another version, 0 for one that says none. */
export async function keeperOfBefore(home: string, number: number, given: Given[]): Promise<number> {
  const folder = path.join(home, 'shells');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const its = spawn(process.execPath, [path.join(import.meta.dirname, 'keeper-of-before.ts'), folder, String(number), JSON.stringify(given)], { detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
  await once(its.stdout, 'data');
  its.stdout.destroy();
  its.unref();
  return its.pid!;
}

/** Ends the processes that keep the shells of this data folder, and with them all of them. */
export function endShells(home: string): void {
  for (const folder of foldersIn(home)) {
    try {
      process.kill(JSON.parse(readFileSync(noteIn(folder), 'utf8')).pid, 'SIGTERM');
    } catch {
      // It is gone already, or never was.
    }
  }
}

export class Window {
  socket: WebSocket;
  said: ShellTell[] = [];
  bytes: Buffer[] = [];
  length = 0;
  place: ShellPlace | null = null;
  closed: number | null = null;
  /** Draws nothing while false. */
  draws = true;

  constructor(address: string, token: string, id: string, after: ShellPlace | null = null, size = { cols: 80, rows: 24 }, led = false) {
    this.socket = new WebSocket(`${address.replace('http', 'ws')}/shells/${id}`);
    this.socket.on('open', () => this.say({ type: 'join', token, after, led }));
    this.socket.on('message', (data, isBinary) => {
      if (isBinary) {
        this.bytes.push(data as Buffer);
        this.length += (data as Buffer).length;
        this.place!.at += (data as Buffer).length;
        if (this.draws) this.say({ type: 'read', at: this.place!.at });
        return;
      }
      const tell = JSON.parse(data.toString()) as ShellTell;
      this.said.push(tell);
      if (tell.type === 'joined') {
        this.place = { run: tell.run, at: tell.at };
        this.say({ type: 'size', ...size });
      }
    });
    this.socket.on('error', () => {});
    this.socket.on('close', (code) => (this.closed = code));
  }

  say(ask: ShellAsk): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(ask));
  }
  type(keys: string): void {
    this.socket.send(Buffer.from(keys));
  }
  get text(): string {
    return Buffer.concat(this.bytes).toString();
  }
  last<Type extends ShellTell['type']>(type: Type): Extract<ShellTell, { type: Type }> | undefined {
    return this.said.findLast((tell): tell is Extract<ShellTell, { type: Type }> => tell.type === type);
  }
  async shows(form: string | RegExp): Promise<void> {
    // Read anew only when something came: a text of megabytes at every turn leaves no time for what is to come.
    let read = -1;
    try {
      await until(() => read !== this.length && ((read = this.length), typeof form === 'string' ? this.text.includes(form) : form.test(this.text)));
    } catch {
      assert.fail(`${form} was never shown, but: ${JSON.stringify(this.text.slice(-2000))}`);
    }
  }
  async joined(): Promise<Extract<ShellTell, { type: 'joined' }>> {
    await until(() => this.last('state') !== undefined, 'the window joins');
    return this.last('joined')!;
  }
  async leave(): Promise<void> {
    this.socket.close();
    await until(() => this.closed !== null, 'the window is closed');
  }
}
