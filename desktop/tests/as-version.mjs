// Makes this checkout another version, as a release does, for a build to be tried with (`try-update.ts`): `node desktop/tests/as-version.mjs 99.0.0`.
// The lock files too: the name of the folder of a build comes from them, and a core finds out by it that its files were replaced.
import fs from 'node:fs';
import path from 'node:path';

const [version] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('Which version?');
for (const folder of ['../..', '..']) {
  for (const name of ['package.json', 'package-lock.json']) {
    const file = path.join(import.meta.dirname, folder, name);
    // Its own, and in a lock file once more as the first of the packages.
    const text = fs.readFileSync(file, 'utf8').replace(/^ {2}"version": "[^"]+"/m, `  "version": "${version}"`);
    fs.writeFileSync(file, name === 'package.json' ? text : text.replace(/^ {6}"version": "[^"]+"/m, `      "version": "${version}"`));
  }
}
