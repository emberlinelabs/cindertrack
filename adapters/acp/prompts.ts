import { pathToFileURL } from 'node:url';

import type { ContentBlock, PromptResponse } from '@agentclientprotocol/sdk';

import type { Outgoing } from '../../protocol/commands.ts';
import { pictureOf } from '../pictures.ts';
import { fieldsOf, type Fields } from './profile.ts';

/** What goes into a prompt, and what its answer says. */

export const early: Record<string, string> = {
  max_tokens: 'The answer was cut: it reached the most the model may write.',
  max_turn_requests: 'The turn was cut: it reached the most steps one turn may have.',
  refusal: 'The model refused to go on.',
};

const countIn = (usage: Fields, name: string): number => (typeof usage[name] === 'number' ? usage[name] : 0);
/**
 * Each token once, the cached ones beside the input, as we count everywhere. By the protocol the cached are part of the input, the thoughts part of the
 * output, and the total is input and output. Some agents count them beside, and only their total tells: OpenCode does so with both.
 */
function countsOf(usage: Fields) {
  const [thought, total, input, output, cacheRead, cacheWritten] = ['thoughtTokens', 'totalTokens', 'inputTokens', 'outputTokens', 'cachedReadTokens', 'cachedWriteTokens'].map((name) => countIn(usage, name)) as [number, number, number, number, number, number];
  const beside = total - input - output;
  const cached = cacheRead + cacheWritten;
  const isCacheBeside = beside === cached || beside === cached + thought || cached > input;
  const isThoughtBeside = beside === thought || beside === cached + thought;
  return { input: isCacheBeside ? input : input - cached, cacheRead, cacheWritten, output: output + (isThoughtBeside ? thought : 0) };
}

export function usedBy(answers: PromptResponse[], model: string | undefined) {
  const usages = answers.map((answer) => fieldsOf((answer as unknown as Fields).usage)).filter((usage) => Object.keys(usage).length).map(countsOf);
  if (!usages.length) return null;
  const sum = (name: keyof ReturnType<typeof countsOf>) => usages.reduce((all, usage) => all + usage[name], 0);
  return { ...(model !== undefined && { model }), input: sum('input'), cacheRead: sum('cacheRead'), cacheWritten: sum('cacheWritten'), output: sum('output') };
}

export function blocksOf(message: Outgoing, images: boolean): ContentBlock[] {
  const files = message.files.map((file): ContentBlock => {
    const picture = images ? pictureOf(file) : null;
    return picture
      ? { type: 'image', mimeType: picture.mime, data: picture.bytes.toString('base64') }
      : { type: 'resource_link', name: file.name, uri: pathToFileURL(file.path).href, mimeType: file.mime, size: file.bytes };
  });
  return [...(message.text || !files.length ? [{ type: 'text' as const, text: message.text }] : []), ...files];
}
