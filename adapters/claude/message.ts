import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

import type { Outgoing } from '../../protocol/commands.ts';
import { pictureOf } from '../pictures.ts';
import { trouble } from './asks.ts';

export type Inbox = AsyncIterable<SDKUserMessage> & { push(message: SDKUserMessage): void };

/** The one stream of messages that stays open for as long as the process lives: work behind a turn needs it. */
export function createInbox(): Inbox {
  const messages: SDKUserMessage[] = [];
  let wake = () => {};
  return {
    push(message) {
      messages.push(message);
      wake();
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        for (let next = messages.shift(); next; next = messages.shift()) yield next;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    },
  };
}

/** Pictures go as pictures; any other file is named, and Claude reads it if it wants to. */
export function contentOf({ text, files }: Outgoing) {
  const all = files.map((file) => ({ file, picture: pictureOf(file) }));
  const named = all.filter(({ picture }) => !picture).map(({ file }) => file.path);
  const words = [text, named.join('\n')].filter(Boolean).join('\n\n');
  const pictures = all.flatMap(({ picture }) =>
    picture ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: picture.mime as 'image/png', data: picture.bytes.toString('base64') } }] : []);
  const content = [...pictures, ...(words ? [{ type: 'text' as const, text: words }] : [])];
  if (content.length === 0) throw trouble('empty', 'There is nothing in this message');
  return content;
}
