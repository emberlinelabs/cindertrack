import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { newId } from '../protocol/ids.ts';

const root = path.join(import.meta.dirname, '..');
const self = 'tests/borders.test.ts';
const { dependencies, optionalDependencies, devDependencies } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const ofDesktop = Object.keys(JSON.parse(readFileSync(path.join(root, 'desktop/package.json'), 'utf8')).devDependencies);
const packages = new Set(Object.keys({ ...dependencies, ...optionalDependencies, ...devDependencies }));

/** The folders each part may import from, besides itself. A part that is not named may import from all. */
const mayUse: Record<string, string[]> = {
  protocol: [],
  runner: ['protocol', 'adapters'],
  adapters: ['protocol'],
  shells: ['protocol'],
  web: ['protocol'],
  // The last one also comes before any build.
  core: ['protocol', 'runner', 'shells', 'adapters', 'skills', 'newest.mjs'],
};

const importForms = [
  /^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/gm,
  /^\s*import\s*['"]([^'"]+)['"]/gm,
  /\b(?:import|require|mock)\(\s*['"`]([^'"`]+)['"`]/g,
  /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g,
];
const adapterIdCompared = [
  /\b(?:adapter|adapterId|provider)(?:\??\.id)?\s*[!=]==?\s*['"`]/,
  /['"`]\s*[!=]==?\s*(?:[\w$]+\??\.)*(?:adapter|adapterId|provider)(?:\??\.id)?\b/,
  /\bswitch\s*\(\s*(?:[\w$]+\??\.)*(?:adapter|adapterId|provider)(?:\??\.id)?\s*\)/,
];

/** The cookie alone lets nobody in (`core/auth/gate.ts`): each of these would be answered with 401. */
const pastTheKey: [RegExp, string][] = [
  [/(?<![\w.])fetch\((?!'\/',)/, 'ask with `ask` of web/live/ask.ts, or with `toCore` of web/live/key.ts'],
  [/new XMLHttpRequest\b/, 'send with `sendToCore` of web/live/key.ts'],
  [/new WebSocket\(/, 'open it with `lineToCore` of web/live/key.ts'],
  [/\b(?:src|href|poster|data)=\{?\s*['"`]\/api\//, 'put the address through `forBrowser` of web/live/key.ts'],
];

type Fault = { rule: 'outside' | 'part' | 'adapter-id' | 'key'; what: string };

function faultsOf(file: string, text: string): Fault[] {
  const faults: Fault[] = [];
  const part = file.split('/')[0]!;
  const isTest = /\.test\.tsx?$|\/tests\//.test(file);
  for (const target of importForms.flatMap((form) => [...text.matchAll(form)].map((match) => match[1]!))) {
    if (target.startsWith('.')) {
      const found = path.posix.join(path.posix.dirname(file), target);
      const other = found.split('/')[0]!;
      if (other === '..') faults.push({ rule: 'outside', what: target });
      else if (other !== part && mayUse[part] && !mayUse[part].includes(other)) faults.push({ rule: 'part', what: target });
      continue;
    }
    const name = target.split('/').slice(0, target.startsWith('@') ? 2 : 1).join('/');
    const isNode = target.startsWith('node:');
    // A package that package.json does not name may still be found in a node_modules further up.
    if (!isNode && (!(packages.has(name) || (part === 'desktop' && ofDesktop.includes(name))) || builtinModules.includes(name))) faults.push({ rule: 'outside', what: target });
    else if (part === 'protocol' && name !== 'zod' && !(isNode && isTest)) faults.push({ rule: 'part', what: target });
  }
  if (part !== 'adapters') {
    for (const form of adapterIdCompared) {
      const match = text.match(form);
      if (match) faults.push({ rule: 'adapter-id', what: match[0] });
    }
  }
  // The service worker imports nothing and proves itself.
  if (part === 'web' && !isTest && !file.startsWith('web/live/') && file !== 'web/rings/worker.ts') {
    for (const [form, instead] of pastTheKey) {
      const match = text.match(form);
      if (match) faults.push({ rule: 'key', what: `${match[0]} … : ${instead}` });
    }
  }
  return faults;
}

const files = globSync('**/*.{ts,tsx,js,mjs,cjs,css}', {
  cwd: root,
  exclude: (name) => ['node_modules', 'dist', 'out'].includes(path.basename(name)),
})
  .map((file) => file.split(path.sep).join('/'))
  .filter((file) => file !== self);

function faultsInHouse(rule: Fault['rule']): string[] {
  return files.flatMap((file) =>
    faultsOf(file, readFileSync(path.join(root, file), 'utf8'))
      .filter((fault) => fault.rule === rule)
      .map((fault) => `${file}: ${fault.what}`),
  );
}

test('nothing imports from outside this repository', () => {
  assert.ok(files.includes('core/main.ts') && files.includes('protocol/ids.ts'), 'the search found the files');
  assert.deepEqual(faultsInHouse('outside'), []);
});

test('protocol imports only zod; web imports only protocol; core never imports web', () => {
  assert.deepEqual(faultsInHouse('part'), []);
});

test('no file outside adapters/ compares an adapter id', () => {
  assert.deepEqual(faultsInHouse('adapter-id'), []);
});

test('the web reaches the core only with the key of the page: through web/live/', () => {
  assert.deepEqual(faultsInHouse('key'), []);
});

test('the borders see what they forbid and let the rest pass', () => {
  const rules = (file: string, text: string) => faultsOf(file, text).map((fault) => fault.rule);
  const forbidden: [string, string, Fault['rule']][] = [
    ['core/a.ts', `import { x } from '../../src/x.ts';`, 'outside'],
    ['core/a.ts', `import {\n  x,\n  y,\n} from '../../src/x.ts';`, 'outside'],
    ['core/a.ts', `const x = await import('../../src/x.ts');`, 'outside'],
    ['web/styles/a.css', `@import '../../../src/x.css';`, 'outside'],
    ['core/a.ts', `import express from 'express';`, 'outside'],
    ['core/a.ts', `import fs from 'fs';`, 'outside'],
    ['protocol/a.ts', `import { WebSocket } from 'ws';`, 'part'],
    ['protocol/a.ts', `import fs from 'node:fs';`, 'part'],
    ['protocol/a.ts', `export * from '../adapters/contract.ts';`, 'part'],
    ['runner/a.ts', `import type { X } from '../core/x.ts';`, 'part'],
    ['adapters/pi/a.ts', `import '../../runner/x.ts';`, 'part'],
    ['web/a.tsx', `import { x } from '../core/x.ts';`, 'part'],
    ['core/chats/a.ts', `import { x } from '../../web/x.ts';`, 'part'],
    ['web/a.tsx', `if (chat.adapter === 'claude') x();`, 'adapter-id'],
    ['core/a.ts', `if (adapter?.id !== "claude") x();`, 'adapter-id'],
    ['core/a.ts', `if ('claude' === chat.provider) x();`, 'adapter-id'],
    ['core/a.ts', `switch (chat.adapterId) {`, 'adapter-id'],
    ['web/a.tsx', 'const answer = await fetch(`/api/chats`);', 'key'],
    ['web/a.tsx', 'fetch(where, { method })', 'key'],
    ['web/a.tsx', 'const line = new WebSocket(address);', 'key'],
    ['web/a.tsx', '<img src={`/api/chats/${id}/files/a.png`} />', 'key'],
    ['web/a.tsx', '<a href="/api/projects/p/files/archive" download>', 'key'],
  ];
  for (const [file, text, rule] of forbidden) assert.deepEqual(rules(file, text), [rule], `${file}: ${text}`);

  const allowed: [string, string][] = [
    ['protocol/a.ts', `import { z } from 'zod';`],
    ['protocol/tests/a.test.ts', `import { test } from 'node:test';\nimport { x } from '../a.ts';`],
    ['runner/a.ts', `import { x } from '../adapters/contract.ts';\nimport { y } from '../protocol/ids.ts';`],
    ['core/a.ts', `import { start } from '../runner/main.ts';\nimport { WebSocketServer } from 'ws';`],
    ['web/a.tsx', `import { createRoot } from 'react-dom/client';\nimport { newId } from '../protocol/ids.ts';`],
    ['web/styles/a.css', `@import 'tailwindcss';`],
    ['adapters/claude/a.ts', `if (adapter.id === 'claude') x();`],
    ['core/a.ts', `if (a.adapter === b.adapter) x();`],
    ['web/a.tsx', `fetch('/', { cache: 'no-store' }); it.fetch(); toCore('/api/chats');`],
    ['web/tests/a.test.ts', `fetch('/api/chats')`],
  ];
  for (const [file, text] of allowed) assert.deepEqual(rules(file, text), [], `${file}: ${text}`);
});

test('the app is called CinderTrack wherever a person reads it; small in names for machines, and in its three headers', () => {
  const wrong = /(?<![A-Za-z0-9_])Cinder(?=track(?!-(?:Time|Number|Signature)\b|[A-Z]))/;
  const written = globSync('**/*.{ts,tsx,mjs,css,html,json,webmanifest,md,rs,sh}', { cwd: root, exclude: (name) => /(?:^|\/)(?:node_modules|dist|target|given|out)$/.test(name) });
  assert.ok(written.length > 500);
  assert.deepEqual(written.filter((file) => wrong.test(readFileSync(path.join(root, file), 'utf8'))), []);
});

test('newId is 12 characters and 10,000 of them differ', () => {
  const ids = Array.from({ length: 10_000 }, newId);
  for (const id of ids) assert.match(id, /^[a-z0-9]{12}$/);
  assert.equal(new Set(ids).size, 10_000);
});
