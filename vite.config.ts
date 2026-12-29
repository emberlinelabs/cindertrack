import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { whatWentIn } from './licences.mjs';
import { onlyOurs } from './only-ours.mjs';
import { talkFiles, textsApart } from './texts-apart.mjs';

const wentIn = whatWentIn();
const talk = talkFiles();
const press = talkFiles('frame/press-pieces.ts');
const track = talkFiles('layouts/track.tsx');
const web = path.join(import.meta.dirname, 'web');

/**
 * Later layers win over earlier ones, however exact the selector: a layout over a screen, a screen over a part. A shape (`shapes/`) cuts the parts
 * before the screens have their say (`worn`), and things such as a card after all of them (`shapes`). The first sheet to name a layer sets
 * the order, and a build may put any of them first: so it stands before all, in every page.
 */
const layersFirst: Plugin = {
  name: 'layers-first',
  transformIndexHtml: () => [{ tag: 'style', children: '/* Hallmark · shape: app screen · genre: modern-minimal · theme: custom (Cinder) · signature: the fuse · modes: dark+light */\n@layer properties, theme, base, components, parts, worn, screens, layouts, shapes, utilities;', injectTo: 'head-prepend' }],
};

/**
 * `public/first.js` runs before anything is drawn, so the page waits for it. Under a name of its own it is kept by the browser as all of
 * `assets/` is, and not asked for again at each opening. What can be asked of the core meanwhile goes with it (`live/early-door.js`).
 */
function firstKept(): Plugin {
  const source = ['public/first.js', 'live/early-door.js'].map((file) => readFileSync(path.join(web, file), 'utf8')).join('');
  const fileName = `assets/root-${createHash('sha256').update(source).digest('hex').slice(0, 8)}.js`;
  return {
    name: 'first-kept',
    apply: 'build',
    generateBundle() { this.emitFile({ type: 'asset', fileName, source }); },
    transformIndexHtml: (page) => page.replace('src="/first.js"', `src="/${fileName}"`),
  };
}

/**
 * What `index.html` shows until the app draws something: its one word in every language, for `public/first.js` to choose, and our styles behind it. In the
 * head the browser would wait for them with the first drawing.
 */
const shownAtOnce: Plugin = {
  name: 'shown-at-once',
  transformIndexHtml: {
    order: 'post',
    handler(page) {
      // The pages to try things on have no such place, and keep their styles in the head.
      if (!page.includes('<p></p></div>')) return page;
      const words = globSync('*.json', { cwd: path.join(web, 'words') }).map((file) => [path.basename(file, '.json'), JSON.parse(readFileSync(path.join(web, 'words', file), 'utf8')).frame.starting]);
      const styles: string[] = [];
      return page
        .replace(/<link rel="stylesheet"[^>]*>\s*/g, (link) => (styles.push(link.trim()), ''))
        .replace('<p></p></div>', () => `<p ${words.filter(([, word]) => word).map(([tag, word]) => `data-${tag}="${word}"`).join(' ')}></p></div>\n    ${styles.join('\n    ')}`);
    },
  },
};

/** Beside each file that is text the same one packed, which `core/http.ts` hands out: once here, and never at a request. */
const packed: Plugin = {
  name: 'packed',
  apply: 'build',
  async writeBundle({ dir }) {
    if (process.env.CINDERTRACK_NO_PACK === '1') return;
    const files = globSync('**/*.{js,css,html,json,svg,webmanifest}', { cwd: dir! }).map((file) => path.join(dir!, file));
    await Promise.all(files.map(async (file) => {
      const text = await readFile(file);
      await Promise.all([promisify(brotliCompress)(text).then((bytes) => writeFile(`${file}.br`, bytes)), promisify(gzip)(text, { level: 9 }).then((bytes) => writeFile(`${file}.gz`, bytes))]);
    }));
  },
};

/**
 * The styles of formulas without the font that comes with them: its own words forbid commercial use. Script letters and primes come from the
 * font for mathematics too, as all the rest.
 */
const formulasPlain: Plugin = {
  name: 'formulas-plain',
  enforce: 'pre',
  transform: (code, id) => (/\/temml\/dist\/[^/]*\.css/.test(id) ? { code: withoutItsFont(code), map: null } : undefined),
};
export const withoutItsFont = (css: string): string => css.replace(/@font-face\s*\{[^}]*\}|font-family:\s*["']?Temml["']?;/g, '');

/**
 * What makes a JSON schema out of a schema, taken out of zod: it hangs on every schema, so no build finds out by itself that the page never asks for
 * one. Only the core does, for the tools of the agents.
 */
const noJsonSchemas: Plugin = {
  name: 'no-json-schemas',
  apply: 'build',
  enforce: 'pre',
  transform: (code, id) => (/\/zod\/v4\/core\/(?:to-json-schema|json-schema-processors)\.js$/.test(id)
    ? { code: [...code.matchAll(/^export (?:const|function) (\w+)/gm)].map(([, name]) => `export const ${name} = () => { throw new Error('${name}: only the core makes JSON schemas'); };`).join('\n'), map: null } : undefined),
};

/** Under `tests/run.mjs`: a message with how many test files there are, and one for each that is over. As a plugin, for `test.reporters` would take the place of the report Vitest chooses by itself. */
const eachFile: Plugin = {
  name: 'each-file',
  configureVitest({ vitest }) { if (process.send) vitest.config.reporters.push({ onTestRunStart: (files) => void process.send!(files.length), onTestModuleEnd: () => void process.send!('over') }); },
};

export default defineConfig({
  root: 'web',
  plugins: [onlyOurs(import.meta.dirname), textsApart(), formulasPlain, noJsonSchemas, react(), tailwindcss(), layersFirst, firstKept(), shownAtOnce, wentIn.ofAll, packed, eachFile],
  worker: { format: 'es', plugins: () => [onlyOurs(import.meta.dirname), wentIn.ofWorkers] },
  build: {
    rolldownOptions: {
      input: { index: path.join(web, 'index.html'), rings: path.join(web, 'rings/worker.ts') },
      // The browser asks for a newer service worker at the address of the old one.
      output: {
        chunkFileNames: ({ facadeModuleId }) => {
          const [, language, part] = /\/web\/words\/([\w-]+)\.json\?part=(\d)$/.exec(facadeModuleId ?? '') ?? [];
          return language ? `assets/words-${part}-${language}-[hash].js` : 'assets/[name]-[hash].js';
        },
        entryFileNames: ({ name }) => (name === 'rings' ? 'rings.js' : 'assets/[name]-[hash].js'),
        // What the first page needs is two files: what we wrote, and what others did, which stays in the browser when a new version of ours comes.
        // Cut up wherever a later page shares a piece of it, it would be larger.
        codeSplitting: {
          groups: [
            { name: 'others', test: /\/node_modules\//, tags: ['$initial'] },
            // Without the worker of the rings: a browser takes it only as one file that imports nothing.
            { name: 'first', test: /\/(?:web\/(?!words\/\w+\.json|rings\/worker)|protocol\/(?!words\/))/, tags: ['$initial'] },
            // The talk comes in as few files, for over a slow line each one is a way there and back.
            { name: 'marked', test: /\/node_modules\/(?:react-markdown|remark|micromark|mdast|hast|unist|unified|vfile|property-information|trough|bail|devlop|zwitch|ccount|(?:character|html|style|comma|space|decode|estree|longest|markdown|trim|is-plain|escape|inline|parse|stringify|extend|@ungap)\b)/ },
            { name: 'icons', test: /\/node_modules\/lucide-react\// },
            { name: 'track', test: (id) => track.has(id) },
            { name: 'press', test: (id) => press.has(id) },
            { name: 'talk', test: (id) => talk.has(id) },
          ],
        },
      },
    },
  },
  test: {
    environment: 'happy-dom',
    // Testing Library clears the page after each test only when it finds a global afterEach.
    globals: true,
    setupFiles: ['tests/setup.ts'],
    maxWorkers: 2,
  },
});
