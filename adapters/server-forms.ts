import type { Server } from '../protocol/agent-files.ts';
import type { Fields, Json } from './places.ts';

export type { Server };

/** How one agent writes a server into its settings. */
export interface ServerForm {
  /** The fields that `read` and `write` know. All others are left as they are. */
  known: readonly string[];
  /** Another name it takes for the same field. */
  also?: Record<string, string>;
  read(entry: Fields): Server;
  write(server: Server): Record<string, Json>;
  off: { field: 'enabled' | 'disabled'; value: boolean } | null;
  streams: readonly ('sse' | 'ws')[];
  folder: boolean;
  /** It puts the environment's value in the place of `${NAME}` anywhere in a text. */
  fills: boolean;
}

export const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const word = (value: unknown) => (typeof value === 'string' ? value : undefined);
const words = (value: unknown) => (Array.isArray(value) ? value.map(String) : undefined);
const pairs = (value: unknown, change = (text: string) => text) =>
  isFields(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, change(String(one))])) : undefined;
/** Without what is not there. */
const only = <T extends object>(fields: T) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as { [K in keyof T]: Exclude<T[K], undefined> };

interface Ways {
  address?: 'url' | 'serverUrl';
  /** It wants to be told of what kind each server is. */
  type?: boolean;
  off: ServerForm['off'];
  streams?: ServerForm['streams'];
  folder?: boolean;
  fills?: boolean;
  /** How it writes `${NAME}`. */
  variable?: [from: RegExp, to: string];
}

/** `command`, `args`, `env`, and an address with `headers`: what most agents write, with small differences. */
export function commonForm({ address = 'url', type = false, off, streams = [], folder = true, fills = true, variable }: Ways): ServerForm {
  const inward = (text: string) => (variable ? text.replace(variable[0], '${$1}') : text);
  const outward = (text: string) => (variable ? text.replace(/\$\{(\w+)\}/g, variable[1]) : text);
  return {
    known: ['type', 'command', 'args', 'env', ...(folder ? ['cwd'] : []), 'url', ...(address === 'url' ? [] : [address]), 'headers'],
    ...(address !== 'url' && { also: { [address]: 'url' } }),
    read: (entry) =>
      only({
        command: word(entry.command),
        args: words(entry.args)?.map(inward),
        env: pairs(entry.env, inward),
        folder: folder ? word(entry.cwd) : undefined,
        address: word(entry[address]) ?? word(entry.url),
        headers: pairs(entry.headers, inward),
        stream: entry.type === 'sse' || entry.type === 'ws' ? entry.type : undefined,
      }),
    write: ({ command, args, env, folder: at, address: url, headers, stream }) =>
      only({
        type: type ? (command === undefined ? (stream ?? 'http') : 'stdio') : undefined,
        command,
        args: args?.map(outward),
        env: pairs(env, outward),
        cwd: at,
        [address]: url,
        headers: pairs(headers, outward),
      }),
    off,
    streams,
    folder,
    fills,
  };
}

const braces = /\{env:(\w+)\}/g;
/** OpenCode: program and arguments are one list. */
export function listForm(off: NonNullable<ServerForm['off']>): ServerForm {
  const inward = (text: string) => text.replace(braces, '${$1}');
  const outward = (text: string) => text.replace(/\$\{(\w+)\}/g, '{env:$1}');
  return {
    known: ['type', 'command', 'cwd', 'environment', 'url', 'headers'],
    read(entry) {
      const [command, ...args] = words(entry.command) ?? [];
      return only({
        command,
        args: command === undefined ? undefined : args.map(inward),
        env: pairs(entry.environment, inward),
        folder: word(entry.cwd),
        address: word(entry.url),
        headers: pairs(entry.headers, inward),
      });
    },
    write: ({ command, args = [], env, folder, address, headers }) =>
      only({
        type: command === undefined ? 'remote' : 'local',
        command: command === undefined ? undefined : [command, ...args.map(outward)],
        cwd: folder,
        environment: pairs(env, outward),
        url: address,
        headers: pairs(headers, outward),
      }),
    off,
    streams: [],
    folder: true,
    fills: true,
  };
}

const whole = /^\$\{(\w+)\}$/;
const bearer = /^Bearer \$\{(\w+)\}$/;
/** Codex: it puts nothing into a text from the environment, but has fields that name the variable. */
export const codexForm: ServerForm = {
  known: ['command', 'args', 'env', 'env_vars', 'cwd', 'url', 'http_headers', 'env_http_headers', 'bearer_token_env_var'],
  read(entry) {
    const passed = (Array.isArray(entry.env_vars) ? entry.env_vars : []).filter((name) => typeof name === 'string');
    const env = { ...pairs(entry.env), ...Object.fromEntries(passed.map((name) => [name, `\${${name}}`])) };
    const named = pairs(entry.env_http_headers, (name) => `\${${name}}`);
    const token = word(entry.bearer_token_env_var);
    const headers = { ...pairs(entry.http_headers), ...named, ...(token && { Authorization: `Bearer \${${token}}` }) };
    return only({
      command: word(entry.command),
      args: words(entry.args),
      env: entry.env || passed.length > 0 ? env : undefined,
      folder: word(entry.cwd),
      address: word(entry.url),
      headers: entry.http_headers || named || token ? headers : undefined,
    });
  },
  write({ command, args, env = {}, folder, address, headers = {} }) {
    const passes = ([name, value]: [string, string]) => whole.exec(value)?.[1] === name;
    const isToken = ([name, value]: [string, string]) => name.toLowerCase() === 'authorization' && bearer.test(value);
    const some = (list: [string, string][]) => (list.length > 0 ? Object.fromEntries(list) : undefined);
    const variables = Object.entries(env);
    const sent = Object.entries(headers);
    const token = sent.find(isToken);
    return only({
      command,
      args,
      env: some(variables.filter((one) => !passes(one))),
      env_vars: variables.some(passes) ? variables.filter(passes).map(([name]) => name) : undefined,
      cwd: folder,
      url: address,
      http_headers: some(sent.filter((one) => !isToken(one) && !whole.test(one[1]))),
      env_http_headers: some(sent.filter(([, value]) => whole.test(value)).map(([name, value]) => [name, whole.exec(value)![1]!])),
      bearer_token_env_var: token && bearer.exec(token[1])![1]!,
    });
  },
  off: { field: 'enabled', value: false },
  streams: [],
  folder: true,
  fills: false,
};
