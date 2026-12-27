import { IssueOfChatSchema, type IssueOfChat } from '../../protocol/wire.ts';
import { issueIn, issueNow } from '../git/requests.ts';
import { issueOf } from '../store/chats.ts';
import type { Store } from '../store/open.ts';

/** An issue is opened and closed a few times in its life. */
const fresh = 30 * 60_000;

export function tie(store: Store, chatId: string, issue: IssueOfChat | null): void {
  store.inOne(() => {
    store.settings.set(chatId, issueOf, issue);
    store.chats.tellAgain(chatId);
  });
}

/** For the first words of a chat. A link that does not read as one of GitHub's ties nothing. */
export function tieByWords(store: Store, chatId: string, text: string): void {
  const its = IssueOfChatSchema.safeParse(issueIn(text));
  if (its.success) store.settings.set(chatId, issueOf, its.data);
}

/** Whoever opens a chat with an issue asks for how that stands: GitHub hears of it once in half an hour, however many windows look, and also when it did not answer. */
export function issuesOn({ store, now, read = issueNow }: { store: Store; now(): number; read?: typeof issueNow }) {
  const looked = new Map<string, number>();
  return {
    async look(chatId: string): Promise<void> {
      const chat = store.chats.get(chatId);
      const its = IssueOfChatSchema.safeParse(store.settings.get(chatId, issueOf)).data;
      if (!chat || !its) return;
      const key = its.address;
      if (now() - (looked.get(key) ?? -Infinity) < fresh) return;
      looked.set(key, now());
      const answer = await read(chat.folder, its.number).catch(() => null);
      if (answer?.state !== 'issue' || answer.issue.address !== its.address) return;
      const { number, title, address, open } = answer.issue;
      // Of all chats that work on it: it may have been tied to another one meanwhile.
      for (const { scope, value } of store.settings.ofName(issueOf)) {
        const old = value as IssueOfChat;
        if (old.address === address && (old.open !== open || old.title !== title)) tie(store, scope, { number, title, address, open });
      }
    },
  };
}
