/** What is being typed that a list can help with: a file after "@", an issue after "#", a command after "/" at the very beginning. */
export interface Token {
  kind: 'file' | 'command' | 'issue';
  wanted: string;
  /** Where it begins, with its sign, and where it ends. */
  from: number;
  to: number;
}

export function tokenAt(text: string, caret: number): Token | null {
  const before = text.slice(0, caret);
  const command = /^\/(\S*)$/.exec(before);
  if (command) return { kind: 'command', wanted: command[1]!, from: 0, to: caret };
  const issue = /(?:^|[\s(])#([\p{L}\p{N}][^\s#]*)$/u.exec(before);
  if (issue) return { kind: 'issue', wanted: issue[1]!, from: caret - issue[1]!.length - 1, to: caret };
  // Not in the middle of a word: an address of a mail has the same sign.
  const file = /(?:^|[\s(])@(?:"([^"\n]*)|([^\s"@]*))$/.exec(before);
  if (!file) return null;
  const wanted = file[1] ?? file[2]!;
  return { kind: 'file', wanted, from: caret - wanted.length - (file[1] === undefined ? 1 : 2), to: caret };
}

export interface Written {
  text: string;
  caret: number;
}

/** Puts `words` in the place of the token. */
export function put(text: string, { from, to }: Pick<Token, 'from' | 'to'>, words: string): Written {
  // What stands there already as an end is not written twice.
  const rest = words.endsWith(' ') && /^\s/.test(text.slice(to)) ? text.slice(to + 1) : text.slice(to);
  return { text: text.slice(0, from) + words + rest, caret: from + words.length };
}

/** A folder stays open to go on in it; a name with a space stands in quotes. */
export function pathAsWords(path: string): string {
  const isFolder = path.endsWith('/');
  if (/\s/.test(path)) return isFolder ? `@"${path}` : `@"${path}" `;
  return isFolder ? `@${path}` : `@${path} `;
}

/** The name begins with it, then holds it, then its letters stand in the note. */
export function matching<T extends { name: string; note: string }>(all: T[], wanted: string): T[] {
  const letters = wanted.toLowerCase();
  const rate = ({ name, note }: T) => {
    const lower = name.toLowerCase();
    // One of a plugin is known by the name behind the plugin's.
    return lower.startsWith(letters) || lower.includes(`:${letters}`) ? 0 : lower.includes(letters) ? 1 : letters.length > 2 && note.toLowerCase().includes(letters) ? 2 : 3;
  };
  return all.map((one) => ({ one, rate: rate(one) })).filter((it) => it.rate < 3).sort((a, b) => a.rate - b.rate).map(({ one }) => one);
}
