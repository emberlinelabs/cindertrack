import type { Action } from '../../protocol/wire.ts';
import type { Reason } from './connection.ts';

export type MessageAction = Extract<Action, { message: unknown }>;
/** A message of this device whose row has not come yet. */
export interface Waiting {
  action: MessageAction;
  at: number;
  state: 'on-its-way' | 'accepted' | 'refused';
  error?: Reason;
}

const nobody: Waiting[] = [];

/** Messages by chat, in the order they were sent. The list of a chat is the same object as long as nothing in it changed. */
export function createWaiting() {
  const chats = new Map<string, Waiting[]>();

  return {
    of: (chatId: string) => chats.get(chatId) ?? nobody,
    chatIds: () => [...chats.keys()],
    clear: () => chats.clear(),
    begins(action: MessageAction, error?: Reason): void {
      const others = this.of(action.chatId).filter((one) => one.action.message.id !== action.message.id);
      chats.set(action.chatId, [...others, { action, at: Date.now(), state: error ? 'refused' : 'on-its-way', ...(error && { error }) }]);
    },
    answered({ chatId, message }: MessageAction, error?: Reason): void {
      if (!chats.has(chatId)) return;
      const state = error ? 'refused' : 'accepted';
      chats.set(chatId, this.of(chatId).map((one) => (one.action.message.id === message.id ? { ...one, state, ...(error && { error }) } : one)));
    },
    keep(chatId: string, stays: (one: Waiting) => boolean): void {
      const all = this.of(chatId);
      const left = all.filter(stays);
      if (left.length === 0) chats.delete(chatId);
      else if (left.length < all.length) chats.set(chatId, left);
    },
  };
}
