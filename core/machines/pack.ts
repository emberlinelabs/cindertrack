import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Pack } from './there.ts';

const root = path.dirname(findPackageJSON(import.meta.url)!);
const nameOf = (version: string) => `cindertrack-${version}.tgz`;

/**
 * Our app as one file, to be sent; null where there is none. An app that was itself unpacked from such a file is packed again, into `folder`; one that
 * runs from its sources has what `npm pack` left beside them. `named`: such a file of another place.
 */
export function packOf(version: string, folder: string, named: string | null, from = root): Pack | null {
  if (named !== null) {
    const its = /^cindertrack-(\d+\.\d+\.\d+[\w.+-]*)\.tgz$/.exec(path.basename(named))?.[1];
    return its && existsSync(named) ? { version: its, file: async () => named } : null;
  }
  const beside = path.join(from, nameOf(version));
  if (existsSync(beside)) return { version, file: async () => beside };
  if (existsSync(path.join(from, 'core')) || !existsSync(path.join(from, 'cindertrack.mjs'))) return null;
  return {
    version,
    async file() {
      const file = path.join(folder, nameOf(version));
      await promisify(execFile)('tar', ['-czf', file, '--exclude', '*/node_modules', '-C', path.dirname(from), path.basename(from)]);
      return file;
    },
  };
}
