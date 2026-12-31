import { Archive, ArchiveRestore, CalendarSync, Clock, CornerDownLeft, Eraser, FolderPlus, Gauge, ListEnd, Paperclip, Plug, Plus, Slash, Sunrise, Target } from 'lucide-react';
import { lazy, Suspense, useState, type ReactNode } from 'react';

import { payerOf } from '../../protocol/accounts.ts';
import type { AgentOptions } from '../../protocol/commands.ts';
import { machineOf } from '../../protocol/machines.ts';
import { wordsOf } from '../../protocol/reply.ts';
import type { Agent } from '../../protocol/services.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { keyFact, keyOf } from '../frame/keys.ts';
import { useKept } from '../frame/kept.ts';
import { late } from '../frame/late.ts';
import { go } from '../frame/place.ts';
import { Beside } from '../list/beside.tsx';
import { act } from '../live/act.ts';
import { isLoose } from '../live/loose.ts';
import { useOverSsh } from '../live/machines.ts';
import { Button } from '../parts/button.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { useNewSchedule } from '../schedules/draft.ts';
import { facts, moment, number, share, short, t } from '../words/words.ts';
import { putAside, takeUp, useAsides } from './asides.ts';
import { useCommands, useSendWith } from './asked.ts';
import { FileField } from './attachments.tsx';
import { nowKey } from './box-keys.ts';
import { ContextFacts, fullnessOf } from './context-word.tsx';
import { isEmpty, useDraft, writeDraft } from './draft.ts';
import { Moments, type Later } from './later.tsx';
import { useUploads } from './uploads.ts';

const FurtherFolders = lazy(() => late(() => import('../start/further-folders.tsx')));
const FoldQuestion = lazy(() => late(() => import('./fold-question.tsx')));
const ClearQuestion = lazy(() => late(() => import('./clear-question.tsx')));

/** Its first line, not too long for a line of a menu. */
export const brief = (text: string) => { const [line = ''] = text.trim().split('\n'); return line.length > 48 ? `${line.slice(0, 46).trimEnd()}…` : line; };

export interface PlusOf {
  /** Of the draft. */
  name: string;
  chatId: string;
  projectId: string;
  chat: ChatLine | null;
  adapter: string;
  agent: Agent | undefined;
  options: AgentOptions;
  hasGoal: boolean;
  /** What is written here can become one, now or once the chat rests. */
  mayBeGoal: boolean;
  /** A message could go now. */
  canSend: boolean;
  /** How many the box itself adds to the agent's commands. */
  own: number;
  /** Of a new chat: before all others that are not files. */
  more: MenuItem[];
  /** Of a new chat, whose folders stand under its box. Left out: it can have none. */
  onAddFolder?: (() => void) | undefined;
  onCommands(): void;
  onSend(later: Later): void;
  /** Only while a turn runs into which the message would go: the other ways it can go. */
  onSendAs?: ((how: 'send' | 'now') => void) | undefined;
  canNow: boolean;
  /** The caret goes back into the box. */
  onBack(): void;
  onTrouble(text: string): void;
}

/** Everything that goes with a message or is done with the chat from its box. What cannot be done now stays, and says why; what never can is not there. */
export function PlusMenu({ name, chatId, projectId, chat, adapter, agent, options, hasGoal, mayBeGoal, canSend, own, more, onAddFolder, onCommands, onSend, onSendAs, canNow, onBack, onTrouble }: PlusOf): ReactNode {
  const draft = useDraft(name);
  const isUploading = useUploads(name).length > 0;
  const asides = useAsides(projectId);
  const sendWith = useSendWith();
  const newSchedule = useNewSchedule();
  const [, setScope] = useKept<string | null>('settings scope', null);
  const [page, setPage] = useState<'folders' | 'later' | 'context' | 'fold' | 'clear' | null>(null);
  // To count them the agent's program has to be started, so nobody does before the menu is wanted.
  const [isWanted, setWanted] = useState(false);
  const commands = useCommands(adapter, projectId, isWanted && agent !== undefined);
  const say = (error: Error) => onTrouble(t('box.notDone', { reason: error.message }));

  const isBusy = chat !== null && (chat.state === 'working' || chat.state === 'asking');
  const whileBusy = isBusy && t('box.notNow.turn');
  const nothing = isEmpty(draft) ? t('box.notNow.empty') : isUploading && t('box.notNow.files');
  const count = commands && commands.length + own;
  const full = chat && fullnessOf(chat);
  const { seen, resume } = agent?.abilities ?? {};
  // An agent without a session of its own has none to begin anew, and a helper's belongs to its parent.
  const mayBeginAnew = chat !== null && !chat.helper && resume === true && seen !== 'terminal';
  // A schedule is of this computer, and holds words only.
  const mayRepeat = projectId !== '' && !isLoose(projectId) && machineOf(projectId) === null;
  const overSsh = useOverSsh(projectId) !== null;
  const addFolder = overSsh ? undefined : chat ? () => setPage('folders') : onAddFolder;

  const items = (choose: () => void): (MenuItem | 'line')[] => [
    { label: t('box.addFiles'), icon: Paperclip, onPress: choose },
    ...(addFolder ? [{ label: t('further.add'), icon: FolderPlus, onPress: addFolder }] : []),
    ...more,
    ...(mayBeGoal ? [{
      label: t('box.asGoal'), icon: Target, fact: t('box.asGoalWhat'), off: whileBusy || ((chat?.background.length ?? 0) > 0 && t('box.notNow.background')) || (hasGoal && t('box.notNow.hasGoal')),
      onPress: () => { writeDraft(name, (one) => ({ ...one, goal: true, again: undefined })); onBack(); },
    }] : []),
    ...(agent ? [{ label: t('box.suggestCommands'), icon: Slash, ...(count !== undefined && { fact: count > 99 ? '99+' : number(count) }), onPress: onCommands }] : []),
    { label: t('box.toTools'), icon: Plug, onPress: () => { if (projectId && !isLoose(projectId)) setScope(projectId); go({ view: 'settings', page: 'servers' }); } },
    'line',
    ...(onSendAs && canNow ? [{ label: t('box.now'), icon: CornerDownLeft, ...keyFact(nowKey(sendWith)), off: nothing || (!canSend && t('box.notNow.agent')), onPress: () => onSendAs('now') }] : []),
    ...(onSendAs ? [{ label: t('box.afterTurn'), icon: ListEnd, off: nothing || (!canSend && t('box.notNow.agent')), onPress: () => onSendAs('send') }] : []),
    { label: t('box.later'), icon: Clock, off: (mayBeGoal && (draft.goal || draft.again) && t('box.notNow.goal')) || nothing || (!canSend && t('box.notNow.agent')), onPress: () => setPage('later') },
    ...(mayRepeat ? [{
      label: t('box.schedule'), icon: CalendarSync, fact: t(draft.files.length > 0 ? 'box.scheduleWords' : 'box.scheduleWhat'),
      onPress: () => newSchedule({ projectId, adapter, options, name: brief(draft.text), prompt: draft.text.trim() }),
    }] : []),
    ...(projectId ? [{ label: t('box.putAside'), icon: Archive, ...keyFact(keyOf('box.putAside')), off: nothing, onPress: () => putAside(name, projectId).catch(say) }] : []),
    ...asides.map((aside) => ({
      label: t('box.takeUp', { what: brief(wordsOf(aside.text)) || aside.files.map((file) => file.name).join(', ') }), icon: ArchiveRestore, fact: moment(aside.at), onPress: () => takeUp(name, aside).then(onBack, say),
    })),
    'line',
    ...(chat?.context && full !== null ? [{ label: t('box.contextIs'), icon: Gauge, fact: facts(share(full), t('compare.tokens', { count: short(chat.context.used) })), onPress: () => setPage('context') }] : []),
    ...(mayBeginAnew ? [
      { label: t('afresh.menu'), icon: Sunrise, off: whileBusy, onPress: () => act({ type: 'fresh', chatId }).catch(say) },
      { label: t('afresh.clear'), icon: Eraser, off: whileBusy || (chat.background.length > 0 && t('box.notNow.background')), onPress: () => setPage('clear') },
    ] : []),
  ];
  const close = () => setPage(null);
  return (
    <span className="over-of" onPointerDown={() => setWanted(true)} onClick={() => setWanted(true)}>
      <FileField name={name} chatId={chatId}>{(choose) => <Menu button={<Button kind="bare" icon={Plus} hint={t('box.add')} />} items={items(choose)} />}</FileField>
      {page === 'folders' && <Beside name={t('further.head')} onClose={close}><Suspense><FurtherFolders chat={chat!} /></Suspense></Beside>}
      {page === 'later' && <Beside name={t('box.later')} onClose={close}><Suspense><Moments payer={payerOf(adapter, options.account)} beside={projectId} isSet={false} onPick={(later) => { close(); if (later) onSend(later); }} /></Suspense></Beside>}
      {page === 'context' && chat && <Beside name={t('box.contextIs')} onClose={close}><ContextFacts chat={chat} canFold={agent?.abilities.fold ?? false} onFold={() => setPage('fold')} onTrouble={onTrouble} onClose={close} /></Beside>}
      {page === 'fold' && <Suspense><FoldQuestion chat={chat!} onTrouble={onTrouble} onClose={close} /></Suspense>}
      {page === 'clear' && <Suspense><ClearQuestion chat={chat!} hasGoal={hasGoal} onTrouble={onTrouble} onClose={close} /></Suspense>}
    </span>
  );
}
