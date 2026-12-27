import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

import type { Programs } from '../protocol/more-settings.ts';
import { Refusal } from './refusal.ts';
import { whyOf } from '../adapters/why.ts';

/** Which program of this computer opens a file. No shell has a part in it: a file may be named as it likes. */

type Words = (file: string, line: number) => string[];
interface Known {
  id: string;
  label: string;
  /** On a Mac: the app, and the program within it that takes files and lines. */
  app?: [name: string, program: string];
  /** Elsewhere, and on a Mac where the app is not found: its names in the PATH. */
  names: string[];
  words: Words;
}

const withLine: Words = (file, line) => [`${file}:${line}`];
const goTo: Words = (file, line) => ['-g', `${file}:${line}`];
const jet = (id: string, label: string, app = label): Known => ({ id, label, app: [app, `Contents/MacOS/${id}`], names: [id], words: (file, line) => ['--line', String(line), file] });
const known: Known[] = [
  { id: 'vscode', label: 'VS Code', app: ['Visual Studio Code', 'Contents/Resources/app/bin/code'], names: ['code'], words: goTo },
  { id: 'cursor', label: 'Cursor', app: ['Cursor', 'Contents/Resources/app/bin/cursor'], names: ['cursor'], words: goTo },
  { id: 'zed', label: 'Zed', app: ['Zed', 'Contents/MacOS/cli'], names: ['zed', 'zeditor'], words: withLine },
  { id: 'xcode', label: 'Xcode', app: ['Xcode', 'Contents/Developer/usr/bin/xed'], names: [], words: (file, line) => ['-l', String(line), file] },
  { id: 'sublime', label: 'Sublime Text', app: ['Sublime Text', 'Contents/SharedSupport/bin/subl'], names: ['subl'], words: withLine },
  jet('idea', 'IntelliJ IDEA'), jet('pycharm', 'PyCharm'), jet('webstorm', 'WebStorm'), jet('goland', 'GoLand'), jet('rustrover', 'RustRover'), jet('clion', 'CLion'),
  jet('phpstorm', 'PhpStorm'), jet('rubymine', 'RubyMine'), jet('rider', 'Rider'), jet('studio', 'Android Studio'),
];

export interface Computer {
  system: NodeJS.Platform;
  home: string;
  environment: NodeJS.ProcessEnv;
  /** For tests: starts a program and resolves once it runs. */
  start?(program: string, args: string[]): Promise<void>;
  /** For tests: where apps lie on a Mac. */
  apps?: string[];
}

export type OpenIn = ReturnType<typeof openInOn>;

export function openInOn({ system, home, environment, start = startDetached, apps = ['/Applications', path.join(home, 'Applications')] }: Computer) {
  const isMac = system === 'darwin';

  function placeOf({ app, names }: Known): string | null {
    const inApp = isMac && app ? apps.map((folder) => path.join(folder, `${app[0]}.app`, app[1])) : [];
    const inPath = (environment.PATH ?? '').split(path.delimiter).filter(path.isAbsolute).flatMap((folder) => names.map((name) => path.join(folder, name)));
    return [...inApp, ...inPath].find(isProgram) ?? null;
  }

  /** `open` starts a program or a script when it is one: a link in the words of an agent must not. Then its folder is shown. */
  function systemWords(file: string): [string, ...string[]] {
    const stats = statSync(file);
    const starts = (stats.isFile() && (stats.mode & 0o111) !== 0) || /\.(app|command|tool|terminal|workflow|action|scpt|applescript|pkg|mpkg|dmg|jar|webloc|inetloc|fileloc|desktop|sh|appimage|url)$/i.test(file);
    return starts ? showWords(file) : [isMac ? 'open' : 'xdg-open', file];
  }

  /** Its folder, with it chosen where the system can do that. */
  const showWords = (file: string): [string, ...string[]] => (isMac ? ['open', '-R', file] : ['xdg-open', path.dirname(file)]);

  function wordsFor(chosen: string, file: string, line: number): [string, ...string[]] {
    if (chosen === 'system') return systemWords(file);
    if (chosen.includes('{file}')) return ownWords(chosen, file, line);
    const one = known.find(({ id }) => id === chosen);
    const program = one && placeOf(one);
    if (!program) throw new Refusal(409, 'no-program', one ? `${one.label} is not on this computer any more. Choose another one in the settings.` : 'The program that was chosen is not on this computer any more. Choose another one in the settings.');
    return [program, ...(statSync(file).isDirectory() ? [file] : one.words(file, line))];
  }

  return {
    list: (): Programs => ({
      programs: [...known.filter(placeOf).map(({ id, label }) => ({ id, label })), ...(isMac || system === 'linux' ? [{ id: 'system', label: isMac ? 'macOS' : 'Linux' }] : [])],
    }),
    /** `file`: a real path that this person may open, of a file or a folder. */
    open: async (chosen: string, file: string, line = 1): Promise<void> => begin(wordsFor(chosen, file, line)),
    /** In the file manager of the system. */
    show: (file: string): Promise<void> => begin(showWords(file)),
  };

  async function begin([program, ...args]: [string, ...string[]]): Promise<void> {
    await start(program, args).catch((error: NodeJS.ErrnoException) => {
      throw new Refusal(409, 'no-program', error.code === 'ENOENT' ? `"${path.basename(program)}" is not on this computer.` : `"${path.basename(program)}" could not be started: ${whyOf(error)}`);
    });
  }
}

function isProgram(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** A command of the person's own: words as in a shell, with quotes, and nothing else of a shell. */
export function ownWords(command: string, file: string, line: number): [string, ...string[]] {
  const words = [...command.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)].map(([word]) => word.replace(/"([^"]*)"|'([^']*)'/g, (_, one?: string, other?: string) => one ?? other ?? ''));
  const [program, ...args] = words.map((word) => word.replace(/\{(file|line)\}/g, (_, what) => (what === 'file' ? file : String(line))));
  if (!program || words[0]!.includes('{')) throw new Refusal(400, 'cannot', 'The command begins with a program, and has {file} behind it.');
  return [program, ...args];
}

function startDetached(program: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: 'ignore', detached: true });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}
