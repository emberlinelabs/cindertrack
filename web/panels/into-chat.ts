/** Text in a fence that is longer than any in it. */
export function fenced(text: string, language = ''): string {
  const longest = Math.max(2, ...[...text.matchAll(/`{3,}/g)].map(([fence]) => fence.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${text.replace(/\n$/, '')}\n${fence}`;
}

const mostQuoted = 80;

/** Lines of a file for a message: where they stand and what they say; of many, only where. */
export function quoteOf(path: string, lines: { from: number; to: number; text: string }): string {
  const where = `${path}:${lines.from}${lines.to > lines.from ? `-${lines.to}` : ''}`;
  if (lines.to - lines.from >= mostQuoted) return where;
  return `${where}\n${fenced(lines.text, path.split('/').at(-1)!.match(/\.(\w+)$/)?.[1])}`;
}
