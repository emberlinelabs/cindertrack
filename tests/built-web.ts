// One built web app shared across the test files that open it, without packing `.br`/`.gz`.
import { constants, cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'vite';

const configFile = path.join(import.meta.dirname, '../vite.config.ts');

/** Builds the web app into `folder` without pre-compressed `.br`/`.gz` copies. */
export async function buildWeb(folder: string): Promise<void> {
  // The build says for itself that this is a release, and the web tests that run after it would get the React of one.
  const before = Object.entries({ CINDERTRACK_NO_PACK: process.env.CINDERTRACK_NO_PACK, NODE_ENV: process.env.NODE_ENV });
  process.env.CINDERTRACK_NO_PACK = '1';
  try {
    await build({ configFile, logLevel: 'error', build: { outDir: folder, emptyOutDir: true } });
  } finally {
    for (const [name, was] of before) {
      if (was === undefined) delete process.env[name];
      else process.env[name] = was;
    }
  }
}

/** The built web app for a test file; `ownCopy` gives a writable copy of the shared build. */
export async function builtWeb({ ownCopy = false } = {}): Promise<{ folder: string; close(): void }> {
  const shared = process.env.CINDERTRACK_TEST_WEB;
  if (shared && !ownCopy) return { folder: shared, close() {} };
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-web-')));
  if (shared) cpSync(shared, folder, { recursive: true, mode: constants.COPYFILE_FICLONE });
  else await buildWeb(folder);
  return { folder, close: () => rmSync(folder, { recursive: true, force: true }) };
}
