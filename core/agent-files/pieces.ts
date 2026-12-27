/** The one thing JSON and TOML have in common: a list of pieces between two brackets, with commas and comments. */

export interface Piece {
  start: number;
  end: number;
  /** Where the comma behind it stands. */
  comma: number | null;
}
export interface Bracket {
  /** From the opening bracket to behind the closing one. */
  start: number;
  end: number;
  pieces: Piece[];
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;
const indentAt = (text: string, at: number) => /^[ \t]*/.exec(text.slice(lineStart(text, at), at))![0];
const isFirstOnLine = (text: string, at: number) => /^[ \t]*$/.test(text.slice(lineStart(text, at), at));
/** The end of the line, if nothing but a comment comes before it. */
const restOfLine = /[ \t]*(?:(?:\/\/|#)[^\n]*|\/\*(?:(?!\*\/)[^\n])*\*\/[ \t]*)?(?=\n|$)/y;
function endOfLine(text: string, at: number): number | null {
  restOfLine.lastIndex = at;
  return restOfLine.exec(text) ? restOfLine.lastIndex : null;
}

export const splice = (text: string, start: number, end: number, by: string) => text.slice(0, start) + by + text.slice(end);

/** `write` gives the new piece, for a line of its own with this indentation or, with null, for the line of the others. */
export function addPiece(text: string, { start, end, pieces }: Bracket, unit: string, breaks: boolean, write: (indent: string | null) => string): string {
  const last = pieces.at(-1);
  const outer = /^[ \t]*/.exec(text.slice(lineStart(text, start)))![0];
  if (!last) {
    const inside = text.slice(start + 1, end - 1);
    if (!breaks && !inside.includes('\n')) return splice(text, start + 1, end - 1, write(null));
    return splice(text, start + 1 + inside.trimEnd().length, end - 1, `\n${outer}${unit}${write(outer + unit)}\n${outer}`);
  }
  const behind = last.comma === null ? last.end : last.comma + 1;
  const lineEnd = endOfLine(text, behind);
  const isOwn = isFirstOnLine(text, last.start) && lineEnd !== null;
  const indent = indentAt(text, last.start);
  const added = isOwn ? `\n${indent}${write(indent)}${last.comma === null ? '' : ','}` : ` ${write(null)}`;
  const at = isOwn ? lineEnd : behind;
  return splice(text, last.end, at, `${last.comma === null ? ',' : ''}${text.slice(last.end, at)}${added}`);
}

export function removePiece(text: string, { start, end, pieces }: Bracket, index: number): string {
  const piece = pieces[index]!;
  const before = pieces[index - 1];
  const after = pieces[index + 1];
  const behind = piece.comma === null ? piece.end : piece.comma + 1;
  const lineEnd = endOfLine(text, behind);
  const isOwn = isFirstOnLine(text, piece.start) && lineEnd !== null;
  const loses = !after && piece.comma === null && before?.comma != null ? before.comma : null;
  let from = piece.start;
  let to = after?.start ?? behind;
  if (isOwn) {
    from = lineStart(text, piece.start);
    to = Math.min(lineEnd + 1, end - 1);
  } else if (!after && before) from = before.comma! + 1;
  let left = splice(text, from, to, '');
  if (loses !== null) left = splice(left, loses, loses + 1, '');
  const inside = left.slice(start + 1, left.length - (text.length - end) - 1);
  return pieces.length === 1 && inside.trim() === '' ? splice(left, start + 1, start + 1 + inside.length, '') : left;
}
