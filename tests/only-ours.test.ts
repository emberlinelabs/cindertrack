import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { build } from 'vite';
import { onlyOurs } from '../only-ours.mjs';

/** Names in quotes only where a program stands in its file: `borders` reads this file too. */
const [talk, colours] = ['talk', 'colours'].map((name) => JSON.stringify(name));

/** A folder with a package of ours, and above it a `node_modules` that belongs to something else. */
function place(t: TestContext, asks: string) {
  const above = fs.mkdtempSync(path.join(tmpdir(), 'cindertrack-above-'));
  t.after(() => fs.rmSync(above, { recursive: true, force: true }));
  const files = {
    'node_modules/colours/package.json': `{ "name": ${colours}, "version": "1.0.0" }`,
    'node_modules/colours/index.js': "module.exports = 'from the folder above';",
    'ours/node_modules/talk/package.json': `{ "name": ${talk}, "peerDependencies": { ${colours}: "*" }, "peerDependenciesMeta": { ${colours}: { "optional": true } } }`,
    'ours/node_modules/talk/index.js': `let how = 'plain'; try { how = require(${colours}); } catch (error) { how += ' ' + error.code; } exports.how = how;`,
    'ours/main.js': asks,
  };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.join(above, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(above, file), text);
  }
  const root = path.join(above, 'ours');
  const run = () => build({
    configFile: false, root, logLevel: 'silent', ssr: { noExternal: true }, plugins: [onlyOurs(root)],
    build: { ssr: true, outDir: 'out', rolldownOptions: { input: path.join(root, 'main.js'), output: { entryFileNames: 'main.mjs' } } },
  });
  return { root, run };
}

test('what a package only likes to have is not taken from a folder above, and counts as not there', async (t) => {
  const { root, run } = place(t, `import { how } from ${talk}; console.log(how);`);
  await run();
  const out = path.join(root, 'out/main.mjs');
  assert.doesNotMatch(fs.readFileSync(out, 'utf8'), /from the folder above/);
  assert.equal(execFileSync(process.execPath, [out], { encoding: 'utf8' }).trim(), 'plain MODULE_NOT_FOUND');
});

test('what is needed and lies only in a folder above ends the build, by name', async (t) => {
  await assert.rejects(place(t, `import how from ${colours}; console.log(how);`).run(), /"colours", which .*main\.js wants, was found only outside.*node_modules\/colours\/index\.js/s);
});
