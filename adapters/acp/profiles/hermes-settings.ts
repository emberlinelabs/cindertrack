import { readFileSync } from 'node:fs';
import path from 'node:path';

import { fieldsOf, type Fields } from '../profile.ts';

const quoted = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'`;
const comment = new RegExp(String.raw`${quoted}|(?:^|\s)#.*$`, 'g');
const named = new RegExp(String.raw`^(${quoted}|[^\s"'#[\]{}&*!|>%@,][^"]*?)\s*:(?:\s+(.*))?$`);

function plain(text: string): string {
  if (/^'.*'$/.test(text)) return text.slice(1, -1).replaceAll('\'\'', '\'');
  return /^".*"$/.test(text) ? text.slice(1, -1).replaceAll(/\\(?:x(\w{2})|u(\w{4})|(["\\/]))/g, (_, two, four, sign) => sign ?? String.fromCharCode(Number.parseInt(two ?? four, 16))) : text;
}

/**
 * One part of a file of YAML, by its name at the outermost edge: names below each other, lists, and words on one line, all as text.
 * shortcut: what is written in another way (in brackets, over several lines, by reference) is null or left out; a real reader once somebody has such a file.
 */
function partOf(text: string, name: string): unknown {
  const all = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const from = all.findIndex((line) => new RegExp(`^${name}:(?:\\s|$)`).test(line));
  if (from < 0) return null;
  const lines = all.slice(from).map((line) => line.replace(comment, (part) => (/^["']/.test(part) ? part : '')).trimEnd()).filter(Boolean)
    .map((line) => ({ at: line.search(/\S/), text: line.trimStart() }));
  const end = lines.findIndex(({ at, text: its }, index) => index > 0 && at === 0 && !/^-(?:\s|$)/.test(its));
  if (end > 0) lines.length = end;
  let now = 0;
  const skipBelow = (at: number) => { while (now < lines.length && lines[now]!.at > at) now++; };

  function read(): unknown {
    const { at, text: first } = lines[now]!;
    if (/^-(?:\s|$)/.test(first)) {
      const list: unknown[] = [];
      while (lines[now]?.at === at && /^-(?:\s|$)/.test(lines[now]!.text)) {
        const its = lines[now]!.text.slice(1).trimStart();
        // What stands behind the dash is the first line of the thing itself.
        if (its) lines[now] = { at: at + lines[now]!.text.length - its.length, text: its };
        else now++;
        list.push((lines[now]?.at ?? 0) > at ? read() : null);
        skipBelow(at);
      }
      return list;
    }
    if (!named.test(first)) {
      now++;
      return word(first);
    }
    const fields: [string, unknown][] = [];
    while (lines[now]?.at === at) {
      const [, key, value] = named.exec(lines[now++]!.text) ?? [];
      const next = lines[now];
      // A list may stand as far out as the name it belongs to.
      const isBelow = !value && next && (next.at > at || (next.at === at && /^-(?:\s|$)/.test(next.text)));
      if (key) fields.push([plain(key), isBelow ? read() : value ? word(value) : null]);
      skipBelow(at);
    }
    return Object.fromEntries(fields);
  }
  return fieldsOf(read())[name];
}
const word = (text: string) => (/^[[{&*!|>]/.test(text) ? null : plain(text));

const textIn = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** As Hermes reads one: without an address it only sets something of a provider Hermes has by itself. */
function modelsOf(name: string, its: Fields): { provider: string; model: string }[] {
  if (![its.api, its.url, its.base_url, its.baseUrl].some(textIn) || /^(?:false|0|no|off)$/i.test(textIn(its.enabled))) return [];
  const listed = Array.isArray(its.models)
    ? its.models.map((one) => (typeof one === 'string' ? one : textIn(fieldsOf(one).id) || textIn(fieldsOf(one).name)))
    : typeof its.models === 'string' ? [its.models] : Object.keys(fieldsOf(its.models)).filter((one) => !/^__.*__$/.test(one));
  const id = name.trim().toLowerCase().replaceAll(' ', '-');
  return [textIn(its.model) || textIn(its.default_model), ...listed].map((one) => one.trim()).filter(Boolean)
    .map((model) => ({ provider: id.startsWith('custom:') ? id : `custom:${id}`, model }));
}

/**
 * The models of the providers in the settings of Hermes, such as those a plugin has put there: its own list leaves them out. They have the names under
 * which Hermes takes them. Nothing else leaves this file, for the settings may hold keys.
 */
export function modelsSetUp(home: string): { provider: string; model: string }[] {
  let text: string;
  try { text = readFileSync(path.join(home, 'config.yaml'), 'utf8'); } catch { return []; }
  const older = partOf(text, 'custom_providers');
  return [
    ...(Array.isArray(older) ? older : []).map(fieldsOf).flatMap((its) => (textIn(its.name) ? modelsOf(textIn(its.name), its) : [])),
    ...Object.entries(fieldsOf(partOf(text, 'providers'))).flatMap(([name, its]) => modelsOf(name, fieldsOf(its))),
  ];
}
