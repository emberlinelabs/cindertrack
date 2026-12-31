import type { ChatLine } from '../../protocol/wire.ts';
import { figureOf, type Figure } from '../drawn/figures.ts';
import type { Agent } from './agents.ts';

/** Those that work for the chat, as a picture shows them. `isLast`: nothing came after what is shown, so that what the lines of the chats say now holds for it. */
export function figuresOf(agents: Agent[], chats: ChatLine[], isLast: boolean): Figure[] {
  return agents.filter(({ depth }) => depth > 0).map((agent): Figure => {
    const { key, act, chat, parent, acts, turns, to, from } = agent;
    const of = parent && parent.depth > 0 ? parent.key : null;
    const line = chats.find(({ id }) => id === chat.chatId);
    if (!act && isLast && line) return figureOf(line, of);
    const running = act && isLast ? (line?.background.find(({ itemId }) => itemId === act.id)?.doing ?? acts.findLast(({ state }) => state === 'running')) : undefined;
    const how = act ? act.state : turns.at(-1)?.how;
    const is = to === null ? 'working' : how === 'stopped' ? 'stopped' : how === undefined || how === 'ok' || how === 'done' ? 'done' : 'failed';
    return { key, of, agent: chat.adapter, is, doing: is === 'working' && running ? { kind: running.kind as NonNullable<Figure['doing']>['kind'], text: running.text } : null, writes: false, since: from };
  });
}
