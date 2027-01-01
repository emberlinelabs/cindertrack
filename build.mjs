// `npm run build`: the core, the runner, the shells and the command `cindertrack` as plain JavaScript. They then start faster and take half
// the memory: Node has no types to take out, and of each package only what is used is there.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { builds, folderOfBuild } from './built.mjs';
import { whatWentIn } from './licences.mjs';
import { onlyOurs } from './only-ours.mjs';

const { dependencies, optionalDependencies } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'package.json'), 'utf8'));
const folder = folderOfBuild();
if (!fs.existsSync(folder)) {
  const fresh = `${folder}.new`;
  await build({
    configFile: false,
    root: import.meta.dirname,
    publicDir: false,
    logLevel: 'warn',
    // What package.json calls a dependency is installed beside it; everything else goes into it.
    ssr: { noExternal: true, external: Object.keys({ ...dependencies, ...optionalDependencies }) },
    plugins: [onlyOurs(import.meta.dirname), whatWentIn().ofAll],
    // What a file does only when it is started by itself would be done in here at every start.
    define: { 'import.meta.main': 'false' },
    build: {
      ssr: true,
      target: 'node24',
      outDir: fresh,
      emptyOutDir: true,
      // Names stay, for what stands in a log.
      minify: false,
      rolldownOptions: {
        input: Object.fromEntries([
          // What Anthropic's SDK gets from us (`adapters/claude/sdk.ts`), each whole.
          ...['zod', 'zod-core', 'no-servers'].map((name) => [`lent-${name}`, `adapters/claude/lent/${name}.ts`]),
          ...['core/main', 'core/reader', 'core/command', 'core/cli', 'runner/main', 'shells/main'].map((name) => [name.replace('/', '-'), `${name}.ts`]),
        ]),
        output: { entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js' },
      },
    },
  });
  // Pi loads it by its path.
  for (const extension of ['gate.ts', 'hands.ts']) fs.copyFileSync(path.join(import.meta.dirname, 'adapters/pi', extension), path.join(fresh, extension));
  // Claude Code loads it by its path.
  fs.copyFileSync(path.join(import.meta.dirname, 'adapters/claude/early-note.ts'), path.join(fresh, 'early-note.ts'));
  // The cards of agents are read when somebody asks for them.
  fs.cpSync(path.join(import.meta.dirname, 'adapters/lines/cards'), path.join(fresh, 'lines/cards'), { recursive: true });
  for (const part of ['core', 'protocol']) fs.cpSync(path.join(import.meta.dirname, part, 'words'), path.join(fresh, 'words', part), { recursive: true, filter: (file) => !file.endsWith('.ts') && path.basename(file) !== 'tests' });
  fs.renameSync(fresh, folder);
}

// Old ones go once nobody runs them. shortcut: on Windows they stay, for there is no `ps`.
const { stdout } = spawnSync('ps', ['-axww', '-o', 'command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
for (const name of stdout ? fs.readdirSync(builds) : []) {
  const old = path.join(builds, name);
  if (old === folder) continue;
  if (!stdout.includes(old + path.sep)) fs.rmSync(old, { recursive: true });
  else if (process.argv.includes('--alone')) {
    // For a package, which holds one build.
    console.error(`${old} is still in use. End what runs from it, or pack from another copy.`);
    process.exit(1);
  }
}
console.log(`Built in ${path.relative(process.cwd(), folder)}`);
