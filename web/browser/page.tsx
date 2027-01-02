import { AppWindow, ArrowLeft, ArrowRight, Ellipsis, ExternalLink, Keyboard, MessageSquarePlus, Monitor, MousePointerClick, NotebookPen, PanelRight, Plus, RotateCw, Server, SlidersHorizontal, Smartphone, Tablet, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DownloadLine, Thing, WindowLine } from '../../protocol/browser.ts';
import type { Attachment } from '../../protocol/events.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { boxHere } from '../chat/box-here.ts';
import { putBehind, writeDraft } from '../chat/draft.ts';
import { useKept } from '../frame/kept.ts';
import { Panel } from '../frame/panel-area.tsx';
import { isForOwnBrowser, isOnComputer, openInOwnBrowser } from '../frame/open-file.ts';
import { go, usePlace } from '../frame/place.ts';
import { useWidth } from '../frame/width.ts';
import { act } from '../live/act.ts';
import { useGuest } from '../live/guest.ts';
import { useOnScreen } from '../live/on-screen.ts';
import { useChat } from '../live/use-store.ts';
import { askCore, Declined, wayTo } from '../panels/ask-core.ts';
import { Nothing } from '../panels/head.tsx';
import { fenced } from '../panels/into-chat.ts';
import { Button } from '../parts/button.tsx';
import { Fold } from '../parts/fold.tsx';
import { Logo } from '../parts/logo.tsx';
import { logos } from '../parts/logos/index.ts';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { Row } from '../parts/row.tsx';
import { t, type WordKey } from '../words/words.ts';
import { Address, addressOfFile, offersFor, useRecent, useServers } from './address.tsx';
import { DevServers, useDevServers } from './dev-servers.tsx';
import { DrawOver, NoteTray, useNotes } from './notes.tsx';
import { PageList } from './page-list.tsx';
import { Mark, Picture } from './picture.tsx';
import type { Extent, Point } from './point.ts';
import { modes, short, sizeOf, type Mode } from './sizes.ts';
import { AgentSwitches, BrowserSwitches, changeOwn } from './switches.tsx';
import { useWindows, type Said } from './windows-here.ts';
import './page.css';

const modeIcons = { fit: PanelRight, phone: Smartphone, tablet: Tablet, desk: Monitor };
/** Why an address was not opened. What has no words of its own is said as the core says it. */
const reasons = new Set(['kind', 'no-address', 'no-such-name', 'own', 'no-answer', 'no-chrome', 'no-start']);
/** A thing of the page, ready for the message. */
interface Picked { thing: Thing; words: string; picture: Attachment | null }
interface Trouble { text: string; address?: string; /** It can still be read as a file. */ file?: string; /** The person can allow it. */ host?: string }

const saidWords = ({ code, what }: Said): string => (code === 'wish' ? t(`browser.wish.${what}` as WordKey) : t(`browser.said.${code}` as WordKey, { what }));

/** Where one writes the message the thing goes into. On a small screen the panel lies over it. */
function toBox(chatId: string, isBeside: boolean): void {
  if (isBeside) boxHere()?.focus({ preventScroll: true });
  else go({ view: 'chat', chatId });
}

/** The browser of a chat: its own windows, and those its agent opened. */
export function Browser({ chatId }: { chatId: string }) {
  const chat = useChat(chatId);
  if (!chat) return null;
  return <Panel tab="browser"><Windows key={chatId} chat={chat} /></Panel>;
}

function Windows({ chat }: { chat: ChatLine }) {
  const { id: chatId, projectId } = chat;
  const here = useWindows(chatId);
  const { screen, shown, windows, state } = here;
  const width = useWidth();
  const [recent, remember] = useRecent(projectId);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [isOpening, setOpening] = useState(false);
  const [wanted, setWanted] = useState<string | null>(null);
  const [isSetting, setSetting] = useKept(`browser set ${chatId}`, false);
  const own = useDevServers({ projectId, chatId });
  const hasServers = own !== null && own.servers.length + own.wrong.length > 0;
  const [isServing, setServing] = useKept(`browser servers ${chatId}`, false);
  const [hidden, setHidden] = useKept<string[]>(`browser refused ${chatId}`, []);
  const [ownModes, setModes] = useKept<Record<number, Mode>>(`browser sizes ${chatId}`, {});
  const [isPointing, setPointing] = useState(false);
  const notes = useNotes(chatId);
  const [isNoting, setNoting] = useKept(`browser noting ${chatId}`, false);
  /** The picture of the page as it was when one began to draw. */
  const [drawsOn, setDrawsOn] = useState<HTMLCanvasElement | null>(null);
  const pictureAt = useRef<HTMLDivElement>(null);
  /** With a finger: what it was lifted from, taken at that moment, as the page may move before it is confirmed. A mouse shows what it is over before it is pressed. */
  const [aimed, setAimed] = useState<Picked | null>(null);
  const address = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const linking = useRef<string | null>(null);
  const place = useRef<{ box: Extent; zoom: number } | null>(null);

  const isBusy = chat.state === 'working' || chat.state === 'asking';
  const mayTouch = shown !== null && (shown.by === 'person' || shown.taken || !isBusy);
  const agent = logos[chat.adapter]?.name ?? chat.adapter;
  const mode = shown && (ownModes[shown.id] ?? (shown.by === 'person' ? 'fit' : null));
  const windowWay = `/api/browser/chats/${encodeURIComponent(chatId)}/windows`;
  const at = `${windowWay}/${shown?.id}`;

  const fit = (byHand = false) => {
    if (!shown || !place.current) return;
    const size = sizeOf(mode, shown, { ...place.current, dots: devicePixelRatio, isPhone: width === 'phone' });
    // Whoever uses the page has it in the size of their screen.
    screen?.size(size, byHand && (size.width !== shown.size.width || size.height !== shown.size.height));
  };
  useEffect(() => fit(), [screen, shown?.id, mode, shown?.size.width, shown?.size.height, width]);

  /** Chrome has a page of its own for one that did not open. */
  const where = shown?.address.startsWith('chrome-error:') ? 'about:blank' : (shown?.address ?? 'about:blank');
  // It went somewhere by itself, or another one is looked at.
  useEffect(() => { if (where !== 'about:blank') setWanted(null); }, [shown?.id, where]);
  // Opened with "+": one wants to say where to go.
  const isRead = windows !== null;
  useEffect(() => { if (isRead && document.activeElement?.closest('.open-more') && !matchMedia('(pointer: coarse)').matches) address.current?.focus(); }, [isRead]);

  const stopPointing = useCallback(() => {
    setPointing(false);
    setAimed(null);
    here.forgetUnder();
  }, []);
  useEffect(() => {
    stopPointing();
    setDrawsOn(null);
  }, [shown?.id, stopPointing]);
  const isOnScreen = useOnScreen();
  useEffect(() => {
    if (!isPointing || !isOnScreen) return;
    // Before anybody else: Esc would close the panel as well.
    const hear = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      stopPointing();
    };
    addEventListener('keydown', hear, true);
    return () => removeEventListener('keydown', hear, true);
  }, [isPointing, stopPointing, isOnScreen]);

  const trying = async (work: Promise<unknown>) => {
    try {
      await work;
      setTrouble(null);
    } catch (error) {
      setTrouble({ text: (error as Error).message });
    }
  };
  async function open(to: string, window?: number, file?: string): Promise<void> {
    setTrouble(null);
    setOpening(true);
    setWanted(to === 'about:blank' ? null : to);
    try {
      const { window: line } = await askCore<{ window: WindowLine }>(windowWay, { method: 'POST', body: { address: to, window } });
      if (/^https?:/.test(line.address)) remember(line.address);
      setWanted(null);
      here.show(line.id);
    } catch (error) {
      const { code, message, more } = error as Declined;
      const refused = more?.refused as { host: string; where: 'here' | 'inside' } | undefined;
      const text = refused ? t(`browser.kept.${refused.where}`, { host: refused.host, agent }) : reasons.has(code) ? t(`browser.no.${code}` as WordKey, { address: to }) : message;
      setTrouble({ text, address: to, host: refused?.host, ...((code === 'no-chrome' || code === 'no-start') && { file }) });
    }
    setOpening(false);
  }
  /** The core says first which file is meant, and whether it is there and may be read: else a window would open for nothing. */
  async function openLinked(file: string): Promise<void> {
    if (linking.current === file) return;
    linking.current = file;
    try {
      // An address of this computer, from a link in the talk.
      if (/^https?:/.test(file)) return await open(file, windows?.find((one) => one.by === 'person' && one.address === file)?.id);
      const { path } = await askCore<{ path: string }>(wayTo({ projectId, chatId }, 'files/point', { text: file }));
      const to = addressOfFile(path, chat.folder);
      await open(to, windows?.find((one) => one.by === 'person' && one.address === to)?.id, path);
    } catch (error) {
      setTrouble({ text: (error as Error).message });
    } finally {
      linking.current = null;
    }
  }
  // A link to a file led here. It leaves the address at once, or a reload and the way back would open it again.
  const linked = usePlace();
  const file = linked.view === 'browser' && linked.chatId === chatId ? linked.path : undefined;
  useEffect(() => {
    if (!file || !windows) return;
    go({ view: 'browser', chatId }, { replace: true });
    void openLinked(file);
  }, [file, isRead]);
  const isBefore = useGuest() === null && isOnComputer(projectId);
  const openOnComputer = (address: string) => trying(askCore(wayTo({ projectId, chatId }, 'files/open-in'), { method: 'POST', body: { path: decodeURIComponent(new URL(address).pathname), program: 'system' } }));
  const step = (where: 'back' | 'forward' | 'reload' | 'stop' | 'take' | 'give') => trying(askCore(at, { method: 'POST', body: { go: where } }));
  const close = (id: number) => trying(askCore(`${windowWay}/${id}`, { method: 'DELETE' }));
  async function allow(host: string, again?: string): Promise<void> {
    await trying(changeOwn(projectId, { allow: host }));
    if (again) await open(again, shown?.id);
  }

  function putIntoChat({ words, picture }: Picked): void {
    stopPointing();
    writeDraft(chatId, (now) => ({ ...now, text: [now.text, words].filter(Boolean).join('\n\n'), files: picture ? [...now.files, picture] : now.files }));
    toBox(chatId, width === 'wide');
  }
  function take(picked: Picked): void {
    if (!isNoting) return putIntoChat(picked);
    notes.add({ name: `${picked.thing.role} ${picked.thing.name}`.trim(), words: picked.words, picture: picked.picture });
    setAimed(null);
  }
  function draw(): void {
    stopPointing();
    setDrawsOn(pictureAt.current?.querySelector('canvas') ?? null);
  }
  async function pick(where: Point, byFinger: boolean): Promise<void> {
    // Whoever gathers notes goes on to the next thing.
    if (!byFinger && !isNoting) stopPointing();
    try {
      const { picked } = await askCore<{ picked: Picked | null }>(`${at}/pick`, { method: 'POST', body: where });
      if (byFinger) setAimed(picked);
      else if (picked) take(picked);
    } catch (error) {
      setTrouble({ text: (error as Error).message });
    }
  }
  const point = (where: Point, isOver: boolean, byFinger: boolean) => {
    if (isOver) return void pick(where, byFinger);
    setAimed(null);
    screen?.say({ type: 'point', ...where });
  };
  const under = isPointing ? (aimed?.thing ?? here.under) : null;

  const canPoint = shown !== null && state === 'live';
  const pointButton = (label?: string) => <Button icon={MousePointerClick} label={label} hint={t('browser.pointWhy')} on={isPointing} off={!canPoint} onPress={() => (isPointing ? stopPointing() : setPointing(true))} />;
  const refused = here.refused.filter(({ host }) => !hidden.includes(host));
  return (
    <div className="panel-page browser-page" data-empty={shown === null || undefined}>
      {windows && windows.length > 1 && (
        <ul className="window-tabs" aria-label={t('browser.windows')}>
          {windows.map((one) => (
            <li key={one.id} data-on={one === shown || undefined}>
              <button type="button" aria-current={one === shown || undefined} title={one.title || one.address} onClick={() => here.show(one.id)}>
                {one.by === 'agent' && <Logo of={chat.adapter} />}
                <bdi>{nameOf(one)}</bdi>
              </button>
              <Button icon={X} hint={t('browser.close', { name: nameOf(one) })} onPress={() => close(one.id)} />
            </li>
          ))}
        </ul>
      )}
      <div className="browser-tools">
        <Button icon={ArrowLeft} hint={t('browser.back')} off={!shown?.back || !mayTouch} onPress={() => step('back')} />
        <Button icon={ArrowRight} hint={t('browser.forward')} off={!shown?.forward || !mayTouch} onPress={() => step('forward')} />
        <Address of={{ projectId, chatId }} address={where} wanted={wanted} recent={recent} off={shown !== null && !mayTouch} field={address} onGo={(to) => void open(to, shown?.id)}>
          {shown && <Button icon={shown.loading ? X : RotateCw} hint={t(shown.loading ? 'browser.stop' : 'browser.reload')} off={!mayTouch} onPress={() => step(shown.loading ? 'stop' : 'reload')} />}
        </Address>
        {shown && hasServers && <span className="on-desk"><Button icon={Server} hint={t('browser.servers')} on={isServing} onPress={() => setServing(!isServing)} /></span>}
        {shown && <span className="on-desk">{pointButton(t('browser.point'))}</span>}
        {shown && <span className="on-phone">{pointButton()}</span>}
        {shown && <span className="on-phone"><Button icon={Keyboard} hint={t('browser.keyboard')} off={!mayTouch} onPress={() => field.current?.focus({ preventScroll: true })} /></span>}
        <Menu
          button={<Button icon={Ellipsis} hint={t('browser.more')} />}
          items={[
            ...(shown ? modes.map((one) => ({ label: t(`browser.mode.${one}`), icon: modeIcons[one], fact: factOf(one), on: one === mode, onPress: () => setModes({ ...ownModes, [shown.id]: one }) })) : []),
            'line',
            { label: t('browser.new'), icon: Plus, onPress: () => void open('about:blank').then(() => address.current?.focus()) },
            ...(shown?.address.startsWith('file:') && isBefore ? [{ label: t('browser.onComputer'), icon: ExternalLink, onPress: () => openOnComputer(shown.address) }] : []),
            ...(shown && isForOwnBrowser(shown.address, projectId) ? [{ label: t('browser.onComputer'), icon: ExternalLink, onPress: () => openInOwnBrowser(shown.address) }] : []),
            ...(shown ? [{ label: t('browser.closeThis'), icon: X, onPress: () => void close(shown.id) }] : []),
            'line',
            ...(shown && hasServers && width === 'phone' ? [{ label: t('browser.servers'), icon: Server, onPress: () => setServing(!isServing) }] : []),
            ...(shown ? [{ label: t('browser.note.title'), icon: NotebookPen, onPress: () => setNoting(!isNoting) }] : []),
            { label: t('browser.set'), icon: SlidersHorizontal, onPress: () => setSetting(!isSetting) },
          ]}
        />
      </div>

      {/* Before anything is open they stand there by themselves. */}
      {hasServers && windows && (isServing || !shown) && (
        <section className="browser-set" aria-label={t('browser.servers')}>
          <DevServers of={{ projectId, chatId }} own={own} onOpen={(to) => void open(to, shown && mayTouch ? shown.id : undefined)} />
          {shown && <Button icon={X} hint={t('frame.close')} onPress={() => setServing(false)} />}
        </section>
      )}
      {isSetting && (
        <section className="browser-set" aria-label={t('browser.set')}>
          <div className="switches"><AgentSwitches of="browser" projectId={projectId} /><BrowserSwitches projectId={projectId} /></div>
          <Button icon={X} hint={t('frame.close')} onPress={() => setSetting(false)} />
        </section>
      )}
      {trouble && (
        <Notice level="trouble" onClose={() => { setTrouble(null); setWanted(null); }} answers={trouble.host ? <Button label={t('browser.allow')} hint={t('browser.allowWhy', { host: trouble.host })} onPress={() => allow(trouble.host!, trouble.address)} /> : trouble.file && <Button label={t('change.openFile')} onPress={() => go({ view: 'files', chatId, path: trouble.file })} />}>{trouble.text}</Notice>
      )}
      {refused.map(({ host, where }) => (
        <Notice key={host} level="info" onClose={() => setHidden([...hidden, host])} answers={<Button label={t('browser.allow')} hint={t('browser.allowWhy', { host })} onPress={() => allow(host)} />}>{t(`browser.kept.${where}`, { host, agent })}</Notice>
      ))}
      {here.downloads.map((one) => <Download key={one.id} chatId={chatId} download={one} />)}
      {here.said && <Notice level="info" onClose={here.hush}>{saidWords(here.said)}</Notice>}

      {shown && screen ? (
        <div className="browser-picture" ref={pictureAt} data-points={isPointing || undefined} onPointerDown={() => drawsOn || fit(true)}>
          <Picture
            screen={screen} shown={`${chatId} ${shown.id}`} name={t('browser.pageOf', { name: nameOf(shown) })} isOld={state !== 'live'} field={field}
            hands={{ mayTouch: () => mayTouch, say: screen.say, pointing: () => (isPointing ? point : null), toAddress: () => address.current?.focus() }}
            onBox={(box, zoom) => {
              place.current = { box, zoom };
              fit();
            }}
          >
            {(view) => (
              <>
                {under && <Mark view={view} place={under.place} name={`${under.role} ${under.name}`.trim()} kind="points" />}
                {!isPointing && isBusy && shown.hand?.place && shown.by === 'agent' && <Mark key={shown.hand.at} view={view} place={shown.hand.place} kind="agent" />}
                {here.list && (
                  <PageList
                    list={here.list} view={view} name={t('browser.list')} onClose={here.closeList}
                    onChoose={(index) => {
                      screen.say({ type: 'choose', index });
                      here.closeList();
                      field.current?.focus({ preventScroll: true });
                    }}
                  />
                )}
              </>
            )}
          </Picture>
          {drawsOn && (
            <DrawOver
              picture={drawsOn} name={t('browser.pageOf', { name: nameOf(shown) })} onNo={() => setDrawsOn(null)}
              onDone={(file) => {
                notes.add({ name: t('browser.note.drawn', { address: short(where) }), words: t('browser.note.drawn', { address: where }), picture: file });
                setDrawsOn(null);
              }}
            />
          )}
        </div>
      ) : windows ? (
        <Begin of={{ projectId, chatId }} recent={recent} isOpening={isOpening} onOpen={(to) => void open(to)} />
      ) : state === 'away' && <Nothing name={t('browser.away')} />}

      {shown && isPointing ? (
        <p className="browser-says" role="status">
          <span>{aimed ? <bdi>{`${aimed.thing.role} ${aimed.thing.name}`.trim()}</bdi> : t(width === 'phone' ? 'browser.pointingByFinger' : 'browser.pointing')}</span>
          {!isNoting && <Button kind="bare" label={t('browser.note.several')} onPress={() => setNoting(true)} />}
          {aimed && <Button label={t(isNoting ? 'browser.note.add' : 'panel.intoChat')} onPress={() => take(aimed)} />}
          <Button kind="bare" label={t('panel.no')} hint="esc" onPress={stopPointing} />
        </p>
      ) : state === 'away' && shown ? (
        <p className="browser-says" role="status"><span>{t('browser.away')}</span></p>
      ) : shown?.by === 'agent' && (
        <Whose line={shown} agent={agent} adapter={chat.adapter} isBusy={isBusy} onTake={() => step('take')} onGive={() => step('give')} onStop={() => trying(act({ type: 'stop', chatId }))} />
      )}
      {shown && isNoting && !drawsOn && (
        <NoteTray
          notes={notes} isPointing={isPointing} canPoint={canPoint} onPoint={() => (isPointing ? stopPointing() : setPointing(true))} onDraw={draw}
          onAll={() => {
            stopPointing();
            notes.intoChat();
            setNoting(false);
            toBox(chatId, width === 'wide');
          }}
          onClose={() => {
            stopPointing();
            setNoting(false);
          }}
        />
      )}
      {shown && shown.faults.length > 0 && <Faults line={shown} chatId={chatId} isBeside={width === 'wide'} />}
    </div>
  );
}

const nameOf = ({ title, address }: WindowLine) => title || short(address) || t('browser.empty');
const factOf = (mode: Mode) => ({ fit: undefined, phone: '390', tablet: '820', desk: '1280' })[mode];

/** Before anything is open: what the project runs now, and where one was. */
function Begin({ of, recent, isOpening, onOpen }: { of: { projectId: string; chatId: string }; recent: string[]; isOpening: boolean; onOpen: (address: string) => void }) {
  const servers = useServers(of, true);
  const offers = offersFor('', servers, recent);
  if (isOpening) return <Nothing name={t('browser.opening')} />;
  return (
    <div className="browser-begin">
      <Nothing name={t('browser.none')}>{t(servers.length > 0 ? 'browser.noneServers' : 'browser.noneWhy')}</Nothing>
      {offers.map(({ address, program }) => <Row key={address} lead={program ? <Server /> : <AppWindow />} name={<span dir="ltr">{short(address)}</span>} end={program && <bdi>{program}</bdi>} onPress={() => onOpen(address)} />)}
    </div>
  );
}

/** Whose hand it is, in a window the agent opened. */
function Whose({ line: { hand, taken }, agent, adapter, isBusy, onTake, onGive, onStop }: { line: WindowLine; agent: string; adapter: string; isBusy: boolean; onTake: () => Promise<void>; onGive: () => Promise<void>; onStop: () => Promise<void> }) {
  const words = taken
    ? t('browser.yours', { agent })
    : !isBusy
      ? t('browser.agentRests', { agent })
      : hand
        ? t(`browser.${hand.isOver ? 'did' : 'does'}.${hand.act}${hand.name ? 'It' : ''}` as WordKey, { agent, name: hand.name })
        : t('browser.agents', { agent });
  return (
    <p className="browser-says">
      <Logo of={adapter} />
      <span role="status"><bdi>{words}</bdi></span>
      {taken ? <Button label={t('browser.give', { agent })} onPress={onGive} /> : isBusy && (
        <>
          <Button kind="bare" label={t('browser.stopAgent', { agent })} onPress={onStop} />
          <Button label={t('browser.take')} onPress={onTake} />
        </>
      )}
    </p>
  );
}

function Faults({ line: { faults, address }, chatId, isBeside }: { line: WindowLine; chatId: string; isBeside: boolean }) {
  const [isOpen, setOpen] = useKept(`browser faults ${chatId}`, false);
  const wordsOf = ({ kind, text }: WindowLine['faults'][number]) => `${t(`browser.fault.${kind}`)} ${text}`;
  const intoChat = (some: WindowLine['faults']) => {
    putBehind(chatId, `${t('browser.faultsOf', { address })}\n${fenced(some.map(wordsOf).join('\n'))}`);
    toBox(chatId, isBeside);
  };
  return (
    <div className="browser-faults">
      <Fold name={t('browser.faults', { count: faults.length })} open={isOpen} onOpen={setOpen}>
        <ul>
          {faults.map((fault) => (
            <li key={fault.id}><p><span>{t(`browser.fault.${fault.kind}`)}</span> <code dir="ltr">{fault.text}</code></p><Button icon={MessageSquarePlus} hint={t('panel.intoChat')} onPress={() => intoChat([fault])} /></li>
          ))}
        </ul>
        {faults.length > 1 && <Button kind="bare" icon={MessageSquarePlus} label={t('browser.allIntoChat')} onPress={() => intoChat(faults)} />}
      </Fold>
    </div>
  );
}

/** A page wants to hand over a file: nothing is kept before the person says so. */
function Download({ chatId, download: { id, name, address } }: { chatId: string; download: DownloadLine }) {
  const [trouble, setTrouble] = useState<string | null>(null);
  const answer = (yes: boolean) => askCore(`/api/browser/chats/${encodeURIComponent(chatId)}/downloads/${id}`, { method: 'POST', body: { yes } }).then(() => {}, (error: Error) => setTrouble(error.message));
  return (
    <Notice level={trouble ? 'trouble' : 'info'} answers={<><Button kind="bare" label={t('panel.no')} onPress={() => answer(false)} /><Button label={t('browser.save')} onPress={() => answer(true)} /></>}>
      {trouble ?? t('browser.download', { name, host: URL.parse(address)?.host ?? '' })}
    </Notice>
  );
}
