import { ArrowUpRight, Copy, Eraser, MessageSquarePlus, Pencil, Play, Plus, RotateCcw, Search, Wrench, X } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from 'react';
import type { Listening, SavedCommand, ShellLine } from '../../protocol/shells.ts';
import { visible } from '../../protocol/visible.ts';
import { useTurn } from '../frame/in-focus.ts';
import { keep, keptNow, useKept } from '../frame/kept.ts';
import { Panel } from '../frame/panel-area.tsx';
import { onWorn } from '../frame/look.ts';
import { openFile } from '../frame/open-file.ts';
import { isQuiet } from '../frame/shown.ts';
import { leavePage, turnPanel } from '../frame/open-tabs.ts';
import { go, isTalk, placeNow, talkOf } from '../frame/place.ts';
import type { FilesOf } from '../live/looks.ts';
import { act } from '../live/act.ts';
import { useOnScreen } from '../live/on-screen.ts';
import { useChat, useWorkplace } from '../live/use-store.ts';
import { chatThere } from '../live/not-yet.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { copy } from '../chat/copy.tsx';
import { leadsTo } from '../chat/links.ts';
import { answerTrust } from '../chat/trust.ts';
import { tell } from '../list/way-back.ts';
import { About, Head, Nothing, Open } from '../panels/head.tsx';
import { putBehind } from '../chat/draft.ts';
import { fenced } from '../panels/into-chat.ts';
import { OverText } from '../panels/over-text.tsx';
import { Seek, Steps } from '../panels/seek.tsx';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { useWhole } from '../parts/whole.ts';
import { Notice } from '../parts/notice.tsx';
import { said, t } from '../words/words.ts';
import { KeyRow } from './key-row.tsx';
import type { LinkState } from './link.ts';
import { besideChat, useQuickCommands, useWanted } from './quick.ts';
import { useShells } from './shells-here.ts';
import { lookAt, noHolds, openTerminal, type OpenTerminal } from './terminal.ts';
import './page.css';

const isMac = /mac|iphone|ipad/i.test(navigator.platform);
const isFinger = () => matchMedia('(pointer: coarse)').matches;
const storedAs = 'cindertrack.terminal-size';
const sizeHere = () => Number(localStorage.getItem(storedAs)) || (isFinger() ? 14 : 12);

const wayOf = (id: string, what = '') => `/api/shells/${id}${what}`;
/** Home is written as people write it. */
const short = (folder: string) => folder.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');

/** One question at a time that has to be answered before something runs or ends. */
export type Question =
  | { is: 'close'; shell: ShellLine }
  | { is: 'paste'; text: string; why: 'lines' | 'long' | 'hidden'; answer(yes: boolean): void }
  | { is: 'run'; command: SavedCommand };

/** The shells of the project this chat belongs to. A new one begins in the folder the chat works in. `path`: the shell this page is for. */
export function Terminal({ chatId, path }: { chatId: string; path?: string }) {
  const chat = useWorkplace(chatId);
  if (!chat) return null;
  return <Panel tab="terminal"><Shells key={chat.projectId} of={{ projectId: chat.projectId, chatId }} folder={chat.folder} named={path} /></Panel>;
}

/** One shell that belongs to no project, with nothing around it: the sign-in of an agent. */
export function OneShell({ id }: { id: string }) {
  const shell = useShells(id)?.find((one) => one.id === id);
  const [terminal, setTerminal] = useState<OpenTerminal | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [finding, setFinding] = useState(false);
  if (!shell) return null;
  return (
    <>
      <Window key={id} shell={shell} of={null} terminal={terminal} onTerminal={setTerminal} finding={finding} onFinding={setFinding} more={[]} onQuestion={setQuestion} />
      <Asking question={question} onOver={() => setQuestion(null)} />
    </>
  );
}

function Shells({ of, folder, named }: { of: Required<FilesOf>; folder: string; named: string | undefined }) {
  const all = useShells(of.projectId);
  const chat = useChat(of.chatId);
  const isShared = chat?.inTerminal === true;
  // A terminal that is the talk with an agent stands in the place of that talk, but for the one that goes on beside this chat.
  // Closed in the middle of a turn that one is gone for the person, while its program still ends the turn.
  const shells = all?.filter(({ projectId, isAgent, chatId }) => projectId === of.projectId && (!isAgent || (isShared && chatId === of.chatId)));
  const [lastId, setLast] = useKept<string | null>(`terminal ${of.chatId}`, null);
  // A chat that has shown none yet begins with the one looked at last in its project, and stays there.
  const [firstId] = useState(() => keptNow<string | null>(`terminal ${of.projectId}`, null));
  const shownId = named ?? lastId ?? firstId;
  const turn = useTurn(of.chatId);
  const show = (id: string) => {
    keep(`terminal ${of.projectId}`, id);
    const to = { view: 'terminal', chatId: of.chatId, path: id } as const;
    if (!named) setLast(id);
    else if (isTalk(placeNow())) turnPanel(of.chatId, to);
    else turn(to);
  };
  const beside = shells?.find((one) => one.chatId === of.chatId);
  /** It is on its way: its agent has to end what it is at, or is just beginning. */
  const isComing = shownId === besideChat && !beside && isShared;
  const shell = shells && !isComing ? ((shownId === besideChat ? beside : undefined) ?? shells.find(({ id }) => id === shownId) ?? shells.find((one) => one.folder === folder && one !== beside) ?? shells[0]) : undefined;
  const isOnScreen = useOnScreen();
  // The page is here a moment before the core has told that the terminal comes, so only one that stood here can go.
  const stoodHere = useRef(false);
  const standsHere = isComing || (shell !== undefined && shell === beside);
  useEffect(() => {
    const isGone = stoodHere.current && !isShared;
    stoodHere.current = standsHere;
    if (!isGone) return;
    leavePage(of.chatId);
    if (isOnScreen && !isTalk(placeNow())) go(talkOf(of.chatId), { replace: true });
  }, [isShared, standsHere]);
  const [isNaming, setNaming] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [terminal, setTerminal] = useState<OpenTerminal | null>(null);
  const { projectId, chatId } = of;
  const saved = useQuickCommands(of) ?? { commands: [], wrong: [] };

  const trying = (work: Promise<unknown>) => work.then(() => setTrouble(null), (error: Error) => setTrouble(error.message));
  const begin = (command?: SavedCommand) =>
    trying(
      askCore<ShellLine>('/api/shells', { method: 'POST', body: { projectId, chatId: chatThere(chatId), ...(command && { line: command.line, name: command.name }) } }).then((line) => {
        focusNext = true;
        show(line.id);
      }),
    );
  const again = (one: ShellLine) => trying(askCore<ShellLine>(wayOf(one.id, '/again'), { method: 'POST' }).then(({ id }) => {
    focusNext = true;
    show(id);
  }));
  const close = (one: ShellLine, force = false) =>
    trying(
      askCore(wayOf(one.id, force ? '?force=1' : ''), { method: 'DELETE' }).catch((error) => {
        if (error.code !== 'busy') throw error;
        setQuestion({ is: 'close', shell: one });
      }),
    );
  async function closeIdle(): Promise<void> {
    const kept = (await Promise.all(shells!.filter((one) => one !== beside).map((one) => askCore(wayOf(one.id), { method: 'DELETE' }).then(() => 0, () => 1)))).reduce<number>((sum, one) => sum + one, 0);
    setTrouble(kept > 0 ? t('shell.stayed', { count: kept }) : null);
  }
  // What will run is seen in full before it does.
  // One that came with the folder runs once the person has agreed to just these words; the core refuses it before.
  const run = (command: SavedCommand, isLate = false) => (isLate || command.line.length > 40 || command.agreed === false ? setQuestion({ is: 'run', command }) : void begin(command));
  const agreeAndBegin = (command: SavedCommand) => (command.agreed === false ? trying(answerTrust(of, [command.id!], true).then(() => begin(command))) : begin(command));
  useWanted(chatId, run);

  const recent = () => terminal?.recentText().trimEnd() ?? '';
  const intoChat = (text: string) => {
    putBehind(chatId, `${t('shell.from', { name: shell?.name ?? '' })}\n${fenced(text)}`);
    terminal?.unselect();
  };
  const ofScreen: MenuItem[] = [
    { label: t('shell.find'), icon: Search, onPress: () => setFinding(true) },
    { label: t('shell.copyRecent'), icon: Copy, onPress: () => void copy(recent()) },
    { label: t('shell.recentIntoChat'), icon: MessageSquarePlus, onPress: () => intoChat(recent()) },
    { label: t('shell.clear'), icon: Eraser, onPress: () => terminal?.clear() },
    { label: t('shell.mend'), icon: Wrench, onPress: () => terminal?.mend() },
  ];
  const itemsOf = (isOwn: boolean) => saved.commands.filter(({ own = false }) => own === isOwn).map((command): MenuItem => ({ label: command.name, icon: Play, fact: command.line.length > 40 ? '…' : visible(command.line), onPress: () => run(command) }));
  const toCommands = () => go({ view: 'settings', page: 'commands' });
  const editCommands: MenuItem = { label: t('shell.editCommands'), icon: Pencil, onPress: toCommands };
  const canRun = saved.commands.length > 0 || saved.wrong.length > 0;
  const items: (MenuItem | 'line')[] = shell && shells
    ? [
        ...shells.map((one): MenuItem => ({ label: one.name, fact: factOf(one), on: one === shell, onPress: () => {
          focusNext = true;
          show(one.id);
        } })),
        'line',
        ...(shell === beside ? [] : [{ label: t('shell.rename'), icon: Pencil, onPress: () => setNaming(true) }]),
        ...ofScreen.slice(1),
        'line',
        ...(shell.state === 'running' || shell === beside ? [] : [{ label: t('shell.again'), icon: RotateCcw, onPress: () => void again(shell) }]),
        // The chat goes on without it, so nothing is lost and nothing asked.
        shell === beside ? { label: t('list.quiet.shareClose'), icon: X, onPress: () => void trying(act({ type: 'terminal', chatId, on: false })) } : { label: t('shell.close'), icon: X, onPress: () => void close(shell) },
        ...(shells.length > 1 ? [{ label: t('shell.closeIdle'), onPress: () => void closeIdle() }] : []),
        ...(canRun ? [] : ['line' as const, editCommands]),
      ]
    : [];
  const beginButton = <Button icon={Plus} hint={t('shell.new')} onPress={canRun ? undefined : () => begin()} />;

  return (
    <div className="panel-page terminal-page">
      {shell ? (
        <Head>
          {isNaming ? (
            <NameField name={shell.name} onDone={(name) => {
              setNaming(false);
              if (name && name !== shell.name) void trying(askCore(wayOf(shell.id), { method: 'POST', body: { name } }));
            }} />
          ) : (
            <Menu button={<Open name={shell.name} hint={t('shell.pick')} />} items={items} />
          )}
          <About><code><bdi>{short(shell.folder)}</bdi></code></About>
          <Button icon={Search} hint={t('shell.find')} on={finding} onPress={() => setFinding(!finding)} />
          {canRun ? (
            <Menu
              button={beginButton}
              items={[
                { label: t('shell.new'), icon: Plus, onPress: () => void begin() },
                'line',
                ...itemsOf(true),
                'line',
                ...itemsOf(false),
                'line',
                editCommands,
                ...(saved.wrong.length > 0 ? [{ label: t('shell.commandsWrong', { names: saved.wrong }), onPress: () => (saved.wrong.some((one) => one.startsWith('/')) ? toCommands() : go({ view: 'files', chatId, path: '.cindertrack/commands.json' })) }] : []),
              ]}
            />
          ) : beginButton}
        </Head>
      ) : null}
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble}</Notice>}
      {shell ? (
        <Window
          key={shell.id} shell={shell} of={of} terminal={terminal} onTerminal={setTerminal} finding={finding} onFinding={setFinding} more={ofScreen}
          onAgain={shell === beside ? undefined : () => again(shell)} onSelected={intoChat} onQuestion={setQuestion}
        />
      ) : isComing ? (
        <p className="hollow" role="status">{t(chat?.state === 'working' || chat?.state === 'asking' ? 'shell.opensAfter' : 'shell.opens')}</p>
      ) : shells ? (
        <Nothing name={t('shell.none')} act={<Button icon={Plus} label={t('shell.newHere')} onPress={() => begin()} />}>{t('shell.noneHint', { folder: short(folder) })}</Nothing>
      ) : <p className="hollow" role="status">{t('goal.loading')}</p>}
      {shells?.length === 0 && saved.commands.length > 0 && (
        <ul className="saved-commands" aria-label={t('shell.commands')}>
          {saved.commands.map((command) => <li key={`${command.own} ${command.name}`}><Button kind="bare" icon={Play} label={command.name} onPress={() => (command.agreed === false ? run(command) : begin(command))} /><code dir="ltr">{visible(command.line)}</code></li>)}
        </ul>
      )}
      <Asking question={question} onOver={() => setQuestion(null)} onClose={(one) => close(one, true)} onRun={agreeAndBegin} />
    </div>
  );
}

/** Whether the next window that opens takes the keys: the person opened it, not the page. */
let focusNext = false;

function factOf({ state, exitCode, program, unseen, byAgent }: ShellLine): string | undefined {
  if (state === 'lost') return t('shell.isLost');
  if (state === 'ended') return t('shell.isOver', { code: exitCode ?? 0 });
  return program ?? (unseen ? t('shell.isNew') : byAgent ? t('shell.byAgent') : undefined);
}

function NameField({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [text, setText] = useState(name);
  const isOver = useRef(false);
  const done = (next: string | null) => {
    if (isOver.current) return;
    isOver.current = true;
    onDone(next);
  };
  return (
    <input
      className="name-field" aria-label={t('shell.rename')} value={text} maxLength={60} ref={(field) => field?.select()} onChange={(event) => setText(event.target.value)} onBlur={() => done(text.trim())}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) done(text.trim());
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        done(null);
      }}
    />
  );
}

export function Asking({ question, onOver, onClose = async () => {}, onRun = async () => {} }: { question: Question | null; onOver: () => void; onClose?: (shell: ShellLine) => Promise<void>; onRun?: (command: SavedCommand) => Promise<void> }) {
  const no = () => {
    if (question?.is === 'paste') question.answer(false);
    onOver();
  };
  const command = useRef<HTMLPreElement>(null);
  const { mayAgree, more } = useWhole(command);
  const yes = () => {
    if (question?.is === 'run' && !mayAgree()) return;
    onOver();
    if (question?.is === 'paste') question.answer(true);
    if (question?.is === 'close') void onClose?.(question.shell);
    if (question?.is === 'run') void onRun?.(question.command);
  };
  const [name, act] = {
    close: () => [t('shell.closeAsk', { name: question?.is === 'close' ? question.shell.name : '' }), t('shell.closeAnyway')],
    paste: () => [t('shell.pasteAsk'), t('shell.paste')],
    run: () => [t('shell.runAsk', { name: question?.is === 'run' ? question.command.name : '' }), t('shell.run')],
    none: () => ['', ''],
  }[question?.is ?? 'none']() as [string, string];
  return (
    <Dialog name={name} open={question !== null} onClose={no} answers={<><Button label={t('panel.no')} onPress={no} /><Button label={act} onPress={yes} /></>}>
      {question?.is === 'close' && <p>{t('shell.closeWhy', { program: question.shell.program ?? '' })}</p>}
      {question?.is === 'run' && question.command.agreed === false && <p>{t('shell.runCame')}</p>}
      {question?.is === 'run' && <><pre ref={command} className="terminal-text" dir="ltr">{visible(question.command.line)}</pre>{more > 0 && <p role="status">{t('ask.below', { count: more })}</p>}</>}
      {question?.is === 'paste' && (
        <>
          <p>{t(`shell.pasteWhy.${question.why}`)}</p>
          <pre className="terminal-text" dir="ltr">{visible(question.text.length > 2000 ? `${question.text.slice(0, 2000)}…` : question.text)}</pre>
        </>
      )}
    </Dialog>
  );
}


/** One terminal with all that belongs to it. Left out: it cannot be opened again from here, and what is selected goes nowhere but the clipboard. */
export function Window(props: {
  shell: ShellLine;
  /** The chat it is looked at from; null: from none, so it knows no files. */
  of: Required<FilesOf> | null;
  terminal: OpenTerminal | null;
  onTerminal: (terminal: OpenTerminal | null) => void;
  finding: boolean;
  onFinding: (is: boolean) => void;
  more: MenuItem[];
  onAgain?: () => Promise<void>;
  onSelected?: (text: string) => void;
  onQuestion: (question: Question) => void;
}) {
  const { shell, of, terminal, onTerminal, finding, onFinding, more, onAgain, onSelected, onQuestion } = props;
  const place = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<LinkState>('connecting');
  const [refused, setRefused] = useState('');
  const [size, setSize] = useState<{ cols: number; rows: number; leads: boolean } | null>(null);
  const [holds, setHolds] = useState(noHolds);
  const [selected, setSelected] = useState<{ x: number; y: number } | null>(null);
  const [link, setLink] = useState<{ url: string; x: number; y: number } | null>(null);
  const forgetLink = useCallback(() => setLink(null), []);

  const sized = (letters: number) => {
    localStorage.setItem(storedAs, String(letters));
    terminal?.setLook(lookAt(place.current!, letters));
  };
  const parts = useEffectEvent(() => ({
    askPaste: (text: string, why: 'lines' | 'long' | 'hidden') => new Promise<boolean>((answer) => onQuestion({ is: 'paste', text, why, answer })),
    openLink: (url: string, atOnce: boolean, x: number, y: number) => (atOnce ? visit(url) : setLink({ url, x, y })),
    isFile: async (path: string) => of !== null && askCore<{ kind: string }>(wayTo(of, 'files/point', { text: path })).then(({ kind }) => kind === 'file'),
    openPath: (path: string) => of && void openFile({ view: 'files', chatId: of.chatId, path }),
    sized,
  }));

  useEffect(() => {
    const element = place.current!;
    const opened = openTerminal({
      place: element, id: shell.id, look: lookAt(element, sizeHere()),
      state: setState,
      hear(tell) {
        if (tell.type === 'size') setSize(tell);
        if (tell.type === 'bye') setRefused(said(tell.error.text));
      },
      holds: setHolds,
      askPaste: (...asked) => parts().askPaste(...asked),
      openLink: (...asked) => parts().openLink(...asked),
      isFile: (path) => parts().isFile(path),
      openPath: (path) => parts().openPath(path),
      copy: (text) => void copy(text),
      selected: setSelected,
      sized: (letters) => parts().sized(letters),
    });
    onTerminal(opened);
    // On a phone the keyboard would come up over what one wants to read.
    const isFree = document.activeElement === document.body || document.activeElement === null;
    const mayTake = !isQuiet(shell.id);
    if (!isFinger() && (focusNext || (isFree && mayTake))) opened.focus();
    focusNext = false;
    const paint = () => opened.setLook(lookAt(element, sizeHere()));
    const offWorn = onWorn(paint);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    dark.addEventListener('change', paint);
    return () => {
      offWorn();
      dark.removeEventListener('change', paint);
      onTerminal(null);
      opened.close();
    };
  }, [shell.id, onTerminal]);

  const isOnScreen = useOnScreen();
  useEffect(() => {
    if (isOnScreen || !terminal) return;
    terminal.rest(true);
    return () => terminal.rest(false);
  }, [terminal, isOnScreen]);

  const isOver = shell.state !== 'running';
  const keys = (event: KeyboardEvent) => {
    const wantsFind = event.key.toLowerCase() === 'f' && (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && event.shiftKey);
    if (wantsFind) onFinding(true);
    else if (!onAgain || !(isOver && event.key === 'Enter' && place.current!.contains(event.target as Node))) return;
    else void onAgain();
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div className="terminal-window" ref={useRoomForKeyboard()} onKeyDownCapture={keys}>
      {finding && terminal && <Finding terminal={terminal} onClose={() => {
        onFinding(false);
        if (!isFinger()) terminal.focus();
      }} />}
      {of && <Ports of={of} shells={shell} onOpen={visit} />}
      <div className="terminal-place" ref={place} dir="ltr" data-follows={size?.leads === false || undefined} />
      {selected && terminal && !finding && (
        <OverText {...selected} name={t('shell.selected')}>
          {onSelected && <Button kind="bare" label={t('panel.intoChat')} onPress={() => onSelected(terminal.selection())} />}
          <Button kind="bare" label={t('frame.copy')} onPress={() => void copy(terminal.selection()).then(() => terminal.unselect())} />
        </OverText>
      )}
      {link && (
        <OverText x={link.x} y={link.y} name={link.url} onLeave={forgetLink}>
          <code dir="ltr">{link.url.replace(/^https?:\/\//, '')}</code>
          {leadsTo(link.url) && <Button kind="bare" label={t('panel.open')} onPress={() => { visit(link.url); forgetLink(); }} />}
          <Button kind="bare" label={t('frame.copy')} onPress={() => { void copy(link.url); forgetLink(); }} />
        </OverText>
      )}
      {isOver ? (
        <footer>
          <span>{shell.state !== 'lost' ? t('shell.ended', { code: shell.exitCode ?? 0 }) : t(onAgain ? 'shell.lost' : 'shell.agentLost')}</span>
          {onAgain && <Button icon={RotateCcw} label={t('shell.again')} hint="⏎" onPress={onAgain} />}
        </footer>
      ) : state === 'refused' ? (
        <footer><span role="alert">{refused || t('shell.refused')}</span></footer>
      ) : state === 'away' ? (
        <footer><span role="status">{t('shell.away')}</span></footer>
      ) : size?.leads === false ? (
        <footer><span>{t('shell.follows', { cols: size.cols, rows: size.rows })}</span><Button label={t('shell.useHere')} onPress={() => terminal?.lead()} /></footer>
      ) : null}
      {terminal && !isOver && <KeyRow terminal={terminal} holds={holds} more={more} />}
    </div>
  );
}

/** Only what is of the web: another address would start a program of this computer, and a program in the terminal wrote it. */
const visit = (url: string) => void (leadsTo(url) && window.open(url, '_blank', 'noopener,noreferrer'));

function Finding({ terminal, onClose }: { terminal: OpenTerminal; onClose: () => void }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState({ at: 0, count: 0 });
  const wanted = useDeferredValue(text);
  useEffect(() => setFound(terminal.find(wanted)), [terminal, wanted]);
  useEffect(() => () => terminal.endFind(), [terminal]);
  const step = (by: 1 | -1) => setFound(terminal.find(text, by));
  return (
    <Seek
      name={t('shell.find')} value={text} onChange={setText} onClose={onClose}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        step(event.shiftKey ? -1 : 1);
      }}
    >
      {text && <Steps {...found} onStep={step} />}
    </Seek>
  );
}

const isThisComputer = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

/** What listens in this folder. A server needs a moment until it does, so it is looked at twice after something began or ended. */
function Ports({ of: { projectId, chatId }, shells, onOpen }: { of: Required<FilesOf>; shells: ShellLine; onOpen: (url: string) => void }) {
  const [ports, setPorts] = useState<Listening[]>([]);
  const [asked, setAsked] = useState<Listening | null>(null);
  const [turn, setTurn] = useState(0);
  const { program, state, unseen } = shells;
  useEffect(() => {
    const over = new AbortController();
    const look = () => askCore<Listening[]>(wayTo({ projectId, chatId }, 'ports'), { signal: over.signal }).then(setPorts, () => {});
    const timers = [...(turn > 0 ? [0] : []), 800, 4_000].map((after) => setTimeout(look, after));
    return () => {
      over.abort();
      timers.forEach(clearTimeout);
    };
  }, [projectId, chatId, program, state, unseen, turn]);
  async function stop({ port, pid, program: name }: Listening): Promise<void> {
    try {
      await askCore(wayTo({ projectId, chatId }, 'ports/stop'), { method: 'POST', body: { port, pid } });
      tell(() => t('shell.portStopped', { program: name, port: String(port) }));
    } catch (error) {
      tell(() => (error as Error).message);
    }
    setTurn(turn + 1);
  }
  if (ports.length === 0 && !asked) return null;
  return (
    <ul className="ports" aria-label={t('shell.ports')}>
      {ports.map((one) => {
        const { port, program: name, everywhere, pid } = one;
        const isReached = isThisComputer || everywhere;
        return (
          <li key={port}>
            <Button kind="bare" icon={ArrowUpRight} label={`:${port}`} hint={isReached ? t('shell.openPort', { program: name }) : t('shell.onlyThere')} off={!isReached} onPress={() => onOpen(`http://${location.hostname}:${port}`)} />
            <span>{name}</span>
            {pid !== undefined && <Button kind="bare" icon={X} hint={t('shell.stopPort', { program: name, port: String(port) })} onPress={() => setAsked(one)} />}
          </li>
        );
      })}
      <Dialog
        name={t('shell.stopAsk', { program: asked?.program ?? '' })} open={asked !== null} onClose={() => setAsked(null)}
        answers={<><Button label={t('panel.no')} onPress={() => setAsked(null)} /><Button label={t('shell.stopNow')} onPress={() => { const it = asked!; setAsked(null); return stop(it); }} /></>}
      >
        <p>{t('shell.stopWhy', { port: String(asked?.port ?? '') })}</p>
      </Dialog>
    </ul>
  );
}

/** Keeps free what the keyboard of a phone covers: it lies over the page without making it smaller. */
function useRoomForKeyboard() {
  return useCallback((element: HTMLElement | null) => {
    const view = window.visualViewport;
    if (!element || !view) return;
    const fit = () => {
      const covered = element.getBoundingClientRect().bottom - (view.offsetTop + view.height);
      // Zoomed in, most of the page lies outside of what is seen, and nothing covers it.
      element.style.paddingBlockEnd = covered > 1 && view.scale === 1 ? `${covered}px` : '';
    };
    const over = new AbortController();
    for (const name of ['resize', 'scroll'] as const) view.addEventListener(name, fit, { signal: over.signal });
    fit();
    return () => over.abort();
  }, []);
}
