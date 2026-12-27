// Which pieces the first page of the web is heavy with. `node tests/weights.ts` says it for what stands here.
import path from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { build, type Plugin } from 'vite';

/** By package and by folder of ours, packed each for itself: together they take less. */
export async function heaviest(root: string, most = 15): Promise<string> {
  const pieces = new Map<string, string[]>();
  const weigh: Plugin = {
    name: 'weigh',
    generateBundle(_, bundle) {
      const seen = new Set<string>();
      const take = (name: string) => {
        const chunk = bundle[name];
        if (seen.has(name) || chunk?.type !== 'chunk') return;
        seen.add(name);
        chunk.imports.forEach(take);
        for (const [id, { code }] of Object.entries(chunk.modules)) {
          const piece = /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1] ?? path.relative(root, id).split('/').slice(0, 2).join('/');
          pieces.set(piece, [...(pieces.get(piece) ?? []), code ?? '']);
        }
      };
      for (const [name, chunk] of Object.entries(bundle)) if (chunk.type === 'chunk' && chunk.isEntry && chunk.name === 'index') take(name);
    },
  };
  await build({ root: path.join(root, 'web'), configFile: path.join(root, 'vite.config.ts'), logLevel: 'silent', plugins: [weigh], build: { write: false } });
  return [...pieces].map(([piece, codes]) => ({ piece, weight: brotliCompressSync(codes.join('\n')).length / 1024 })).sort((a, b) => b.weight - a.weight).slice(0, most).map(({ piece, weight }) => `${weight.toFixed(1).padStart(6)} KB  ${piece}`).join('\n');
}

if (import.meta.main) console.log(await heaviest(path.join(import.meta.dirname, '..')));
