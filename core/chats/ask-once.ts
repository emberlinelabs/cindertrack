import type { Adapter } from '../../adapters/contract.ts';
import type { AgentModel } from '../../protocol/services.ts';
import { Refusal } from '../refusal.ts';
import type { Store } from '../store/open.ts';

/** Asks the cheapest model of a chat's agent something beside the chat, which hears nothing of it. */
export type AskOnce = (chatId: string, question: { order: string; text: string }, stop: AbortSignal) => Promise<string>;

const limitMs = 60_000;

export const askOnceOn = ({ store, agents, environment }: {
  store: Store;
  agents: { adapterFor(id: string): Promise<Adapter>; modelsOf(id: string): Promise<AgentModel[]> };
  environment(of: { agent: string; project: string; account?: string | undefined }): NodeJS.ProcessEnv;
}): AskOnce => async (chatId, question, stop) => {
  const chat = store.chats.get(chatId);
  if (!chat) throw new Refusal(404, 'not-found', 'There is no such chat.');
  const adapter = await agents.adapterFor(chat.adapter);
  if (!adapter.answerOnce) throw new Refusal(409, 'cannot', 'This agent cannot be asked something beside its chat.');
  const cheapest = (await agents.modelsOf(chat.adapter)).reduce<AgentModel | null>((least, one) => (least && least.rank <= one.rank ? least : one), null);
  return adapter.answerOnce(environment({ agent: chat.adapter, project: chat.projectId, account: chat.options.account }), { model: cheapest?.id ?? null, ...question }, AbortSignal.any([stop, AbortSignal.timeout(limitMs)]));
};
