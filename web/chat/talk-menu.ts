import { FileCode, FileDiff, FileDown, FileJson, FileText, Folder, FolderInput, FoldVertical, MessageCircleQuestion, Search, SquareTerminal, Workflow } from 'lucide-react';
import type { ChatLine } from '../../protocol/wire.ts';
import { keyFact, keyOf } from '../frame/keys.ts';
import { late } from '../frame/late.ts';
import { layWorkflowOf } from '../frame/laid-for.ts';
import { go } from '../frame/place.ts';
import { useWidth } from '../frame/width.ts';
import { openPage } from '../list/pages-of.ts';
import { tell } from '../list/way-back.ts';
import { useHasWorkflow } from '../live/machines.ts';
import { useChat } from '../live/use-store.ts';
import type { MenuItem } from '../parts/menu.tsx';
import { logos } from '../parts/logos/index.ts';
import { t } from '../words/words.ts';
import { useAskBeside } from './asides.ts';
import { useAgents, useShowsThoughts } from './asked.ts';
import { chooseFile, save } from './by-hand.ts';
import { isAtWork, saidFull } from './context-word.tsx';
import type { Kind } from './take-out.ts';
import { useFinding } from './use-find.ts';

const takingOut = () => late(() => import('./take-out.ts'));
const whyOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function saveAs(chat: ChatLine, kind: Kind, thoughts: boolean): Promise<void> {
  tell(() => t('chat.takeOut.working'));
  try {
    const { name, blob, missing } = await (await takingOut()).takeOut(chat, logos[chat.adapter]?.name ?? chat.adapter, kind, thoughts);
    save(name, blob);
    tell(() => (missing > 0 ? t('chat.takeOut.missing', { name, count: missing }) : t('chat.takeOut.done', { name })));
  } catch (error) {
    tell(() => t('chat.takeOut.failed', { why: whyOf(error) }));
  }
}

/** Reads a chat of a file into this project and opens it. */
export async function readChatIn(projectId: string): Promise<void> {
  const file = await chooseFile('.json,application/json');
  if (!file) return;
  try {
    go({ view: 'chat', chatId: await (await takingOut()).takeIn(projectId, file) });
  } catch (error) {
    tell(() => t('chat.takeOut.inFailed', { why: whyOf(error) }));
  }
}

/** What the menu of the open chat has besides: things to do with what stands in it. `rest` and `last` stand one step further, before and after the others there. */
export function useTalkItems(chatId: string): { often: (MenuItem | 'line')[]; rest: MenuItem[]; last: MenuItem[] } {
  const chat = useChat(chatId);
  const thoughts = useShowsThoughts();
  const [, setFinding] = useFinding(chatId);
  const ask = useAskBeside(chatId);
  const isPhone = useWidth() === 'phone';
  const canFold = useAgents(chat?.projectId ?? '')?.agents.find(({ id }) => id === chat?.adapter)?.abilities.fold ?? false;
  const hasWorkflow = useHasWorkflow(chatId);
  if (!chat) return { often: [], rest: [], last: [] };
  // A phone has no panel beside the talk, and no other way there than this.
  const pages = isPhone ? ([['changes', FileDiff], ['files', Folder], ['terminal', SquareTerminal]] as const).map(([view, icon]) => ({ label: t(`frame.${view}`), icon, onPress: () => go({ view, chatId }) })) : [];
  const full = saidFull(chat);
  return { often: [
    ...pages, ...(isPhone ? ['line' as const] : []),
    { label: t('chat.find.menu'), icon: Search, ...keyFact(keyOf('keys.does.findHere')), onPress: () => setFinding(true) },
  ], rest: [
    ...(hasWorkflow ? [{ label: `${t('settings.flow.forChat')}…`, icon: Workflow, onPress: () => layWorkflowOf(chatId) }] : []),
    { label: t('chat.aside.menu'), icon: MessageCircleQuestion, onPress: () => ask() },
    ...(canFold && full !== null ? [{ label: t('box.fold'), icon: FoldVertical, fact: t('box.full', { share: full }), off: isAtWork(chat) && t('box.foldLater'), onPress: () => openPage(chatId, 'fold') }] : []),
  ], last: [
    {
      label: t('chat.takeOut.menu'), icon: FileDown,
      items: [
        { label: t('chat.takeOut.page'), icon: FileCode, onPress: () => void saveAs(chat, 'page', thoughts) },
        { label: t('chat.takeOut.markdown'), icon: FileText, onPress: () => void saveAs(chat, 'markdown', thoughts) },
        { label: t('chat.takeOut.file'), icon: FileJson, onPress: () => void saveAs(chat, 'file', thoughts) },
        { label: t('chat.takeOut.openCode'), icon: FileJson, onPress: () => void saveAs(chat, 'open-code', thoughts) },
      ],
    },
    { label: t('chat.takeOut.in'), icon: FolderInput, onPress: () => void readChatIn(chat.projectId) },
  ] };
}
