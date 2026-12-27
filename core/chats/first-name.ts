import { plain } from '../plain.ts';

/** `/review`, `/goal`: an order to the agent's program, not a part of a file's address. */
const command = /^\/([\w:-]+)(?=\s|$)\s*/;
const wrapped = /^([("'`[<@]*)(.*?)([)"'`\]>,;:.!?]*)$/;

/** The part of an address that says something: the file, the page, else the house. */
function shortOf(word: string): string {
  const [, before = '', inner = '', after = ''] = wrapped.exec(word) ?? [];
  const address = /^(?:https?:\/\/|www\.)/i.test(inner) ? URL.parse(/^www/i.test(inner) ? `https://${inner}` : inner) : null;
  // `</div>` is none.
  const isPath = !before.includes('<') && (/^(?:~|\.{1,2})?[\\/][^\\/]/.test(inner) || /^[A-Za-z]:[\\/]/.test(inner) || /[\\/].*[\\/]/.test(inner) || /[\\/][^\\/]*\.\w+$/.test(inner));
  if (!address && !isPath) return word;
  const last = (address ? address.pathname : inner).split(/[\\/]/).filter(Boolean).at(-1);
  return before.replaceAll('@', '') + (last ?? address?.hostname.replace(/^www\./, '') ?? '') + after;
}

/** A name made of the first message alone: its first line, without the order to a program, without addresses and marks. */
export function firstName(text: string, files: string[] = []): string {
  const order = command.exec(text.trim());
  const said = text.trim().replace(command, '').replace(/```[\s\S]*?(?:```|$)/g, ' ');
  // A line that ends in a comma goes on in the next.
  const line = said.replace(/,\s*\n\s*/g, ', ').split('\n').map((one) => one.replace(/^\s*(?:#+|[-*>]|\d+\.)\s+/, '').replace(/[`*]/g, '').trim()).find(Boolean) ?? '';
  const name = plain(line.split(/\s+/).map(shortOf).join(' '), 60).replace(/(?<![.…])[.,:;]$/, '');
  return name || plain(files[0] ?? '', 60) || order?.[1] || plain(text, 60);
}
