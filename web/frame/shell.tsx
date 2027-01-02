import { ChevronLeft, Columns2, PanelLeft, PanelRight, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { createContext, use, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useAgents } from '../chat/asked.ts';
import { useLayout } from '../layouts/layout.ts';
import { hasTrack, tabsOf } from '../layouts/places.ts';
import { here, onShow } from '../live/here.ts';
import { useChat, useGoal, useIsAbsent, useLists, useSurfaceLine } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { CrewLine } from '../crew/crew-line.tsx';
import { actIn, inTheMiddle } from '../crew/where.ts';
import { AwayNotice, MachineNotice } from '../start/away.tsx';
import { NewChat } from '../start/new-chat.tsx';
import { NoChat } from '../start/no-chat.tsx';
import { t } from '../words/words.ts';
import { areasOf, chatOf, pageAt, pageLeft, placeOfPage, type PanelWish } from './areas.ts';
import { BrandHome } from './brand.tsx';
import { ChatHead } from './chat-head.tsx';
import { tellFailed } from '../list/way-back.ts';
import { runQuick, sayQuick, useQuickCommands, useQuickKeys } from '../shells/quick.ts';
import { useDevice } from './device.ts';
import { Edge } from './edge.tsx';
import { useFinding, useFindsSecond } from './finding.ts';
import { handIsAt, InFocus, InPanel } from './in-focus.ts';
import { watchKeyboard } from './keyboard.ts';
import { useKey } from './keys.ts';
import { ListArea, PlacesBar } from './list-area.tsx';
import { keepPanel, usePanelOf } from './open-tabs.ts';
import { Own } from './own.tsx';
import { Panels } from './panel-area.tsx';
import { fetchAhead, Piece } from './pieces.tsx';
import { openLink } from './open-file.ts';
import { KeysSheet } from './keys-sheet.tsx';
import { layWorkflowOf, useLaidFor } from './laid-for.ts';
import { hearShow, panelStandsAt, shut, type ShowFrame } from './shown.ts';
import { cameBackFrom, closeOne, focusOn, go, goBack, goUp, isTalk, settingsPage, standsAt, takeLinks, talkOf, useBoth, usePlace, type Place } from './place.ts';
import { projectOfNew } from '../live/not-yet.ts';
import { keepApp } from '../rings/rings.ts';
import { OthersWait, WaitsLine } from './waits-line.tsx';
import { useWays } from './ways.ts';
import { useRoomForTwo, useWidth } from './width.ts';
import './shell.css';

// What the layouts change in the look of every folder; what they change on a page that comes later comes with that page.
import.meta.glob(['../layouts/*.css', '!../layouts/{goals,schedules,settings,track,transcript}.css'], { eager: true });

export { Panel } from './panel-area.tsx';

/** What the head of the talk has beside what a screen puts there. */
interface Around {
  up: (() => void) | null;
  showList: (() => void) | null;
  panel: { isOpen: boolean; toggle: () => void } | null;
  /** Looks for a second chat to stand beside this one. */
  findSecond: (() => void) | null;
  /** This is one of two chats. */
  ofTwo: { chatId: string; name: string; isSecond: boolean } | null;
  /** Where the head of the talk stands when it is not over its words. */
  headAt?: HTMLElement | null;
}
const AroundContext = createContext<Around>({ up: null, showList: null, panel: null, findSecond: null, ofTwo: null });

/** The middle area: a screen gives its head, what is read and what stays at the foot. */
export function Talk({ head, children, foot, toPanel }: { head: ReactNode; children: ReactNode; foot?: ReactNode; /** Opens the panel where no chat has one yet. */ toPanel?: (() => void) | undefined }) {
  const { up, showList, panel: ofChat, findSecond, ofTwo, headAt } = use(AroundContext);
  const panel = ofChat ?? (toPanel ? { isOpen: false, toggle: toPanel } : null);
  const isInFocus = use(InFocus) !== false;
  const take = ofTwo && !isInFocus ? () => focusOn(ofTwo.chatId) : undefined;
  const bar = (
    <header className="bar">
      {up && <span className="on-phone"><Button icon={ChevronLeft} hint={t('frame.back')} onPress={up} /></span>}
      {showList && <span className="on-desk list-folded"><BrandHome /><Button icon={PanelLeft} hint={t('frame.showList')} onPress={showList} /></span>}
      {head}
      {!ofTwo?.isSecond && <Own is="NowPill" />}
      {findSecond && <span className="on-desk"><Button icon={Columns2} hint={t('frame.findSecond')} onPress={findSecond} /></span>}
      {panel && <span className="on-desk panel-here" data-open={panel.isOpen || undefined}><Button icon={PanelRight} hint={t(panel.isOpen ? 'frame.closePanel' : 'frame.openPanel')} on={panel.isOpen} onPress={panel.toggle} /></span>}
      {ofTwo && <span className="on-desk close-here"><Button icon={X} hint={t('frame.closeOne')} onPress={() => closeOne(ofTwo.chatId)} /></span>}
    </header>
  );
  return (
    // A page has one main part; which of the two that is does not change with the focus. `data-page`: nobody writes at its foot, so it is no talk.
    // Only of a page may a style ask what stands in it (`:has`): in a talk that grows it would be asked again for all of it at each word.
    <div
      className="talk" data-page={foot ? undefined : ''} data-chat={ofTwo?.chatId} role={ofTwo?.isSecond ? 'region' : 'main'} aria-label={ofTwo?.name} tabIndex={-1} data-focus={(ofTwo && isInFocus) || undefined}
      onPointerDownCapture={take} onFocusCapture={take}
    >
      {headAt ? createPortal(bar, headAt) : bar}
      <div className="talk-body">{children}</div>
      {foot && <footer className="talk-foot">{foot}</footer>}
    </div>
  );
}

/** The first area, for a screen that brings a list of its own. */
export function Side({ name, head, children }: { name: string; head: ReactNode; children: ReactNode }) {
  return <nav className="list" tabIndex={-1} aria-label={name}><header className="bar">{head}</header><div className="list-body">{children}</div></nav>;
}

function ChatPage({ chatId }: { chatId: string }) {
  const chat = useChat(chatId);
  const isAbsent = useIsAbsent(chatId);
  const projectId = chat?.projectId ?? '';
  const quick = useQuickCommands(chat ? { projectId, chatId } : null);
  useQuickKeys([...(quick?.commands ?? []), ...(quick?.prompts ?? [])], (one) => ('line' in one ? runQuick({ projectId, chatId }, one) : void sayQuick(chatId, one, true).catch(tellFailed)));
  const agent = useAgents(projectId)?.agents.find(({ id }) => id === chat?.adapter);
  if (!chat) return isAbsent ? <NoChat /> : <Talk head={null}><p className="hollow" role="status">{t('list.loading')}</p></Talk>;
  // An agent that has only a program for a terminal: that is the talk, and while it runs one writes into it.
  if (agent?.abilities.seen === 'terminal') {
    const box = chat.state === 'working' ? <Piece is="TerminalFoot" chatId={chatId} agent={agent.label} /> : <Piece is="Box" chatId={chatId} />;
    return <Talk head={<ChatHead chat={chat} />} foot={<><AwayNotice /><OthersWait chatId={chatId} /><WaitsLine chatId={chatId} />{box}</>}><Piece is="ChatTerminal" key={chatId} chatId={chatId} /></Talk>;
  }
  const read = talkOf(chatId);
  if (read.view === 'helper') return <Piece is="SubAgent" key={read.helperId} chatId={chatId} helperId={read.helperId} itemId={read.itemId} />;
  return (
    <Talk head={<ChatHead chat={chat} />} foot={<><AwayNotice /><MachineNotice beside={chatId} /><OthersWait chatId={chatId} /><WaitsLine chatId={chatId} /><CrewLine chatId={chatId} /><Piece is="TrustCard" of={{ projectId: chat.projectId, chatId }} /><Piece is="Asks" chatId={chatId} /><Piece is="Box" chatId={chatId} /></>}>
      <Piece is="Transcript" key={chatId} chatId={chatId} />
    </Talk>
  );
}

/** A goal in the place of the talk, at the end of the line that leads to it. */
function GoalPage({ chatId, goalId }: { chatId: string; goalId: string }) {
  const chat = useChat(chatId);
  return <Talk head={chat && <ChatHead chat={chat} />} foot={<Piece is="LandBar" goalId={goalId} />}><Piece is="GoalOnTrack" goalId={goalId} chatId={chatId} /></Talk>;
}

/** Where one step up from here leads. */
function upOf(place: Place, chatId: string | null): Place | null {
  if (place.view === 'list') return null;
  if (place.view === 'goal' && chatId) return { view: 'goals', chatId };
  if (place.view === 'settings' && place.page) {
    const { page, thing } = settingsPage(place.page);
    // From one thing of a page to that page, and from there to the list of pages.
    return { view: 'settings', ...(thing !== undefined && { page }), ...(place.project && { project: place.project }) };
  }
  if (place.view === 'schedules' && place.id) return { view: 'schedules', ...(place.change && { id: place.id }) };
  if (chatId && place.view === 'helper') return { view: 'chat', chatId, itemId: place.helperId };
  if (chatId && place.view !== 'chat') return talkOf(chatId);
  return { view: 'list' };
}

export function Shell() {
  const address = usePlace();
  const both = useBoth();
  const hasRoomForTwo = useRoomForTwo();
  const two = hasRoomForTwo ? both : null;
  const ownWidth = useWidth();
  // A phone has one area at a time: there a subagent has the place of the talk, and its own way back.
  const isWhole = ownWidth === 'phone' && address.view === 'agent';
  const place = useMemo(() => (isWhole ? inTheMiddle(address) : address), [isWhole, address]);
  useLayoutEffect(() => { if (place !== address) go(place, { replace: true }); }, [place, address]);
  // The second chat stands where the panel would: that is a drawer then.
  const width = two && ownWidth === 'wide' ? 'narrow' : ownWidth;
  const layout = useLayout();
  const app = useRef<HTMLDivElement>(null);
  const { chats, goals, surfaces } = useLists();
  const titleOf = (id: string) => chats.find((one) => one.id === id)?.title ?? '';
  const hasGoals = (id: string) => goals.some(({ leadChatId }) => leadChatId === id) || chats.some((one) => one.id === id && one.ownGoal);
  const goal = useGoal(place.view === 'goal' ? place.goalId : '');
  const surface = useSurfaceLine(place.view === 'surface' ? place.surfaceId : '');
  const [ownList, setOwnList] = useDevice<number | null>('width-of-list', null);
  const [ownPanel, setOwnPanel] = useDevice<number | null>('width-of-panel', null);
  const [isFolded, setFolded] = useDevice('list-folded', false);
  /** For a chat nobody was at yet on this device; every other one has its panel as it was left. */
  const [first, setFirst] = useDevice<PanelWish>('panel', { open: true, tab: tabsOf[layout][0]! });

  useEffect(() => takeLinks((to) => (to.view === 'files' ? void openLink(to) : go(to))), []);
  useEffect(watchKeyboard, []);
  // The list stands: a chat that is opened next is to be there at once, and so are the menus and what the finder finds, also without a line.
  const [isAhead, setAhead] = useState(false);
  useEffect(() => void fetchAhead().then(() => (setAhead(true), keepApp())).catch(() => {}), []);

  const [goalChatId, surfaceChatId] = [goal?.leadChatId ?? null, surface?.chatId ?? null];
  const ofChat = chatOf(place, goalChatId, surfaceChatId);
  const kept = usePanelOf(ofChat ?? '');
  const isBack = isTalk(place) && cameBackFrom() === ofChat;
  // A screen of an agent can be gone since.
  const isGone = kept?.tab === 'surface' && chats.length > 0 && !surfaces.some(({ id }) => id === kept.path);
  const wish = (isGone ? kept.under : isBack ? (kept?.under ?? kept) : kept) ?? first;
  const setWish = (next: PanelWish) => {
    if (ofChat) keepPanel(ofChat, next);
    setFirst({ open: width === 'wide' ? next.open : first.open, tab: tabsOf[layout].some((one) => one === next.tab) ? next.tab : first.tab });
  };
  const { chatId, tab, beside, front } = areasOf(place, { width, layout, wish, goalChatId, surfaceChatId, hasGoals });
  /** The tools of a project beside a chat that is not there yet. */
  const newIn = chatId === null ? null : projectOfNew(chatId);
  const isDrawer = width === 'narrow' && tab !== null;
  const isPanelWide = wish.wide === true && tab !== null && width === 'wide';
  const inPanel = beside?.view === 'agent' && actIn(beside.path) === null ? (beside.path ?? null) : null;
  const follow = ({ target }: { target: EventTarget }) => handIsAt(target as Element);
  // Another chat came by a key: it is read first, and what stands beside it is not.
  useLayoutEffect(() => handIsAt(null), [chatId]);
  useEffect(() => {
    panelStandsAt(beside);
    if (!chatId) return;
    standsAt(chatId);
    const { under, ...now } = wish;
    const seen = width === 'wide' ? { open: true } : width === 'narrow' ? { drawer: true as const } : {};
    const next: PanelWish = tab && beside === place ? { ...now, ...seen, path: undefined, ...pageAt(place)!, under: under ?? now } : now;
    if (JSON.stringify(next) !== JSON.stringify(kept)) keepPanel(chatId, next);
  });
  // A chat nobody was at yet begins with the page one was at last.
  useEffect(() => {
    if (tab && tab !== 'surface' && tab !== first.tab && tabsOf[layout].includes(tab)) setFirst({ ...first, tab });
  }, [tab, first, layout, setFirst]);

  useEffect(() => { if (two && chatId) here().connection.show(chatId); }, [two, chatId]);

  const chat = chats.find(({ id }) => id === chatId);
  const agents = useAgents(chat?.projectId ?? '');
  const onShown = useEffectEvent((frame: ShowFrame) => {
    // The core says it to whoever shows this chat, and one may have gone on meanwhile.
    if (frame.chatId !== chatId) return;
    const { surfaces } = here().store.lists();
    const { view, path } = frame.what;
    const name = view === 'goals' ? t('frame.goalsOfChat') : view === 'surface' ? (surfaces.find(({ id }) => id === path)?.title ?? t('frame.panel')) : t(`frame.${view}`);
    hearShow(frame, { width, isTwo: two !== null, agent: agents?.agents.find(({ id }) => id === chat?.adapter)?.label ?? t('schedule.agent'), name, back: () => setWish(wish) });
  });
  useEffect(() => onShow(onShown), []);

  // On a phone another area has come to the front: what the keyboard and a screen reader stood at is hidden now.
  const lastFront = useRef(front);
  useEffect(() => {
    if (lastFront.current !== front && width === 'phone') app.current!.querySelector<HTMLElement>(`:scope > .${front}:not([hidden])`)?.focus({ preventScroll: true });
    lastFront.current = front;
  }, [front, width]);

  const closePanel = () => {
    if (chatId) shut(chatId);
    setWish({ ...wish, ...(width === 'wide' && { open: false, wide: undefined }), drawer: undefined, under: undefined });
    if (chatId && !isTalk(place)) goUp(talkOf(chatId));
  };
  const openPanel = () => {
    if (chatId) shut(chatId, false);
    const to = pageLeft(wish, layout);
    const isKept = width === 'wide' && isTalk(place);
    if (isKept) setWish({ ...wish, open: true });
    // Without a goal that page stays shut by itself; who presses sees what will stand there.
    if (!isKept || (to.tab === 'goals' && !hasGoals(chatId!))) go(placeOfPage(to, chatId!));
  };
  const panel = chatId && width !== 'phone' ? { isOpen: tab !== null, toggle: tab ? closePanel : openPanel } : null;
  const above = upOf(place, chatId);
  // To a sub agent lead many ways: back is where one came from.
  const step = place.view === 'helper' ? goBack : goUp;
  const [headAt, setHeadAt] = useState<HTMLElement | null>(null);
  const isOnTrack = hasTrack[layout] && chatId !== null && newIn === null && !two && chats.length > 0 && (front === 'talk' || place.view === 'goals' || place.view === 'goal' || width !== 'phone');
  const isSettings = place.view === 'settings';
  const leads = chatId !== null && (isDrawer || place.view === 'goal' || place.view === 'helper') && !(place.view === 'surface' && place.full);
  useWays(chatId, place.view === 'goal' ? place.goalId : null, isSettings ? () => goBack({ view: 'list' }) : leads && isDrawer ? closePanel : leads ? () => step(place.view === 'helper' ? above! : talkOf(chatId)) : null);

  const [, setFinding] = useFinding();
  const [, setFindsSecond] = useFindsSecond();
  const findSecond = hasRoomForTwo && !both && chatId ? () => { setFindsSecond(true); setFinding(true); } : null;
  const around: Around = { up: above && (() => step(above)), showList: isFolded && !isSettings ? () => setFolded(false) : null, panel, findSecond, ofTwo: null, headAt: isOnTrack ? headAt : null };

  useKey('L', () => (isSettings || width === 'phone' ? false : setFolded(!isFolded)));
  useKey('R', () => (panel ? panel.toggle() : false));
  useKey('X', () => (two ? closeOne(two[1]) : false));

  const laidFor = useLaidFor();
  const newOf = laidFor === null ? null : projectOfNew(laidFor);
  const isLaid = laidFor !== null && ((two ?? [chatId]).includes(laidFor) || (newOf !== null && (place.view === 'list' || (place.view === 'new' && (place.projectId ?? newOf) === newOf))));
  // A message from outside may lead away from under it: it is closed then, or it would come up again over another chat.
  useEffect(() => { if (laidFor !== null && !isLaid) layWorkflowOf(null); }, [laidFor, isLaid]);

  const own = { ...(ownList && { '--own-list': `${ownList}px` }), ...(ownPanel && { '--own-panel': `${ownPanel}px` }) } as CSSProperties;
  const bar = place.view === 'list' || place.view === 'all' || (place.view === 'schedules' && !place.id) || (isSettings && !place.page) ? place.view : null;
  return (
    <AroundContext value={around}>
      <div
        className="app" ref={app} style={own} data-front={front} data-tab={tab ?? undefined} data-folded={(isFolded && !isSettings) || undefined} data-two={(two && chatId && chats.length > 0) ? '' : undefined}
        data-track={isOnTrack || undefined} data-at-work={(isOnTrack && chats.find(({ id }) => id === chatId)?.state === 'working') || undefined} data-goal={(isOnTrack && place.view === 'goal') || undefined}
        data-panel={tab === null || width === 'phone' ? undefined : isDrawer ? 'drawer' : isPanelWide ? 'wide' : 'beside'} onPointerDownCapture={follow} onFocusCapture={follow}
      >
        {isSettings ? <Piece is="Settings" page={place.page} /> : (
          <>
            <ListArea chatId={chatId} onFold={() => setFolded(true)} />
            {isOnTrack && <Piece is="Track" chatId={chatId} openId={place.view === 'goal' ? place.goalId : null} isPhone={width === 'phone'} head={setHeadAt} />}
            {place.view === 'all' ? <Talk head={<h1>{t('frame.allGoals')}</h1>}><Piece is="AllGoals" /></Talk>
              : place.view === 'compare' ? <Piece is="Compare" key={place.id} id={place.id} />
              : place.view === 'schedules' ? <Piece is="Schedules" id={place.id} change={place.change} />
              : place.view === 'outside' ? <Piece is="OutsideChat" key={`${place.adapter} ${place.id}`} adapter={place.adapter} id={place.id} />
              : chatId && chats.length > 0 && newIn === null ? (two ?? [chatId]).map((id, index) => (
                <AroundContext key={id} value={two ? { ...around, showList: index === 0 ? around.showList : null, panel: panel && { ...panel, isOpen: panel.isOpen && id === chatId }, ofTwo: { chatId: id, name: titleOf(id), isSecond: index === 1 } } : around}>
                  <InFocus value={id === chatId && (tab !== 'agent' || (isDrawer || isPanelWide ? 'covered' : 'talk'))}><InPanel value={inPanel}>{isOnTrack && place.view === 'goal' && width !== 'phone' ? <GoalPage chatId={id} goalId={place.goalId} /> : <ChatPage chatId={id} />}</InPanel></InFocus>
                </AroundContext>
              ))
              : place.view === 'list' || place.view === 'new' || newIn !== null ? <NewChat projectId={newIn ?? (place.view === 'new' ? place.projectId : undefined)} /> : <NoChat />}
          </>
        )}
        {!isFolded && <Edge name={t('frame.widthOfList')} area="list" app={app} onWidth={setOwnList} />}
        {isDrawer && <button type="button" className="veil" aria-label={t('frame.closePanel')} onClick={closePanel} />}
        <Panels chatId={chatId} tab={tab} place={beside} width={width} isWide={isPanelWide} onWide={(isWide) => setWish({ ...wish, wide: isWide || undefined })} onClose={closePanel} />
        {tab && width === 'wide' && !isPanelWide && <Edge name={t('frame.widthOfPanel')} area="panel" app={app} onWidth={setOwnPanel} />}
        {place.view === 'surface' && !chatId && <Piece is="SurfaceView" surfaceId={place.surfaceId} in="full" />}
        {bar && width === 'phone' && <PlacesBar at={bar} />}
      </div>
      <Piece is="Finder" />
      {/* After the list and the talk, which it would keep waiting over a slow line. */}
      {isAhead && <><Piece is="UpdateCard" /><Piece is="Knocks" /></>}
      {isLaid && <Piece is="ChatWorkflow" key={laidFor} of={laidFor} />}
      <KeysSheet />
    </AroundContext>
  );
}

