import { Camera, Ellipsis, Package, Play, Power, RotateCw, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DevicesSchema, type DeviceLine } from '../../protocol/browser.ts';
import type { Attachment } from '../../protocol/events.ts';
import { Address, useRecent } from '../browser/address.tsx';
import { Picture } from '../browser/picture.tsx';
import { openScreen, type Screen } from '../browser/screen.ts';
import { AgentSwitches } from '../browser/switches.tsx';
import { useRest } from '../browser/windows-here.ts';
import { writeDraft } from '../chat/draft.ts';
import { useDevice } from '../frame/device.ts';
import { useKept } from '../frame/kept.ts';
import { Panel } from '../frame/panel-area.tsx';
import { go } from '../frame/place.ts';
import { useWidth } from '../frame/width.ts';
import { useAnswer } from '../live/answers.ts';
import { useOnScreen } from '../live/on-screen.ts';
import { useChat } from '../live/use-store.ts';
import { askCore } from '../panels/ask-core.ts';
import { About, Head, Nothing, Open } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import type { LinkState } from '../shells/link.ts';
import { said, t } from '../words/words.ts';
import './page.css';

const wayOf = (id: string, what = '') => `/api/simulator/${encodeURIComponent(id)}${what}`;
/** So long between two looks at a device that is on its way up or down. */
const lookAgain = 2_000;

/** The iOS simulators of the computer CinderTrack runs on. Nothing is started before somebody presses for it. */
export function Simulator({ chatId }: { chatId: string }) {
  const chat = useChat(chatId);
  return chat ? <Panel tab="simulator"><Phones chatId={chatId} projectId={chat.projectId} /></Panel> : null;
}

function Phones({ chatId, projectId }: { chatId: string; projectId: string }) {
  const { value, error, again } = useAnswer(DevicesSchema, '/api/simulator');
  const [last, setLast] = useDevice<string | null>('simulator', null);
  const [isSetting, setSetting] = useKept(`simulator set ${chatId}`, false);
  const [form, setForm] = useState<'install' | 'launch' | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [recent, remember] = useRecent(projectId);
  const bar = useRef<HTMLDivElement>(null);
  const width = useWidth();

  const devices = value?.devices ?? [];
  const device = devices.find(({ id }) => id === last) ?? devices.find(({ state }) => state === 'on') ?? devices[0];
  const isChanging = device?.state === 'changing' || starting !== null;
  // Another program may have started or ended one since the list was read.
  useEffect(() => {
    if (value) again();
  }, []);
  const isOnScreen = useOnScreen();
  useEffect(() => {
    if (!isChanging || !isOnScreen) return;
    const timer = setInterval(again, lookAgain);
    return () => clearInterval(timer);
  }, [isChanging, isOnScreen, again]);

  const act = async (body: object) => {
    setTrouble(null);
    try {
      await askCore(wayOf(device!.id), { method: 'POST', body });
      return true;
    } catch (failed) {
      setTrouble((failed as Error).message);
      return false;
    } finally {
      again();
    }
  };
  const start = async () => {
    setStarting(device!.id);
    await act({ do: 'start' });
    setStarting(null);
  };
  async function takePicture(): Promise<void> {
    setTrouble(null);
    try {
      const { picture } = await askCore<{ picture: Attachment }>(wayOf(device!.id, '/picture'), { method: 'POST', body: { chatId } });
      writeDraft(chatId, (now) => ({ ...now, files: [...now.files, picture] }));
      if (width !== 'wide') go({ view: 'chat', chatId });
    } catch (failed) {
      setTrouble((failed as Error).message);
    }
  }

  if (!device) {
    if (error && !value) return <div className="panel-page"><Nothing name={t('simulator.failed')} act={<Button label={t('state.tryAgain')} onPress={again} />}>{error.message}</Nothing></div>;
    return <div className="panel-page">{value ? <Nothing name={t('simulator.none')}>{t('simulator.noneWhy')}</Nothing> : <Nothing name={t('simulator.looking')} />}</div>;
  }
  const isOn = device.state === 'on' && starting !== device.id;
  return (
    <div className="panel-page simulator-page">
      <Head>
        <Menu
          find={devices.length > 10} button={<Open name={device.name} hint={t('simulator.pick')} />}
          items={devices.map((one) => ({ label: one.name, fact: `${one.system}${one.state === 'on' ? `, ${t('simulator.isOn')}` : ''}`, on: one === device, onPress: () => setLast(one.id) }))}
        />
        <About>{device.system}</About>
        {isOn && <Button icon={Camera} label={t('simulator.picture')} hint={t('simulator.pictureWhy')} onPress={takePicture} />}
        <Menu
          button={<Button icon={Ellipsis} hint={t('simulator.more')} />}
          items={[
            ...(isOn ? [{ label: t('simulator.install'), icon: Package, onPress: () => setForm('install') }, { label: t('simulator.launch'), icon: Play, onPress: () => setForm('launch') }] : []),
            'line',
            { label: t('simulator.set'), icon: SlidersHorizontal, onPress: () => setSetting(!isSetting) },
            // What somebody else started is theirs to end.
            ...(isOn && device.ours ? ['line' as const, { label: t('simulator.shutDown'), icon: Power, onPress: () => void act({ do: 'shut-down' }) }] : []),
          ]}
        />
      </Head>
      {isSetting && <section className="simulator-set" aria-label={t('simulator.set')}><AgentSwitches of="simulator" projectId={projectId} /><Button icon={X} hint={t('frame.close')} onPress={() => setSetting(false)} /></section>}
      {isOn && (
        <div className="simulator-bar" ref={bar}>
          {form ? (
            <OneLine key={form} kind={form} onClose={() => setForm(null)} onGo={async (text) => { if (await act(form === 'install' ? { do: 'install', path: text } : { do: 'launch', app: text })) setForm(null); }} />
          ) : (
            <Address of={{ projectId, chatId }} address="about:blank" recent={recent} off={false} field={null} onGo={(address) => void act({ do: 'open', address }).then((isOpen) => isOpen && remember(address))} />
          )}
        </div>
      )}
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble}</Notice>}
      {isOn ? <Shown key={device.id} device={device} noHands={value?.touch ? null : said(value?.noHands ?? '')} onGone={again} toAddress={() => bar.current?.querySelector('input')?.focus()} /> : (
        <Nothing
          name={t(isChanging ? 'simulator.starting' : 'simulator.off', { name: device.name })}
          act={!isChanging && <Button icon={Power} label={t('simulator.start')} onPress={start} />}
        >
          {t(isChanging ? 'simulator.startingWhy' : 'simulator.offWhy')}
        </Nothing>
      )}
    </div>
  );
}

/** One line of text for what has no other place: the folder of an app, or its name. */
function OneLine({ kind, onGo, onClose }: { kind: 'install' | 'launch'; onGo: (text: string) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState('');
  return (
    <form className="address" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void onGo(text.trim()); }}>
      <input
        type="text" autoFocus aria-label={t(`simulator.${kind}`)} placeholder={t(`simulator.${kind}Like`)} value={text} dir="ltr" autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false} onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
          event.stopPropagation();
          onClose();
        }}
      />
      <Button icon={X} hint={t('frame.close')} onPress={onClose} />
    </form>
  );
}

/** `noHands`: why it can only be looked at; null: the person can touch it. */
function Shown({ device, noHands, onGone, toAddress }: { device: DeviceLine; noHands: string | null; onGone: () => void; toAddress: () => void }) {
  const [screen, setScreen] = useState<Screen | null>(null);
  const [state, setState] = useState<LinkState>('connecting');
  const [round, setRound] = useState(0);
  const [trouble, setTrouble] = useState<string | null>(null);
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    const opened = openScreen(`/live/simulator?device=${encodeURIComponent(device.id)}`, {
      hasWindows: false,
      hear: (tell) => tell.type === 'said' && setTrouble(said(tell.text)),
      state(next) {
        setState(next);
        if (next === 'refused') gone.current();
      },
    });
    setScreen(opened);
    return () => opened.close();
  }, [device.id, round]);
  useRest(screen);
  return (
    <>
      {screen && <Picture screen={screen} shown={`${device.id} ${round}`} name={t('simulator.screenOf', { name: device.name })} isOld={state !== 'live'} hands={noHands === null ? { mayTouch: () => state === 'live', say: screen.say, pointing: () => null, toAddress } : undefined} />}
      <p className="simulator-says" role="status">
        <span>{state === 'away' ? t('simulator.away') : state === 'refused' ? t('simulator.stopped') : noHands ?? trouble ?? t('simulator.touches')}</span>
        {state === 'refused' && <Button icon={RotateCw} label={t('state.tryAgain')} onPress={() => setRound(round + 1)} />}
      </p>
    </>
  );
}
