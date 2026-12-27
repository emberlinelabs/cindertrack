/**
 * The last block of a text that is still being written, so that what is half there already looks as it will: the head of a table is no
 * line of bars, a bold word is bold from its first letter, and an address that is being written does not run through the page.
 */
export function tidy(block: string): string {
  const lines = block.split('\n');
  if (/^\s*(?:```|~~~|\$\$)/.test(lines[0]!)) return block;
  const [head, rule] = lines;
  if (lines.length <= 2 && /^\s*\|.*\S/.test(head!) && /^[\s|:-]*$/.test(rule ?? '')) {
    const cells = head!.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).length;
    return `${head}\n|${' --- |'.repeat(cells)}`;
  }
  // What is half written stands in the last paragraph or item.
  const from = Math.max(block.lastIndexOf('\n\n'), block.lastIndexOf('\n- '), block.lastIndexOf('\n* ')) + 1;
  let tail = block.slice(from);
  if (tail.includes('```')) return block;
  const outside = tail.replaceAll(/`[^`\n]*`/g, (code) => 'x'.repeat(code.length));
  if (outside.includes('`')) return `${block}\``;
  const link = outside.match(/!?\[([^\]\n]*)\]\([^)\n]*$/);
  if (link) tail = tail.slice(0, link.index) + (link[0].startsWith('!') ? '' : link[1]);
  if (outside.slice(0, link?.index).split('**').length % 2 === 0) tail = /\*\*\s*$/.test(tail) ? tail.replace(/\*\*\s*$/, '') : `${tail.trimEnd().replace(/\*$/, '')}**`;
  return block.slice(0, from) + tail;
}
