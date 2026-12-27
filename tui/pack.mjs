// The program for a terminal as npm packages, one for each system, of which npm fetches the one that fits (`os`, `cpu`).
//   node tui/pack.mjs <system>…   packs what `cargo build --release --target <triple>` has built, into tui/out
//   node tui/pack.mjs --name      writes all of them into package.json, before the package `cindertrack` itself is packed for a release
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { crates, isAgreed } from '../licences.mjs';

const root = path.join(import.meta.dirname, '..');
/** Static on Linux, so that one serves every Linux. */
export const systems = {
  'darwin-arm64': 'aarch64-apple-darwin', 'darwin-x64': 'x86_64-apple-darwin', 'linux-x64': 'x86_64-unknown-linux-musl', 'linux-arm64': 'aarch64-unknown-linux-musl', 'win32-x64': 'x86_64-pc-windows-msvc',
};
const { version, license } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function pack(system) {
  const triple = systems[system];
  if (!triple) throw new Error(`Which system? One of ${Object.keys(systems).join(' ')}`);
  const [os, cpu] = system.split('-');
  const name = `cindertrack-ct-${system}`;
  const program = os === 'win32' ? 'ct.exe' : 'ct';
  const inside = crates(triple);
  const strangers = inside.filter((one) => !isAgreed(one));
  if (strangers.length > 0) throw new Error(`Not agreed to: ${strangers.map((one) => `${one.name} (${one.licence})`).join(', ')}`);
  const folder = path.join(root, 'tui/out', name);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(path.join(root, 'tui/target', triple, 'release', program), path.join(folder, program));
  fs.chmodSync(path.join(folder, program), 0o755);
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(folder, 'LICENSE'));
  fs.writeFileSync(path.join(folder, 'THIRD-PARTY-NOTICES'), inside.map((one) => `${one.name} ${one.version} (${one.licence})\n\n${one.text}\n`).join(`\n${'-'.repeat(80)}\n\n`));
  fs.writeFileSync(path.join(folder, 'package.json'), `${JSON.stringify({ name, version, license, description: 'CinderTrack in a terminal. It comes with the package cindertrack.', os: [os], cpu: [cpu], files: [program, 'THIRD-PARTY-NOTICES'] }, null, 2)}\n`);
  execFileSync('npm', ['pack', '--pack-destination', path.join(root, 'tui/out')], { cwd: folder, stdio: 'inherit', shell: process.platform === 'win32' });
}

const words = process.argv.slice(2);
if (words.includes('--name')) {
  const file = path.join(root, 'package.json');
  const its = JSON.parse(fs.readFileSync(file, 'utf8'));
  its.optionalDependencies = { ...its.optionalDependencies, ...Object.fromEntries(Object.keys(systems).map((system) => [`cindertrack-ct-${system}`, version])) };
  fs.writeFileSync(file, `${JSON.stringify(its, null, 2)}\n`);
} else if (words.length > 0) words.forEach(pack);
