import type { Abilities } from '../../adapters/contract.ts';
import type { NoHub } from '../../protocol/git.ts';
import { newId } from '../../protocol/ids.ts';
import type { PullWatch, PullWords } from '../../protocol/pulls.ts';
import type { AskOnce } from '../chats/ask-once.ts';
import type { Clock } from '../chats/clock.ts';
import type { Queue, sayOn } from '../chats/queue.ts';
import type { Word } from '../push/bell.ts';
import { Refusal } from '../refusal.ts';
import type { Store } from '../store/open.ts';
import { wordsIn } from '../words/words.ts';
import { remarksOf, requestAt } from './read.ts';
import { checksText, isHub, remarksText } from './tell.ts';
import { type End, watchOn } from './watch.ts';
import { pullWordsIn, questionForPull } from './words.ts';

export interface PullsPorts {
  store: Store;
  clock: Clock;
  language(): string;
  queue: Pick<Queue, 'follow'>;
  say: ReturnType<typeof sayOn>;
  abilitiesOf(adapter: string): Promise<Abilities>;
  askOnce: AskOnce;
}

const good = new Set<End>(['green', 'merged']);

/** What brings a chat and a pull request together: its agent is told what fails, writes its words, and is followed until all is green. */
export function createPulls({ store, clock, language, queue, say, abilitiesOf, askOnce }: PullsPorts) {
  let ring: (word: Word) => void = () => {};
  const send = (chatId: string, text: string) => queue.follow(chatId, { id: newId(), text, files: [], from: 'app' });

  const watch = watchOn({
    store, clock,
    async look(chatId, number) {
      const { folder } = store.chats.get(chatId)!;
      const read = await requestAt(folder, number);
      if (read.state !== 'request') return null;
      const said = await remarksOf(folder, read.request);
      return { request: read.request, remarks: said.state === 'remarks' ? said.remarks : [] };
    },
    async tell(chatId, what, { request, remarks }) {
      const { folder } = store.chats.get(chatId)!;
      const text = what === 'remarks' ? remarksText(request, remarks, { watched: true }) : await checksText(folder, request, request.checks.filter(({ state }) => state === 'failing'), { watched: true });
      return () => send(chatId, text);
    },
    ended(chatId, number, end) {
      const text = wordsIn(language())(`pull.${end}`, { number: String(number) });
      say(chatId, good.has(end) ? 'info' : 'warning', () => text);
      ring({ tag: `pull-${chatId}`, title: store.chats.get(chatId)!.title, body: text, chatId });
    },
  });

  /** Of a chat whose agent reads messages from here. */
  async function chatFor(projectId: string, chatId: string) {
    const chat = store.chats.get(chatId);
    if (!chat || chat.projectId !== projectId) throw new Refusal(404, 'not-found', 'There is no such chat.');
    if ((await abilitiesOf(chat.adapter)).seen === 'terminal') throw new Refusal(409, 'cannot', 'This agent works in its own terminal: tell it there.');
    return chat;
  }

  return {
    /** Tells the agent of a chat which checks fail, or only one of them by its name; or what the reviews say. */
    async give(projectId: string, { chat: chatId, number, what, check }: { chat: string; number: number; what: 'checks' | 'remarks'; check?: string }): Promise<{ state: 'given' } | NoHub> {
      const { folder } = await chatFor(projectId, chatId);
      const read = await requestAt(folder, number);
      if (isHub(read)) return read;
      const { request } = read;
      if (what === 'checks') {
        const failing = request.checks.filter(({ name, state }) => state === 'failing' && (check === undefined || name === check));
        if (failing.length === 0) throw new Refusal(409, 'moved', 'No check fails any more.');
        send(chatId, await checksText(folder, request, failing));
      } else {
        const said = await remarksOf(folder, request);
        if (isHub(said)) return said;
        if (said.remarks.length === 0) throw new Refusal(409, 'moved', 'No remark is open any more.');
        send(chatId, remarksText(request, said.remarks));
      }
      return { state: 'given' };
    },
    watchOf: (chatId: string): PullWatch | null => watch.of(chatId),
    async watch(projectId: string, { chat: chatId, number, on }: { chat: string; number: number; on: boolean }): Promise<PullWatch | null> {
      if (on) {
        await chatFor(projectId, chatId);
        watch.begin(chatId, number);
      } else watch.end(chatId);
      return watch.of(chatId);
    },
    /** The title and the text of a request, written by the agent of a chat from what the branch holds. */
    async words(top: string, chatId: string, into: string, gone: AbortSignal): Promise<PullWords> {
      const question = await questionForPull(top, into);
      const answer = await askOnce(chatId, question, gone).catch((error) => {
        throw error instanceof Refusal ? error : new Refusal(502, 'no-sentence', `The agent could not write it: ${(error as Error).message}`);
      });
      const words = pullWordsIn(answer);
      if (!words) throw new Refusal(502, 'no-sentence', 'What the agent wrote is no title for a pull request.');
      return words;
    },
    toPerson: (way: { ring(word: Word): void }) => void (ring = way.ring),
    begin: watch.resume,
    close: watch.close,
  };
}
export type Pulls = ReturnType<typeof createPulls>;
