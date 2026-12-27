import { request } from 'node:http';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';

import type { Answer, Listed } from './tools.ts';

/** `cindertrack goal …`, for agents that do not speak the protocol. It asks the core for the tools of its chat, so it knows no more than they do. */

interface Property {
  type?: string;
  description?: string;
  enum?: string[];
  properties?: Record<string, Property>;
  required?: string[];
  items?: Property & { anyOf?: Property[] };
}
const propertiesOf = ({ inputSchema }: Listed) => Object.entries((inputSchema.properties ?? {}) as Record<string, Property>);

/** `goal_open` is `cindertrack goal open` here. */
const asCommands = (text: string) => text.replace(/\b(goal|helper|surface|page|phone|chat|terminal)_([a-z]+)\b/g, 'cindertrack $1 $2');

/** What the entries of a list are made of, where they can be more than a word. `isOnly`: a word alone will not do, and stands for the first part. */
function partsOf(items: Property['items']) {
  const { properties, required = [] } = [items, ...(items?.anyOf ?? [])].find((one) => one?.type === 'object') ?? {};
  return properties && { names: Object.keys(properties), first: required[0]!, isOnly: !items!.anyOf };
}

function entry(text: string, items: Property['items']): unknown {
  const parts = partsOf(items);
  if (!parts) return text;
  try {
    if (text.startsWith('{')) return JSON.parse(text);
  } catch {
    // A word that only begins like one.
  }
  return parts.isOnly ? { [parts.first]: text } : text;
}

/** What two words want that were taken for each other. */
const wanted: Record<string, string> = { to: 'helper id', provider: 'agent' };

export function usage(tool: Listed): string {
  const words = propertiesOf(tool).map(([name, { type, enum: choices, items }]) => {
    const parts = partsOf(items);
    const plain = parts?.isOnly ? parts.first : 'text';
    const value = parts ? ` <${plain} or {${parts.names.map((one) => `"${one}"`).join(',')}}>` : choices ? ` ${choices.join('|')}` : type === 'boolean' ? '' : ` <${type === 'number' ? 'number' : (wanted[name] ?? 'text')}>`;
    const word = `--${name}${value}`;
    return `${tool.inputSchema.required?.includes(name) ? word : `[${word}]`}${type === 'array' ? '…' : ''}`;
  });
  return [asCommands(tool.name), ...words].join(' ');
}

export function usageOfAll(tools: Listed[]): string {
  return tools.map((tool) => `${usage(tool)}${tool.description ? `\n  ${asCommands(tool.description)}` : ''}`).join('\n');
}

/** With what each word means: that is left out where all commands are listed, for it is paid for in every chat. */
function helpFor(tool: Listed): string {
  const words = propertiesOf(tool).flatMap(([name, { description }]) => (description ? `  --${name}: ${asCommands(description)}` : []));
  return [usageOfAll([tool]), ...words].join('\n');
}

export async function runCommand(words: string[], env: NodeJS.ProcessEnv): Promise<Answer> {
  const { CINDERTRACK_TOOLS: address, CINDERTRACK_TOKEN: token } = env;
  if (!address || !token) return { ok: false, text: 'This works only within a chat of CinderTrack, which sets CINDERTRACK_TOOLS and CINDERTRACK_TOKEN.' };
  const [group, act, ...flags] = words;
  try {
    const { tools } = (await call(address, token, 'tools/list')) as { tools: Listed[] };
    const tool = tools.find(({ name }) => name === `${group}_${act}`);
    if (!tool) return { ok: false, text: usageOfAll(tools) };
    if (flags.length === 1 && /^(?:--help|-h)$/.test(flags[0]!)) return { ok: true, text: helpFor(tool) };
    let input;
    try {
      input = read(flags, tool);
    } catch (error) {
      return { ok: false, text: `${(error as Error).message}\n${usage(tool)}` };
    }
    const { content, isError } = (await call(address, token, 'tools/call', { name: tool.name, arguments: input })) as { content: { text: string }[]; isError: boolean };
    return { ok: !isError, text: asCommands(content[0]!.text) };
  } catch (error) {
    if (error instanceof Said) return { ok: false, text: error.message };
    return { ok: false, text: 'CinderTrack does not answer; it may be starting anew. Go on with the work and try again in a minute.' };
  }
}

function read(flags: string[], tool: Listed): Record<string, unknown> {
  const properties = propertiesOf(tool);
  const options: ParseArgsOptionsConfig = Object.fromEntries(
    properties.map(([name, { type }]) => [name, { type: type === 'boolean' ? 'boolean' : 'string', multiple: type === 'array' }]),
  );
  const { values } = parseArgs({ args: flags, options });
  // What is no number stays as it was written, and the core says so.
  const isNumber = (type: string | undefined, value: unknown) => type === 'number' && value !== '' && Number.isFinite(Number(value));
  return Object.fromEntries(
    properties
      .filter(([name]) => name in values)
      .map(([name, { type, items }]) => {
        const value = values[name];
        return [name, Array.isArray(value) ? value.map((one) => entry(String(one), items)) : isNumber(type, value) ? Number(value) : value];
      }),
  );
}

/** An error the core answered with, in words an agent can read. */
class Said extends Error {}

/** Not `fetch`, which gives up on an answer after five minutes: tests may take longer. */
function call(address: string, token: string, method: string, params: object = {}): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' };
    const sending = request(address, { method: 'POST', headers }, async (response) => {
      try {
        const parts: Buffer[] = [];
        for await (const part of response) parts.push(part as Buffer);
        const { result, error } = JSON.parse(Buffer.concat(parts).toString());
        if (error) reject(new Said(error.message));
        else resolve(result);
      } catch (error) {
        reject(error);
      }
    });
    sending.on('error', reject);
    sending.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
  });
}
