import type { SettingValues } from '../../protocol/services.ts';
import { Refused } from '../goals/states.ts';
import type { Services } from '../services.ts';
import type { Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';

type Reach = SettingValues['agentsChats'];
const far: Record<Reach, number> = { off: 0, read: 1, write: 2 };

/** Which chats the agent of a chat reaches. */
export function reachOn(store: Store, valueOf: Services['valueOf']) {
  const reachOf = (projectId: string): Reach => valueOf(projectId, 'agentsChats');
  /** A project that is closed to this stays closed to the agents of others. */
  const isOpen = (from: string, to: string, how: Reach) => far[reachOf(from)] >= far[how] && (from === to || (valueOf(from, 'agentsChatsWide') && far[reachOf(to)] >= far[how]));

  return {
    reachOf,
    /** All of them, the last changed first. Helpers are their parent's. */
    from: (chat: Chat, how: Reach) => store.chats.lines().filter((one) => one.id !== chat.id && one.parentChatId === null && isOpen(chat.projectId, one.projectId, how)),
    /** One by its id. Of a chat that is closed to this agent it is not even said that it is there. */
    to(chat: Chat, id: string, how: Reach): Chat {
      if (id === chat.id) throw new Refused('own-chat', 'This is your own chat.');
      const other = store.chats.get(id);
      if (!other || other.parentChatId !== null || !isOpen(chat.projectId, other.projectId, how)) throw new Refused('no-chat', how === 'write' ? `There is no chat ${JSON.stringify(id)} that you may write to. chat_list has those there are.` : `There is no chat ${JSON.stringify(id)} for you. chat_list has those there are.`);
      return other;
    },
  };
}
export type OtherChats = ReturnType<typeof reachOn>;
