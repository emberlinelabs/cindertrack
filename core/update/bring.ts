import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';

import { run, RunError } from '../git/run.ts';
import { Refusal } from '../refusal.ts';
import { freeAt } from '../room.ts';
import { placeOf, type Version } from './notes.ts';

type Brought = Pick<Version, 'version' | 'root'>;

const name = 'cindertrack';
const most = 10 * 60_000;
/** Two versions with what they need, and something is to be left. */
const needed = 500e6;

/** A version as npm writes it. It becomes the name of a folder and a word of a command. */
export const isVersion = (text: string): boolean => /^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(text);

/** Has the person's own npm fetch this version, from where it fetches everything else, into a folder of its own in the data folder. Whole or not at all. */
export async function bringVersion(data: string, version: string, environment: NodeJS.ProcessEnv): Promise<Brought> {
  if (!isVersion(version)) throw notWhole();
  mkdirSync(placeOf(data), { recursive: true, mode: 0o700 });
  // As the program that runs from there will name itself, also where the data folder lies behind a link.
  const folder = path.join(realpathSync(placeOf(data)), version);
  const brought = { version, root: path.join(folder, 'node_modules', name) };
  if (isWhole(brought)) return brought;
  const free = freeAt(placeOf(data));
  if (free !== null && free < needed) throw new Refusal(507, 'disk-full', 'The disk has too little room for a new version. Make 500 MB free and try again.');
  const fresh = `${folder}.new`;
  rmSync(fresh, { recursive: true, force: true });
  mkdirSync(fresh, { mode: 0o700 });
  try {
    await run('npm', ['install', '--prefix', fresh, '--no-audit', '--no-fund', '--loglevel=error', `${name}@${version}`], fresh, { env: environment as Record<string, string>, time: most });
    if (!isWhole({ version, root: path.join(fresh, 'node_modules', name) })) throw notWhole();
    rmSync(folder, { recursive: true, force: true });
    renameSync(fresh, folder);
    return brought;
  } catch (error) {
    if (!(error instanceof RunError)) throw error;
    if (error.why === 'no-program') throw new Refusal(409, 'no-npm', 'npm fetches the new version, and it is not there. Install Node with npm and try again.');
    throw new Refusal(502, 'not-brought', `npm could not fetch the new version: ${error.said.trim().slice(-600) || error.message}`);
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
}

const notWhole = () => new Refusal(502, 'not-brought', 'npm did not bring the new version whole. Try again.');

function isWhole({ version, root }: Brought): boolean {
  try {
    const its = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { name: string; version: string };
    return its.name === name && its.version === version && existsSync(path.join(root, 'cindertrack.mjs'));
  } catch {
    return false;
  }
}
