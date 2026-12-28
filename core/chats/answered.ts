import type { Outgoing } from '../../protocol/commands.ts';
import { mostAttached } from '../../protocol/events.ts';
import { replyIn, withAnswered, wordsOf, type Reply } from '../../protocol/reply.ts';
import type { Store } from '../store/open.ts';
import type { Files } from './files.ts';
import { keepOutline } from './mention.ts';
import { isOfItsTime } from './other-agent.ts';

/** Longer than this it goes along as a file, of which the agent reads what it needs. */
const mostInside = 2000;

/** Whether the agent has this row itself, word for word, and not only a summary or by hearsay. */
function hasStill(store: Store, chatId: string, firstSeq: number, itemId: string): boolean {
  const { agentSession, runOver } = store.chats.get(chatId)!;
  if (agentSession === null && runOver) return false;
  return isOfItsTime(store, chatId, itemId) && !store.rowsAfter(chatId, firstSeq, 10_000).some(({ kind }) => kind === 'folded');
}

/** All of what a reply answers; null: it is not in this chat, or was taken back. */
function answeredIn(store: Store, chatId: string, { itemId }: Reply): { firstSeq: number; text: string } | null {
  const [row] = store.rowsOf(chatId, [itemId]);
  if (row?.kind !== 'words') return null;
  const { firstSeq, turnId, body } = row;
  if (body.who === 'person' || !turnId) return { firstSeq, text: wordsOf(body.text) };
  const its = store.rowsIn(chatId, turnId).flatMap((one) => (one.kind === 'words' && one.body.who === 'agent' && !one.parent && one.firstSeq >= firstSeq ? [one.body.text.trim()] : []));
  return { firstSeq, text: its.join('\n\n') };
}

/** A reply says only how what it answers begins and ends. Where the agent has lost that since, all of it goes along. */
export const answeredOn = ({ store, files }: { store: Store; files: Pick<Files, 'keep'> }) => (chatId: string, message: Outgoing): Outgoing => {
  const its = replyIn(message.text);
  if (!its || its.isWhole) return message;
  const answered = answeredIn(store, chatId, its.reply);
  if (!answered || hasStill(store, chatId, answered.firstSeq, its.reply.itemId)) return message;
  const { reply, words } = its;
  if (answered.text.length <= mostInside || message.files.length >= mostAttached.files) return { ...message, text: withAnswered(reply, words, { text: answered.text }) };
  const file = keepOutline(files, chatId, reply.begins, answered.text, true);
  return { ...message, text: withAnswered(reply, words, { file: file.name }), files: [...message.files.filter(({ path }) => path !== file.path), file] };
};
