// The page of npm shows the README of the package, and knows neither where our files lie nor all that GitHub understands. So a package gets one
// of its own, made of ours: `npm pack` begins with `node npm-readme.mjs` and ends with `node npm-readme.mjs back`.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ours = 'https://github.com/emberlinelabs/cindertrack/blob/main/';

export const forNpm = (text) => text
  // A frame of GitHub's own; what stands in it stays.
  .replace(/^> \[![A-Z]+\]\n/gm, '')
  .replace(/<picture>\s*(?:<source[^>]*>\s*)*(<img[^>]*>)\s*<\/picture>/g, '$1')
  .replace(/\]\((?![a-z]+:|#)([^)\s]+)\)/g, `](${ours}$1)`);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [readme, kept] = ['README.md', '.README.kept.md'].map((name) => path.join(import.meta.dirname, name));
  // It is still there after a run that was cut off: then ours is that one.
  if (existsSync(kept)) renameSync(kept, readme);
  if (process.argv[2] !== 'back') {
    const text = readFileSync(readme, 'utf8');
    renameSync(readme, kept);
    writeFileSync(readme, forNpm(text));
  }
}
