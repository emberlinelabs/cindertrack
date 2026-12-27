import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { promisify } from 'node:util';

import { newId } from '../protocol/ids.ts';
import { whyOf } from './why.ts';

/** One version of a package, down to its last byte. */
export interface Wanted {
  name: string;
  version: string;
  /** As npm writes it into a lock file. */
  integrity: string;
  /** Of the file that is fetched. */
  bytes: number;
}

/** Code of a provider that we may not hand on. The person's own computer fetches it from npm, when it is first needed. */
export interface Library {
  /** Whether the agent can work with what is there, be it an older version. */
  isThere(): boolean;
  /** The folder with it. What is missing is fetched first; `environment` is the person's, for the registry and the proxy they have set. */
  take(environment: NodeJS.ProcessEnv): Promise<string>;
}

let place: string | null = null;
/** To be said once in each process, before an agent is asked anything: a folder in our data, where an update of the app leaves them. */
export function keepLibrariesIn(folder: string): void {
  place = folder;
}
export const placeOfLibraries = (): string | null => place;

const unusedFor = 30 * 24 * 60 * 60_000;
const limit = 90_000;
const run = promisify(execFile);
const isWindows = process.platform === 'win32';

/** `place`: the folder with all such packages, shared by the core and all runners. */
export function libraryAt(place: string, wanted: Wanted): Library {
  const { name, version } = wanted;
  const stem = `${name.replace(/^@/, '').replaceAll('/', '-')}-`;
  const its = path.join(place, stem + version);

  /** Those of other versions, the last used first. */
  function others(): { folder: string; usedAt: number }[] {
    const names = fs.existsSync(place) ? fs.readdirSync(place) : [];
    return names.map((one) => path.join(place, one)).filter((folder) => path.basename(folder).startsWith(stem) && folder !== its)
      .map((folder) => ({ folder, usedAt: fs.statSync(folder, { throwIfNoEntry: false })?.mtimeMs ?? 0 })).sort((a, b) => b.usedAt - a.usedAt);
  }

  async function bring(environment: NodeJS.ProcessEnv): Promise<void> {
    const fresh = path.join(place, `.${newId()}`);
    fs.mkdirSync(fresh, { recursive: true, mode: 0o700 });
    try {
      const bytes = (await byNpm(wanted, fresh, environment)) ?? (await byRequest(wanted, environment));
      if (`sha512-${createHash('sha512').update(bytes).digest('base64')}` !== wanted.integrity) throw new Error(`what came is not the ${name} ${version} we know`);
      fs.writeFileSync(path.join(fresh, 'it.tgz'), bytes);
      await run('tar', ['-xzf', 'it.tgz', '--strip-components=1'], { cwd: fresh });
      for (const file of fs.globSync('*.tgz', { cwd: fresh })) fs.rmSync(path.join(fresh, file));
      try {
        fs.renameSync(fresh, its);
      } catch (error) {
        // Somebody else was faster, with the same file.
        if (!fs.existsSync(its)) throw error;
      }
    } finally {
      fs.rmSync(fresh, { recursive: true, force: true });
    }
  }

  return {
    isThere: () => fs.existsSync(its) || others().length > 0,
    async take(environment) {
      if (!fs.existsSync(its)) {
        try {
          await bring(environment);
        } catch (error) {
          const [older] = others();
          if (older) return older.folder;
          throw Object.assign(new Error(`${name} ${version} could not be fetched: ${whyOf(error)}`), { code: 'library' });
        }
      }
      const now = new Date();
      fs.utimesSync(its, now, now);
      // A chat may run for days on the one it began with, and reads parts of it late.
      for (const { folder, usedAt } of others()) if (Date.now() - usedAt > unusedFor) fs.rmSync(folder, { recursive: true, force: true });
      return its;
    },
  };
}

/** By npm itself, which knows every registry, proxy and key the person has set. It takes only the package, not what that wants besides. Null: there is no npm. */
async function byNpm({ name, version }: Wanted, folder: string, environment: NodeJS.ProcessEnv): Promise<Buffer | null> {
  const words = ['pack', `${name}@${version}`, '--ignore-scripts', '--prefer-offline', '--fetch-retries=0', '--loglevel=error', '--pack-destination=.'];
  try {
    // On Windows npm is a script, which only a shell can start; none of these words comes from outside.
    await run('npm', words, { cwd: folder, env: environment, timeout: limit, shell: isWindows });
  } catch (error) {
    const { code, stderr = '', message } = error as Error & { code?: string | number; stderr?: string };
    if (code === 'ENOENT' || (isWindows && code === 1 && !stderr.includes('npm '))) return null;
    const said = stderr.split('\n').map((line) => line.replace(/^npm (error|ERR!) ?/, '').trim()).filter((line) => line && !/complete log|^A complete|_logs/.test(line));
    const why = said.find((line) => line.includes('reason: '))?.replace(/^\w*Error: /, '');
    throw new Error((why ?? said.slice(0, 4).join('; ')).slice(0, 400) || message);
  }
  const [file] = fs.globSync('*.tgz', { cwd: folder });
  if (!file) throw new Error('npm brought no file');
  return fs.readFileSync(path.join(folder, file));
}

/** Without npm there are no settings of npm but those of the environment. */
function byRequest({ name, version, bytes }: Wanted, environment: NodeJS.ProcessEnv): Promise<Buffer> {
  const registry = (environment.npm_config_registry || 'https://registry.npmjs.org').replace(/\/+$/, '');
  const address = `${registry}/${name}/-/${name.split('/').at(-1)}-${version}.tgz`;
  const from = address.startsWith('http:') ? http : https;
  return new Promise((resolve, reject) => {
    const asked = from.get(address, { agent: new from.Agent({ proxyEnv: environment }), signal: AbortSignal.timeout(limit) }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        return reject(new Error(`${address} answered with ${response.statusCode}`));
      }
      const parts: Buffer[] = [];
      let size = 0;
      response.on('data', (part: Buffer) => {
        size += part.length;
        // More than was promised is something else.
        if (size > bytes) response.destroy(new Error(`${address} is larger than it should be`));
        parts.push(part);
      });
      response.on('error', reject);
      response.on('end', () => resolve(Buffer.concat(parts)));
    });
    asked.on('error', reject);
  });
}
