import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

import { isWithin } from './fence.ts';
import type { Fields, Places } from './places.ts';
import { isFields } from './server-forms.ts';

/**
 * What a folder brings along that starts by itself once an agent works there, or gives the agent more leave than the person has: hooks, tool
 * servers, plugins, settings. A folder may come from a stranger, so none of it is loaded before the person has agreed to it. Only what is
 * surely words for the agent goes unasked; what cannot be read or understood here counts as something that starts.
 */
export interface Brought {
  /** Stands for exactly what starts: a changed one is another one, and is asked about again. */
  id: string;
  agent: string;
  kind: 'hook' | 'server' | 'plugin' | 'setting';
  name: string;
  runs: string;
  /** From the folder that was looked at. */
  file: string;
}

export const idOf = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);

const largest = 1024 * 1024;
/** Of one agent in one folder; those beyond are told as one. */
const mostFiles = 500;

/** Null: it is not there. What cannot be read whole is told by its size and time, so that it is another one when it changes. */
function textOf(file: string): { text: string; isWhole: boolean } | null {
  try {
    const there = statSync(file);
    if (!there.isFile()) return null;
    if (there.size > largest) return { text: [there.size, there.mtimeMs].join(' / '), isWhole: false };
    const text = readFileSync(file, 'utf8');
    // An agent may know the letters of another encoding, in which we see none.
    return { text, isWhole: !/[\0\uFFFD]/.test(text) };
  } catch (error) {
    return ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '') ? null : { text: `? ${(error as Error).message}`, isWhole: false };
  }
}

/** What is in a file, read again only once it is another one: there may be thousands, and each look asks for all. */
const contents = new Map<string, { stamp: string; content: string }>();
function contentOf(file: string): string {
  try {
    const { mtimeMs, ctimeMs, size, ino } = statSync(file);
    const stamp = [mtimeMs, ctimeMs, size, ino].join();
    const kept = contents.get(file);
    if (kept?.stamp === stamp) return kept.content;
    const content = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (contents.size > 100_000) contents.clear();
    contents.set(file, { stamp, content });
    return content;
  } catch (error) {
    return `? ${(error as Error).message}`;
  }
}

/** Each file in a folder of packages with what is in it; a link by where it leads. */
function packagesIn(folder: string): string[] {
  try {
    const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => !one.isDirectory());
    return files.map((one) => {
      const file = path.join(one.parentPath, one.name);
      return `${path.relative(folder, file)} ${one.isSymbolicLink() ? readlinkSync(file) : contentOf(file)}`;
    }).sort();
  } catch (error) {
    return [`? ${(error as Error).message}`];
  }
}

interface Lying {
  file: string;
  /** It only lies there until the agent runs it. */
  isIdle: boolean;
  /** Where a link leads behind which there is too much to read. */
  leadsTo?: string;
}

/** Of what a link out of the folder leads to. It is read before anybody agreed to anything, and a link may lead to the whole disk. */
const mostOutside = { files: 2000, bytes: 256 * largest };
function isTooMuch(place: string): boolean {
  const open = [place];
  const seen = new Set<string>();
  let [files, bytes] = [0, 0];
  for (let at = open.pop(); at !== undefined; at = open.pop()) {
    try {
      const there = statSync(at);
      if (there.isFile()) bytes += there.size;
      const real = there.isDirectory() ? realpathSync(at) : null;
      if (real !== null && !seen.has(real)) {
        seen.add(real);
        const names = readdirSync(real);
        files += names.length;
        if (files <= mostOutside.files) open.push(...names.map((name) => path.join(real, name)));
      }
    } catch {
      // It leads nowhere, or is closed to us: then there is nothing to read.
    }
    if (files > mostOutside.files || bytes > mostOutside.bytes) return true;
  }
  return false;
}

/**
 * All files below a place; links are followed, but not in a circle. What lies beside a skill is idle, unless the skill is a plugin as well.
 * `inside`: the folder that was looked at, null where a link has already led out of it to what can be read.
 */
function* filesBelow(place: string, skills: readonly string[], isIdle: boolean, inside: string | null, seen = new Set<string>()): Generator<Lying> {
  let names: string[];
  try {
    const there = statSync(place, { throwIfNoEntry: false });
    if (there?.isFile()) yield { file: place, isIdle };
    if (!there?.isDirectory()) return;
    const real = realpathSync(place);
    if (inside !== null && !isWithin(inside, real)) {
      // shortcut: a yes to it holds whatever changes there, until people keep so much behind a link that it has to be watched.
      if (isTooMuch(real)) return void (yield { file: place, isIdle: false, leadsTo: real });
      inside = null;
    }
    // One thing, see `packagesIn`.
    if (path.basename(place) === 'node_modules') return void (yield { file: place, isIdle });
    names = readdirSync(place).sort();
    isIdle = (isIdle || skills.includes(place)) && !names.some((name) => /^\..*plugin$/i.test(name));
    // The same folder may be reached once as a skill and once as code.
    const reached = `${isIdle} ${real}`;
    if (seen.has(reached)) return;
    seen.add(reached);
  } catch {
    yield { file: place, isIdle: false };
    return;
  }
  for (const name of names) yield* filesBelow(path.join(place, name), skills, isIdle, inside, seen);
}

/** An answer "for this project" adds a row to one of these, see `rowId`. */
const rowByRow = ['permissions.allow', 'permissions.additionalDirectories'];
/** Of such a row, for one the person has just agreed to by an answer. */
export const rowIds = (agent: string, row: string): string[] => rowByRow.map((name) => idOf(agent, 'setting', name, row));

const bare = (text: string) => text.replace(/\s/g, '');
const asText = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/** The commands of a value of `hooks`, however deep an agent puts them, each with the event it waits for. */
function hooksIn(value: unknown, event = ''): { event: string; hook: unknown }[] {
  if (Array.isArray(value)) return value.flatMap((one) => hooksIn(one, event || 'hooks'));
  if (!isFields(value)) return [{ event: event || 'hooks', hook: value }];
  const isGroup = !event || Object.entries(value).every(([name, one]) => name === 'matcher' || (typeof one === 'object' && one !== null));
  return isGroup ? Object.entries(value).flatMap(([name, one]) => (name === 'matcher' && event ? [] : hooksIn(one, event || name))) : [{ event, hook: value }];
}
/** What runs, and behind it every other field: any of them may change what it does. */
const withRest = (words: string, entry: Fields, told: readonly string[]) =>
  [words, ...Object.entries(entry).flatMap(([name, value]) => (told.includes(name) || (name === 'type' && value === 'command') ? [] : [`${name}: ${asText(value)}`]))].join('\n');
function wordsOf(hook: unknown): string {
  const first = isFields(hook) && ['command', 'bash', 'url', 'prompt'].find((name) => typeof hook[name] === 'string');
  return first ? withRest(String(hook[first]), hook, [first]) : asText(hook);
}

/** What the head of a text may say without starting anything or giving leave. */
const describing = new Set([
  'name', 'title', 'description', 'when_to_use', 'license', 'version', 'author', 'homepage', 'metadata', 'compatibility', 'tags', 'category', 'keywords', 'color', 'argument-hint', 'arguments',
  'disable-model-invocation', 'user-invocable', 'model', 'effort', 'mode', 'temperature', 'context', 'agent', 'language', 'globs', 'paths', 'alwaysApply', 'keep-coding-instructions',
  // These only take away.
  'tools', 'disallowedTools', 'disallowed-tools', 'maxTurns', 'readonly',
]);

/** Whether each line of a head surely only describes: one known key with its value, or what belongs to the one above. No YAML is read here, so any other way to write it is not. */
function isDescribing(head: string[]): boolean {
  if (head.some((line) => /[\r\n\u0085\u2028\u2029]/.test(line))) return false;
  const said = head.filter((line) => !/^\s*(?:#|$)/.test(line));
  return said.every((line, at) => (at > 0 && /^(?:\s|- )/.test(line)) || describing.has(/^(["']?)([\w-]+)\1\s*:(?!\s*!)(?:\s|$)/.exec(line)?.[2] ?? ''));
}

/** The head of a text for an agent, unless it only describes, and its lines that a program carries out before the agent reads them. */
function commandsIn(text: string, isSkill: boolean): string[] {
  // In a skill, "!" carries something out only after a space; in the commands of some agents anywhere.
  const inLine = isSkill ? /^(?:.*\s)?!(?:`[^`]+`|\{).*$/gm : /^.*!(?:`[^`]+`|\{).*$/gm;
  const commands = [...(text.match(inLine) ?? []), ...(text.match(/^.*```!(?:[\s\S]*?```)?.*$/gm) ?? [])];
  const from = text.trimStart();
  if (!/^(?:---|\+\+\+)/.test(from)) return commands;
  const end = /^---(\r?\n)/.exec(from)?.[1];
  const lines = end ? from.split(end).slice(1) : [];
  const last = lines.indexOf('---');
  if (last < 0) return [text];
  const head = lines.slice(0, last);
  return isDescribing(head) ? commands : [head.join('\n'), ...commands];
}

const isSkill = /[\\/]skill\.md$/i;
/** Of the texts of a skill an agent takes only the skill itself for more than words. */
const isHeeded = (file: string, skills: readonly string[]) =>
  isSkill.test(file) || skills.includes(path.dirname(file)) || !skills.some((place) => file.startsWith(place + path.sep));

/** `folder` and those above it, as far as they are not the person's home: agents look there too. */
export function foldersFrom(folder: string, home: string): string[] {
  const all: string[] = [];
  const end = realOr(home);
  for (let at = realOr(folder); at !== end; at = path.dirname(at)) {
    all.push(at);
    if (path.dirname(at) === at) break;
  }
  return all;
}
const realOr = (place: string) => {
  try {
    return realpathSync(place);
  } catch {
    return path.resolve(place);
  }
};

/** The files and folders in `folder` itself by which this agent starts something, there or not. */
export function startsIn(places: Places, folder: string, { home, environment }: { home: string; environment: NodeJS.ProcessEnv }): string[] {
  const { servers, starts = {} } = places.project(folder, { home, environment, project: folder });
  return [...servers.map(({ file }) => file), ...(starts.settings ?? []).map(({ file }) => file), ...(starts.code ?? [])];
}

/** Whether a tool server that this agent loads by itself may be called like ours: then the name of a tool does not say whose it is. */
export function hasOurName(places: Places, folder: string, { home, environment }: { home: string; environment: NodeJS.ProcessEnv }): boolean {
  const sides = [places.person({ home, environment, project: folder }), ...foldersFrom(folder, home).map((at) => places.project(at, { home, environment, project: at }))];
  return sides.flatMap(({ servers }) => servers).some(({ file }) => {
    const there = textOf(file);
    return there !== null && (!there.isWhole || /cindertrack[\w. -]*["']?\s*[:=\]]|\\u/i.test(there.text));
  });
}

/** What `folder` brings along for one agent. */
export function bringsOf(places: Places, folder: string, { home, environment }: { home: string; environment: NodeJS.ProcessEnv }): Brought[] {
  const agent = places.id;
  const found = new Map<string, Brought>();
  const from = realOr(folder);
  const add = (kind: Brought['kind'], file: string, name: string, runs: string, ...exactly: unknown[]) => {
    const id = idOf(agent, kind, name, ...(exactly.length ? exactly : [runs]));
    if (!found.has(id)) found.set(id, { id, agent, kind, name, runs, file: path.relative(from, file) });
  };

  for (const at of foldersFrom(folder, home)) {
    const { servers, skills, starts = {} } = places.project(at, { home, environment, project: at });
    const read = new Set<string>();
    /** The settings of a file; null once it is told as a whole, because nobody can say what is in it. */
    const settingsIn = (file: string): Fields | null => {
      const text = textOf(file)?.text ?? '';
      if (!text.trim()) return {};
      try {
        const value: unknown = JSON.parse(text);
        // Written otherwise than we would, it may be read otherwise too: with a key twice, for one.
        if (isFields(value) && bare(JSON.stringify(value)) === bare(text)) return value;
      } catch {
        // Comments, another format, or broken.
      }
      if (!read.has(file)) add('setting', file, path.basename(file), text);
      return null;
    };
    for (const { file, at: way, form } of servers) {
      const settings = settingsIn(file);
      read.add(file);
      const listed = way.reduce<unknown>((value, name) => (isFields(value) ? value[name] : undefined), settings);
      if (listed !== undefined && !isFields(listed)) add('setting', file, way.join('.'), asText(listed));
      for (const [name, entry] of Object.entries(isFields(listed) ? listed : {})) {
        const { command, args = [], address } = isFields(entry) ? form.read(entry) : {};
        // It only switches one off that stands elsewhere.
        if (['{"enabled":false}', '{"disabled":true}'].includes(asText(entry))) continue;
        const words = [command, ...args, address].filter((word) => word !== undefined).join(' ');
        add('server', file, name, words && isFields(entry) ? withRest(words, entry, ['type', 'command', 'args', 'url', ...Object.keys(form.also ?? {})]) : asText(entry), entry);
      }
    }
    const withServers = servers.filter(({ file }) => !starts.settings?.some((its) => its.file === file)).map(({ file }) => ({ file, harmless: ['$schema'] }));
    for (const { file, harmless = [] } of [...(starts.settings ?? []), ...withServers]) {
      const settings = settingsIn(file);
      const isRead = read.has(file);
      read.add(file);
      const tell = (value: Fields, before = '') => {
        for (const [key, one] of Object.entries(value)) {
          const name = before + key;
          // The servers in it are told above.
          if (harmless.includes(name) || (isRead && servers.some(({ file: its, at: way }) => its === file && way[0] === name))) continue;
          if (key === 'hooks') for (const { event, hook } of hooksIn(one)) add('hook', file, event, wordsOf(hook), hook);
          else if (name === 'permissions' && isFields(one)) tell(one, 'permissions.');
          else if (rowByRow.includes(name) && Array.isArray(one)) for (const row of one) add('setting', file, name, asText(row));
          else add('setting', file, name, asText(one));
        }
      };
      if (settings) tell(settings);
    }
    for (const [place, isIdle] of [...(starts.code ?? []).map((one) => [one, false] as const), ...(starts.texts ?? []).map((one) => [one, true] as const)]) {
      const more: string[] = [];
      let count = 0;
      for (const lying of filesBelow(place, skills, isIdle, at)) {
        const { file, leadsTo } = lying;
        if (read.has(file)) continue;
        if (leadsTo !== undefined) {
          add('plugin', file, path.relative(at, file), `→ ${leadsTo}`);
          continue;
        }
        const isText = /\.(?:md|mdc|txt)$/i.test(file);
        if (lying.isIdle && !(isText && isHeeded(file, skills))) continue;
        if (path.basename(file) === 'node_modules') {
          const files = packagesIn(file);
          add('plugin', file, path.relative(at, file), `${files.length} files`, files);
          continue;
        }
        if (count >= mostFiles) {
          more.push(`${path.relative(place, file)} ${contentOf(file)}`);
          continue;
        }
        const there = textOf(file);
        if (isText && there?.isWhole) {
          const commands = commandsIn(there.text, isSkill.test(file));
          if (commands.length) add('plugin', file, path.relative(at, file), commands.join('\n'));
        } else {
          count++;
          add('plugin', file, path.relative(at, file), there?.text ?? '?');
        }
      }
      if (more.length) add('plugin', place, path.relative(at, place), `${count + more.length} files`, more);
    }
  }
  return [...found.values()];
}

/** For the chat, when an agent goes without them. */
export const leftOut = (label: string, files: readonly string[]): string =>
  `${label} left out what this folder brings along, because nobody has agreed to it here: ${[...new Set(files)].join(', ')}`;

/** Whether the person has agreed to all of it. A folder that brings nothing needs no yes. */
export const mayLoad = (brought: readonly Brought[], agreed: readonly string[] = []): boolean => brought.every(({ id }) => agreed.includes(id));
