import { keyOf, keyWords } from '../frame/keys.ts';
import { Archive, ArchiveRestore, Bell, BellOff, BellRing, CircleDot, Columns2, Ellipsis, ExternalLink, Eye, EyeOff, Fingerprint, FolderGit2, FolderOutput, Folders, FolderX, FoldVertical, GitMerge, Link, ListChecks, Moon, Pencil, Pin, PinOff, Play, Split, Square, SquareTerminal, Sun, Sunrise, Tag, Trash2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { payerOf } from '../../protocol/accounts.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { visible } from '../../protocol/visible.ts';
import { AwayQuestion } from '../crew/away-question.tsx';
import { hadOwnFolder, stopHelpers } from '../crew/helpers.ts';
import { RemoveFolder } from '../crew/remove-folder.tsx';
import { isUnderWay } from '../crew/state.ts';
import { useKept } from '../frame/kept.ts';
import { late } from '../frame/late.ts';
import { useOpenIn } from '../frame/open-in.ts';
import { addressOf, bothNow, go, openBeside, placeNow } from '../frame/place.ts';
import { roomForTwo } from '../frame/width.ts';
import { here } from '../live/here.ts';
import { AgentsSchema, SettingsSchema, type Agent } from '../../protocol/services.ts';
import { useAnswer } from '../live/answers.ts';
import { useOverSsh, wayBeside } from '../live/machines.ts';
import { isLoose } from '../live/loose.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { copy } from '../parts/copy-text.ts';
import { Dialog } from '../parts/dialog.tsx';
import { HoldButton } from '../parts/hold-button.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { MomentField } from '../parts/moment-field.tsx';
import { Stop } from '../parts/stop.ts';
import { useMoments } from '../chat/later.tsx';
import { useTalkItems } from '../chat/talk-menu.ts';
import { runQuick, sayQuick, useQuickCommands } from '../shells/quick.ts';
import { facts, t } from '../words/words.ts';
import { ringWhenDone, useWhenDone } from '../rings/when-done.ts';
import { afresh, archive, branch, copyIntoTerminal, copySession, deleteForGood, foldEarly, helpersAtWork, lostWith, mute, nameAnew, pin, rename, restore, see, shareTerminal, tieTo, unsee, sleep, stop } from './own.ts';
import { Beside } from './beside.tsx';
import { mark } from './marked.ts';
import { openPage, pagesOf, type MenuPage } from './pages-of.ts';
import { clockOf } from './times.ts';
import { failed, tell, tellFailed } from './way-back.ts';
import './chat-menu.css';

export type { MenuPage };

const MovePage = lazy(() => late(() => import('./move-page.tsx')));
const Issues = lazy(() => late(() => import('../changes/issues.tsx').then(({ Issues: it }) => ({ default: it }))));
const FoldQuestion = lazy(() => late(() => import('../chat/fold-question.tsx')));
const FurtherFolders = lazy(() => late(() => import('../start/further-folders.tsx')));

const linkTo = (chatId: string) => new URL(addressOf({ view: 'chat', chatId }), location.href).href;

async function copyLink(chatId: string): Promise<void> {
  const isThere = await copy(linkTo(chatId));
  tell(() => t(isThere ? 'list.did.copy' : 'list.notCopied'));
}

async function branchOff(chatId: string, ownFolder?: true): Promise<void> {
  const next = await branch(chatId, ownFolder);
  if (next) go({ view: 'chat', chatId: next });
}

function NamePage({ chat, onClose }: { chat: ChatLine; onClose: () => void }) {
  const [name, setName] = useState(chat.title);
  const save = (event: FormEvent) => {
    event.preventDefault();
    void rename(chat.id, name);
    onClose();
  };
  return (
    <Beside name={t('list.newName')} onClose={onClose}>
      <form className="page" onSubmit={save}>
        <input
          type="text" data-first="" aria-label={t('list.newName')} value={name} maxLength={80} autoComplete="off" onFocus={(event) => event.target.select()}
          onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault(); }}
        />
        <Button label={t('list.save')} off={name.trim() === ''} onPress={() => save({ preventDefault() {} } as FormEvent)} />
      </form>
    </Beside>
  );
}

/** As the browser's field for a time writes it, in the person's own time. */
const asField = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const [soonest, latest] = [60_000, 366 * 86_400_000];

function SleepPage({ chat, onClose }: { chat: ChatLine; onClose: () => void }) {
  const [now] = useState(Date.now);
  const moments = useMoments(payerOf(chat.adapter, chat.options.account), chat.id, chat.warmUntil);
  const [own, setOwn] = useState('');
  const until = new Date(own).getTime();
  const isRight = until - now >= soonest && until - now <= latest;
  const choose = (at: number) => {
    void sleep(chat.id, at);
    onClose();
  };
  return (
    <Beside name={t('list.sleep.until')} onClose={onClose}>
      <h3>{t('list.sleep.until')}</h3>
      {moments.map(({ label, later: { at } }, index) => (
        <button key={label} type="button" role="menuitem" data-first={index === 0 ? '' : undefined} onClick={() => choose(at)}>
          <bdi>{label}</bdi><small>{clockOf(at, now)}</small>
        </button>
      ))}
      <hr />
      <form className="page" onSubmit={(event) => { event.preventDefault(); if (isRight) choose(until); }}>
        <MomentField type="datetime-local" aria-label={t('list.sleep.own')} min={asField(now + soonest)} value={own} aria-invalid={(own !== '' && !isRight) || undefined} onChange={(event) => setOwn(event.target.value)} />
        <Button label={t('list.sleep.set')} off={!isRight} onPress={() => choose(until)} />
        {own !== '' && !isRight && <p role="alert">{t('list.sleep.wrong')}</p>}
      </form>
    </Beside>
  );
}

/** The project's commands, each with all it will run. */
function CommandsPage({ chat: { id: chatId, projectId }, onClose }: { chat: ChatLine; onClose: () => void }) {
  const found = useQuickCommands({ projectId, chatId });
  // The settings open for this project.
  const [, choose] = useKept<string | null>('settings scope', null);
  return (
    <Beside name={t('list.commands.name')} onClose={onClose}>
      <h3>{t('list.commands.name')}</h3>
      {found?.prompts?.map((prompt) => (
        <button key={`words ${prompt.own} ${prompt.name}`} type="button" role="menuitem" className="command" onClick={() => { onClose(); void sayQuick(chatId, prompt).catch(tellFailed); }}>
          <bdi>{t(prompt.send ? 'desk.prompts.doSend' : 'desk.prompts.doPut', { name: prompt.name })}</bdi><code dir="auto">{visible(prompt.text)}</code>
        </button>
      ))}
      {found?.commands.map((command) => (
        <button key={`${command.own} ${command.name}`} type="button" role="menuitem" className="command" onClick={() => { onClose(); runQuick({ projectId, chatId }, command); }}>
          <bdi>{command.name}</bdi><code dir="ltr">{visible(command.line)}</code>
        </button>
      ))}
      {found?.commands.length === 0 && !found.prompts && <p className="none">{t('list.commands.none')}</p>}
      <hr />
      <button type="button" role="menuitem" data-first="" onClick={() => { onClose(); choose(projectId); go({ view: 'settings', page: 'commands' }); }}><bdi>{t('list.commands.edit')}</bdi></button>
    </Beside>
  );
}

/** Nobody is left standing in a chat that is gone. */
function leave(chatId: string): void {
  const at = placeNow();
  if ('chatId' in at && at.chatId === chatId) go({ view: 'list' }, { replace: true });
}

function DeleteQuestion({ chat, onClose }: { chat: ChatLine; onClose: () => void }) {
  useLists();
  const along = lostWith([chat.id]);
  return (
    <Dialog
      name={t('list.deleteAsk', { title: chat.title })} open onClose={onClose}
      answers={
        <>
          <Button label={t('list.keep')} onPress={onClose} />
          <HoldButton label={t('list.deleteDo')} hold={t('list.deleteHold')} onDone={async () => { if (await deleteForGood(chat.id)) leave(chat.id); onClose(); }} />
        </>
      }
    >
      <p>{t('list.deleteTells')}</p>
      {isLoose(chat.projectId) && <p>{t('loose.deleteTells')}</p>}
      {along && <p>{t('list.deleteAlong', { what: along })}</p>}
    </Dialog>
  );
}

const stopAll = (chatId: string) => stopHelpers(chatId).then(() => tell(() => t('crew.did.stopAll')), (error) => tell(() => failed(error)));

/** What is done often, and one step further the rest: of a chat at rest nine stand in the first step, More and Delete among them, and `terminal` where the agent shares one (DESIGN.md). `inList`: the menu of its line, which is a link itself: the browser opens that elsewhere. */
function itemsOf(chat: ChatLine, onPage: (page: MenuPage) => void, { how, again }: ReturnType<typeof useWhenDone>, inList: boolean, canName: boolean, { copyInTerminal: copies, sharesTerminal }: Terminals, openIn: MenuItem[], overSsh: boolean): { terminal: MenuItem[]; often: (MenuItem | 'line')[]; rest: (MenuItem | 'line')[] } {
  const { id } = chat;
  // They hold while the line has the focus (`list.tsx`); under a finger there are none, and no second window either.
  const hasMouse = matchMedia('(hover: hover)').matches;
  const key = (name: string) => (hasMouse ? { fact: name } : {});
  // Under a finger the menu is what a long press opens, and from here on a tap marks.
  const several: MenuItem[] = inList ? [{ label: t('marked.begin'), icon: ListChecks, onPress: () => mark(id) }] : [];
  const link: MenuItem[] = inList ? [] : [
    { label: t('list.menu.copyLink'), icon: Link, onPress: () => void copyLink(id) },
    ...(hasMouse ? [{ label: t('list.menu.newWindow'), icon: ExternalLink, onPress: () => void window.open(linkTo(id), `chat-${id}`, 'popup,width=760,height=900') }] : []),
  ];
  if (chat.archivedAt !== null) {
    return { terminal: [], rest: [], often: [
      ...several,
      { label: t('list.menu.restore'), icon: ArchiveRestore, onPress: () => void restore(id) },
      ...link, 'line',
      { label: t('list.menu.delete'), icon: Trash2, danger: true, onPress: () => onPage('delete') },
    ] };
  }
  const isAsleep = chat.sleepsUntil !== null && chat.sleepsUntil > Date.now();
  const atWork = helpersAtWork(id).length;
  const place = placeNow();
  // A subagent answers to its chat, and what is typed in a terminal stands behind no fence: of those there is only a copy.
  const mayShare = sharesTerminal && !chat.helper && chat.options.permission !== 'fenced';
  const isOpen = bothNow()?.includes(id) || ('chatId' in place && place.chatId === id);
  const shared: MenuItem[] = mayShare ? [{ label: t(chat.inTerminal ? 'list.quiet.shareClose' : 'list.quiet.shareOpen'), icon: SquareTerminal, onPress: () => shareTerminal(id, !chat.inTerminal) }] : [];
  // The open chat has it in the first step, a line of the list further in.
  return { terminal: inList ? [] : shared, often: [
    ...(isUnderWay(chat) || chat.state === 'working' || chat.state === 'asking' ? [{ label: t(chat.helper ? 'crew.stop' : 'keys.does.stop'), icon: Stop, onPress: () => void stop(id) }, 'line' as const] : []),
    ...(atWork > 0 ? [{ label: t('crew.stopAll', { count: atWork }), icon: Stop, onPress: () => void stopAll(id) }, 'line' as const] : []),
    { label: t('list.menu.rename'), icon: Pencil, ...key(keyWords(keyOf('keys.does.rename'))), onPress: () => onPage('name') },
    { label: t(chat.pinned ? 'list.menu.unpin' : 'list.menu.pin'), icon: chat.pinned ? PinOff : Pin, ...key(keyWords(keyOf('keys.does.pin'))), onPress: () => void pin(id, !chat.pinned) },
    ...several,
    chat.unread ? { label: t('list.menu.seen'), icon: Eye, onPress: () => void see(id) } : { label: t('marked.unseen'), icon: EyeOff, onPress: () => void unsee(id) },
    {
      label: t('list.menu.rings'), icon: chat.muted ? BellOff : how ? BellRing : Bell,
      items: [
        ...(chat.muted ? [] : (['once', 'always'] as const).map((wish) => ({ label: t(`list.menu.ringWhen.${wish}`), on: how === wish, onPress: () => void ringWhenDone(id, how === wish ? null : wish, again) }))),
        { label: t('list.quiet.mute'), on: chat.muted === true, onPress: () => mute(id, !chat.muted) },
      ],
    },
    'line',
    isAsleep ? { label: t('list.menu.wake'), icon: Sun, onPress: () => void sleep(id, null) } : { label: t('list.menu.sleep'), icon: Moon, onPress: () => onPage('sleep') },
    { label: t('list.menu.archive'), icon: Archive, ...key(keyWords(keyOf('keys.does.archive'))), onPress: () => (atWork > 0 ? onPage('away') : void archive(id)) },
  ], rest: [
    // Four groups: the talk itself, what branches off it, what the chat is and works on, and where else it can be opened or taken.
    // Only of an agent that has told how long its cache lives.
    ...(chat.warmUntil !== null && !chat.helper ? [{ label: t('early.menu'), icon: FoldVertical, on: !chat.keepsWhole, onPress: () => void foldEarly(id, chat.keepsWhole === true) }] : []),
    ...(chat.context !== null && !chat.helper && chat.state === 'resting' ? [{ label: t('afresh.menu'), icon: Sunrise, onPress: () => void afresh(id) }] : []),
    'line',
    { label: t('list.menu.branch'), icon: Split, onPress: () => void branchOff(id) },
    ...(isLoose(chat.projectId) || overSsh ? [] : [{ label: t('chat.branchOwn'), icon: FolderGit2, onPress: () => void branchOff(id, true) }]),
    ...(chat.branch && chat.cutFrom && !chat.helper && !here().store.lists().goals.some((goal) => goal.leadChatId === id && goal.state !== 'dropped') ? [{ label: t('home.menu', { into: chat.cutFrom }), icon: GitMerge, onPress: () => go({ view: 'changes', chatId: id }) }] : []),
    'line',
    // A helper is called as its parent calls it.
    ...(chat.helper || !canName ? [] : [{ label: t('crew.rename.menu'), icon: Tag, onPress: () => void nameAnew(id) }]),
    // Another one is chosen at the head of the chat.
    ...(chat.issue || isLoose(chat.projectId) || overSsh ? [] : [{ label: t('change.issues.tie'), icon: CircleDot, onPress: () => onPage('issue') }]),
    // One in a folder of its own is brought home first, and a helper belongs where its parent is.
    ...(!chat.helper && !chat.branch && !overSsh ? [{ label: t('move.menu'), icon: FolderOutput, onPress: () => onPage('move') }] : []),
    ...(overSsh ? [] : [{ label: t('further.menu'), icon: Folders, onPress: () => onPage('folders') }]),
    ...(hadOwnFolder(chat, here().store.chat(chat.parentChatId ?? '')) ? [{ label: t('crew.folder.remove'), icon: FolderX, onPress: () => onPage('folder') }] : []),
    { label: t('list.menu.commands'), icon: Play, onPress: () => onPage('commands') },
    'line',
    ...(roomForTwo.matches && !isOpen ? [{ label: t('frame.openBeside'), icon: Columns2, onPress: () => openBeside(id) }] : []),
    ...openIn,
    ...link,
    ...(inList ? shared : []),
    ...(!mayShare && copies ? [{ label: t('list.quiet.terminal'), icon: SquareTerminal, onPress: () => copyIntoTerminal(chat, copies) }] : []),
    { label: t('list.quiet.session'), icon: Fingerprint, onPress: () => copySession(id) },
  ] };
}

/** Stands last, whatever else there is. One that was put away has it among its few. */
const lastOf = (chat: ChatLine, onPage: (page: MenuPage) => void): (MenuItem | 'line')[] => (chat.archivedAt === null ? ['line', { label: t('list.menu.delete'), icon: Trash2, danger: true, onPress: () => onPage('delete') }] : []);
/** How the agent's own program can go on with the chat in a terminal: with this one, or with a copy. */
type Terminals = Pick<Agent['abilities'], 'copyInTerminal' | 'sharesTerminal'>;
const useTerminals = (chat: ChatLine | null): Terminals => useAnswer(AgentsSchema, chat && wayBeside(chat.id, '/api/agents')).value?.agents.find(({ id }) => id === chat!.adapter)?.abilities ?? {};

/** Whether its agent, or the one chosen for that, can give a chat a name. As long as nobody knows, yes: then the core says why not. */
function useCanName(chat: ChatLine | null): boolean {
  const by = useAnswer(SettingsSchema, chat && wayBeside(chat.id, '/api/settings')).value?.values.namedBy?.adapter ?? chat?.adapter;
  const agent = useAnswer(AgentsSchema, chat && wayBeside(chat.id, '/api/agents')).value?.agents.find(({ id }) => id === by);
  return !agent || agent.canName === true;
}

export interface ChatMenuProps { button: ReactNode; chat: ChatLine; page: MenuPage | null; onPage: (page: MenuPage | null) => void; /** Things to do in the chat that is open; they stand before the others. */ first?: ReturnType<typeof useTalkItems> }
export function ChatMenuOf({ button, chat, page, onPage, first }: ChatMenuProps) {
  const close = () => onPage(null);
  const whenDone = useWhenDone(chat.id);
  const openIn = useOpenIn({ projectId: chat.projectId, chatId: chat.id })('');
  const overSsh = useOverSsh(chat.id) !== null;
  const { terminal, often, rest } = itemsOf(chat, onPage, whenDone, !first, useCanName(chat), useTerminals(overSsh ? null : chat), openIn, overSsh);
  const more = [...(first?.rest ?? []), ...rest, ...(first?.last ?? [])];
  return (
    <>
      <Menu button={button} items={[...(first?.often ?? []), ...terminal, 'line', ...often, 'line', ...(more.length > 0 ? [{ label: t('list.menu.more'), icon: Ellipsis, items: more }] : []), ...lastOf(chat, onPage)]} />
      {page === 'name' && <NamePage chat={chat} onClose={close} />}
      {page === 'sleep' && <SleepPage chat={chat} onClose={close} />}
      {page === 'away' && <AwayQuestion chat={chat} onClose={close} />}
      {page === 'folder' && <RemoveFolder chat={chat} onClose={close} />}
      {page === 'commands' && <CommandsPage chat={chat} onClose={close} />}
      {page === 'folders' && <Beside name={t('further.head')} onClose={close}><Suspense><FurtherFolders chat={chat} /></Suspense></Beside>}
      {page === 'issue' && <Beside name={t('change.issues.tie')} onClose={close}><Suspense><Issues projectId={chat.projectId} onPick={({ number, title, address, open }) => void tieTo(chat.id, { number, title, address, open })} onClose={close} /></Suspense></Beside>}
      {page === 'move' && <Suspense><MovePage chat={chat} onClose={close} /></Suspense>}
      {page === 'fold' && <Suspense><FoldQuestion chat={chat} onTrouble={(text) => tell(() => text)} onClose={close} /></Suspense>}
      {page === 'delete' && <DeleteQuestion chat={chat} onClose={close} />}
    </>
  );
}

/** Everything that can be done with a chat as a whole. */
export function ChatMenu({ chatId, button }: { chatId: string; button: ReactNode }) {
  const chat = useChat(chatId);
  const [page, onPage] = useState<MenuPage | null>(null);
  const first = useTalkItems(chatId);
  useEffect(() => {
    pagesOf.set(chatId, onPage);
    return () => void pagesOf.delete(chatId);
  }, [chatId]);
  return chat ? <ChatMenuOf button={button} chat={chat} page={page} onPage={onPage} first={first} /> : null;
}

/** All that this menu offers, for whoever looks for it by its name (`finder.tsx`). */
export function useItemsOf(chatId: string): (MenuItem | 'line')[] {
  const chat = useChat(chatId) ?? null;
  const { often: first, rest: near, last } = useTalkItems(chatId);
  const whenDone = useWhenDone(chatId);
  const canName = useCanName(chat);
  const overSsh = useOverSsh(chatId) !== null;
  const copies = useTerminals(overSsh ? null : chat);
  const openIn = useOpenIn({ projectId: chat?.projectId ?? '', chatId })('');
  if (!chat) return [];
  const onPage = (page: MenuPage) => openPage(chatId, page);
  const { terminal, often, rest } = itemsOf(chat, onPage, whenDone, false, canName, copies, openIn, overSsh);
  return [...first, ...terminal, ...often, ...near, ...rest, ...last, ...lastOf(chat, onPage)];
}
