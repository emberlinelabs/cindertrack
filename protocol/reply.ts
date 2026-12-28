/** What a message answers: an answer of the agent, or earlier words of the person. */
export interface Reply {
  /** The first row of it. */
  itemId: string;
  who: 'agent' | 'person';
  begins: string;
  /** Left out: `begins` is all of it. */
  ends?: string | undefined;
}

const mostBegins = 80;
const mostEnds = 60;
const form = /^\[Replying to (your|my) message that begins "(.+?)"(?: and ends "(.+?)")? \(([^()\n]+)\)(; [^\]\n]+)?\](?:\n\n|\n?$)/;
const atEnd = '; it stands whole at the end';
const [opens, closes] = ['\n\n<earlier_message>\n', '\n</earlier_message>'];

/** Names what is answered by its first and last words: `text` is all of it. */
export function replyTo(itemId: string, who: Reply['who'], text: string): Reply {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= mostBegins + mostEnds) return { itemId, who, begins: line };
  // Not in the middle of a word, where words have spaces between them, nor of a sign that is two.
  const begins = line.slice(0, mostBegins).replace(/ \S{0,20}$|[\uD800-\uDBFF]$/, '');
  return { itemId, who, begins, ends: line.slice(-mostEnds).replace(/^\S{0,20} |^[\uDC00-\uDFFF]/, '') };
}

const named = ({ itemId, who, begins, ends }: Reply, more = '') =>
  `[Replying to ${who === 'agent' ? 'your' : 'my'} message that begins "${begins}"${ends === undefined ? '' : ` and ends "${ends}"`} (${itemId})${more}]\n\n`;

/**
 * A message as the agent gets it, and as its row has it: one line says what it answers, which costs the same however long that is. It stands in the
 * text itself, for a chat that went on in the agent's own program is laid beside our rows by what was said.
 */
export const withReply = (reply: Reply, words: string): string => named(reply) + words;

/** The same for an agent that does not have it any more: all of it goes along, behind the words, or as a file of this name. */
export const withAnswered = (reply: Reply, words: string, whole: { text: string } | { file: string }): string =>
  'file' in whole ? named(reply, `; it goes along as the file "${whole.file.replace(/[\]\n]/g, ' ')}"`) + words : named(reply, atEnd) + words + opens + whole.text + closes;

/** What a message answers and its own words; null: it is no reply. `isWhole`: what it answers goes along. */
export function replyIn(text: string): { reply: Reply; words: string; isWhole: boolean } | null {
  const [all, whose, begins, ends, itemId, more] = form.exec(text) ?? [];
  if (all === undefined) return null;
  const rest = text.slice(all.length);
  const end = more === atEnd ? rest.indexOf(opens) : -1;
  return { reply: { itemId: itemId!, who: whose === 'your' ? 'agent' : 'person', begins: begins!, ...(ends !== undefined && { ends }) }, words: end < 0 ? rest : rest.slice(0, end), isWhole: more !== undefined };
}
/** Its own words alone. */
export const wordsOf = (text: string): string => replyIn(text)?.words ?? text;
/** The message with other words, which still answers the same. */
export const reworded = (text: string, words: string): string => {
  const its = replyIn(text);
  return its ? withReply(its.reply, words) : words;
};
