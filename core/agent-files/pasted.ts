import { codexForm, commonForm, isFields, listForm } from '../../adapters/server-forms.ts';
import type { Fields } from '../../adapters/places.ts';
import { ServerSchema, type Pasted, type Server } from '../../protocol/agent-files.ts';
import { wordsOf } from '../../protocol/shell-words.ts';
import { Refusal } from '../refusal.ts';
import { readSettings } from './settings-text.ts';

/** Finds tool servers in what somebody copied from a readme: settings of any agent, whole or a piece of them, a command, or an address. */

const plainForm = commonForm({ address: 'serverUrl', off: null, streams: ['sse', 'ws'], variable: [/\$\{env:(\w+)\}/g, '${$1}'] });
const opencodeForm = listForm({ field: 'enabled', value: false });

export function readPasted(text: string): Pasted[] {
  const words = text.trim().replace(/^```\w*\s*\n/, '').replace(/\n```$/, '').trim();
  const found = isAddress(words) ?[{ name: '', entry: { url: words } }] : (fromSettings(words) ?? fromCommands(whole(words)));
  const servers = found.flatMap(({ name, entry }): Pasted[] => {
    const read = ServerSchema.safeParse(formOf(entry).read(entry));
    return read.success ? [{ name: clean(name) || nameFor(read.data), server: read.data }] : [];
  });
  return servers.slice(0, 50);
}

/** Half a piece of settings has words in it, too, and none of them is a command. */
function whole(text: string): string {
  if (text.startsWith('{')) {
    try {
      readSettings('json', text);
    } catch {
      throw new Refusal(400, 'broken-json', 'This begins like JSON, but a part of it is missing or wrong.');
    }
  }
  return text;
}

interface Found {
  name: string;
  entry: Fields;
}
const formOf = (entry: Fields) => (Array.isArray(entry.command) ? opencodeForm : 'http_headers' in entry || 'env_vars' in entry || 'env_http_headers' in entry || 'bearer_token_env_var' in entry ? codexForm : plainForm);

function fromSettings(text: string): Found[] | null {
  const ways = [() => readSettings('json', text), () => readSettings('json', `{${text}}`), () => readSettings('toml', text)];
  for (const read of ways) {
    try {
      const value = read();
      const found = isFields(value) ? serversIn(value) : [];
      if (found.length > 0) return found;
    } catch {
      // Then it is written in another way, or it is no settings.
    }
  }
  return null;
}

/** Each program keeps them under another name, so they are known by what they look like. */
function serversIn(value: Fields, name = '', depth = 0): Found[] {
  const address = value.httpUrl ?? value.serverUrl ?? value.url;
  const isServer = typeof value.command === 'string' || Array.isArray(value.command) || (typeof address === 'string' && /^(?:https?|wss?):/.test(address));
  if (isServer) return [{ name, entry: { ...value, ...(address !== undefined && { url: address, serverUrl: address }) } }];
  return depth > 4 ? [] : Object.entries(value).flatMap(([key, one]) => (isFields(one) ? serversIn(one, key, depth + 1) : []));
}

function fromCommands(text: string): Found[] {
  // A piece of JSON between the quotes may go over many lines.
  const lines = text.includes('add-json') ? [text] : text.replaceAll(/\\\r?\n/g, ' ').split('\n');
  return lines.flatMap((line) => {
    const words = wordsOf(line.replace(/^\s*[$>%]\s+/, ''));
    return words && words.length > 0 ? fromWords(words) : [];
  });
}

const isAddress = (word: string) => /^(?:https?|wss?):\/\/\S+$/.test(word);
const variable = /^([A-Za-z_]\w*)=([^]*)$/;
const runners = new Set(['npx', 'bunx', 'pnpx', 'uvx', 'uv', 'pipx', 'node', 'bun', 'deno', 'python', 'python3', 'docker', 'podman', 'pnpm', 'yarn', 'npm', 'go', 'cargo', 'java', 'dotnet', 'php', 'ruby']);

function fromWords(words: string[]): Found[] {
  const add = words.findIndex((word, index) => word === 'mcp' && /^add(?:-json)?$/.test(words[index + 1] ?? ''));
  if (add >= 0) return words[add + 1] === 'add' ? fromAdd(words.slice(add + 2)) : fromJson(words.slice(add + 2));
  const env: Record<string, string> = {};
  let first = words[0] === 'env' ? 1 : 0;
  for (let read = variable.exec(words[first] ?? ''); read; read = variable.exec(words[++first] ?? '')) env[read[1]!] = read[2]!;
  const [command, ...args] = words.slice(first);
  // Else every sentence would be a program.
  if (!command || !(runners.has(command) || /^(?:~|\.{0,2})\//.test(command) || command.includes('mcp'))) return [];
  return [{ name: '', entry: { command, args, ...(Object.keys(env).length > 0 && { env }) } }];
}

function fromJson(words: string[]): Found[] {
  const [name = '', text = ''] = words.filter((word, index) => !word.startsWith('-') && !/^(?:-s|--scope)$/.test(words[index - 1] ?? ''));
  return (fromSettings(text) ?? []).map((one) => ({ ...one, name: one.name || name }));
}

/** `… mcp add [options] <name> <address, or command and arguments>`, as Claude Code, Codex and others write it. */
function fromAdd(words: string[]): Found[] {
  const [env, headers]: Record<string, string>[] = [{}, {}];
  const plain: string[] = [];
  let [stream, url, token] = ['', '', ''];
  for (let at = 0; at < words.length; at++) {
    const [option, joined] = words[at]!.startsWith('--') ? words[at]!.split(/=([^]*)/) as [string, string?] : [words[at]!];
    const value = () => joined ?? words[++at] ?? '';
    // Behind the name and the program all belongs to the program.
    if (option === '--' || (plain.length > 1 && !isAddress(plain[1]!))) {
      plain.push(...words.slice(option === '--' ? at + 1 : at));
      break;
    }
    if (option === '-e' || option === '--env') {
      const pairs = [value()];
      // More than one may follow.
      while (variable.test(words[at + 1] ?? '')) pairs.push(words[++at]!);
      for (const [, name, one] of pairs.map((pair) => variable.exec(pair) ?? [])) if (name) env![name] = one!;
    } else if (option === '-H' || option === '--header') {
      const [name = '', ...rest] = value().split(':');
      headers![name.trim()] = rest.join(':').trim();
    } else if (option === '-t' || option === '--transport') stream = value();
    else if (option === '--url') url = value();
    else if (option === '--bearer-token-env-var') token = value();
    else if (option === '-s' || option === '--scope') value();
    else if (!option.startsWith('-')) plain.push(words[at]!);
  }
  const [name = '', first = '', ...args] = plain;
  const address = url || (isAddress(first) ? first : '');
  if (token) headers!.Authorization = `Bearer \${${token}}`;
  if (!address && !first) return [];
  const some = (values: Record<string, string>) => Object.keys(values).length > 0;
  return [{ name, entry: address ? { url: address, ...(stream === 'sse' && { type: 'sse' }), ...(some(headers!) && { headers }) } : { command: first, args, ...(some(env!) && { env }) } }];
}

const clean = (name: string) => name.trim().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);

/** A name for one that came without: of its package, or of its host. */
function nameFor({ command = '', args = [], address }: Server): string {
  if (address !== undefined) {
    const host = /^\w+:\/\/(?:[^/@]*@)?([^/:?#]+)/.exec(address)?.[1] ?? '';
    const parts = host.split('.').filter((part, index, all) => !/^(?:mcp|www|api)$/.test(part) && (all.length < 2 || index < all.length - 1));
    return clean(/^[\d.]+$/.test(host) ? 'local' : (parts.at(-1) ?? '')) || 'server';
  }
  const isRunner = runners.has(command);
  const named = isRunner ? args.filter((arg) => !arg.startsWith('-') && !/^(?:run|x|exec|dlx|tool|stdio)$/.test(arg)) : [command];
  // A container comes last of its options, a package first.
  const whole = (command === 'docker' || command === 'podman' ? named.find((arg) => arg.includes('/')) : named[0]) ?? command;
  // Without the version behind it.
  const [last = '', scope = ''] = whole.replace(/(?<=.)@[^/]*$|:[\w.-]+$/, '').split('/').reverse();
  const short = last.replace(/\.(?:js|mjs|ts|py)$/, '').replace(/^(?:mcp-server-|server-|mcp-)|(?:-mcp-server|-server-mcp|-mcp|-server)$/g, '');
  return clean(short === 'mcp' || short === 'server' ? scope.replace('@', '') : short) || 'server';
}
