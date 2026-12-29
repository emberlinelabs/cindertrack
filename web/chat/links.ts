import type { Item } from '../../protocol/items.ts';
import { idBeside } from '../../protocol/machines.ts';
import { forBrowser } from '../live/key.ts';

export interface FilePlace {
  path: string;
  line?: number;
}

/** Letters of every language, also where a mark is a sign of its own, as in the names of macOS. */
const letter = String.raw`\w\p{L}\p{M}\p{N}`;
/** Those of languages that part a word from a path by a space. */
const latin = String.raw`\w\p{Script=Latin}\p{M}`;
const name = String.raw`[${letter}@+()[\]$-][${letter}@.+()[\]$-]*`;
const ending = String.raw`\.[a-z]\w{0,9}`;
const line = String.raw`(?::(\d+)(?:[:-]\d+)?|#L(\d+)(?:-L?\d+)?)?`;
/** The name itself has a space only where the path says where it begins: else it may be a command with two files. */
const whole = new RegExp(String.raw`^(?:file:\/\/(?=\/))?((?:~?\/|\.{1,2}\/)(?:[${letter}@.+()[\]$ -]+\/)*${name}(?:[ \u202f]${name})*|(?:[${letter}@.+()[\]$ -]+\/)*${name})${line}$`, 'iu');
/** In prose only what has a folder and an ending: "and/or" is no file. */
export const pathsInProse = new RegExp(String.raw`(?<![${latin}/:.@~-])((?:~?\/|\.{1,2}\/)?(?:[${latin}@.+$-]+\/)+[${latin}@.+$-]*${ending})${line}(?![${latin}/])`, 'giu');
const isSite = /^(?:www\.|[\w-]+\.(?:com|org|net|dev|io|app|vn|ai)\/)/i;

/** The files this chat has touched: they are there, so a bare name of one can be pressed too. */
export function filesNamed(rows: Item[]): Map<string, string> {
  const byName = new Map<string, string>();
  for (const row of rows) {
    if (row.kind !== 'act') continue;
    const { act } = row.body;
    const paths = act.kind === 'change' ? act.files.map((file) => file.path) : act.kind === 'read' ? [act.path] : [];
    for (const path of paths) byName.set(nameOf(path), path);
  }
  return byName;
}

/** What `text` names as a file, with its line; null when it is none, or a bare name nobody here has touched. */
export function fileIn(text: string, named: ReadonlyMap<string, string> = new Map()): FilePlace | null {
  const found = text.trim().match(whole);
  if (!found) return null;
  const path = found[1]!;
  const at = Number(found[2] ?? found[3]);
  const known = named.get(nameOf(path));
  const isKnown = known !== undefined && (known === path || known.endsWith(`/${path.replace(/^\.\//, '')}`));
  if (!isKnown && (!path.includes('/') || isSite.test(path) || !new RegExp(`${ending}$`, 'i').test(path))) return null;
  return { path: isKnown ? known : path, ...(at > 0 && { line: at }) };
}

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1) || path;

/** A path as one says it inside the project: `src/home/ring.ts`; outside of it the whole. */
export function within(path: string, folder: string | undefined): string {
  return folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path;
}
/** Tells whether two paths name one file, however they are written, and is no path to ask for: whose home "~" is, only the core knows. */
export function onePlace(path: string, folder = ''): string {
  const parts: string[] = [];
  for (const part of (/^(?:[\\/~]|[a-z]:)/i.test(path) ? path : `${folder}/${path}`).replace(/^\/(?:Users|home)\/[^/]+(?=\/)/, '~').split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
}
/** False while the folder is not known: nothing is called strange on a guess. */
export function isOutside(path: string, folder: string | undefined): boolean {
  if (!/^(?:[\\/~]|[a-z]:)/i.test(path)) return path.startsWith('../');
  return Boolean(folder) && !(path.startsWith(folder!) && /^[\\/]/.test(path.slice(folder!.length)));
}
export function folderOf(path: string,folder: string | undefined): string {
  const inside = within(path, folder);
  return inside.includes('/') ? inside.slice(0, inside.lastIndexOf('/')) || '/' : '';
}

/** Where an address leads, as a person can judge it; null for what is no address of the web or of mail. */
export function leadsTo(address: string): { href: string; host: string } | null {
  try {
    const url = new URL(address);
    if (url.protocol === 'mailto:') return { href: url.href, host: url.pathname };
    // Letters of other alphabets that look like ours come out as xn--.
    return url.protocol === 'https:' || url.protocol === 'http:' ? { href: url.href, host: url.host.replace(/^www\./, '') } : null;
  } catch {
    return null;
  }
}

/** Where the page gets a file the core keeps from: its last folder is the chat, as it is called where it lives. `beside`: something of that computer. */
export function keptAt(path: string, beside: string): string {
  const [chat = '', name = ''] = path.split(/[\\/]/).slice(-2);
  return forBrowser(`/api/chats/${encodeURIComponent(idBeside(beside, chat))}/files/${encodeURIComponent(name)}`);
}
const kept = /[\\/]files[\\/][a-z0-9]{12}[\\/][a-z0-9]{12}(?:\.[a-z0-9]{1,8})?$/;
/** The same for a path that may be of any file: null when it is not one that went with a message, nor a picture the core has kept. */
export const addressOfKept = (path: string, beside: string): string | null => (kept.test(path) ? keptAt(path, beside) : null);
/** Where the page gets a file from. A path may be whole, or begin in the folder the chat works in. */
export const fileAddress = ({ chatId, projectId }: { chatId: string; projectId: string }, path: string): string =>
  addressOfKept(path, chatId) ?? forBrowser(`/api/projects/${encodeURIComponent(projectId)}/files/bytes?${new URLSearchParams({ chat: chatId, path })}`);

/** The language of a file by its name, as grammars are called. */
export function languageOf(path: string): string {
  const name = nameOf(path).toLowerCase();
  if (name === 'dockerfile') return 'docker';
  if (name === 'makefile') return 'make';
  const ending = name.slice(name.lastIndexOf('.') + 1);
  return ({ htm: 'html', h: 'c', hpp: 'cpp', cc: 'cpp', mts: 'ts', cts: 'ts', ex: 'elixir', exs: 'elixir', svg: 'xml', plist: 'xml', env: 'dotenv', txt: '' } as Record<string, string>)[ending] ?? ending;
}
