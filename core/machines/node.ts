import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, renameSync, rmSync } from 'node:fs';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { pipeline } from 'node:stream/promises';
import { whyOf } from '../../adapters/why.ts';
import { isOlder } from '../../newest.mjs';
import pinned from './node.json' with { type: 'json' };
import { Trouble } from './ssh.ts';

/** The official builds of one version of Node. The desktop app brings the same one along. */
export interface Nodes {
  version: string;
  sums: Record<string, string>;
  bytes: Record<string, number>;
}
export const nodes: Nodes = pinned;

/** What decides which build runs on a computer, in its own words: `uname`, `getconf`, `ldd` and `sw_vers`. */
export interface System {
  os: string;
  processor: string;
  /** Of its programs. A processor can do more than the system on it. */
  bits: number;
  libc: string;
  /** Whether it has the library of C++, which Node needs and Alpine brings only with other packages. */
  hasCpp: boolean;
  /** Of macOS, else empty. */
  release: string;
}
export interface Build {
  version: string;
  file: string;
  sum: string;
  bytes: number;
}
/** `musl`: a Linux such as Alpine, whose own packages bring a Node; there is no build for its processor, or it lacks what that needs. `old`: the system is older than what their builds need. */
export type NoBuild = 'musl' | 'old' | 'unknown';

const oldest = { node: 24, glibc: '2.28', macOS: '13.5' };
const processors: Record<string, string> = { x86_64: 'x64', aarch64: 'arm64', arm64: 'arm64' };

export const runsUs = (version: string | null): boolean => Number.parseInt(version ?? '', 10) >= oldest.node;

/** As its makers list what they build for: https://github.com/nodejs/node/blob/v24.x/BUILDING.md#platform-list */
export function buildFor({ os, processor, bits, libc, hasCpp, release }: System, { version, sums, bytes }: Nodes): Build | NoBuild {
  // By `getconf`, or as the first line of `ldd` has it.
  const [, glibc] = /^(?:glibc|ldd \(.+\)) (\d+\.\d+)/.exec(libc) ?? [];
  const isMusl = libc.startsWith('musl');
  const kind = os === 'Darwin' ? 'darwin' : os === 'Linux' && (glibc || isMusl) ? 'linux' : null;
  const processorName = bits === 64 ? processors[processor] : undefined;
  if (!kind || !processorName) return 'unknown';
  if (isMusl && !hasCpp) return 'musl';
  if (kind === 'darwin' ? isOlder(release, oldest.macOS) : glibc && isOlder(glibc, oldest.glibc)) return 'old';
  const file = `node-${version}-${kind}-${processorName}${isMusl ? '-musl' : ''}.tar.gz`;
  return sums[file] && bytes[file] ? { version, file, sum: sums[file], bytes: bytes[file] } : isMusl ? 'musl' : 'unknown';
}

const quietFor = 60_000;

/** Fetches a build into this file of ours, unless it lies there already. `environment` is the person's, for their proxy or a mirror. */
export async function bringNode({ version, file, sum, bytes }: Build, its: string, environment: NodeJS.ProcessEnv, told: (done: number) => void): Promise<void> {
  if (existsSync(its) && (await sumOf(its)) === sum) return;
  const address = `${(environment.NODEJS_ORG_MIRROR || 'https://nodejs.org/dist').replace(/\/+$/, '')}/${version}/${file}`;
  const fresh = `${its}.new`;
  const hash = createHash('sha256');
  let done = 0;
  try {
    await pipeline(await get(address, environment), async function* (pieces: AsyncIterable<Buffer>) {
      for await (const piece of pieces) {
        done += piece.length;
        if (done > bytes) throw new Error(`${address} is larger than it should be`);
        hash.update(piece);
        told(done);
        yield piece;
      }
    }, createWriteStream(fresh, { mode: 0o600 }));
    if (hash.digest('hex') !== sum) throw new Error(`what came is not the Node ${version} we know`);
    renameSync(fresh, its);
  } catch (error) {
    rmSync(fresh, { force: true });
    throw new Trouble('failed', `Node ${version} could not be fetched: ${whyOf(error)}`);
  }
}

async function sumOf(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

function get(address: string, environment: NodeJS.ProcessEnv): Promise<IncomingMessage> {
  const from = address.startsWith('http:') ? http : https;
  return new Promise((resolve, reject) => {
    const asked = from.get(address, { agent: new from.Agent({ proxyEnv: environment }), timeout: quietFor }, (response) => {
      if (response.statusCode === 200) return resolve(response);
      response.resume();
      reject(new Error(`${address} answered with ${response.statusCode}`));
    });
    asked.on('timeout', () => asked.destroy(Object.assign(new Error(), { code: 'ETIMEDOUT' })));
    asked.on('error', reject);
  });
}
