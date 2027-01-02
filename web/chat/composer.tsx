import { ArrowRightToLine, ArrowUp, CircleDot, Target, Undo2 } from 'lucide-react';
import { Fragment, lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';

import { payerOf } from '../../protocol/accounts.ts';
import type { AgentOptions, Outgoing } from '../../protocol/commands.ts';
import { AttachmentSchema } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { idBeside } from '../../protocol/machines.ts';
import { wordsOf } from '../../protocol/reply.ts';
import type { Agent, Preset } from '../../protocol/services.ts';
import type { Action, ChatLine, ProjectLine } from '../../protocol/wire.ts';
import { placeOfChat } from '../crew/where.ts';
import { useKept } from '../frame/kept.ts';
import { does, keyOf } from '../frame/keys.ts';
import { late } from '../frame/late.ts';
import { Piece } from '../frame/pieces.tsx';
import { takePanelAlong } from '../frame/open-tabs.ts';
import { go } from '../frame/place.ts';
import { isUnderThumb, useWidth } from '../frame/width.ts';
import { mayReopen } from '../goals/reopen.tsx';
import { useClock } from '../list/clock.ts';
import { restore } from '../list/own.ts';
import { warmFor, warmthOf } from '../list/times.ts';
import { ask } from '../live/ask.ts';
import { act, dropWaiting, takeUnsent } from '../live/act.ts';
import { noLine } from '../live/connection.ts';
import { here } from '../live/here.ts';
import { isLoose } from '../live/loose.ts';
import { useLineTo, useOverSsh } from '../live/machines.ts';
import { useChat, useGoal, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Switch } from '../parts/switch.tsx';
import type { MenuItem } from '../parts/menu.tsx';
import { Fuse } from '../parts/fuse.tsx';
import { Kbd } from '../parts/kbd.tsx';
import { Stop } from '../parts/stop.ts';
import { facts, number, said, share, t } from '../words/words.ts';
import { openOf, useAsks, useOfWindow } from './asks.ts';
import { putAside } from './asides.ts';
import { lookAgain, useAgents, useBoxWays, useMeters, useSendWith } from './asked.ts';
import { Attachments, useDrop } from './attachments.tsx';
import { Blocked, blockOf, waits, type Block } from './blocked.tsx';
import { nextWaiting } from '../frame/goal-steps.ts';
import { deedOf, isSendNext } from './box-keys.ts';
import { draftOf, isEmpty, putAhead, putBehind, useChoice, useCoreDraft, useDraft, useLevel, useWorkflow, toldFor, writeDraft, type Draft } from './draft.ts';
import { ContextWord, foldChat } from './context-word.tsx';
import { CreditsWord, useCreditsOf } from './credits-word.tsx';
import { ChangingNote, useChanging } from './changing.tsx';
import { ColdWord, LeftWord } from './cold-word.tsx';
import { keepFiles, type Way } from './files-back.tsx';
import { useEffortKeys } from './effort-keys.ts';
import { goesInto, goingNow } from './going.ts';
import type { Later } from './later.tsx';
import { ModelMenu, type Several } from './model-menu.tsx';
import { accountOf, accountWord, effortFor, modelOf, nameOf, nameOfChosen, withAccount, type Chosen } from './models.ts';
import { isLong, withoutUnseen } from './paste.ts';
import { PermissionMenu } from './permission-menu.tsx';
import { brief, PlusMenu } from './plus-menu.tsx';
import { Proposals } from './proposals.tsx';
import { Signs } from './signs.tsx';
import { useRewrite } from './rewrite.ts';
import { put, tokenAt } from './suggest.ts';
import { useSuggestions, type OwnCommand } from './suggestions.tsx';
import { addFiles, moveUploads, useUploads } from './uploads.ts';
import { useVim } from './use-vim.ts';
import './composer.css';

// Neither is seen before a press: they come with it.
const Issues = lazy(async () => ({ default: (await late(() => import('../changes/issues.tsx'))).Issues }));
const AsGoal = lazy(async () => ({ default: (await late(() => import('./as-goal.tsx'))).AsGoal }));
const FoldQuestion = lazy(() => late(() => import('./fold-question.tsx')));
const WentBack = lazy(async () => ({ default: (await late(() => import('./went-back.tsx'))).WentBack }));
const ForNew = lazy(async () => ({ default: (await late(() => import('./for-new.tsx'))).ForNew }));

/** `send`: a turn of its own, once the one that runs is over. `steer`: into that one, read at the agent's next step. `now`: read at once. */
type How = 'send' | 'steer' | 'now';
type Send = (message: Outgoing, how: How, as?: Pick<Draft, 'goal' | 'again'>) => void;
const minute = 60_000;

/** The message box of a chat. While a question is open and nothing is written here, the question has this place. */
export function Box({ chatId }: { chatId: string }): ReactNode {
  const chat = useChat(chatId);
  useCoreDraft(chat);
  const draft = useDraft(chatId);
  const isRewriting = useRewrite(chatId) !== null;
  const [open] = openOf(useAsks(chatId));
  // Decided when the question comes: a box does not go away because somebody deletes its last word.
  const [yields, setYields] = useState<{ to: string | undefined; is: boolean }>({ to: undefined, is: false });
  if (yields.to !== open?.itemId) setYields({ to: open?.itemId, is: open !== undefined && isEmpty(draft) && !isRewriting });
  if (!chat || (yields.is && isEmpty(draft))) return null;
  return <ChatBox key={chatId} chat={chat} />;
}

function ChatBox({ chat }: { chat: ChatLine }): ReactNode {
  const { id: chatId, projectId, adapter, options, state } = chat;
  const known = useAgents(projectId);
  const agents = known?.agents;
  const agent = agents?.find(({ id }) => id === adapter);
  const project = useLists().projects.find(({ id }) => id === projectId);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [to, setTo] = useState<Chosen | null>(null);
  // From the first moment, also while the agent only starts: a slow one with many tools takes ten seconds, and can be stopped like one at work.
  const isWorking = state === 'working' || state === 'asking' || goingNow(chat) !== null;
  const say = (error: Error) => setTrouble(t('box.notDone', { reason: error.message }));
  const change = (part: Partial<AgentOptions>) => act({ type: 'change', chatId, options: part }).catch(say);

  // An agent that has only a screen shares its chat with nobody, and a helper keeps its own.
  const mayLeave = chat.parentChatId === null && agent?.abilities.seen !== 'terminal';
  const isBusy = isWorking || chat.background.length > 0;
  const others = agents?.filter(({ id, installed, signedIn, isMet, abilities }) => id !== adapter && installed && signedIn !== false && isMet !== false && abilities.seen !== 'terminal') ?? [];
  const next = to && to.adapter !== adapter ? agents?.find(({ id }) => id === to.adapter) : undefined;
  /** True: it is asked about first, over the box. */
  function pick(choice: Chosen): boolean {
    const { warmUntil } = here().store.chat(chatId) ?? chat;
    const isOther = choice.adapter !== adapter;
    // The cache is of one model.
    const isAsked = isOther || (choice.model !== options.model && warmUntil !== null && warmUntil > Date.now());
    if (isAsked) setTo(isOther ? { ...choice, options: choice.options ?? asBefore(choice) } : choice);
    else take(choice);
    return isAsked;
  }
  /** Another agent begins as in its own last chat here, and may do no more than the one before without asking. */
  function asBefore({ adapter: its, model }: Chosen): NonNullable<Chosen['options']> {
    const other = agents!.find(({ id }) => id === its)!;
    const { start, last, abilities: { permissions } } = other;
    const { effort, climbs } = last && last.model === model ? last : start;
    const permission = ([options.permission, 'ask', start.permission] as const).find((one) => permissions.includes(one)) ?? start.permission;
    return { effort, ...(climbs && { climbs }), ...effortFor({ effort, climbs }, other, model), permission, fast: false };
  }
  function take({ adapter: its, model, options: more }: Chosen): void {
    setTo(null);
    if (its !== adapter) return void act({ type: 'change-agent', chatId, adapter: its, options: { model, ...more! } }).catch(say);
    if (more) return void change({ model, ...more });
    if (model === options.model) return;
    void change({ model, ...effortFor(options, agent, model), ...(options.fast && !modelOf(agent, model)?.fast && { fast: false }) });
  }
  const labelOf = (id: string | null) => { const model = modelOf(agent, id); return model ? nameOf(model) : (id ?? t('box.ownModel')); };
  const name = agent?.label ?? adapter;
  const { changing, end } = useChanging(chatId);
  /** Undefined: the files are still looked at. Whoever sends meanwhile has pressed once and for all: it waits, and then goes. */
  const [way, setWay] = useState<Way | null | undefined>(keepFiles);
  const waits = useRef<((way: Way | null) => void) | null>(null);
  const hearWay = (now: Way | null | undefined) => {
    setWay(now);
    if (now === undefined) return;
    waits.current?.(now);
    waits.current = null;
  };
  useEffect(() => () => waits.current?.(null), []);
  const [tries, setTries] = useState(0);
  // Kept past this box: whoever looks at another chat and comes back must not send it a second time.
  const [isGoing, setGoing] = useKept(`going back ${chatId}`, false);

  /** First back to before the message that was changed. Until that is done and the message is on its way, its words stand in the box, and so in this browser. */
  async function sendAgain(message: Outgoing, itemId: string): Promise<void> {
    setGoing(true);
    try {
      const its = way ?? (await new Promise<Way | null>((resolve) => (waits.current = resolve)));
      // They cannot go back, which is said over the box; or it was left meanwhile.
      if (!its) return;
      await act({ type: 'go-back', chatId, itemId, ...its });
    } catch (error) {
      setTries(tries + 1);
      return say(error as Error);
    } finally {
      setGoing(false);
    }
    void act({ type: 'send', chatId, message }).catch(() => {});
    const isSent = ({ path }: Outgoing['files'][number]) => message.files.some((file) => file.path === path);
    writeDraft(chatId, ({ files }) => ({ text: '', files: files.filter((file) => !isSent(file)) }));
    end(true);
  }
  const send: Send = (message, how, as) => void (changing ? sendAgain(message, changing.itemId) : act(how === 'send' ? { type: how, chatId, message, ...as } : { type: 'steer', chatId, message, ...(how === 'now' && { now: true }) }).catch(() => {}));

  return (
    <Composer
      name={chatId} chatId={chatId} projectId={projectId} chat={chat} project={project} adapter={adapter} agents={agents?.filter((one) => one.id === adapter || (mayLeave && others.includes(one)))} isKept={isBusy} presets={known?.presets} agent={agent} options={options}
      isWorking={isWorking} isGoing={isGoing || (changing !== null && way === null)} change={changing ? (isGoing ? 'going' : 'open') : undefined} trouble={trouble} onTrouble={setTrouble} onSend={send} onPick={pick} onChange={change}
      notes={<>
        {chat.wentBack && !changing && !isBusy && <Suspense><WentBack key={chat.wentBack.at} chatId={chatId} went={chat.wentBack} /></Suspense>}
        <Proposals chat={chat} />
        {changing && <ChangingNote key={changing.itemId} chatId={chatId} changing={changing} tries={tries} onWay={hearWay} onEnd={() => { hearWay(null); end(); }} />}
        {to && next && <div className="blocked" role="alertdialog" aria-label={t('box.change')}>
          <p>{t('box.toAgent', { agent: next.label, before: name })}{to.options!.permission !== options.permission && ` ${t('box.permissionNow', { permission: t(`box.permissions.${to.options!.permission}`) })}`}</p>
          <Button onPress={() => setTo(null)} label={t('box.keepModel', { model: name })} />
          <Button onPress={() => take(to)} label={t('box.change')} />
        </div>}
        {to && !next && <div className="blocked" role="alertdialog" aria-label={t('box.change')}>
          <p>{chat.context ? t('box.loses', { model: labelOf(to.model), agent: name, tokens: number(chat.context.used) }) : t('box.losesSome', { model: labelOf(to.model), agent: name })}</p>
          <Button onPress={() => setTo(null)} label={t('box.keepModel', { model: labelOf(options.model) })} />
          <Button onPress={() => take(to)} label={t('box.change')} />
        </div>}
      </>}
    />
  );
}

/** The project whose new box has just gone, for the one that takes its place in the same moment. */
let justLeft: string | null = null;
/** The chat that has just begun: whoever wrote its first message goes on in its box. */
let justBegun: string | null = null;

/** What a new chat is chosen by, in its box: where it is to work stands over the words, and how, beside the button that sends. */
interface Around { place?: ReactNode; aside?: ReactNode; /** Where a folder of its own can be had: chooses it, or the project's. */ onOwnFolder?: ((isOwn: boolean) => void) | undefined; /** Its further folders stand there too. */ onAddFolder?: (() => void) | undefined }

/** The box of a chat that is not there yet. Its draft waits in this browser, one for each project; without a project there is nothing to begin in. */
export function NewBox({ projectId, ownFolder, from, folder, folders, canSplit = false, ...around }: { projectId: string; ownFolder: boolean; from?: string; /** One that is there, in the place of a new one. */ folder?: string; folders?: string[]; /** Each of several chats can have a folder of its own here. */ canSplit?: boolean } & Around): ReactNode {
  useLayoutEffect(() => {
    const to = `new:${projectId}`;
    if (justLeft !== null && justLeft !== to && isEmpty(draftOf(to))) {
      // Another project was chosen for the words that stand there: they come along, and so does the agent that was chosen for them.
      const { text, files, choice, level, workflow, goal } = draftOf(justLeft);
      writeDraft(to, () => ({ text, files, choice, level, workflow, goal }));
      writeDraft(justLeft, () => ({ text: '', files: [] }));
      moveUploads(justLeft, to);
    }
    return () => {
      justLeft = to;
      queueMicrotask(() => (justLeft = null));
    };
  }, [projectId]);
  return <NewChatBox key={projectId} projectId={projectId} ownFolder={ownFolder} from={from} folder={folder} folders={folders} canSplit={canSplit} {...around} />;
}

function NewChatBox({ projectId, ownFolder, from, folder, folders, canSplit, ...around }: { projectId: string; ownFolder: boolean; from: string | undefined; folder: string | undefined; folders: string[] | undefined; canSplit: boolean } & Around): ReactNode {
  const name = `new:${projectId}`;
  const known = useAgents(projectId);
  const project = useLists().projects.find(({ id }) => id === projectId);
  // Made before the chat: its files are kept under this name.
  const [chatId, setChatId] = useOfWindow(`${name}/id`);
  if (!chatId) setChatId(idBeside(projectId, newId()));
  /** The one whose first words came back. */
  const [back, setBack] = useOfWindow(`${name}/back`);
  const wish = useChoice(name);
  const level = useLevel(name);
  const workflow = useWorkflow(name);
  const setChosen = (choice: Draft['choice']) => writeDraft(name, (one) => ({ ...one, choice }));
  // Both are for the person, whichever box they have before them by then.
  const [trouble, setTrouble] = useKept<string | null>(`trouble ${name}`, null);
  const [begun, setBegun] = useKept<{ chatId: string; what: string } | null>(`begun ${name}`, null);
  const [going, setGoing] = useState<{ adapter: string; options: Partial<AgentOptions> } | null>(null);
  const [wanted, setSeveral] = useKept<Chosen[] | null>(`several ${name}`, null);
  const several = canSplit ? wanted : null;
  const [isAsking, setAsking] = useState(false);
  const isHere = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => void (isHere.current = false);
  }, []);
  const { is } = useLineTo(projectId);
  const overSsh = useOverSsh(projectId);
  const agents = known?.agents;
  // On another computer it may not be there.
  const chosen = agents?.some(({ id, barred }) => id === wish?.adapter && !barred) ? wish : undefined;
  const shown = going ?? chosen;
  const agent = agents?.find(({ id }) => id === (shown?.adapter ?? known?.first));
  // An effort that was chosen here is one, and does not climb because the last chat did.
  const options: AgentOptions = { ...(agent?.start ?? { model: null, effort: null, permission: 'ask', fast: false }), ...agent?.last, ...(shown?.options.effort !== undefined && { climbs: undefined }), ...shown?.options };
  // One that was removed since is not chosen any more.
  if (agent && !accountOf(agent, options)) options.account = agent.start.account;
  const change = (part: Partial<AgentOptions>) => agent && setChosen({ adapter: agent.id, options: { ...options, ...part } });

  /** Chats of this project that have not begun, also those of before the page was closed. */
  const begins = useSyncExternalStore(here().store.subscribe, here().connection.unanswered).flatMap(({ action, error }) => (!error && action.type === 'chat-begin' && action.projectId === projectId ? [action] : []));
  /** Those that were on their way before this box was there: nobody else waits for their end. */
  const [before] = useState(() => new Map(begins.map(({ chatId: its, message }) => [its, message])));
  /** The questions to several models whose words are in the box again. */
  const cameBack = useRef(new Set<string>());
  /** There is no chat these words could stand in. Should it have begun all the same, they make no second one: unless others stand here already, it is that chat. */
  function comesBack({ chatId: its, message, adapter, options, level, workflow, goal, compared }: Extract<Action, { type: 'chat-begin' }>): void {
    before.delete(its);
    if (isEmpty(draftOf(name))) {
      setChatId(its);
      setBack(its);
    }
    // What was typed since has no choice of its own yet, or keeps it.
    writeDraft(name, (one) => ({ ...one, choice: one.choice ?? { adapter, options }, ...(one.level || one.workflow ? {} : { level, workflow }), goal: one.goal ?? goal }));
    // Asked of several models the same words come back once for each that would not have them, though somebody may have gone on writing in between.
    if (compared && cameBack.current.has(compared.id)) return;
    if (compared) cameBack.current.add(compared.id);
    const now = draftOf(name);
    const isThere = message.text === '' || `\n\n${now.text}\n\n`.includes(`\n\n${message.text}\n\n`);
    if (!isThere || message.files.some(({ path }) => !now.files.some((file) => file.path === path))) putAhead(name, message);
  }
  useEffect(() => {
    const { store, connection } = here();
    const look = () => {
      // One after the other: each tells the store, which calls this again.
      for (const { action, error } of connection.unanswered()) {
        if (!error || action.type !== 'chat-begin' || action.projectId !== projectId) continue;
        dropWaiting(action.chatId, action.message.id);
        comesBack(action);
        return setTrouble(t('box.notDone', { reason: said(error.text) }));
      }
    };
    look();
    return store.subscribe(look);
  }, [projectId, name]);
  useEffect(() => {
    for (const [its, message] of before) {
      if (here().connection.unanswered().some(({ action }) => action.type === 'chat-begin' && action.chatId === its)) continue;
      before.delete(its);
      setBegun({ chatId: its, what: brief(message.text) || message.files.map((file) => file.name).join(', ') });
    }
  });

  /** What another model begins with in place of the one that is shown: as its preset says, or else its own last choices, and as free as this one where it can be. */
  function optionsFor({ adapter, model, options: ofPreset }: Chosen): AgentOptions {
    const its = agents!.find(({ id }) => id === adapter)!;
    if (ofPreset) return { model, ...ofPreset, account: (adapter === agent?.id ? options : its.start).account };
    const kept: AgentOptions = adapter === agent?.id ? options : { ...its.start, ...its.last };
    const permission = its.abilities.permissions.includes(options.permission) ? options.permission : kept.permission;
    return { ...kept, model, permission, ...effortFor(kept, its, model) };
  }
  /** Each model gets the same words, in a chat and a folder of its own, and then they stand side by side. */
  async function beginSeveral(message: Outgoing, marked: Chosen[]): Promise<void> {
    const compared = newId();
    const names = marked.map((one) => nameOfChosen(one, agents!));
    setGoing({ adapter: agent!.id, options });
    setTrouble(null);
    setChatId(idBeside(projectId, newId()));
    setSeveral(null);
    // One after the other: each cuts a folder from the same place.
    const all = marked.map((one, index) => act({
      type: 'chat-begin', chatId: idBeside(projectId, newId()), projectId, adapter: one.adapter, options: optionsFor(one), message: { ...message, id: newId() }, ownFolder: true,
      ...(from && { from }), ...(folders?.length && { folders }), ...(level && { level }), ...(workflow && { workflow }), compared: { id: compared, name: names[index]! },
    }));
    const isBegun = (await Promise.allSettled(all)).some(({ status }) => status === 'fulfilled');
    setGoing(null);
    if (isBegun && isHere.current) go({ view: 'compare', id: compared });
  }

  async function begin(message: Outgoing, goal?: true): Promise<void> {
    if (!agent || going) return;
    if (several && several.length > 1) return beginSeveral(message, several);
    setGoing({ adapter: agent.id, options });
    setTrouble(null);
    setBegun(null);
    // Another window that was opened out of this one has the same id, and may have begun with it: these words are not for that chat.
    const id = here().store.chat(chatId) && back !== chatId ? idBeside(projectId, newId()) : chatId;
    // It can take long. A box that is drawn anew meanwhile is for another chat.
    setChatId(idBeside(projectId, newId()));
    setChosen(undefined);
    try {
      await act({ type: 'chat-begin', chatId: id, projectId, adapter: agent.id, options, message, ownFolder, ...(ownFolder && (folder ? { folder } : from && { from })), ...(folders?.length && { folders }), ...(level && { level }), ...(workflow && { workflow }), ...(goal && { goal }) });
      if (isHere.current) {
        justBegun = id;
        takePanelAlong(id);
        go({ view: 'chat', chatId: id });
      } else setBegun({ chatId: id, what: brief(message.text) || message.files.map((file) => file.name).join(', ') });
    } catch {
      // The words are in the box again already, or wait for the next one.
    } finally {
      setGoing(null);
    }
  }
  return (
    <Composer
      name={name} chatId={chatId} projectId={projectId} chat={null} project={project} adapter={agent?.id ?? ''} agents={agents} presets={known?.presets} agent={agent} options={options}
      {...around} more={projectId === '' || isLoose(projectId) || overSsh ? [] : [{ label: t('change.issues.from'), icon: CircleDot, onPress: () => setAsking(true) }]}
      isWorking={false} isGoing={going !== null} trouble={trouble} onTrouble={setTrouble} onSend={(message, _, as) => void begin(message, as?.goal)} onChange={change}
      notes={<>
        {(is !== 'on' || !going) && begins.length > 0 && (
          <div className="blocked" role="status">
            <p>{t(is === 'on' ? 'chat.sending' : 'box.away')}</p>
            {begins.map((one) => (
              <Fragment key={one.message.id}>
                <p className="wrote waits" dir="auto">{one.message.text || one.message.files.map((file) => file.name).join(', ')}</p>
                {is !== 'on' && <Button icon={Undo2} label={t('box.takeBack')} onPress={() => (takeUnsent(one.chatId, one.message.id) ? comesBack(one) : setTrouble(t('box.notDone', { reason: said(noLine.text) })))} />}
              </Fragment>
            ))}
          </div>
        )}
        {begun && (
          <div className="blocked" role="status">
            <p>{t('box.begun', { what: begun.what })}</p>
            <Button onPress={() => { setBegun(null); go({ view: 'chat', chatId: begun.chatId }); }} label={t('box.openBegun')} />
            <Button kind="bare" onPress={() => setBegun(null)} label={t('state.dismiss')} />
          </div>
        )}
        {isAsking && <Suspense><Issues projectId={projectId} foot={around.onOwnFolder && <Switch label={t('frame.inOwn')} on={ownFolder} onChange={around.onOwnFolder} />} onTake={(text) => putBehind(name, text)} onClose={() => setAsking(false)} /></Suspense>}
      </>}
      several={{ marked: several, cannot: canSplit ? null : overSsh ? t('hands.notYet', { machine: overSsh.name }) : t('compare.needsGit'), onMark: setSeveral }}
      onPick={({ adapter, model, options: its }) => {
        // A preset says nothing of the account.
        if (its) return setChosen({ adapter, options: { model, ...its, ...(adapter === agent?.id && { account: options.account }) } });
        const next = agents!.find(({ id }) => id === adapter)!;
        const kept = adapter === agent?.id ? options : { ...next.start, ...next.last };
        setChosen({ adapter, options: { ...kept, model, ...effortFor(kept, next, model) } });
      }}
    />
  );
}

function Composer({ name, chatId, projectId, chat, project, adapter, agents, isKept = false, presets, agent, options, isWorking, isGoing = false, change, trouble, notes, more = [], several, place, aside, onAddFolder, onTrouble, onSend, onPick, onChange }: Around & {
  /** Of the draft. */
  name: string; chatId: string; projectId: string; chat: ChatLine | null; project: ProjectLine | undefined; adapter: string;
  agents: Agent[] | undefined; /** Others could go on here, but not in this moment. */ isKept?: boolean; presets: Preset[] | undefined; agent: Agent | undefined; options: AgentOptions; isWorking: boolean; isGoing?: boolean; trouble: string | null;
  /** The words change an earlier message: whoever sends them takes them out of the box, once nothing can be lost. */
  change?: 'open' | 'going' | undefined; notes?: ReactNode;
  /** Of a new chat; `more` stands behind the plus. */
  more?: MenuItem[]; several?: Several;
  onTrouble(text: string | null): void; onSend: Send; onPick(choice: Chosen): boolean | void; onChange(part: Partial<AgentOptions>): unknown;
}): ReactNode {
  const { goals } = useLists();
  const hasGoal = goals.some(({ leadChatId, state }) => leadChatId === chatId && state !== 'done' && state !== 'dropped');
  const draft = useDraft(name);
  const reopened = useGoal(draft.again?.goalId ?? '');
  const uploads = useUploads(name);
  const line = useLineTo(projectId);
  const meters = useMeters(payerOf(adapter, options.account), projectId);
  const [asksFold, setAsksFold] = useState(false);
  const sendWith = useSendWith();
  const field = useRef<HTMLTextAreaElement>(null);
  const queue = useRef<HTMLUListElement>(null);
  const composedAt = useRef<number | null>(null);
  const recalled = useRef<number | null>(null);
  /** The choices were opened by a key from the field, or one was taken with the mouse: the field gets the caret back. Until the next key or press. */
  const isBackSoon = useRef(false);
  const [caret, setCaret] = useState<number | null>(null);
  const [unseen, setUnseen] = useState<{ text: string; removed: number; from: number; to: number } | null>(null);
  const listId = useId();
  /** A command that was just taken, and what may stand behind it: shown there until something does. */
  const [taken, setTaken] = useState<{ words: string; hint: string } | null>(null);
  // On a phone the box makes room for whoever reads further up.
  const [isReading] = useKept(`reading ${chatId}`, false);
  const canSteer = agent?.abilities.steer ?? false;
  const canNow = canSteer && agent?.abilities.now === true;
  const label = agent?.label ?? adapter;
  const account = accountOf(agent, options);
  /** On a phone the button of the model has no room for the account. */
  const whom = t('chat.message', { agent: facts(label, account && accountWord(account)) });
  useEffortKeys(agent, options, onChange);

  const now = useClock((at) => Math.floor(at / minute)) * minute;
  const credits = useCreditsOf(chat && chatId, adapter);
  const block: Block | null = blockOf({ line, folder: projectId === '' ? null : { path: chat?.folder ?? project?.path ?? '', missing: project?.missing ?? false }, agents: chat ? undefined : agents, agent: withAccount(agent, options), meters: credits ? [] : meters, goesOnAt: chat?.goesOnAt, at: now });
  // To choose the agent is to want what it needs.
  const lacks = agent?.library?.state === 'missing' ? agent.id : null;
  useEffect(() => { if (lacks) void lookAgain(lacks, projectId).catch(() => {}); }, [lacks, projectId]);
  // One chat in a project, where a goal is proven and merged. An agent in its own terminal hears of it only as it begins.
  // Each agent of a preset has a permission of its own, so what is chosen here holds for none of them.
  const marked = several?.marked ?? [];
  const ofPreset = marked.length > 1 && marked.some((one) => one.options) && facts(...new Set(marked.map((one) => t(`box.permissions.${one.options?.permission ?? options.permission}`))));
  const overSsh = useOverSsh(projectId) !== null;
  const mayBeGoal = !change && !overSsh && (several?.marked?.length ?? 0) < 2 && agent !== undefined && (!chat || (agent.abilities.seen !== 'terminal' && !chat.parentChatId)) && projectId !== '' && !isLoose(projectId);
  // One that went on or was dropped elsewhere meanwhile is not reopened: then the words are words, and go to the goal as it is.
  const again = (mayBeGoal && draft.again && (!reopened || mayReopen(reopened, draft.again.round, goals)) && draft.again) || undefined;
  const isGoal = (mayBeGoal && !again && draft.goal) || undefined;
  const isUploading = uploads.length > 0;
  const canSend = !isEmpty(draft) && !isUploading && !isGoing && (!block || waits(block)) && (chat !== null || agent !== undefined);
  const left = useClock((at) => (chat ? warmthOf(chat, at) : 0));
  const warm = useClock((at) => (chat?.warmUntil && chat.warmUntil > at ? warmFor(chat, at) : ''));

  const form = useRef<HTMLFormElement>(null);
  // Where the tip of the fuse is: one layout puts the time under it.
  useLayoutEffect(() => form.current!.style.setProperty('--left', String(left)), [left]);

  /** Through the browser, so that ⌘Z takes it back; where that cannot be done, straight into the draft. */
  const goTo = useRef<number | null>(null);
  const isReplacing = useRef(false);
  function replace(from: number, to: number, words: string): void {
    const at = field.current!;
    at.focus();
    at.setSelectionRange(from, to);
    isReplacing.current = true;
    const isDone = document.execCommand?.(words ? 'insertText' : 'delete', false, words);
    isReplacing.current = false;
    if (isDone) return;
    const written = put(draftOf(name).text, { from, to }, words);
    goTo.current = written.caret;
    writeDraft(name, (one) => ({ ...one, text: written.text }));
  }
  useLayoutEffect(() => {
    const at = field.current!;
    if (goTo.current !== null) at.setSelectionRange(goTo.current, goTo.current);
    goTo.current = null;
    // Where the browser cannot let a field grow by itself.
    if (CSS.supports?.('field-sizing', 'content')) return;
    at.style.height = 'auto';
    at.style.height = `${at.scrollHeight}px`;
  }, [draft.text]);

  // A new chat is opened to write in it. Under a thumb the keyboard would cover half of the page.
  useEffect(() => {
    if ((chat === null || justBegun === chatId) && !isUnderThumb()) {
      const at = field.current!;
      at.focus({ preventScroll: true });
      // What lies in it already, such as a quote, is written on.
      at.setSelectionRange(at.value.length, at.value.length);
      at.scrollTop = at.scrollHeight;
      // The home page glows for whoever comes to the box, not for a focus nobody asked for.
      at.dataset.byItself = '';
      at.addEventListener('pointerdown', () => at.removeAttribute('data-by-itself'), { once: true });
    }
    justBegun = null;
  }, []);

  const ways = useBoxWays();
  const vim = useVim(ways.vimKeys && !isUnderThumb(), replace);
  /** What the agent thinks the person may want to write next. */
  const hint = (ways.suggestNext && !isWorking && !again && isEmpty(draft) && chat?.suggested) || null;
  const takeHint = () => replace(0, 0, hint!);

  const token = caret === null || vim.isNormal ? null : tokenAt(draft.text, caret);
  const own: OwnCommand[] = chat && agent?.abilities.fold ? [{ name: 'compact', note: t('box.compact'), run: () => void foldChat(chatId).catch((error: Error) => onTrouble(t('box.notDone', { reason: error.message }))) }] : [];
  /** What a message may name. A helper begins none itself. */
  const named = chat?.parentChatId ? undefined : presets;
  const suggesting = useSuggestions({
    token, projectId, chatId: chat ? chatId : null, adapter, agent: label, own, listId,
    presets: named ?? [],
    onMention: (what) => void ask(AttachmentSchema, `/api/chats/${chatId}/mention`, { method: 'POST', body: what }).then(
      (file) => writeDraft(name, (one) => ({ ...one, files: [...one.files, file] })),
      (error: Error) => onTrouble(t('box.notDone', { reason: error.message })),
    ),
    onTake({ from, to }, words, hint) {
      setTaken(words && hint ? { words, hint } : null);
      // The one space behind the words is there already.
      const isDouble = words?.endsWith(' ') && draft.text[to] === ' ';
      replace(from, to, isDouble ? words!.slice(0, -1) : (words ?? ''));
    },
  });

  const add = useCallback((some: File[], pastedAt?: number) => addFiles(name, chatId, some, pastedAt), [name, chatId]);
  const isOver = useDrop(add, chatId);

  /** Without another word it goes into the turn that runs, where the agent can take it: what one writes to somebody at work is mostly about that work. */
  function send(how: How = isWorking && canSteer ? 'steer' : 'send', later?: Later): void {
    if (!canSend) return;
    const now = draftOf(name);
    const { text, files: attached } = now;
    const as = later ? undefined : again ? { again } : isGoal && { goal: isGoal };
    if (isEmpty({ text, files: attached })) return;
    if (!change) writeDraft(name, () => ({ text: '', files: [] }));
    recalled.current = null;
    vim.write();
    setUnseen(null);
    onTrouble(null);
    // A command is a turn of its own: in the middle of one the agent would read it as words.
    onSend({ id: newId(), text: toldFor(now), files: attached, ...(later && { later }) }, text.startsWith('/') || later || as ? 'send' : how, as);
  }
  /** With nothing written: what is on its way already is read at once, else the first that waits. */
  function hurry(): void {
    const one = chat?.queue.find(({ id }) => chat.given?.includes(id)) ?? chat?.queue.find((message) => goesInto(message) && !message.changing);
    if (one) void act({ type: 'steer', chatId, message: one, now: true }).catch((error: Error) => onTrouble(t('box.notDone', { reason: error.message })));
  }
  const stop = () => void act({ type: 'stop', chatId }).catch((error: Error) => onTrouble(t('box.notDone', { reason: error.message })));

  /**
   * What was sent before, from the empty box: up is older, down is newer, and below the newest it is empty again. It goes back as far as the talk is
   * loaded and by no count, so that what comes up can also be seen above; `ct` does the same.
   */
  function recall(step: 1 | -1): boolean {
    const sent = here().store.view(chatId).rows.flatMap((row) => (row.kind === 'words' && row.body.who === 'person' && row.body.from !== 'app' && wordsOf(row.body.text).trim() ? [wordsOf(row.body.text)] : []));
    const texts = sent.filter((text, at) => text !== sent[at + 1]).reverse();
    const at = (recalled.current ?? -1) + step;
    if (at >= texts.length || at < -1) return false;
    recalled.current = at < 0 ? null : at;
    const text = texts[at] ?? '';
    goTo.current = step > 0 ? 0 : text.length;
    writeDraft(name, (one) => ({ ...one, text }));
    return true;
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    const { selectionStart, selectionEnd, value } = event.currentTarget;
    isBackSoon.current = false;
    if (!event.nativeEvent.isComposing && event.keyCode !== 229 && suggesting.onKey(event)) return event.stopPropagation();
    if (hint && value === '' && !vim.isNormal && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && (event.key === 'Tab' || event.key === 'ArrowRight')) {
      event.preventDefault();
      return takeHint();
    }
    if (vim.onKey(event)) {
      event.preventDefault();
      return event.stopPropagation();
    }
    const isPlain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing && selectionStart === selectionEnd;
    if (isPlain && event.key === 'ArrowUp' && selectionStart === 0 && (value === '' || recalled.current !== null)) {
      const last = recalled.current === null ? queue.current?.lastElementChild : null;
      if (last instanceof HTMLElement) last.focus();
      else if (!recall(1)) return;
      return event.preventDefault();
    }
    if (isPlain && event.key === 'ArrowDown' && recalled.current !== null && selectionStart === value.length && recall(-1)) return event.preventDefault();

    if (does(event, 'box.putAside') && projectId) {
      // The browser would save the page.
      event.preventDefault();
      if (!event.repeat && !isUploading) setAside();
      return;
    }
    if (does(event, 'keys.does.permission')) {
      event.preventDefault();
      if (event.repeat) return;
      isBackSoon.current = true;
      // It opens the choices and changes nothing by itself: "without asking" must not be passed on the way.
      return form.current!.querySelector<HTMLElement>('[data-hotkey]')!.click();
    }
    if (chat && isSendNext(event.nativeEvent, composedAt.current)) {
      event.preventDefault();
      if (!canSend) return;
      send();
      // To go back may be refused, and that is said only here.
      if (change) return;
      const { chats, goals } = here().store.lists();
      const next = nextWaiting(chats, goals, chatId);
      if (next) go('chatId' in next ? placeOfChat(chats.find(({ id }) => id === next.chatId)!) : { view: 'goal', goalId: next.goalId });
      return;
    }
    const deed = deedOf(event.nativeEvent, { isWorking, canSteer, canNow, isTouch: isUnderThumb(), composedAt: composedAt.current, sendWith });
    // In vim a letter orders and breaks no line.
    if (!deed) return vim.isNormal && event.key === 'Enter' ? event.preventDefault() : undefined;
    event.preventDefault();
    // Escape is also "back" outside a field.
    event.stopPropagation();
    if (event.repeat) return;
    if (deed === 'stop') stop();
    else if (deed === 'now' && isEmpty(draft)) hurry();
    else send(deed === 'queue' ? 'send' : deed);
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>): void {
    const text = event.clipboardData.getData('text/plain');
    const some = [...event.clipboardData.files];
    // A table out of an office program comes as text and as a picture: the text is what is meant.
    if (some.length > 0 && !text) {
      event.preventDefault();
      return add(some);
    }
    const { selectionStart: from, selectionEnd: to } = event.currentTarget;
    const clean = withoutUnseen(text);
    if (!isLong(clean.text) && clean.removed === 0) return;
    event.preventDefault();
    if (isLong(clean.text)) add([new File([clean.text], t('box.pasted'), { type: 'text/plain' })], from);
    else {
      replace(from, to, clean.text);
      setUnseen({ text, removed: clean.removed, from, to: from + clean.text.length });
    }
  }

  const later = chat && agent && !agent.abilities.changeInChat && !chat.archivedAt ? <p>{t('box.fromNextTurn')}</p> : null;
  const isStop = isWorking && isEmpty(draft);
  const sends = !isWorking ? t('chat.send') : canSteer ? t('box.steerNow') : t('chat.queue');
  const setAside = () => void putAside(name, projectId).catch((error: Error) => onTrouble(t('box.notDone', { reason: error.message })));
  /** As if a "/" was typed: before what stands there, for only at the beginning is it a command. */
  function openCommands(): void {
    vim.write();
    const typed = /^\/\S*/.exec(draftOf(name).text)?.[0].length;
    if (typed === undefined) replace(0, 0, '/');
    field.current!.focus();
    field.current!.setSelectionRange(typed ?? 1, typed ?? 1);
    setCaret(typed ?? 1);
    suggesting.open();
  }
  const isPhone = useWidth() === 'phone';
  const memory = chat && (
    <span className="memory">
      {warm && <span className="warm">{t('box.warm', { time: warm })}</span>}
      <ContextWord chat={chat} canFold={agent?.abilities.fold ?? false} onFold={() => setAsksFold(true)} onTrouble={onTrouble} />
    </span>
  );
  return (
    <form
      ref={form} className="composer" data-reading={(isReading && chat !== null && !isWorking && !change && isEmpty(draft)) || undefined} data-over={isOver || undefined} data-working={isWorking || undefined}
      onSubmit={(event) => { event.preventDefault(); send(); }}
      // A press beside the words is meant for the field too.
      onPointerDown={(event) => {
        if (!(event.target as Element).closest('.over')) isBackSoon.current = false;
        else if (event.pointerType === 'mouse') isBackSoon.current = true;
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        field.current!.focus();
      }}
    >
      <Fuse left={left} working={isWorking} rim />
      {place && (
        <div className="place">
          {place}
          {mayBeGoal && <Button kind="bare" icon={Target} label={t('box.asGoal')} on={isGoal === true} onPress={() => { writeDraft(name, (one) => ({ ...one, goal: !one.goal || undefined, again: undefined })); field.current?.focus(); }} />}
        </div>
      )}
      {suggesting.list}
      {/* That the line is away stands over the box already; what becomes of a message matters once there is one. */}
      {block && !(block.why === 'away' && isEmpty(draft)) && <Blocked block={block} chat={chat} beside={projectId} {...(chat && { onNewChat: () => go({ view: 'new' }) })} />}
      {chat?.archivedAt && <div className="blocked" role="status"><p>{t('box.archived')}</p><Button kind="bare" onPress={() => restore(chat.id)} label={t('list.menu.restore')} /></div>}
      {credits?.waits && <p className="blocked" role="status">{t('box.creditsWait')}</p>}
      {trouble && <div className="blocked trouble" role="alert"><p>{trouble}</p><Button kind="bare" onPress={() => onTrouble(null)} label={t('state.dismiss')} /></div>}
      <Piece is="QuotesHere" box={name} text={draft.text} />
      {notes}
      {unseen && (
        <div className="blocked" role="status">
          <p>{t('box.unseen', { count: unseen.removed })}</p>
          <Button kind="bare" onPress={() => { replace(unseen.from, unseen.to, unseen.text); setUnseen(null); }} label={t('box.keepUnseen')} />
        </div>
      )}
      {chat && <Piece is="Queued" chatId={chat.id} presets={named} canSteer={canSteer} canNow={canNow} takesBack={agent?.abilities.takesBack === true} listRef={(list) => void (queue.current = list)} onLeave={() => field.current?.focus()} onTrouble={onTrouble} />}
      {(isGoal || again) && <Suspense><AsGoal key={again?.goalId} name={name} chatId={chat && chatId} projectId={projectId} again={again} onBack={() => field.current?.focus()} /></Suspense>}
      {chat && draft.reply && <Piece is="AsReply" name={name} draft={{ ...draft, reply: draft.reply }} onBack={() => field.current?.focus()} />}
      <Attachments name={name} chatId={chatId} canSee={agent?.abilities.images ?? true} agent={label} />
      {/* The room round the words is the field too, for a finger that misses its one line. */}
      <div className="top" onClick={(event) => { if (event.target === event.currentTarget) field.current?.focus(); }}>
        <div className="written wrote" data-normal={vim.isNormal || undefined} data-hint={hint !== null || undefined}>
          <Signs text={draft.text} presets={named} field={field} />
          {taken?.words === draft.text && <p className="may-follow" dir="auto" aria-hidden="true"><span>{taken.words}</span>{taken.hint}</p>}
          <textarea
            className="wrote" ref={field} rows={1} readOnly={change === 'going'} dir={draft.text ? 'auto' : undefined} value={draft.text} placeholder={isOver ? t('box.drop') : hint ? hint : again ? t('goal.missing') : label ? whom : t('chat.empty')} aria-label={label ? whom : t('chat.empty')}
            enterKeyHint={isUnderThumb() ? 'enter' : 'send'} autoComplete="off"
            aria-keyshortcuts={keyOf('keys.does.write')} role="combobox" aria-expanded={suggesting.isOpen} aria-autocomplete="list" aria-controls={suggesting.isOpen ? listId : undefined} aria-activedescendant={suggesting.activeId}
            onChange={(event) => {
              const { value: text, selectionStart, selectionEnd } = event.currentTarget;
              // An input method writes past the keys: in vim's normal mode nothing is written by hand.
              if (vim.isNormal && event.nativeEvent instanceof InputEvent && /^insert(Text|CompositionText)$/.test(event.nativeEvent.inputType) && !isReplacing.current) return;
              recalled.current = null;
              if (unseen && event.nativeEvent instanceof InputEvent && event.nativeEvent.inputType !== 'insertText') setUnseen(null);
              setCaret(selectionStart === selectionEnd ? selectionStart : null);
              writeDraft(name, (one) => ({ ...one, text }));
            }}
            onSelect={({ currentTarget: { selectionStart, selectionEnd } }) => setCaret(selectionStart === selectionEnd ? selectionStart : null)}
            onBlur={() => setCaret(null)} onKeyDown={onKeyDown} onPaste={onPaste}
            onCompositionEnd={(event) => void (composedAt.current = event.timeStamp)}
          />
        </div>
        {vim.isNormal ? <kbd className="way-in mode">NORMAL</kbd> : isEmpty(draft) && !hint && <span className="way-in"><Kbd quiet>{keyOf('keys.does.write')}</Kbd></span>}
        {hint && <button type="button" className="take" aria-label={t('box.takeSuggested')} title={`${t('box.takeSuggested')} (Tab)`} onClick={takeHint}><ArrowRightToLine aria-hidden="true" /></button>}
        {!isPhone && memory}
      </div>
      {chat && asksFold && <Suspense><FoldQuestion chat={chat} onTrouble={onTrouble} onClose={() => setAsksFold(false)} /></Suspense>}
      {credits && <CreditsWord credits={credits} isLine />}
      {chat && !change && <LeftWord chat={chat} />}
      {chat && canSend && !change && <ColdWord chat={chat} agent={agent} onFirst={async () => send('send')} />}
      <div
        className="set"
        onFocus={({ target }) => {
          if (isBackSoon.current && target.matches('.pick')) field.current!.focus();
        }}
      >
        <PlusMenu
          name={name} chatId={chatId} projectId={projectId} chat={chat} adapter={adapter} agent={agent} options={options} hasGoal={hasGoal} canSend={canSend && !change} own={own.length} more={more} onAddFolder={onAddFolder}
          onCommands={openCommands} onSend={(later) => send('send', later)} onSendAs={isWorking && canSteer && !isGoal && !again ? send : undefined} mayBeGoal={mayBeGoal} canNow={canNow} onBack={() => field.current?.focus()} onTrouble={onTrouble}
        />
        <ModelMenu
          inBox several={several} agents={agents ?? []} presets={presets} agent={agent} options={options} isKept={isKept} isNew={chat === null} hasGoal={hasGoal} beside={projectId} onPick={onPick} onChange={onChange}
          foot={<>{chat?.options.as && <p>{t('frame.as')}: <bdi>{chat.options.as}</bdi></p>}{later}</>}
        />
        {ofPreset ? <span className="each-may" title={ofPreset}>{ofPreset}</span> : <PermissionMenu agent={agent} options={options} foot={<>{later}<Suspense><ForNew agent={agent} options={options} parts={['permission']} beside={projectId} /></Suspense></>} onChange={onChange} />}
        {credits ? <CreditsWord credits={credits} /> : <Meters meters={meters} agent={label} />}
        {isPhone && memory}
        {aside}
        {isWorking && !isStop && <Button kind="bare" icon={Stop} hint={`${t('chat.stop')} (Esc)`} onPress={stop} />}
        {isStop
          ? <button type="button" className="send stop" aria-label={t('chat.stop')} title={`${t('chat.stop')} (Esc)`} onClick={stop}><Stop aria-hidden="true" /></button>
          : <button type="submit" className="send" aria-label={sends} title={sends} disabled={!canSend}><ArrowUp aria-hidden="true" /></button>}
      </div>
    </form>
  );
}

const spans = { '5h': 'five', week: 'week' } as const;
function Meters({ meters, agent }: { meters: ReturnType<typeof useMeters>; agent: string }): ReactNode {
  const shown = meters.filter((meter): meter is typeof meter & { span: '5h' | 'week' } => meter.only === null && (meter.span === '5h' || meter.span === 'week'));
  if (shown.length === 0) return <span className="meters" />;
  return (
    <span className="meters">
      {shown.map(({ id, span, share: used }) => <span key={id} title={t(`box.usedOf.${spans[span]}`, { agent, share: share(used) })}>{t(`list.plan.short.${span}`)} <b>{share(used)}</b></span>)}
    </span>
  );
}
