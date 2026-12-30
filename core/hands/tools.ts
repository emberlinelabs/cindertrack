import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { changeOf } from '../../adapters/planned.ts';
import { keptWhole } from '../../adapters/whole.ts';
import { mostPicture, type Act, type Output } from '../../protocol/events.ts';
import { tool, type Answer, type Tool } from '../agent-tools/tools.ts';
import { decode } from '../files/encoding.ts';
import { within } from '../files/places.ts';
import { pictureType } from '../files/read.ts';
import type { Chat } from '../store/chats.ts';
import type { Far, FarPlace } from './far.ts';
import { FarFault, type FarFile } from './files.ts';
import { fits } from './find.ts';
import { isWithin, type HandsLeave } from './leave.ts';
import { Away } from './reach.ts';

/** What was really done over there for a call: the talk shows that in the place of the agent's own line. */
export interface Done {
  act: Act;
  output?: Output;
}
export interface RemotePorts {
  far: Pick<Far, 'at'>;
  may: HandsLeave;
  /** Where the files of a chat lie here: what was attached to its messages, and outputs that were too long. */
  folderOf(chatId: string): string;
  /** Milliseconds after which the agent of a chat hears no answer any more; null: it waits. */
  patienceOf(chat: Chat): Promise<number | null>;
  did(chatId: string, name: string, input: unknown, done: Done): void;
}

const name = z.string().min(1).max(4096);
const mostLines = 2000;
/** Letters of one page of a file, and of one line of it. */
const mostText = 30_000;
const mostLine = 2000;
const mostEntries = 500;
const mostHits = 100;
const mostNames = 200;
/** Of what a command prints the agent gets the beginning and the end. */
const [atFirst, atLast] = [4_000, 12_000];
const mostKept = 8 * 1024 * 1024;
const seconds = { standard: 120, most: 3600 };

const yes = (text: string): Answer => ({ ok: true, text });
const no = (text: string): Answer => ({ ok: false, text });
const count = (many: number, one: string, more = `${one}s`) => `${many} ${many === 1 ? one : more}`;
const shortened = (line: string) => (line.length > mostLine ? `${line.slice(0, mostLine)}… (${line.length - mostLine} more letters)` : line);

/** A part of a text with the numbers of its lines, and how to have the rest. */
function pageOf(title: string, text: string, from: number, most: number): Answer {
  if (text === '') return yes(`${title} is empty.`);
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
  if (from > lines.length) return no(`${title} has only ${count(lines.length, 'line')}.`);
  const shown: string[] = [];
  let letters = 0;
  for (const line of lines.slice(from - 1, from - 1 + most)) {
    const one = `${from + shown.length}\t${shortened(line)}`;
    if (shown.length > 0 && (letters += one.length + 1) > mostText) break;
    shown.push(one);
  }
  const to = from + shown.length - 1;
  const rest = to < lines.length ? `\n(Lines ${from} to ${to} of ${lines.length}. Go on with offset ${to + 1}.)` : from > 1 ? `\n(The end: ${count(lines.length, 'line')}.)` : '';
  return yes(shown.join('\n') + rest);
}

/** Collects what a command prints: all of it up to a limit, and always its end. */
function printing() {
  const pieces: Buffer[] = [];
  let kept = 0;
  let [end, all] = [Buffer.alloc(0), 0];
  return {
    hear(piece: Buffer): void {
      all += piece.length;
      if (kept < mostKept) pieces.push(piece), (kept += piece.length);
      else end = Buffer.concat([end, piece]).subarray(-4 * atLast);
    },
    text: () => `${Buffer.concat(pieces)}${end.length > 0 ? `\n[… ${count(all - kept - end.length, 'byte')} left out …]\n${end}` : ''}`,
  };
}

/** The beginning and the end of a long output. `where`: the file that has all of it. */
function cutOf(text: string, where: string | null): string {
  if (text.length <= atFirst + atLast + 500) return text;
  const [head, tail] = [text.slice(0, atFirst), text.slice(-atLast)];
  const [first, last] = [head.slice(0, head.lastIndexOf('\n') + 1) || head, tail.slice(tail.indexOf('\n') + 1) || tail];
  return `${first}\n[… ${text.length - first.length - last.length} letters left out${where ? `. All of it: remote_read ${where}` : ''} …]\n\n${last}`;
}

/** Text as the bytes it is in a file, each as one letter: so what is no UTF-8 in it stays as it is. */
const asBytes = (text: string) => Buffer.from(text, 'utf8').toString('latin1');
const placesOf = (all: string, part: string): number[] => {
  const places: number[] = [];
  for (let at = all.indexOf(part); at >= 0; at = all.indexOf(part, at + part.length)) places.push(at);
  return places;
};
const lineAt = (all: string, at: number) => all.slice(0, at).split('\n').length;

/** The tools of an agent whose project lies on another computer: the only ones it has for files and commands. */
export function remoteTools({ far, may, folderOf, patienceOf, did }: RemotePorts): { tools: Tool[]; stop(chatId: string): void } {
  const atWork = new Map<string, Set<AbortController>>();
  /** What each chat has read or written, as it was then: only that may be written over. After a restart it is read once more. */
  const seen = new Map<string, Map<string, string>>();
  const note = (chat: Chat, { real, hash }: Pick<FarFile, 'real' | 'hash'>) => void (seen.get(chat.id) ?? seen.set(chat.id, new Map()).get(chat.id)!).set(real, hash);

  /** Words for the agent: what is the case, and what it can do now. */
  function said(error: unknown, about: string, { machine, root }: { machine: string; root: string }, changes = false): Answer {
    if (error instanceof Away) {
      if (!error.hasBegun) return no(`${machine} is out of reach just now, so nothing was done. Try again in a moment; if it stays so, end your turn and say so.`);
      return no(`The line to ${machine} broke in the middle of this${changes ? `, so nobody knows whether ${about} was written. Read it first` : '. Try again'}.`);
    }
    if (!(error instanceof FarFault)) throw error;
    switch (error.why) {
      case 'missing': return no(`There is no "${about}" in ${root} on ${machine}. remote_find with "glob" finds files by their name.`);
      case 'no-project': return no(`The folder of the project, ${root}, is not on ${machine} any more. Tell the person.`);
      case 'denied': return no(`The account on ${machine} may not do this with "${about}".`);
      case 'theirs': return no(`"${about}" belongs to another account on ${machine}. Written in this way it would change its owner, so nothing was done.`);
      case 'folder': return no(`"${about}" is a folder.`);
      case 'no-folder': return no(`"${about}" is no folder.`);
      case 'no-file': return no(`"${about}" is no ordinary file.`);
      case 'too-large': return no(`"${about}" is over 10 MB. Look at a part of it with remote_run, such as sed -n '1,200p', or search it with remote_find.`);
      case 'changed':
      case 'exists': return no(`"${about}" was changed by somebody else in the meantime, so nothing was written. Read it again and make your change anew.`);
      case 'linked': return no(`"${about}" has several names on that disk (hard links), and writing it in this way would part them. Nothing was written; use remote_run if it has to be.`);
      case 'broken': return no(`It holds a zero byte or did not arrive whole, so nothing was written.`);
      case 'no-sum': return no(`${machine} has none of sha256sum, shasum and openssl, so nobody could tell whether a file changed meanwhile. Nothing was written; use remote_run.`);
      case 'pattern': return no(`"pattern" is no valid extended regular expression${error.message === 'pattern' ? '' : `: ${error.message}`}. Put a \\ before signs that are meant as they are.`);
      default: return no(`${machine} said: ${error.message.slice(0, 500)}`);
    }
  }

  /** Looks at what is wanted in the project, and outside of it if the person lets it go there. An answer: they do not, or a rule of theirs speaks against it. */
  async function reaching<T extends object>(chat: Chat, place: FarPlace, gone: AbortSignal, work: (agreed: string) => Promise<T>): Promise<T | Answer> {
    const refused = (real: string) => may.file(chat, { kind: 'read', path: real }, real, spot(place), gone);
    try {
      const its = await work('');
      const why = 'real' in its ? await refused(its.real as string) : null;
      return why === null ? its : no(why);
    } catch (error) {
      if (!(error instanceof FarFault) || error.why !== 'outside') throw error;
      const why = await refused(error.real);
      return why === null ? work(error.real) : no(why);
    }
  }
  const isAnswer = (one: object): one is Answer => 'ok' in one;
  const spot = ({ root, system }: FarPlace) => ({ project: root, home: system.home });

  /** A file of the chat that lies here: an attachment, or an output that was too long. */
  function ownFile(chat: Chat, asked: string): string | null {
    if (!path.isAbsolute(asked)) return null;
    try {
      const real = realpathSync(asked);
      const its = [folderOf(chat.id), ...(chat.start?.moreFolders ?? [])].map((one) => realpathSync(one));
      return its.some((folder) => within(folder, real)) ? real : null;
    } catch {
      return null;
    }
  }

  function shownFile(title: string, bytes: Buffer, { offset, limit }: { offset?: number | undefined; limit?: number | undefined }): Answer {
    const mime = pictureType(title);
    if (mime && mime !== 'image/svg+xml') return bytes.length > mostPicture.bytes ? no(`The picture "${title}" is too large to be shown.`) : { ok: true, text: `The picture ${title}, ${count(bytes.length, 'byte')}.`, picture: { mime, data: bytes } };
    const read = decode(bytes);
    if (!read) return no(`"${title}" is no text: ${count(bytes.length, 'byte')}.`);
    return pageOf(title, read.text, offset ?? 1, Math.min(limit ?? mostLines, mostLines));
  }

  /** Writes what was worked out, once the person has seen it where they want to. */
  async function put(chat: Chat, place: FarPlace, about: string, before: FarFile | null, after: Buffer, gone: AbortSignal): Promise<{ act: Act; file: FarFile } | Answer> {
    const change = { path: path.posix.resolve(place.root, about), ...changeOf(before && String(before.bytes), String(after)) };
    const act: Act = { kind: 'change', files: [change] };
    const write = async (real: string, agreed: string) => {
      const why = await may.file(chat, act, real, spot(place), gone);
      return why === null ? { act, file: await place.files.write(about, after, before, agreed) } : no(why);
    };
    if (before) return write(before.real, isWithin(place.root, before.real) ? '' : before.real);
    try {
      return await write(path.posix.resolve(place.root, about), '');
    } catch (error) {
      if (!(error instanceof FarFault) || error.why !== 'outside') throw error;
      return write(error.real, error.real);
    }
  }

  const tools = [
    tool({
      name: 'remote_read',
      says: 'Read a file on the other computer, with line numbers, or list a folder.',
      shape: z.object({ path: name.describe('From the project folder, or whole'), offset: z.number().int().min(1).optional().describe('First line'), limit: z.number().int().min(1).optional().describe('Lines') }),
      beside: true,
      async run({ chat, input, gone, inLine }) {
        const own = ownFile(chat, input.path);
        if (own) return shownFile(input.path, readFileSync(own), input);
        // What was sent before it, such as an edit of this very file, comes first.
        await inLine(async () => {});
        const place = far.at(chat.projectId);
        const { offset, limit } = input;
        const to = limit === undefined ? undefined : (offset ?? 1) + limit - 1;
        did(chat.id, 'remote_read', input, { act: { kind: 'read', path: input.path, ...(offset !== undefined && { from: offset }), ...(to !== undefined && { to }) } });
        try {
          const file = await reaching(chat, place, gone, (agreed) => place.files.read(input.path, agreed));
          if (isAnswer(file)) return file;
          note(chat, file);
          return shownFile(input.path, file.bytes, input);
        } catch (error) {
          if (!(error instanceof FarFault) || error.why !== 'folder') return said(error, input.path, place);
          const its = await reaching(chat, place, gone, (agreed) => place.files.list(input.path, agreed)).catch((error) => said(error, input.path, place));
          if (isAnswer(its)) return its;
          const lines = its.entries.sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || (a.name < b.name ? -1 : 1)).map((one) => `${one.name}${one.kind === 'folder' ? '/' : ''}${one.link ? ` -> ${one.link.to}` : ''}`);
          const from = offset ?? 1;
          const shown = lines.slice(from - 1, from - 1 + mostEntries);
          return yes(lines.length === 0 ? `The folder ${input.path} is empty.` : `${shown.join('\n')}${from - 1 + shown.length < lines.length ? `\n(${shown.length} of ${lines.length}. Go on with offset ${from + shown.length}.)` : ''}`);
        }
      },
    }),
    tool({
      name: 'remote_find',
      says: 'Search the files there for a pattern, or list files by name. Leaves out what the repository ignores.',
      shape: z.object({
        pattern: z.string().min(1).max(2000).optional().describe('Extended regular expression, line by line. Left out: only names'),
        glob: z.string().min(1).max(500).optional().describe('Only such files: *.ts, src/**/*.css'),
        path: name.optional().describe('Folder to look in'), ignore_case: z.boolean().optional(),
      }),
      beside: true,
      async run({ chat, input, gone, inLine }) {
        await inLine(async () => {});
        const place = far.at(chat.projectId);
        const { pattern, glob = '', path: folder = '.' } = input;
        did(chat.id, 'remote_find', input, { act: { kind: 'search', query: pattern ?? glob, ...(input.path && { where: input.path }) } });
        try {
          if (pattern === undefined) {
            const all = await reaching(chat, place, gone, (agreed) => place.find.names(folder, agreed));
            if (!Array.isArray(all)) return all;
            const names = all.filter((one) => !glob || fits(one, glob)).sort();
            if (names.length === 0) return yes(`No file${glob ? ` fits ${glob}` : ''}.`);
            return yes(`${names.slice(0, mostNames).map((one) => path.posix.join(folder, one)).join('\n')}${names.length > mostNames ? `\n(${mostNames} of ${names.length}. Narrow it with "glob" or "path".)` : ''}`);
          }
          const found = await reaching(chat, place, gone, (agreed) => place.find.texts(pattern, { place: folder, agreed, files: glob, ignoresCase: input.ignore_case ?? false, most: mostHits }));
          if (isAnswer(found)) return found;
          const wholeOf = (one: string) => path.posix.join(found.from, one);
          const from = (one: string) => (isWithin(place.root, wholeOf(one)) ? path.posix.relative(place.root, wholeOf(one)) : wholeOf(one));
          const hits = found.hits.filter((hit) => !may.isShut(chat, wholeOf(hit.path), spot(place)));
          const left = hits.length < found.hits.length ? '\n(Left out what stands in files of which a rule of the person speaks.)' : '';
          if (hits.length === 0) return yes(`Nothing fits.${left}`);
          return yes(`${hits.map((hit) => `${from(hit.path)}:${hit.line}: ${hit.text.length > 300 ? `${hit.text.slice(0, 300)}…` : hit.text}`).join('\n')}${found.more ? '\n(There are more. Narrow it with "glob" or "path".)' : ''}${left}`);
        } catch (error) {
          return said(error, folder, place);
        }
      },
    }),
    tool({
      name: 'remote_edit',
      says: 'Replace text in a file there. old_string has to stand in it exactly once, or set replace_all.',
      shape: z.object({ path: name, old_string: z.string().min(1), new_string: z.string(), replace_all: z.boolean().optional() }),
      async run({ chat, input, gone }) {
        const place = far.at(chat.projectId);
        const { path: about, replace_all: all = false } = input;
        if (input.old_string === input.new_string) return no('old_string and new_string are the same, so there is nothing to do.');
        try {
          const file = await reaching(chat, place, gone, (agreed) => place.files.read(about, agreed));
          if (isAnswer(file)) return file;
          const before = file.bytes.toString('latin1');
          if (before.includes('\0')) return no(`"${about}" is no UTF-8 text, so nothing was changed.`);
          // The agent never sees how lines end there, so what it writes gets the ends the file has.
          const ends = [(text: string) => asBytes(text), (text: string) => asBytes(text.replace(/\r?\n/g, '\r\n'))];
          const way = ends.find((one) => before.includes(one(input.old_string)));
          if (!way) {
            const first = asBytes(input.old_string.split('\n').find((line) => line.trim() !== '')?.trim() ?? '');
            const near = first === '' ? -1 : before.indexOf(first);
            return no(`old_string does not stand in "${about}" like that, so nothing was changed.${near < 0 ? '' : ` Its first line is at line ${lineAt(before, near)}, but blanks or other lines differ.`} Read that part again, and copy it without the line numbers.`);
          }
          const [old, next] = [way(input.old_string), way(input.new_string)];
          const places = placesOf(before, old);
          if (places.length > 1 && !all) return no(`old_string stands in "${about}" ${places.length} times (lines ${places.slice(0, 10).map((at) => lineAt(before, at)).join(', ')}), so nothing was changed. Give more lines around it, or set replace_all.`);
          const after = Buffer.from(before.split(old).join(next), 'latin1');
          const its = await put(chat, place, about, file, after, gone);
          if (isAnswer(its)) return its;
          note(chat, its.file);
          did(chat.id, 'remote_edit', input, { act: its.act });
          return yes(`Changed "${about}" ${places.length > 1 ? `in ${places.length} places` : `from line ${lineAt(before, places[0]!)} on`}.`);
        } catch (error) {
          return said(error, about, place, true);
        }
      },
    }),
    tool({
      name: 'remote_write',
      says: 'Write a whole file there: a new one, or over one you have read. For a part of a file use remote_edit.',
      shape: z.object({ path: name, content: z.string() }),
      async run({ chat, input, gone }) {
        const place = far.at(chat.projectId);
        const { path: about, content } = input;
        try {
          const before = await reaching(chat, place, gone, (agreed) => place.files.read(about, agreed)).catch((error) => { if (error instanceof FarFault && error.why === 'missing') return null; throw error; });
          if (before && isAnswer(before)) return before;
          if (before && seen.get(chat.id)?.get(before.real) !== before.hash) return no(`There is a file "${about}" already, and you have not read it as it is now. Nothing was written. Read it first, or change a part of it with remote_edit.`);
          const isDos = before !== null && /\r\n/.test(String(before.bytes)) && !/(?<!\r)\n/.test(String(before.bytes));
          const its = await put(chat, place, about, before, Buffer.from(isDos ? content.replace(/\r?\n/g, '\r\n') : content), gone);
          if (isAnswer(its)) return its;
          note(chat, its.file);
          did(chat.id, 'remote_write', input, { act: its.act });
          return yes(`${before ? 'Wrote' : 'Made'} "${about}", ${count(its.file.size, 'byte')}.`);
        } catch (error) {
          return said(error, about, place, true);
        }
      },
    }),
    tool({
      name: 'remote_run',
      says: 'Run a command in the shell of the other computer. Nothing can be typed into it. It ends, with all it started, when its time is over.',
      shape: z.object({ command: z.string().min(1).max(100_000), folder: name.optional().describe('Left out: the project folder'), timeout: z.number().int().min(1).max(seconds.most).optional().describe(`Seconds, ${seconds.standard} if left out`) }),
      async run({ chat, input, gone }) {
        const place = far.at(chat.projectId);
        const { command, folder } = input;
        const act: Act = { kind: 'run', command, folder: path.posix.resolve(place.root, folder ?? '.') };
        did(chat.id, 'remote_run', input, { act });
        const why = await may.command(chat, command, gone, { folder: act.folder!, root: place.root });
        if (why !== null) return no(why);
        const patience = await patienceOf(chat);
        const within = Math.min((input.timeout ?? seconds.standard) * 1000, ...(patience === null ? [] : [patience - 5_000]));
        const printed = printing();
        const began = performance.now();
        const took = () => `after ${Math.max(1, Math.round((performance.now() - began) / 1000))} s`;
        const finish = (first: string, exitCode: number | null, ok = false): Answer => {
          const text = printed.text();
          const whole = text.length > atFirst + atLast + 500 ? keptWhole(path.join(folderOf(chat.id), 'whole'), text) : null;
          const cut = cutOf(text, whole?.path ?? null);
          did(chat.id, 'remote_run', input, { act, output: { text: cut, exitCode, ...(whole && { cut: text.length - cut.length, whole }) } });
          return { ok, text: `${first}${cut.trim() === '' ? ' It printed nothing.' : `\n${cut}`}` };
        };
        try {
          const run = (agreed: string) => place.commands.run(command, { ...(folder !== undefined && { folder }), agreed, within, gone, heard: printed.hear });
          const ran = await reaching(chat, place, gone, run);
          if ('ok' in ran) return ran;
          if (ran.how === 'stopped') return finish(`Stopped ${took()}, before it was over.`, null);
          if (ran.how === 'late') return finish(`Ended ${took()}: its time was over. Give it more with "timeout" if it needs that.`, null);
          return finish(`Exit code ${ran.code} ${took()}.`, ran.code, ran.code === 0);
        } catch (error) {
          if (error instanceof Away && error.hasBegun) return finish(`The line to ${place.machine} broke in the middle of this, so nobody knows whether it was done. Look first, and run it again only if it was not. Until then it had printed:`, null);
          return said(error, folder ?? '.', place);
        }
      },
    }),
  ];
  return {
    tools: tools.map((one) => ({
      ...one,
      async run(call) {
        const mine = new AbortController();
        const its = atWork.get(call.chat.id) ?? atWork.set(call.chat.id, new Set()).get(call.chat.id)!;
        its.add(mine);
        try {
          return await one.run({ ...call, gone: AbortSignal.any([call.gone, mine.signal]) });
        } finally {
          its.delete(mine);
          if (its.size === 0) atWork.delete(call.chat.id);
        }
      },
    })),
    /** The person has stopped the turn. An agent may forget to hang up, and what it began over there would go on. */
    stop: (chatId) => atWork.get(chatId)?.forEach((one) => one.abort()),
  };
}
