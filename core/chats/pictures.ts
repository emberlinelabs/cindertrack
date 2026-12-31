import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { AgentEvent, Attachment } from '../../protocol/events.ts';
import { chatFolderIn } from '../closed.ts';
import type { Grounds } from '../files/grounds.ts';
import { pictureType } from '../files/read.ts';
import { plain } from '../plain.ts';
import type { Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { Files } from './files.ts';
import type { StartPorts } from './start.ts';

/** For a question. One that cannot be shown has no bytes: its `path` is an address of the web, or empty, and its name is what the agent wrote. */
export type Picture = Attachment & { caption?: string };
type AskEvent = Extract<AgentEvent, { type: 'ask' }>;

const most = 30;
const mostBytes = 20 * 1024 * 1024;

const fenced = /^ {0,3}(`{3,}|~{3,})[^\n]*(?:\n(?! {0,3}\1)[^\n]*)*(?:\n {0,3}\1[^\n]*)?/gm;
const inCode = /(?<!`)(`+)(?!`)(?:[^\n]|\n(?!\s*\n))*?(?<!`)\1(?!`)/g;
const heading = /^ {0,3}#{1,6}[ \t](?=(?<heading>[^\n]*))/;
/**
 * `![alt](place "title")`, also with spaces and round brackets in the place, as agents write them, and `![alt][name]`. How long each part may be
 * keeps a text of nothing but beginnings from taking for ever. One written out whole (`data:`) is long, and has no space in it.
 */
const picture = /(?<!\\)!\[(?<alt>(?:\\.|[^\]\\]){0,500})\](?:\([ \t]*(?<place><[^<>\n]{1,1000}>|data:image\/(?:[^\s()<>]|\([^\s()<>]{0,200}\)){1,500000}|(?:[^()\n]|\([^()\n]{0,200}\)){1,1000}?)(?:[ \t]+(?:"[^"\n]{0,500}"|'[^'\n]{0,500}'))?[ \t]*\)|\[(?<name>[^\]\n]{0,200})\])/;
const definition = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(<[^<>\n]+>|\S+)/gm;
const either = new RegExp(`${heading.source}|${picture.source}`, 'gm');

const bare = (text: string) => text.replace(/^<(.*)>$/, '$1');
const inWords = (markdown: string) => plain(markdown.replace(/[*_`]|\\(?=[!-/:-@[-`{-~])/g, ''), 200);

/** The pictures in what an agent wrote, in its order, each once: where they lie as it is written there, and under what they stand. */
export function picturesIn(texts: string[]): { path: string; caption?: string }[] {
  const found = new Map<string, string>();
  let above = '';
  for (const text of texts) {
    const shown = text.replaceAll('\r\n', '\n').replace(fenced, '').replace(inCode, (code) => ' '.repeat(code.length));
    const names = new Map([...shown.matchAll(definition)].map(([, name, place]) => [name!.toLowerCase(), place!]));
    for (const { groups } of shown.matchAll(either)) {
      if (groups!.heading !== undefined) {
        above = inWords(groups!.heading.replace(new RegExp(picture, 'g'), '$<alt>').replace(/[ \t]#+[ \t]*$/, ''));
        continue;
      }
      const { alt = '', place, name } = groups!;
      const where = bare(place ?? names.get((name || alt).toLowerCase()) ?? '');
      if (where && !found.get(where)) found.set(where, inWords(alt) || above);
    }
  }
  return [...found].map(([where, caption]) => ({ path: where, ...(caption && { caption }) }));
}

const svg = /^\uFEFF?(?:\s|<\?(?:(?!\?>)[^])*\?>|<!--(?:(?!-->)[^])*-->|<!DOCTYPE[^>[]*(?:\[[^\]]*\]\s*)?>)*<svg[\s>]/i;

/** By what is in it, never by its name: a key that is called a picture is none. */
function kindOf(data: Buffer): { ending: string; mime: string } | null {
  const head = data.toString('latin1', 0, 12);
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return { ending: '.png', mime: 'image/png' };
  if (head.startsWith('\xff\xd8\xff')) return { ending: '.jpg', mime: 'image/jpeg' };
  if (/^GIF8[79]a/.test(head)) return { ending: '.gif', mime: 'image/gif' };
  if (/^RIFF[^]{4}WEBP/.test(head)) return { ending: '.webp', mime: 'image/webp' };
  return svg.test(data.toString('utf8', 0, 4096)) ? { ending: '.svg', mime: 'image/svg+xml' } : null;
}

/** What an address with everything in it holds; null: it is none, or broken. */
function dataIn(written: string): Buffer | null {
  const [, how, body] = /^data:(image\/[^,]*),([^]*)$/i.exec(written) ?? [];
  if (how === undefined || body === undefined) return null;
  try {
    return /;base64$/i.test(how) ? Buffer.from(decodeURIComponent(body), 'base64') : Buffer.from(decodeURIComponent(body));
  } catch {
    return null;
  }
}

const real = (file: string): string | null => {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return null;
  }
};
const isBelow = (folder: string | null, file: string) => folder !== null && file.startsWith(folder + path.sep);

/** Copies of what a person has to see before they choose, made at the moment they are asked: so that every device can show it, and it does not change or vanish. */
export function picturesOn({ store, files, home, grounds, accountPlace }: { store: Store; files: Pick<Files, 'folderOf'>; home: string; grounds: Grounds } & Pick<StartPorts, 'accountPlace'>) {
  /** Agents write what strangers tell them to. Nothing of these places may come to a screen that way, but for the folders of chats, and what the agent of this one made in the home of its account. */
  function mayShow(file: string, { adapter, options }: Chat): boolean {
    if (!grounds.has(file) && !grounds.temporary.some((folder) => isBelow(real(folder), file))) return false;
    const own = [home, path.join(homedir(), '.cindertrack')].map(real);
    const isOfChats = own.some((folder) => folder && chatFolderIn(folder, file));
    const isOfAccount = accountPlace?.(adapter, options.account)?.open.some((folder) => isBelow(real(path.join(home, folder)), file));
    return !isBelow(real(path.join(homedir(), '.ssh')), file) && (isOfChats || isOfAccount || !own.some((folder) => isBelow(folder, file)));
  }

  /** Where it really lies, all links followed. */
  function find(written: string, folder: string): string | null {
    const unescaped = written.replace(/\\(?=[!-/:-@[-`{-~])/g, '');
    for (const read of [() => written, () => unescaped, () => decodeURIComponent(unescaped)]) {
      try {
        const place = read();
        const file = /^file:/i.test(place) ? fileURLToPath(place) : place.replace(/^~(?=\/)/, () => homedir());
        const found = real(path.resolve(folder, file));
        if (found) return found;
      } catch {
        // No address, or not written as one.
      }
    }
    return null;
  }

  function read(file: string): Buffer | null {
    let handle;
    try {
      // A pipe would hold everybody up for ever.
      handle = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW);
      const its = fs.fstatSync(handle);
      return its.isFile() && its.size <= mostBytes ? fs.readFileSync(handle) : null;
    } catch {
      return null;
    } finally {
      if (handle !== undefined) fs.closeSync(handle);
    }
  }

  function keep(chatId: string, written: string, caption = ''): Attachment | null {
    const chat = store.chats.get(chatId)!;
    const inside = dataIn(written);
    const file = inside ? null : find(written, chat.folder);
    const data = inside ?? (file && mayShow(file, chat) && read(file));
    const kind = data && kindOf(data);
    if (!data || !kind) return null;
    // The same picture has the same name each time: asked again, or told again after a restart, there is one copy.
    const name = BigInt(`0x${createHash('sha256').update(`${file ?? ''}\0`).update(data).digest('hex')}`).toString(36).padStart(12, '0').slice(-12);
    const copy = path.join(files.folderOf(chatId), `${name}${kind.ending}`);
    if (fs.statSync(copy, { throwIfNoEntry: false })?.size !== data.length) fs.writeFileSync(copy, data, { mode: 0o600 });
    return { name: file ? path.basename(file) : `${plain(caption.replace(/[/\\]/g, ' '), 60) || 'picture'}${kind.ending}`, mime: kind.mime, path: copy, bytes: data.length };
  }

  function keepOrName(chatId: string, written: string, caption?: string): Attachment {
    const isAddress = /^https?:/i.test(written);
    // Nobody reads what stands behind the comma.
    const name = plain(/^data:/i.test(written) ? written.split(',', 1)[0]! : written, 200);
    return (!isAddress && keep(chatId, written, caption)) || { name, mime: pictureType(written) ?? 'image/png', path: isAddress ? written : '', bytes: 0 };
  }

  /** What the agent gave with a question, and after it what it showed in its words since the person last wrote, the latest of it. */
  function withShown(chatId: string, given: Picture[], alsoSaid: string[] = []): Picture[] {
    const all = new Map<string, Picture>();
    const add = (its: Picture) => {
      const key = its.path || its.name;
      const known = all.get(key);
      if (!known) all.set(key, its);
      else if (its.caption) known.caption ??= its.caption;
    };
    given.forEach(add);
    const shown = picturesIn([...store.agentWords(chatId), ...alsoSaid]);
    for (const { path: written, caption } of shown.slice(Math.max(0, shown.length - Math.max(0, most - all.size)))) add({ ...keepOrName(chatId, written, caption), ...(caption && { caption }) });
    return [...all.values()];
  }

  return {
    /** `written`: as the agent wrote it, from the folder of its chat on. Null: it cannot be shown. */
    keep,
    withShown,
    /** The question as it comes into the rows. */
    addTo(chatId: string, event: AskEvent): AskEvent {
      const { ask } = event;
      if (ask.kind !== 'question' && ask.kind !== 'plan') return event;
      const copyOf = <T extends Picture>(its: T): T => ({ ...its, ...keepOrName(chatId, its.path) });
      const pictures = withShown(chatId, (ask.pictures ?? []).slice(0, most).map(copyOf), ask.kind === 'plan' ? [ask.text] : []);
      const more = pictures.length > 0 && { pictures };
      if (ask.kind === 'plan') return { ...event, ask: { ...ask, ...more } };
      const questions = ask.questions.map((question) => ({
        ...question,
        options: question.options.map((option) => (option.picture ? { ...option, picture: copyOf(option.picture) } : option)),
      }));
      return { ...event, ask: { ...ask, questions, ...more } };
    },
  };
}
export type Pictures = ReturnType<typeof picturesOn>;
