import type { Hunk, FileDiff } from '../../protocol/git.ts';

export type { Hunk, FileDiff };
export type Most = { lines: number; characters: number; line: number };
/** `characters`: packed they are 180 KB, a second on a slow line, and a slow phone then stands still for 0.15 s to lay them out. */
export const most: Most = { lines: 10_000, characters: 600_000, line: 5_000 };

const [newline, plus, minus, backslash] = [10, 43, 45, 92];

/** Gives a stream line by line, of each at most `size` bytes with its whole length. */
export function lineReader(size: number, take: (line: Buffer, length: number) => void) {
  let held: Buffer[] = [];
  let length = 0;
  const hold = (bytes: Buffer) => {
    if (bytes.length && length < size) held.push(bytes.subarray(0, size - length));
    length += bytes.length;
  };
  const over = () => {
    take(held.length === 1 ? held[0]! : Buffer.concat(held), length);
    held = [];
    length = 0;
  };
  return {
    read(piece: Buffer): void {
      let from = 0;
      for (let end = piece.indexOf(newline); end >= 0; end = piece.indexOf(newline, from)) {
        hold(piece.subarray(from, end));
        over();
        from = end + 1;
      }
      hold(piece.subarray(from));
    },
    end(): void {
      if (length) over();
    },
  };
}

/** Cuts what `git diff` prints into files and hunks as it comes. However long it is, no more than `limit` is held. */
export function hunkReader(limit: Most = most) {
  const files: FileDiff[] = [];
  let file: FileDiff | null = null;
  let hunk: Hunk | null = null;
  // How many lines of the hunk are still to come: only this tells a removed line "-- x" from the head of the next file.
  let [oldLeft, newLeft] = [0, 0];
  let [lines, characters] = [0, 0];

  // Four bytes are the most a character takes.
  const reader = lineReader(limit.line * 4 + 1, (bytes, length) => {
    if (oldLeft > 0 || newLeft > 0) content(bytes, length);
    else if (bytes[0] === backslash) noEnd();
    else head(bytes);
  });

  function content(bytes: Buffer, length: number): void {
    const sign = bytes[0];
    if (sign === backslash) return noEnd();
    if (sign !== plus) oldLeft--;
    if (sign !== minus) newLeft--;
    if (sign === plus) file!.added++;
    if (sign === minus) file!.removed++;
    if (!hunk || lines >= limit.lines || characters >= limit.characters) {
      hunk = null;
      file!.left++;
      return;
    }
    // Some settings make Git leave out the space of an empty line.
    const text = length === 0 ? ' ' : String(bytes);
    if (text.length > limit.line + 1 || length > bytes.length) hunk.cut.push(hunk.lines.length);
    hunk.lines.push(text.slice(0, limit.line + 1));
    lines++;
    characters += Math.min(text.length, limit.line);
  }

  const noEnd = () => void hunk?.lines.push('\\');

  function head(bytes: Buffer): void {
    // Byte by byte: a quoted name writes each byte by itself.
    const text = bytes.toString('latin1');
    if (text.startsWith('diff --git ')) {
      const name = sameName(text.slice(11));
      file = { path: name, from: null, how: 'edit', modes: { old: null, new: null }, binary: false, hunks: [], added: 0, removed: 0, left: 0 };
      files.push(file);
      hunk = null;
      return;
    }
    if (!file) return;
    const numbers = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/s.exec(text);
    if (numbers) {
      const [, old, oldCount = '1', now, newCount = '1', heading = ''] = numbers;
      [oldLeft, newLeft] = [Number(oldCount), Number(newCount)];
      hunk = null;
      if (lines >= limit.lines || characters >= limit.characters) return;
      hunk = { old: Number(old), new: Number(now), heading: utf8(heading).slice(0, 200), lines: [], cut: [] };
      file.hunks.push(hunk);
      return;
    }
    const [, word, rest = ''] = /^(old mode|new mode|deleted file mode|new file mode|rename from|rename to|copy from|copy to|index|---|\+\+\+|Binary files|GIT binary patch) ?(.*)$/s.exec(text) ?? [];
    if (word === 'old mode') file.modes.old = rest;
    else if (word === 'new mode') file.modes.new = rest;
    else if (word === 'deleted file mode') [file.how, file.modes.old] = ['delete', rest];
    else if (word === 'new file mode') [file.how, file.modes.new] = ['new', rest];
    else if (word === 'rename from' || word === 'copy from') file.from = plainName(rest);
    else if (word === 'rename to' || word === 'copy to') [file.how, file.path] = [word === 'copy to' ? 'copy' : 'move', plainName(rest)];
    else if (word === 'index') file.modes = modesOf(rest, file.modes);
    else if (word === 'Binary files' || word === 'GIT binary patch') file.binary = true;
  }

  return {
    read: reader.read,
    end(): FileDiff[] {
      reader.end();
      return files;
    },
  };
}

/** `index 1a2b..3c4d 100644`: the mode stands there when it stayed the same. */
function modesOf(text: string, known: FileDiff['modes']): FileDiff['modes'] {
  const mode = /^[0-9a-f]+\.\.[0-9a-f]+ (\d{6})$/.exec(text)?.[1];
  return mode ? { old: mode, new: mode } : known;
}

const utf8 = (latin1: string): string => Buffer.from(latin1, 'latin1').toString();

/** `a/x b/x`. Where the names differ, Git names both again further down. */
function sameName(text: string): string {
  const both = text.startsWith('"') ? /^"(?:[^"\\]|\\.)*"/s.exec(text)?.[0] : text.slice(0, (text.length - 1) / 2);
  return plainName(both ?? text).slice(2);
}

const escapes: Record<string, string> = { a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r' };

/** A name as it is, without the quotes and escapes Git puts around an odd one. */
function plainName(text: string): string {
  if (!text.startsWith('"')) return utf8(text);
  return utf8(text.slice(1, -1).replace(/\\([0-7]{3}|.)/gs, (_, code: string) => (code.length === 3 ? String.fromCharCode(Number.parseInt(code, 8)) : (escapes[code] ?? code))));
}
