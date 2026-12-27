import type * as Sdk from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';
import { findPackageJSON, registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { libraryAt, placeOfLibraries, type Library } from '../library.ts';
import wanted from './sdk.json' with { type: 'json' };

/**
 * Anthropic's SDK. It is under terms of its own, so it never lies in what we hand out: the computer of the person fetches it from npm. Only its
 * types are imported anywhere; what runs is got here.
 */
type Loaded = typeof Sdk;
let loading: Promise<Loaded> | null = null;
let loaded: Loaded | null = null;

/** In a checkout of ours it is there for the tests. Only beside our own package.json: what lies in folders above belongs to others. */
function ofCheckout(): string | null {
  try {
    const folder = path.join(path.dirname(findPackageJSON(import.meta.url)!), 'node_modules', wanted.name);
    return JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')).version === wanted.version ? folder : null;
  } catch {
    return null;
  }
}

/** `null` as a place: only the one of a checkout is looked for. */
export function sdkIn(place: string | null): Library {
  const own = ofCheckout();
  if (own) return { isThere: () => true, take: async () => own };
  if (place === null) throw new Error('Nobody has said where libraries are kept.');
  return libraryAt(place, wanted);
}

export const library = { by: 'Anthropic', bytes: wanted.bytes, isThere: () => sdkIn(placeOfLibraries()).isThere(), take: (environment: NodeJS.ProcessEnv) => sdkIn(placeOfLibraries()).take(environment) };

/** The SDK, fetched if it is not here. Once loaded it stays for this process. */
export function sdk(environment: NodeJS.ProcessEnv): Promise<Loaded> {
  loading ??= library.take(environment).then(load).then((its) => (loaded = its));
  loading.catch(() => { loading = null; });
  return loading;
}

/** For what is read without waiting; null in a process that has not needed it. */
export const sdkNow = (): Loaded | null => loaded;

const isBuilt = !import.meta.filename.endsWith('.ts');
const lentAt = (name: string) => pathToFileURL(path.join(import.meta.dirname, isBuilt ? `lent-${name}.js` : `lent/${name}.ts`)).href;
/** What it wants besides: from us, so that there is one zod in the process and nothing more to fetch. `build.mjs` builds each. */
const lent: Record<string, string> = {
  'zod/v4': 'zod',
  'zod/v4/core': 'zod-core',
  '@modelcontextprotocol/sdk/server/mcp.js': 'no-servers',
  '@modelcontextprotocol/sdk/server/zod-compat.js': 'no-servers',
  '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js': 'no-servers',
};

export function load(folder: string): Promise<Loaded> {
  const its = `${pathToFileURL(fs.realpathSync(folder)).href}/`;
  registerHooks({
    resolve(asked, context, next) {
      const name = context.parentURL?.startsWith(its) ? lent[asked] : undefined;
      return name ? { url: lentAt(name), shortCircuit: true } : next(asked, context);
    },
  });
  // This entry leaves zod to us; the main one brings its own.
  const entry = `${its}core.mjs`;
  return import(entry);
}
