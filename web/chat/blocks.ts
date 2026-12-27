/** Elements that hold blocks, so that a blank line inside does not end them. */
const holders = new Set('article aside blockquote center details dialog div dl figure footer form header iframe main nav ol picture pre script section style svg table textarea ul video'.split(' '));
const marker = /^([-+*]|\d{1,9}[.)])(\s+|$)/;
/** A rule, a heading or a quote: at the edge it ends a list. */
const endsList = /^(?:([-*_])(?:\s*\1){2,}$|#{1,6}(?:\s|$)|>)/;
/** What may become a marker with its next letters. */
const halfMarker = /^([-+*]|\d{1,9}[.)]?)$/;

/**
 * Cuts a growing Markdown text into blocks that can be drawn one by one and look as the whole does. All but the last are finished: they never
 * change again. A cut is made only where it is sure, so two blocks may stay one.
 *
 * shortcut: a link by name or a footnote does not find its target in another block; when agents use them, give every block the definitions.
 */
export function createBlocks() {
  let whole = '';
  let done: string[] = [];
  /** The whole lines of the last block, and the line that is still being written. */
  let open = '';
  let line = '';
  let hasWords = false;
  /** A blank line has ended what stood there; whether a new block begins is for the next line to say. */
  let mayCut = false;
  let fence: { sign: string; length: number } | null = null;
  let isComment = false;
  let holder: { name: string; depth: number } | null = null;
  /** Where the text of the current list item begins. */
  let list: number | null = null;

  function reset(): void {
    [whole, done, open, line, hasWords, mayCut, fence, isComment, holder, list] = ['', [], '', '', false, false, null, false, null, null];
  }

  function judge(isWhole: boolean): void {
    if (!line.trim()) return;
    if (list !== null && !isWhole && halfMarker.test(line)) return;
    mayCut = false;
    // Indented, it may belong to the list or to code; a marker goes on with the list.
    if (/^\s/.test(line) || (list !== null && marker.test(line))) return;
    done.push(open);
    [open, hasWords, list] = ['', false, null];
  }

  function endLine(): void {
    const text = line.trim();
    const indent = line.search(/\S/) < 0 ? 0 : line.slice(0, line.search(/\S/)).replaceAll('\t', '    ').length;
    if (fence) {
      if (indent < 4 && text.length >= fence.length && text === fence.sign.repeat(text.length)) fence = null;
    } else if (isComment) isComment = !text.includes('-->');
    else if (holder) weigh(holder, text);
    else if (!text) mayCut = hasWords;
    else begin(text, indent);
    hasWords ||= text !== '';
    open += line;
    line = '';
  }

  function begin(text: string, indent: number): void {
    // Whatever a list item holds ends with the item.
    if (list !== null && indent >= list) return;
    if (indent > 3) return;
    if (endsList.test(text)) {
      list = null;
      return;
    }
    const mark = text.match(marker);
    if (mark) {
      const space = mark[2]!.length;
      list = indent + mark[1]!.length + (space >= 1 && space <= 4 ? space : 1);
      return;
    }
    const sign = text.match(/^(`{3,})[^`]*$|^(~{3,})|^(\$\$)$/)?.slice(1).find(Boolean);
    if (sign) [fence, list] = [{ sign: sign[0]!, length: sign.length }, null];
    else if (text.startsWith('<!--')) [isComment, list] = [!text.includes('-->'), null];
    else {
      const name = text.match(/^<([a-z]+)\b/i)?.[1]?.toLowerCase();
      if (!name || !holders.has(name)) return;
      list = null;
      weigh((holder = { name, depth: 0 }), text);
    }
  }

  function weigh(it: { name: string; depth: number }, text: string): void {
    const count = (start: string) => text.match(new RegExp(`${start}${it.name}\\b`, 'gi'))?.length ?? 0;
    it.depth += count('<') - count('</');
    if (it.depth <= 0) holder = null;
  }

  function add(piece: string): void {
    whole += piece;
    for (let from = 0; from < piece.length; ) {
      const end = piece.indexOf('\n', from) + 1;
      line += piece.slice(from, end || undefined);
      if (mayCut) judge(end > 0);
      if (!end) return;
      endLine();
      from = end;
    }
  }

  return {
    add,
    /** The same for a text that is given whole each time. */
    set(text: string): void {
      if (!text.startsWith(whole)) reset();
      add(text.slice(whole.length));
    },
    /** Joined they are the text. */
    read: (): string[] => (open || line ? [...done, open + line] : [...done]),
  };
}
