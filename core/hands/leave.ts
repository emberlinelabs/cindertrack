import { isGuarded } from '../../adapters/guarded.ts';
import type { Act } from '../../protocol/events.ts';
import { refusedBy, type Judge } from '../permissions/judge.ts';
import type { Leave } from '../shells/leave.ts';
import type { Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';

/** Folders and files there that start programs, or say what an agent or an editor may do. */
const startsPrograms = new Set(['.claude', '.codex', '.cursor', '.gemini', '.opencode', '.husky', '.githooks', '.vscode', '.idea', '.devcontainer', '.envrc', '.mcp.json']);
/** The setting of a chat with what the person said yes to for all of it outside its project: `read` or `change`, and the place. */
const agreedPlaces = 'far-agreed';

export const isWithin = (folder: string, place: string) => place === folder || place.startsWith(folder.replace(/\/*$/, '/'));

/**
 * What an agent may do to files on another computer. Its own program knows nothing of them, so the mode of its chat is kept here: "Ask first" asks for each change and shows it,
 * "Read only" and "Plan" let nothing be changed, and nobody but "Never ask" leaves the project's folder unasked, wherever a link leads.
 */
export function handsLeave({ store, leave, ruleOnFile }: { store: Pick<Store, 'settings'>; leave: Pick<Leave, 'put' | 'ask'>; ruleOnFile: Judge['ruleOnFile'] }) {
  const agreedIn = (chatId: string) => (store.settings.get(chatId, agreedPlaces) ?? []) as string[];
  return {
    command: leave.ask,
    /** A rule of the person speaks of this file, so what stands in it is not found by a search. */
    isShut: (chat: Chat, real: string, at: { project: string; home: string }): boolean => ['refuse', 'ask'].includes(ruleOnFile(chat, real, at)?.how ?? ''),
    /** Null: it may. Otherwise why not, for the agent. `real`: the place the act is about, links followed. */
    async file(chat: Chat, act: Extract<Act, { kind: 'read' | 'change' }>, real: string, { project, home }: { project: string; home: string }, gone: AbortSignal): Promise<string | null> {
      const { permission } = chat.options;
      const isChange = act.kind === 'change';
      if (isChange && (permission === 'read' || permission === 'plan')) return 'This chat only reads and plans, so nothing is changed.';
      const rule = ruleOnFile(chat, real, { project, home });
      if (rule?.how === 'refuse') return refusedBy(rule.text);
      if (permission === 'free') return null;
      const isOutside = !isWithin(project, real);
      const isNew = isOutside && !agreedIn(chat.id).some((one) => one === `change ${real}` || (!isChange && one === `read ${real}`));
      const asks = rule?.how === 'ask' || (rule?.how !== 'allow' && (isNew || (isChange && permission === 'ask'))) || (isChange && isGuarded(real.slice(isOutside ? 0 : project.length), startsPrograms));
      if (!asks) return null;
      const said = await leave.put(chat.id, act, isNew && rule?.how !== 'ask' ? [{ id: 'chat', allows: true, lasts: 'chat', rule: real }] : [], gone);
      if (typeof said === 'string') return said;
      if (said.by === 'chat') store.settings.set(chat.id, agreedPlaces, [...agreedIn(chat.id), `${act.kind} ${real}`]);
      return null;
    },
  };
}
export type HandsLeave = ReturnType<typeof handsLeave>;
