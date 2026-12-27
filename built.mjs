// Finds the programs of the core as `npm run build` made them. It comes before any of them, so it is plain JavaScript itself.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Here, for an older one stops at the first import of the core and does not say why.
if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error(`CinderTrack needs Node 24 or newer, this is ${process.version}.`);
  process.exit(1);
}
const root = import.meta.dirname;
export const builds = path.join(root, 'dist');

/** A build is named by what it was made of: for these sources there is one or there is none, and none is ever written over. */
export function folderOfBuild() {
  // In a package there are no sources, and one build.
  if (!fs.existsSync(path.join(root, 'core'))) return path.join(builds, fs.readdirSync(builds)[0]);
  const files = ['protocol', 'adapters', 'runner', 'shells', 'core'].flatMap((part) =>
    fs.readdirSync(path.join(root, part), { recursive: true }).map((file) => path.join(part, file)).filter((file) => /\.(ts|json)$/.test(file) && !file.split(path.sep).includes('tests')));
  const hash = createHash('sha256');
  for (const file of [...files.sort(), 'newest.mjs', 'build.mjs', 'licences.mjs', 'only-ours.mjs', 'package-lock.json']) hash.update(`${file}\0`).update(fs.readFileSync(path.join(root, file))).update('\0');
  return path.join(builds, hash.digest('hex').slice(0, 16));
}

/** `core/main` as it was built from just these sources, else its TypeScript. */
export function programAt(name) {
  const file = path.join(folderOfBuild(), `${name.replace('/', '-')}.js`);
  return fs.existsSync(file) ? file : path.join(root, `${name}.ts`);
}
