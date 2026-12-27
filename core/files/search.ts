import { spawn } from 'node:child_process';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import type { SearchOver, TextHit } from '../../protocol/files.ts';
import { ours } from '../git/run.ts';
import { askGit, wellKnown } from './list.ts';
import type { Room } from './places.ts';

const mostHits = 200;
const longestText = 200;
/** Files over 5 MB are not looked into, as they are not opened for editing either. */
const largest = '5M';

/** Hits as they are found. A capital in `asked` counts, small letters stand for both. */
export async function* findText(room: Room, asked: string, signal: AbortSignal, longest = 5_000): AsyncGenerator<TextHit | SearchOver> {
  const forms = [...new Set([asked, asked.normalize('NFC'), asked.normalize('NFD')])];
  const anyCase = asked === asked.toLowerCase();
  const hit = new RegExp(forms.map((form) => form.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|'), anyCase ? 'giu' : 'gu');
  const wanted = forms.flatMap((form) => ['-e', form]);
  const inGit = (await askGit(room, ['rev-parse', '--is-inside-work-tree']))?.trim() === 'true';

  // Git's own variables would lead it to another repository.
  const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));

  const programs = [
    {
      by: 'rg' as const,
      words: [
        '--json', '--no-config', '--hidden', '--no-ignore-dot', '--fixed-strings', '--max-filesize', largest, anyCase ? '--ignore-case' : '--case-sensitive',
        ...['.git', '.svn', '.hg', ...(inGit ? [] : wellKnown)].flatMap((name) => ['--iglob', `!${name}`]),
        ...wanted, '--', '.',
      ],
      zeros: 0,
      read: readRipgrep,
    },
    {
      by: 'git' as const,
      words: [
        // On a Mac Git would turn what is asked for into one of the two ways of storing an accent.
        ...ours, '-c', 'core.fsmonitor=false', '-c', `core.bigFileThreshold=${largest}`, '-c', 'core.precomposeUnicode=false',
        'grep', '--fixed-strings', '--line-number', '--column', '-z', '-I', '--no-color', '--full-name', ...(anyCase ? ['--ignore-case'] : []),
        ...(inGit ? ['--untracked'] : ['--no-index', '--exclude-standard']),
        ...wanted, '--', '.', ...(inGit ? [] : [...wellKnown].map((name) => `:(exclude,glob)**/${name}/**`)),
      ],
      zeros: 3,
      read: readGit,
    },
  ];

  for (const { by, words, zeros, read } of programs) {
    // Without a locale Git takes only a to z for letters that have capitals.
    const child = spawn(by, words, { cwd: room, stdio: ['ignore', 'pipe', 'ignore'], env: { ...environment, LC_ALL: 'en_US.UTF-8' } });
    if (!(await once(child, 'spawn').catch(() => null))) continue;
    let over: SearchOver['over'] = 'all';
    const stop = (why: SearchOver['over']) => {
      over = why;
      child.kill('SIGKILL');
    };
    const timer = setTimeout(stop, longest, 'time');
    const leave = () => stop('stopped');
    signal.addEventListener('abort', leave);
    if (signal.aborted) leave();
    try {
      let hits = 0;
      for await (const record of records(child.stdout, zeros)) {
        const line = read(record);
        if (!line || over !== 'all') continue;
        yield { path: line.path.replace(/^\.\//, ''), line: line.number, ...pieceOf(line.text, hit) };
        if (++hits === mostHits) stop('many');
      }
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', leave);
      child.kill('SIGKILL');
    }
    return yield { over, by };
  }
  yield { over: 'no-program', by: null };
}

/** Each ends with a line break, the first one after so many zeros: a name may hold line breaks too. */
async function* records(stream: Readable, zeros: number): AsyncGenerator<Buffer> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const piece of stream) {
    rest = Buffer.concat([rest, piece]);
    for (;;) {
      let at = 0;
      for (let n = 0; n < zeros && at >= 0; n++) at = rest.indexOf(0, at) + 1 || -1;
      const end = at < 0 ? -1 : rest.indexOf(10, at);
      if (end < 0) break;
      yield rest.subarray(0, end);
      rest = rest.subarray(end + 1);
    }
  }
}

interface Line {
  path: string;
  number: number;
  text: string;
}

type Told = { text: string } | { bytes: string };

function readRipgrep(record: Buffer): Line | null {
  const { type, data } = JSON.parse(record.toString()) as { type: string; data: { path: Told; lines: Told; line_number: number } };
  if (type !== 'match') return null;
  const textOf = (told: Told) => ('text' in told ? told.text : Buffer.from(told.bytes, 'base64').toString());
  return { path: textOf(data.path), number: data.line_number, text: textOf(data.lines) };
}

function readGit(record: Buffer): Line {
  const [name, number, , ...text] = record.toString().split('\0');
  return { path: name!, number: Number(number), text: text.join('\0') };
}

function pieceOf(line: string, hit: RegExp): Pick<TextHit, 'column' | 'text' | 'marks'> {
  const first = Math.max(0, line.search(hit));
  let from = Math.max(first - 60, 0);
  // Not in the middle of a letter of two halves, and without the blanks a line begins with.
  if (from > 0 && /[\udc00-\udfff]/.test(line[from]!)) from++;
  from += line.slice(from, first).match(/^\s*/)![0].length;
  let text = line.slice(from, from + longestText).trimEnd();
  if (/[\ud800-\udbff]$/.test(text)) text = text.slice(0, -1);
  return { column: first + 1, text, marks: [...text.matchAll(hit)].map((match) => [match.index, match.index + match[0].length]) };
}
