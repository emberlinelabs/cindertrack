import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import path from 'node:path';
import { Refusal } from './refusal.ts';

const isBuilt = !import.meta.filename.endsWith('.ts');

/** Where `package.json`, the web app and our skills lie, also when this code runs from a build. */
export const root = path.dirname(findPackageJSON(import.meta.url)!);

/** How a person here calls the command: a package brings no sources. */
export const ours = existsSync(path.join(root, 'core')) ? 'node cindertrack.mjs' : 'npx cindertrack';

/** A built core starts what was built with it, also when the sources or a newer build have come since. A package holds only one build: see `isReplaced`. */
export function programAt(name: 'core/main' | 'core/reader' | 'runner/main' | 'shells/main'): string {
  return isBuilt ? path.join(import.meta.dirname, `${name.replace('/', '-')}.js`) : path.join(root, `${name}.ts`);
}

/** An update has taken the files of this core away. What it has loaded works on, but nothing new can be started from them, and what came in their place may not fit it. */
export const isReplaced = (): boolean => !existsSync(programAt('runner/main'));

/** The Node that runs us. An update of Node may take it away under a running core: then the one a terminal would find, for ours are plain programs that run on any new enough one. */
export function nodeNow(): string {
  if (existsSync(process.execPath)) return process.execPath;
  const oldest = 24;
  const others = (process.env.PATH ?? '').split(path.delimiter).filter(path.isAbsolute).map((folder) => path.join(folder, path.basename(process.execPath)));
  const other = others.find((file) => existsSync(file) && Number.parseInt(spawnSync(file, ['-p', 'process.versions.node'], { encoding: 'utf8', timeout: 10_000 }).stdout ?? '') >= oldest);
  if (!other) throw new Refusal(503, 'no-node', `The Node that runs CinderTrack was taken away, and there is no other one from version ${oldest} on. Install Node and try again.`);
  return other;
}

/** The command that starts a core by its program, as `start.mjs` does and for its reasons. */
export const coreBy = (program = programAt('core/main')): string[] => [nodeNow(), ...process.execArgv.filter((flag) => flag !== '--optimize-for-size'), '--optimize-for-size', program];

export const updated = () => new Refusal(503, 'updated', 'CinderTrack was updated and has to start again before anything new can begin.');

/** What starts one of our programs now, as `spawn` takes it. */
export function startOf(name: Parameters<typeof programAt>[0]): { node: string; file: string } {
  if (isReplaced()) throw updated();
  return { node: nodeNow(), file: programAt(name) };
}

/** Where the texts for persons lie: `<language>.json`. A build has its own, for a newer one may say other things. */
export const wordsOf = (part: 'core' | 'protocol'): string => (isBuilt ? path.join(import.meta.dirname, 'words', part) : path.join(root, part, 'words'));
