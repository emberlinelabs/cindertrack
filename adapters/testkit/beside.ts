import { chmodSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { spawn, type IPty } from 'node-pty';

import type { Beside } from '../contract.ts';

/** A terminal in the place of the one the core opens (`Beside`), and a person before it. It answers what a program asks its terminal, or that waits for it. */
export function terminalBeside(folder: string, size = { cols: 110, rows: 40 }) {
  const helper = path.join(createRequire(import.meta.url).resolve('node-pty/package.json'), `../prebuilds/darwin-${process.arch}/spawn-helper`);
  if (process.platform === 'darwin' && existsSync(helper) && !(statSync(helper).mode & 0o100)) chmodSync(helper, 0o755);
  let pty: IPty | null = null;
  let ended: Promise<void> = Promise.resolve();
  let printed = '';
  const kept: string[] = [];
  let isKeeping = false;
  const beside: Beside = {
    show({ program, words, environment }) {
      const next = spawn(program, words, { ...size, cwd: folder, env: { ...environment, TERM: 'xterm-256color', COLORTERM: 'truecolor' } });
      pty = next;
      next.onData((data) => {
        printed += data;
        if (data.includes('\x1b[6n')) next.write('\x1b[1;1R');
        if (data.includes('\x1b[c')) next.write('\x1b[?62;c');
      });
      ended = new Promise((resolve) => next.onExit(() => {
        if (pty === next) pty = null;
        resolve();
      }));
      return ended;
    },
    async press(keys) {
      pty?.write(keys);
      return pty !== null;
    },
    async hold(how) {
      isKeeping = how === 'back';
      if (how === 'go') for (const keys of kept.splice(0)) pty?.write(keys);
    },
    async end() {
      const its = pty;
      its?.kill('SIGHUP');
      // As `shells/pty.ts` does: Claude does not go while an editor stands before it.
      const force = setTimeout(() => its?.kill('SIGKILL'), 3_000);
      await ended;
      clearTimeout(force);
    },
  };
  return {
    beside,
    get pid() { return pty?.pid; },
    /** By hand. */
    type: (keys: string) => void (isKeeping ? kept.push(keys) : pty?.write(keys)),
    /** All it has printed, without colours and gaps: a program that draws leaves none where a person sees one. */
    text: () => stripVTControlCharacters(printed).replace(/\s+/g, ''),
    forget: () => void (printed = ''),
  };
}
