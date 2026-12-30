// `npm run build` makes the installers for this system, `npm run build -- mac|win|linux [arm64|x64]` those of another one, as far as this one
// can. They hold the core as `npm pack` gives it, with a Node of its own. `node build.mjs window` only builds what Electron runs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { build as bundle } from 'vite';
import { filesIn, refuseStrangers } from '../licences.mjs';
import { onlyOurs } from '../only-ours.mjs';
import { languageTags } from '../protocol/languages.ts';

const here = import.meta.dirname;
const next = path.join(here, '..');
const stage = path.join(here, 'out/stage');

/** The one that is also sent to other computers. The sums are those of https://nodejs.org/dist/<version>/SHASUMS256.txt; all of it is changed together. */
const node = JSON.parse(fs.readFileSync(path.join(next, 'core/machines/node.json'), 'utf8'));
/** Each system: what Node and npm call it, and what is made for it. */
const systems = {
  // The zip is what the app brings itself (`ways.ts`): a Mac takes no newer version out of a dmg.
  mac: { node: 'darwin', os: 'darwin', archs: ['arm64', 'x64'], targets: ['dmg', 'zip'] },
  win: { node: 'win', os: 'win32', archs: ['x64'], targets: ['nsis'] },
  linux: { node: 'linux', os: 'linux', archs: ['x64'], targets: ['AppImage', 'deb'] },
};
const thisSystem = { darwin: 'mac', win32: 'win' }[process.platform] ?? 'linux';

const [system = thisSystem, onlyArch, ...rest] = process.argv.slice(2);
if ((system !== 'window' && !systems[system]) || rest.length > 0 || (onlyArch && !['arm64', 'x64'].includes(onlyArch))) {
  console.error('npm run build -- [mac|win|linux] [arm64|x64]');
  process.exit(1);
}
await buildWindow();
if (system !== 'window') {
  fs.rmSync(stage, { recursive: true, force: true });
  const packed = packCore();
  for (const arch of onlyArch ? [onlyArch] : systems[system].archs) await installers(system, arch, packed);
  fs.rmSync(stage, { recursive: true, force: true });
}

/** The window's own code in two files. The preload is CommonJS: closed off as it is, it can be nothing else. */
async function buildWindow() {
  const one = (entry, format, name, isFirst) => bundle({
    configFile: false, root: here, publicDir: false, logLevel: 'warn',
    ssr: { noExternal: true, external: ['electron'] },
    // Only an app that is built to be tried takes its newer version from elsewhere than from GitHub (`tests/try-update.ts`).
    define: process.env.CINDERTRACK_TRY ? {} : { 'process.env.CINDERTRACK_TEST_RELEASES': 'undefined' },
    plugins: [onlyOurs(next)],
    build: {
      ssr: true, target: 'node24', outDir: 'dist', emptyOutDir: isFirst, minify: false,
      rolldownOptions: { input: path.join(here, entry), output: { format, entryFileNames: name, codeSplitting: false } },
    },
  });
  await one('main.ts', 'es', 'main.js', true);
  await one('preload.ts', 'cjs', 'preload.cjs', false);
}

function packCore() {
  fs.mkdirSync(stage, { recursive: true });
  const said = run('npm', ['pack', '--json', '--pack-destination', stage], next);
  const [{ filename }] = Object.values(JSON.parse(said.slice(said.search(/^[[{]/m))));
  return path.join(stage, filename);
}

async function installers(system, arch, packed) {
  const { os, targets } = systems[system];
  const core = path.join(stage, 'core');
  fs.rmSync(core, { recursive: true, force: true });
  fs.mkdirSync(core);
  fs.writeFileSync(path.join(core, 'package.json'), '{ "private": true }\n');
  // Nothing has to be compiled: `node-pty` brings its program for every system along, also for one this is not built on.
  run('npm', ['install', packed, `--os=${os}`, `--cpu=${arch}`, '--no-audit', '--no-fund', '--no-package-lock', '--ignore-scripts'], core);
  const prebuilds = path.join(core, 'node_modules/node-pty/prebuilds');
  for (const name of fs.existsSync(prebuilds) ? fs.readdirSync(prebuilds) : []) if (name !== `${os}-${arch}`) fs.rmSync(path.join(prebuilds, name), { recursive: true });
  // The core would do it itself (`shells/pty.ts`), but not in an app that belongs to somebody else.
  for (const helper of fs.globSync(`${prebuilds}/darwin-*/spawn-helper`)) fs.chmodSync(helper, 0o755);
  // The window's own code, and all that npm has put beside the core.
  refuseStrangers([...filesIn(path.join(here, 'dist')), ...filesIn(path.join(core, 'node_modules'))]);
  await fetchNode(system, arch, path.join(stage, 'node'));

  const { build, Platform, Arch } = await import('electron-builder');
  const platform = { mac: Platform.MAC, win: Platform.WINDOWS, linux: Platform.LINUX }[system];
  await build({ projectDir: here, targets: platform.createTarget(targets, Arch[arch]), publish: 'never', config: configFor(system) });
}

async function fetchNode(system, arch, folder) {
  const name = `node-${node.version}-${systems[system].node}-${arch}`;
  const file = `${name}.${system === 'win' ? 'zip' : 'tar.gz'}`;
  const response = await fetch(`https://nodejs.org/dist/${node.version}/${file}`);
  if (!response.ok) throw new Error(`${file}: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const sum = createHash('sha256').update(bytes).digest('hex');
  if (sum !== node.sums[file]) throw new Error(`${file} is not the file it should be: ${sum}`);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(stage, file), bytes);
  // The `tar` of macOS and Windows reads a zip as well; on Linux it never gets one. The one of Git for Windows reads none, and may come first.
  execFileSync(process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32/tar.exe') : 'tar', ['-xf', path.join(stage, file), '-C', folder, '--strip-components=1', `${name}/${system === 'win' ? 'node.exe' : 'bin/node'}`, `${name}/LICENSE`]);
}

function configFor(system) {
  return {
    appId: 'app.cindertrack.desktop',
    productName: 'CinderTrack',
    directories: { output: 'out', buildResources: 'icons' },
    artifactName: 'CinderTrack-${version}-${os}-${arch}.${ext}',
    files: ['dist/**', 'icons/barTemplate*.png', 'icons/tray*.png', 'package.json', '!node_modules'],
    // Named down to its `node_modules`, which is left out of a folder above it.
    extraResources: [{ from: 'out/stage/core/node_modules', to: 'core/node_modules' }, { from: 'out/stage/node', to: 'node' }, { from: '../THIRD-PARTY-NOTICES', to: 'THIRD-PARTY-NOTICES' }],
    protocols: [{ name: 'CinderTrack', schemes: ['cindertrack'] }],
    npmRebuild: false,
    // Only for what the system itself says; the menus and the page have their own words. A Mac writes a region with "_".
    electronLanguages: ['en-US', ...languageTags.flatMap((tag) => [tag, tag.replace('-', '_')])],
    // Nobody makes a plain Node of the app, or puts other code in the place of ours.
    electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false, onlyLoadAppFromAsar: true, grantFileProtocolExtraPrivileges: false, enableEmbeddedAsarIntegrityValidation: system !== 'linux' },
    mac: {
      category: 'public.app-category.developer-tools', icon: 'icons/mac.png', darkModeSupport: true, minimumSystemVersion: '13.0',
      // Each file that is signed asks Apple for the time. What is no program is sealed with the app all the same.
      signIgnore: ['\\.(br|gz|gif|icns|jpg|pak|png|wasm|webp|woff2)$'],
      // "-": signed by nobody, but whole. With a certificate it is signed for real.
      ...(process.env.CSC_NAME || process.env.CSC_LINK ? { hardenedRuntime: true } : { identity: '-', hardenedRuntime: false }),
    },
    win: { icon: 'icons/win.png' },
    nsis: { oneClick: true, perMachine: false },
    linux: { icon: 'icons/linux.png', category: 'Development', maintainer: 'CinderTrack contributors', synopsis: 'Run and steer coding agents' },
  };
}

function run(program, words, cwd) {
  // On Windows npm is a script, which only a shell can start; none of these words has a space or comes from outside.
  return execFileSync(program, words, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1e8, shell: process.platform === 'win32' });
}
