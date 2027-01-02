// `npm run licences`: looks at every package that ships, in a build or beside it, and into the files themselves, ends with 1 if something is
// there whose licence we did not agree to, and writes THIRD-PARTY-NOTICES. The builds say what went into them (`whatWentIn`).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { parseAst } from 'vite';
import { folderOfBuild } from './built.mjs';

const root = import.meta.dirname;
const agreed = new Set(['MIT', 'ISC', 'BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'Unlicense', 'MPL-2.0']);
/** What is no package: each with its licence in the file. */
const files = [
  ['Marks of the agents, each from its maker', 'web/parts/logos/LICENSE'],
  ['Apache License 2.0, for some of those marks', 'web/parts/logos/APACHE-2.0.txt'],
  ['Functional Source License, for the mark of Crush', 'web/parts/logos/FSL-1.1-MIT-crush.txt'],
  ['affectUI, after whose free items many parts of the screens are made', 'web/parts/affectui-LICENSE.txt'],
  ...fs.globSync('web/styles/fonts/OFL-*.txt', { cwd: root }).sort().map((file) => [`Font ${path.basename(file, '.txt').slice(4)}`, file]),
];

/** For the plugins of a build and for those of its workers, which are builds of their own. */
export function whatWentIn() {
  const names = new Set();
  const note = (_, bundle) => {
    for (const id of Object.values(bundle).flatMap((chunk) => chunk.moduleIds ?? [])) {
      const [folder] = id.match(/node_modules\/.*node_modules\/(@[^/]+\/)?[^/]+|node_modules\/(@[^/]+\/)?[^/]+/) ?? [];
      if (folder) names.add(folder);
    }
  };
  return {
    ofWorkers: { name: 'what-went-into-workers', generateBundle: note },
    ofAll: {
      name: 'what-went-in',
      generateBundle(options, bundle) {
        note(options, bundle);
        this.emitFile({ type: 'asset', fileName: 'packages.json', source: JSON.stringify([...names].sort()) });
      },
    },
  };
}

/** An SPDX expression: of "OR" one is enough. */
export const isAgreed = ({ licence }) =>
  licence.replace(/[()]/g, '').split(' OR ').some((one) => one.split(' AND ').every((part) => agreed.has(part)));

function read(folder) {
  const { name, version, license, author, optionalDependencies, dependencies } = JSON.parse(fs.readFileSync(path.join(root, folder, 'package.json'), 'utf8'));
  const text = fs.readdirSync(path.join(root, folder)).filter((file) => /^(licen[cs]e|copying|(third[-_]party[-_])?notice)/i.test(file)).map((file) => fs.readFileSync(path.join(root, folder, file), 'utf8').trim()).join('\n\n');
  const by = typeof author === 'string' ? author : author?.name;
  return { name, version, licence: typeof license === 'string' ? license : 'none named', text: text || `The package brings no text of its licence${by ? `. By ${by.replace(/\s*<.*>/, '')}` : ''}.`, needs: Object.keys({ ...dependencies, ...optionalDependencies }) };
}

/** What npm installs beside us, and what that needs. */
function beside() {
  const all = new Set(read('.').needs);
  for (const name of all) if (fs.existsSync(path.join(root, 'node_modules', name))) for (const other of read(`node_modules/${name}`).needs) all.add(other);
  return [...all].filter((name) => fs.existsSync(path.join(root, 'node_modules', name))).map((name) => `node_modules/${name}`);
}

/** The crates that go into `ct` for a system (`tui/`), told as `read` tells of a package: what only helps to build is not in it. */
export function crates(triple) {
  const cargo = (...words) => execFileSync('cargo', words, { cwd: path.join(root, 'tui'), encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'inherit'] });
  const target = triple ?? /^host: (.+)$/m.exec(cargo('-vV'))[1];
  const inside = new Set(cargo('tree', '--locked', '-e', 'normal,no-proc-macro', '--prefix', 'none', '--no-dedupe', '--format', '{p}', '--target', target).split('\n').map((line) => line.split(' ').slice(0, 2).join(' ')));
  return JSON.parse(cargo('metadata', '--locked', '--format-version', '1', '--filter-platform', target)).packages.filter(({ name, version, source }) => source && inside.has(`${name} v${version}`)).map(({ name, version, license, manifest_path: manifest, authors }) => {
    const folder = path.dirname(manifest);
    const text = fs.readdirSync(folder).filter((file) => /^(licen[cs]e|copying|notice)/i.test(file)).sort().map((file) => fs.readFileSync(path.join(folder, file), 'utf8').trim()).join('\n\n');
    return { name, version, licence: (license ?? 'none named').replaceAll('/', ' OR '), text: text || `The crate brings no text of its licence${authors.length > 0 ? `. By ${authors.map((one) => one.replace(/\s*<.*>/, '')).join(', ')}` : ''}.` };
  });
}
function cratesHere() {
  try {
    return crates();
  } catch {
    console.error('There is no Rust here, so the crates of ct (tui/) were not looked at. Its own packages are made only with them (tui/pack.mjs).');
    return [];
  }
}

const isCode = (file) => /\.[cm]?js$/.test(file);
export const filesIn = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => path.join(one.parentPath, one.name));
/** The texts of a file of code that are long enough to be somebody's own. No bundler and no minifier changes them. */
function wordsOf(code, file = 'x.js') {
  const words = new Set();
  const walk = (node) => {
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const text = node.type === 'Literal' ? node.value : node.type === 'TemplateElement' ? node.value.cooked : null;
    if (typeof text === 'string') {
      if (text.length >= 16) words.add(text);
    } else for (const key in node) walk(node[key]);
  };
  walk(parseAst(code, { lang: path.extname(file).slice(1).replace(/^[cm]/, ''), sourceType: 'unambiguous' }));
  return words;
}

/**
 * Looks into the files themselves, whatever the lists say: which of them hold a copy or code of an installed package whose licence was not
 * agreed to. `known`: code that may be there, for both may have it from the same place. `packages`: folders to look for, else all installed ones.
 * shortcut: code without long words in quotes is not known again; compare the shape of functions if that ever matters.
 */
export function strangersIn(files, known, packages = installed()) {
  const inside = files.map((file) => ({ file, bytes: fs.readFileSync(file) })).map((one) => ({ ...one, sum: sumOf(one.bytes), words: isCode(one.file) ? wordsOf(one.bytes.toString()) : new Set() }));
  const sizes = new Set(inside.map(({ bytes }) => bytes.length));
  let ours = null;
  return packages.filter((folder) => !isAgreed(read(folder))).flatMap((folder) => {
    const theirs = filesIn(path.join(root, folder)).filter((file) => !file.slice(path.join(root, folder).length).includes('/node_modules/'));
    // A package.json or a licence of theirs may stand anywhere; an empty file is nobody's.
    const sums = new Set(theirs.filter((file) => { const { size } = fs.statSync(file); return size > 200 && sizes.has(size); }).map((file) => sumOf(fs.readFileSync(file))));
    const words = new Set(theirs.filter(isCode).flatMap((file) => [...wordsOf(fs.readFileSync(file, 'utf8'))]));
    return inside.flatMap(({ file, sum, words: its }) => {
      if (sums.has(sum)) return [{ file, name: read(folder).name, proof: ['the same file'] }];
      let proof = [...its].filter((word) => words.has(word));
      if (proof.length > 0) proof = proof.filter((word) => !(ours ??= known()).has(word));
      return proof.length >= 3 ? [{ file, name: read(folder).name, proof: proof.slice(0, 3) }] : [];
    });
  });
}
const sumOf = (bytes) => createHash('sha256').update(bytes).digest('hex');
const installed = () => Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages).filter((folder) => folder && fs.existsSync(path.join(root, folder, 'package.json')));

/** The texts in our own code and in that of the packages that may ship. */
export const knownCode = (folders) => () => new Set(
  [...['protocol', 'adapters', 'runner', 'shells', 'core', 'web', 'desktop'].flatMap((part) => fs.globSync(`${part}/**/*.{ts,tsx,js,mjs}`, { cwd: root, exclude: (name) => /(^|\/)(node_modules|dist|out)$/.test(name) }).map((file) => path.join(root, file))),
    ...[...folders].flatMap((folder) => filesIn(path.join(root, folder)).filter(isCode))].flatMap((file) => [...wordsOf(fs.readFileSync(file, 'utf8'), file)]));

const isFont = (file) => /\.(woff2?|[to]tf|ttc|eot)$/i.test(file);
/** What a font says of itself lies in it as it is, but for WOFF2, where all tables are packed together behind a list of them. */
function insideFont(bytes) {
  const kind = bytes.toString('latin1', 0, 4);
  if (['\0\x01\0\0', 'OTTO', 'true', 'ttcf'].includes(kind)) return bytes;
  if (kind !== 'wOF2') throw new Error('a kind of font we cannot read');
  let at = 48;
  const skipNumber = () => { while (bytes[at++] & 0x80); };
  for (let left = bytes.readUInt16BE(12); left > 0; left--) {
    const flags = bytes[at++];
    const [tag, way] = [flags & 63, flags >> 6];
    if (tag === 63) at += 4;
    skipNumber();
    // Outlines (10) and their places (11) are written another way unless it says 3, all others only when it says so.
    if (tag === 10 || tag === 11 ? way !== 3 : way !== 0) skipNumber();
  }
  return brotliDecompressSync(bytes.subarray(at, at + bytes.readUInt32BE(20)));
}
/** Fonts whose own words forbid what our licence allows, whatever the package around them says. One that cannot be read is among them. */
export function fontsThatForbid(files) {
  return files.filter(isFont).flatMap((file) => {
    try {
      const inside = insideFont(fs.readFileSync(file));
      // Names stand in two bytes a letter, or in one.
      const said = inside.toString('latin1').replaceAll('\0', '').match(/[^\x01-\x1f\x7f-\xff]{0,80}\b(?:non-?commercial|(?:not|no|without)\b[^\x01-\x1f]{0,40}\bcommercial|personal use)[^\x01-\x1f\x7f-\xff]{0,80}/i);
      return said ? [{ file, says: said[0].trim() }] : [];
    } catch (error) {
      return [{ file, says: error.message }];
    }
  });
}

/** Ends the build where something ships that may not. `files`: what goes out. */
export function refuseStrangers(files) {
  const fonts = fontsThatForbid(files);
  for (const { file, says } of fonts) console.error(`${path.relative(root, file)} may not be handed on: ${says}`);
  const strangers = strangersIn(files, knownCode(shipped()));
  if (strangers.length === 0 && fonts.length === 0) return;
  for (const { file, name, proof } of strangers) console.error(`${path.relative(root, file)} holds code of ${name}: ${proof.map((one) => JSON.stringify(one.slice(0, 80))).join(', ')}`);
  console.error('Its licence was not agreed to, so we may not hand it on.');
  process.exit(1);
}

/** The folders of all packages that go out, in a build or beside it. */
function shipped() {
  const lists = [path.join(folderOfBuild(), 'packages.json'), path.join(root, 'web/dist/packages.json')];
  // The base styles of the last one are in ours, but no module of it is.
  return new Set([...lists.flatMap((file) => JSON.parse(fs.readFileSync(file, 'utf8'))), ...beside(), 'node_modules/tailwindcss']);
}

if (import.meta.main) {
  const folders = shipped();
  const packages = [...new Map([...folders].map(read).map((one) => [`${one.name} ${one.version}`, one])).values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  const ofTerminal = cratesHere();
  const wrong = [...packages, ...ofTerminal].filter((one) => !isAgreed(one));
  for (const { name, version, licence } of wrong) console.error(`${name} ${version}: ${licence}`);
  if (wrong.length > 0) {
    console.error('These ship and have a licence that was not agreed to. Take them out, or ask.');
    process.exit(1);
  }
  refuseStrangers([...filesIn(folderOfBuild()), ...filesIn(path.join(root, 'web/dist')), ...filesIn(path.join(root, 'skills'))]);
  const line = '-'.repeat(80);
  const parts = [
    ...packages.map(({ name, version, licence, text }) => `${name} ${version} (${licence})\n\n${text}`),
    ...ofTerminal.map(({ name, version, licence, text }) => `${name} ${version} (${licence}), in the program for a terminal\n\n${text}`),
    ...files.map(([what, file]) => `${what}\n\n${fs.readFileSync(path.join(root, file), 'utf8').trim()}`),
  ];
  const notices = `CinderTrack contains or installs the works below, each under its own licence.\n\n${parts.map((part) => `${line}\n${part}\n`).join('\n')}`;
  // The second one is what the page of the settings opens.
  for (const file of ['THIRD-PARTY-NOTICES', 'web/dist/notices.txt']) fs.writeFileSync(path.join(root, file), notices);
  console.log(`${packages.length} packages and ${ofTerminal.length} crates, all with licences that were agreed to. Written to THIRD-PARTY-NOTICES`);
}
