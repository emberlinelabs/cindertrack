import { Ellipsis, Globe, Monitor, Smartphone } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { KnocksSchema } from '../../protocol/services.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useGuest } from '../live/guest.ts';
import { byOurClock, isFromFar, isOverWifi } from '../live/key.ts';
import { useAsked } from '../live/use-asked.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { facts, moment, t } from '../words/words.ts';
import { Form, Leaf, Line, Part, useAttempt } from './pieces.tsx';
import { AtLoginOffer } from './server.tsx';
import { isPhone } from '../start/code.ts';

const DevicesSchema = z.array(z.object({ id: z.string(), name: z.string(), createdAt: z.number(), seenAt: z.number(), here: z.boolean(), rings: z.boolean(), self: z.boolean() }));
type Device = z.infer<typeof DevicesSchema>[number];

const ReachSchema = z.object({
  state: z.enum(['not-installed', 'not-connected', 'not-allowed', 'taken', 'off', 'on', 'failed']),
  funnel: z.boolean(),
  address: z.string().optional(),
  link: z.string().optional(),
  by: z.string().optional(),
  words: z.string().optional(),
  toEnd: z.string().nullable().optional(),
  gone: z.object({ address: z.string(), by: z.string() }).optional(),
  /** Of a core from before there were two of them. */
  way: z.enum(['network', 'anywhere']).default('network'),
  isOpen: z.boolean().default(false),
  tooOld: z.boolean().default(false),
});
type Reach = z.infer<typeof ReachSchema>;
const CodeSchema = z.object({ code: z.string(), until: z.number(), link: z.string(), picture: z.string() });
type Code = z.infer<typeof CodeSchema>;

const nothing = z.unknown();
const WifiSchema = z.object({ state: z.enum(['no-network', 'not-known', 'off', 'on', 'failed']), address: z.string().optional(), words: z.string().optional() });

/** Whether a phone can come here at all, and what is missing if not, one step at a time. */
type Asked<T> = { value: T | null; error: Error | null; again: () => void };
interface ReachProps { asked: Asked<Reach>; /** The address is another now, or none. `now`: how it stands; null: the core did not say. */ onTurned: (now: Reach | null) => void }

/** `said`: what came of it where it did not go: to ask how things stand would not say that any more. */
function useTurn({ asked: { again }, onTurned }: ReachProps) {
  const [trouble, setTrouble] = useState<string | null>(null);
  const [said, setSaid] = useState<Reach | null>(null);
  const turn = async (on: boolean, more: { instead?: string; way?: Reach['way'] } = {}) => {
    setTrouble(null);
    setSaid(null);
    const now = await ask(ReachSchema, '/api/reach', { method: 'POST', body: { on, ...more } }).catch((failed: Error) => void setTrouble(failed.message)) ?? null;
    if (now && ['failed', 'not-allowed', 'taken'].includes(now.state)) setSaid(now);
    again();
    onTurned(now);
  };
  return { trouble: trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble}</Notice>, said, turn };
}
const TailscalePage = ({ link = 'https://tailscale.com/download' }: { link?: string | undefined }) => <a className="leaf-link" href={link} target="_blank" rel="noreferrer">{t('settings.devices.getTailscale')}</a>;

function ReachHere(its: ReachProps) {
  const { value, error, again } = its.asked;
  const { trouble, turn } = useTurn(its);
  if (!value) return error ? <Notice level="trouble">{error.message} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice> : <p className="leaf-words">{t('settings.devices.reach.looking')}</p>;
  const { state, funnel, isOpen, tooOld, address = '', link, by = '', words = '', toEnd, gone } = value;
  return (
    <div className="reach">
      {funnel && (
        <Notice level="trouble" answers={isOpen && toEnd && <><Button label={t('settings.devices.anywhere.close')} onPress={() => turn(true, { way: 'network' })} />{!tooOld && <Button label={t('settings.devices.anywhere.keep')} onPress={() => turn(true, { way: 'anywhere' })} />}</>}>
          {t(isOpen && !tooOld ? 'settings.devices.anywhere.byHand' : 'settings.devices.funnel')}
        </Notice>
      )}
      <p className="leaf-words">{t(`settings.devices.reach.${state}`, { address, by, words })}</p>
      {state === 'taken' && toEnd && <Code text={toEnd} />}
      {trouble}
      <div className="leaf-acts">
        {state === 'off' && <Button label={t('settings.devices.turnOn')} onPress={() => turn(true)} />}
        {state === 'on' && toEnd && <Button kind="bare" label={t('settings.devices.turnOff')} onPress={() => turn(false)} />}
        {(state === 'not-installed' || state === 'not-allowed') && <TailscalePage link={link} />}
        {state !== 'on' && state !== 'off' && <Button label={t('settings.devices.checkAgain')} onPress={again} />}
      </div>
      {state === 'on' && (toEnd ? <details><summary>{t('settings.devices.toEnd')}</summary><Code text={toEnd} /></details> : <p className="leaf-words">{t('settings.devices.endThere')}</p>)}
      {gone && (
        <>
          <p className="leaf-words">{t('settings.devices.gone', { ...gone })}</p>
          <div className="leaf-acts"><Button label={t('settings.devices.takeOver')} onPress={() => turn(true, { instead: gone.by })} /></div>
        </>
      )}
    </div>
  );
}

/** The second way through Tailscale, for a phone without it: the same address, open to the internet, with a stricter door of our own before it. */
function AnywhereHere(its: ReachProps) {
  const { value } = its.asked;
  const { trouble, said, turn } = useTurn(its);
  const { value: knocks } = useAnswer(KnocksSchema, '/api/knocks');
  if (!value) return null;
  const { state, way, isOpen, address = '', funnel, tooOld, toEnd } = value;
  const isChosen = way === 'anywhere';
  const isThere = state === 'on' || state === 'off';
  const how = isChosen ? (state === 'on' && isOpen ? 'on' : isThere ? 'away' : 'asleep') : isThere ? 'off' : 'first';
  /** Tailscale does not open an address that a command in an open terminal holds. */
  const isHeld = state === 'on' && !toEnd;
  const canOpen = isThere && !tooOld && !isHeld && how !== 'on' && !(funnel && isOpen);
  return (
    <div className="reach">
      {how === 'on' ? <Notice level="info" icon={Globe}>{t('settings.devices.anywhere.on', { address })}</Notice> : <p className="leaf-words">{t(isHeld ? 'settings.devices.endThere' : `settings.devices.anywhere.${how}`)}</p>}
      {tooOld && <p className="leaf-words">{t('settings.devices.anywhere.tooOld')}</p>}
      {isChosen && <p className="leaf-words">{t('settings.devices.anywhere.notThere')}</p>}
      {isChosen && knocks?.closedUntil && <Notice level="trouble">{t('settings.devices.anywhere.closed', { time: moment(byOurClock(knocks.closedUntil)) })}</Notice>}
      {isChosen && isFromFar() && <p className="leaf-words">{t('settings.devices.anywhere.self')}</p>}
      {said && <Notice level="trouble">{said.state === 'not-allowed' ? <>{t('settings.devices.anywhere.notAllowed')} <TailscalePage link={said.link} /></> : t(`settings.devices.reach.${said.state}`, { address: said.address ?? '', by: said.by ?? '', words: said.words ?? '' })}</Notice>}
      {said?.toEnd && <Code text={said.toEnd} />}
      {trouble}
      <div className="leaf-acts">
        {canOpen && <Button label={t('settings.devices.anywhere.open')} onPress={() => turn(true, { way: 'anywhere' })} />}
        {isChosen && <Button label={t('settings.devices.anywhere.close')} onPress={() => turn(true, { way: 'network' })} />}
      </div>
    </div>
  );
}

/** The way without a program on the phone: open in the networks the person named, and nowhere else. */
function WifiHere({ asked: { value, error, again }, onTurned, children }: { asked: Asked<z.infer<typeof WifiSchema>>; onTurned: () => void; /** Once it is open. */ children: ReactNode }) {
  const { attempt, trouble } = useAttempt();
  if (!value) return error && <Notice level="trouble">{error.message} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>;
  const { state, address = '', words = '' } = value;
  const turn = async (on: boolean) => {
    if (!(await attempt(() => ask(nothing, '/api/wifi', { method: 'POST', body: { on } })))) return;
    again();
    onTurned();
  };
  return (
    <div className="reach">
      <p className="leaf-words">{t(`settings.devices.wifi.${state}`, { address, words })}</p>
      {trouble}
      {state === 'on' && children}
      <div className="leaf-acts">
        {state === 'off' && <Button label={t('settings.devices.wifi.open')} onPress={() => turn(true)} />}
        {(state === 'on' || state === 'failed') && <Button kind="bare" label={t('settings.devices.wifi.close')} onPress={() => turn(false)} />}
        {(state === 'no-network' || state === 'not-known' || state === 'failed') && <Button label={t('settings.devices.checkAgain')} onPress={again} />}
      </div>
    </div>
  );
}

/** A phone that follows such a link only finds itself. */
export const opensOnlyHere = (link: string) => /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])/.test(link);

/** The picture is for a phone, so it is there only when a phone can follow it. */
export function CodeShown({ code: { code, until, link, picture }, children }: { code: Code; /** Who can open it. */ children?: ReactNode }) {
  const isHere = opensOnlyHere(link);
  // It holds more than the code, which alone opens nothing there: so there is nothing to type.
  const isScanned = link.includes('&with=');
  return (
    <div className="code-here">
      {!isHere && <img src={`data:image/svg+xml,${encodeURIComponent(picture)}`} alt={t('settings.devices.codeName')} />}
      <div>
        {!isScanned && <bdi className="code-text" dir="ltr">{code}</bdi>}
        <p>{t(isHere ? 'settings.devices.codeNoteHere' : isScanned ? 'settings.devices.wifi.scan' : 'settings.devices.codeNote', { time: moment(until) })}</p>
        {!isScanned && <Code text={link} />}
        {children}
      </div>
    </div>
  );
}

/** A code only on a press: whoever sees the screen can use it. It goes away when it ends, or when a device came in with it. */
function CodeHere({ devices, look, way, asksFirst = false }: { devices: Device[]; look: () => void; /** Left out: the best way that is open. */ way?: 'wifi'; /** The address is open to the internet, and whoever comes from there waits for a yes. */ asksFirst?: boolean }) {
  const [shown, setShown] = useState<{ code: Code; before: string[]; /** A device has come with it and is asked about: nobody can use it any more. */ isSpent?: boolean } | null>(null);
  const { value: knocks } = useAnswer(KnocksSchema, asksFirst ? '/api/knocks' : null);
  if (shown && !shown.isSpent && knocks?.open.some(({ id }) => !shown.before.includes(id))) setShown({ ...shown, isSpent: true });
  const [trouble, setTrouble] = useState<string | null>(null);
  const cameIn = shown && devices.find(({ id }) => !shown.before.includes(id));
  const isOpen = shown !== null && !cameIn;
  useEffect(() => {
    if (!isOpen) return;
    const looks = setInterval(look, 3000);
    const ends = setTimeout(() => setShown(null), Math.max(0, shown.code.until - Date.now()));
    return () => {
      clearInterval(looks);
      clearTimeout(ends);
    };
  }, [isOpen, shown, look]);

  const show = async () => {
    setTrouble(null);
    await ask(CodeSchema, '/api/codes', { method: 'POST', body: { way } }).then(
      (code) => setShown({ code, before: [...devices, ...(knocks?.open ?? [])].map(({ id }) => id) }),
      (error: Error) => setTrouble(error.message),
    );
  };
  return (
    <>
      {isOpen && !shown.isSpent ? (
        <CodeShown code={shown.code}>{opensOnlyHere(shown.code.link) ? <p>{t('settings.devices.codeHere')}</p> : asksFirst && <p>{t('settings.devices.anywhere.code')}</p>}</CodeShown>
      ) : (
        // Until it is known who is in already (this one always is), all of them would look like newcomers.
        <div className="leaf-acts"><Button label={t(way ? 'settings.devices.wifi.code' : 'settings.devices.showCode')} off={devices.length === 0} onPress={show} /></div>
      )}
      {cameIn && <Notice level="info" onClose={() => setShown(null)}>{t('settings.devices.cameIn', { device: cameIn.name })}</Notice>}
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble}</Notice>}
    </>
  );
}

/** Three ways for a phone, the best one first, and the person takes any of them: what each is good for stands beside it. */
function PhoneWays(its: { devices: Device[]; look: () => void }) {
  const reach = useAsked(ReachSchema, '/api/reach');
  const wifi = useAsked(WifiSchema, '/api/wifi');
  const [turns, setTurns] = useState(0);
  const [isCut, setCut] = useState(false);
  const onTurned = (now?: Reach | null) => {
    setTurns((count) => count + 1);
    // That was the last this page heard over that way: how things stood before must not go on standing there.
    if (isFromFar() && now && now.way !== 'anywhere') setCut(true);
  };
  if (isCut) return <Notice level="info">{t('settings.devices.anywhere.cut')}</Notice>;
  // As long as one usually is: it is not known yet.
  const address = 'https://computer.example.ts.net';
  const again = t('settings.devices.checkAgain');
  return (
    <>
      <Way
        name={t('settings.devices.net.name')} note={t('settings.devices.net.note')}
        usual={[
          { words: t('settings.devices.reach.not-installed'), acts: [t('settings.devices.getTailscale'), again] }, { words: t('settings.devices.reach.not-connected'), acts: [again] },
          { words: t('settings.devices.reach.off', { address }), acts: [t('settings.devices.turnOn')] }, { words: t('settings.devices.reach.on', { address }), acts: [t('settings.devices.turnOff')], more: t('settings.devices.toEnd') },
        ]}
      >
        <ReachHere asked={reach} onTurned={onTurned} />
      </Way>
      <Way name={t('settings.devices.anywhere.name')} note={t('settings.devices.anywhere.note')} usual={[{ words: t('settings.devices.anywhere.first') }, { words: t('settings.devices.anywhere.off'), acts: [t('settings.devices.anywhere.open')] }]}>
        <AnywhereHere asked={reach} onTurned={onTurned} />
      </Way>
      <Way
        name={t('settings.devices.wifi.name')} note={t('settings.devices.wifi.note')}
        usual={[{ words: t('settings.devices.wifi.no-network'), acts: [again] }, { words: t('settings.devices.wifi.off'), acts: [t('settings.devices.wifi.open')] }, { words: t('settings.devices.wifi.on', { address }), acts: [t('settings.devices.wifi.close')] }]}
      >
        <WifiHere asked={wifi} onTurned={onTurned}>{!isOverWifi() && <CodeHere key={turns} way="wifi" {...its} />}</WifiHere>
      </Way>
      {isOverWifi() ? <p className="leaf-words">{t('settings.devices.codeThere')}</p> : <CodeHere key={turns} {...its} asksFirst={reach.value?.way === 'anywhere'} />}
    </>
  );
}
interface Usual { words: string; acts?: string[]; more?: string }
/**
 * How it stands with a way takes a while to be known. It has the room of the highest of what is `usual` there, so that nothing under it moves when the answer comes; let go then, what
 * stands under it would come up under the finger. Where the way is open, as for a phone that came by it, none of it stays empty. The sheet
 * draws what only takes room: nobody reads it, and no search finds it.
 */
const Way = ({ name, note, usual, children }: { name: string; note: string; usual: Usual[]; children: ReactNode }) => (
  <section className="way">
    <h3>{name}</h3>
    <p>{note}</p>
    <div className="way-now">
      {children}
      {usual.map(({ words, acts = [], more }) => (
        <div key={words} className="reach" aria-hidden>
          <p className="leaf-words" data-words={words} />
          <div className="leaf-acts">{acts.map((act) => <span key={act} className="button" data-words={act} />)}</div>
          {more && <p data-words={more} />}
        </div>
      ))}
    </div>
  </section>
);

function DeviceLine({ device: { id, name, seenAt, here, rings, self }, look, onRemove }: { device: Device; look: () => void; onRemove: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const its = [self && t('settings.devices.self'), here ? t('settings.devices.here') : t('settings.devices.lastSeen', { time: moment(seenAt) }), rings && t('settings.devices.rings')];
  const save = async () => {
    await ask(nothing, `/api/devices/${encodeURIComponent(id)}`, { method: 'POST', body: { name: draft!.trim() } });
    setDraft(null);
    look();
  };
  return (
    <>
      <Line lead={isPhone(name) ? <Smartphone /> : <Monitor />} name={<bdi>{name}</bdi>} note={facts(...its)}>
        <Menu button={<Button icon={Ellipsis} hint={name} />} items={[{ label: t('settings.devices.rename'), onPress: () => setDraft(name) }, { label: t('settings.devices.remove'), danger: true, onPress: onRemove }]} />
      </Line>
      {draft !== null && (
        <Form act={t('settings.devices.save')} off={!draft.trim()} onDo={save} onLeave={() => setDraft(null)}>
          <Field look="row" label={t('settings.devices.newName')} value={draft} onChange={setDraft} />
        </Form>
      )}
    </>
  );
}

export function Devices() {
  const { value, error, again } = useAsked(DevicesSchema, '/api/devices');
  /** The one to be signed out, or all but this. */
  const [leaving, setLeaving] = useState<Device | 'others' | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  /** A code shown before the address changed leads to the old one, so it goes. */
  const devices = value ?? [];
  const guest = useGuest();
  const remove = async () => {
    setTrouble(null);
    const isSelf = leaving !== 'others' && leaving?.self;
    await ask(nothing, leaving === 'others' ? '/api/devices' : `/api/devices/${encodeURIComponent(leaving!.id)}`, { method: 'DELETE' }).then(
      // This one is out now: the page begins anew, before the door.
      () => { if (isSelf) location.assign('/'); },
      (failed: Error) => setTrouble(failed.message),
    );
    setLeaving(null);
    if (!isSelf) again();
  };
  return (
    <Leaf name={t('settings.devices.name')}>
      <Part name={t('settings.devices.phone')}>
        {guest ? <CodeHere devices={devices} look={again} /> : <PhoneWays devices={devices} look={again} />}
        {!guest && <AtLoginOffer devices={devices.length} />}
      </Part>
      <Part name={t('settings.devices.list')}>
        {error && !value && <Notice level="trouble">{t('settings.devices.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
        {devices.toSorted((a, b) => Number(b.self) - Number(a.self) || b.seenAt - a.seenAt).map((device) => <DeviceLine key={device.id} device={device} look={again} onRemove={() => setLeaving(device)} />)}
        {devices.length > 1 && <div className="leaf-acts"><Button kind="bare" label={t('settings.devices.removeOthers')} onPress={() => setLeaving('others')} /></div>}
        {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble}</Notice>}
      </Part>
      <Dialog
        name={leaving === 'others' ? t('settings.devices.removeOthersAsk') : t('settings.devices.removeAsk', { device: leaving?.name ?? '' })}
        open={leaving !== null}
        onClose={() => setLeaving(null)}
        answers={<><Button label={t('settings.devices.removeNo')} onPress={() => setLeaving(null)} /><Button label={t('settings.devices.removeYes')} onPress={remove} /></>}
      >
        <p>{t(leaving === 'others' ? 'settings.devices.removeWhatOthers' : 'settings.devices.removeWhat')}</p>
      </Dialog>
    </Leaf>
  );
}
