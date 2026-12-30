import path from 'node:path';
import { faultIn, placeIn } from './files.ts';
import type { Reach } from './reach.ts';
import { names, texts } from './scripts.ts';

export interface FarHit {
  path: string;
  line: number;
  text: string;
}

const mostNames = 32 * 1024 * 1024;

/** `src/*.ts` means just that, `*.ts` such a file in any folder. */
export const fits = (name: string, pattern: string): boolean => path.posix.matchesGlob(name, pattern.includes('/') ? pattern.replace(/^\.?\//, '') : `**/${pattern}`);

/** Looks through a project on another computer. All names are from the folder that was named. */
export function findOn(reach: Reach, root: string) {
  return {
    /** All files, without what the repository ignores. */
    async names(folder: string, agreed = ''): Promise<string[]> {
      const { code, out, said } = await reach.ask(names, [root, folder, agreed], { most: mostNames });
      if (code !== 0) throw faultIn(code, said);
      return String(out).split('\0').slice(0, -1).map((name) => name.replace(/^\.\//, ''));
    },
    /** Lines that fit `text`, an extended regular expression, in all files or those whose name fits `files`. `more`: there are others behind these. `from`: the folder their names are seen from. */
    async texts(text: string, { place = '.', agreed = '', files = '', ignoresCase = false, most }: { place?: string; agreed?: string; files?: string; ignoresCase?: boolean; most: number }): Promise<{ hits: FarHit[]; more: boolean; from: string }> {
      const { code, out, said } = await reach.ask(texts, [root, place, agreed, text, ignoresCase ? '-i' : '', files.replace(/^\.?\//, ''), String(most + 1)]);
      if (code !== 0) throw faultIn(code, said);
      const { size: isFile, real } = placeIn(said);
      const lines = String(out).split('\n').slice(0, -1);
      const hits = lines.flatMap((one): FarHit[] => { const [, name, line, text] = /^(?:\.\/)?(.*?):(\d+):([\s\S]*)$/.exec(one) ?? []; return name ? [{ path: name, line: Number(line), text: text! }] : []; });
      return { hits: hits.slice(0, most).filter((hit) => !files || fits(hit.path, files)), more: lines.length > most, from: isFile ? path.posix.dirname(real) : real };
    },
  };
}
export type FarFind = ReturnType<typeof findOn>;
