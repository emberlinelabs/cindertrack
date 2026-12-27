import { Ellipsis, Monitor, Smartphone } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { ask } from '../live/ask.ts';
import { useGuest } from '../live/guest.ts';
import { useAsked } from '../live/use-asked.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Field } from '../parts/field.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { facts, moment, t } from '../words/words.ts';
import { Leaf, Line, Part, useAttempt } from './pieces.tsx';
import { RingsHere } from './rings-here.tsx';
import { AtLoginOffer } from './server.tsx';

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
});
const CodeSchema = z.object({ code: z.string(), until: z.number(), link: z.string(), picture: z.string() });
type Code = z.infer<typeof CodeSchema>;

const nothing = z.unknown();

/** Whether a phone can come here at all, and what is missing if not, one step at a time. */
function ReachHere({ onTurned }: { /** The address is another now, or none. */ onTurned: () => void }) {
  const { value, error, again } = useAsked(ReachSchema, '/api/reach');
  const [trouble, setTrouble] = useState<string | null>(null);
  if (!value) return error ? <Notice level="trouble">{error.message} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice> : <p className="leaf-words">{t('settings.devices.reach.looking')}</p>;
  const { state, funnel, address = '', link, by = '', words = '', toEnd, gone } = value;
  const turn = async (on: boolean, instead?: string) => {
    setTrouble(null);
    await ask(nothing, '/api/reach', { method: 'POST', body: { on, instead } }).catch((failed: Error) => setTrouble(failed.message));
    again();
    onTurned();
  };
  return (
    <div className="reach">
      {funnel && <Notice level="trouble">{t('settings.devices.funnel')}</Notice>}
      <p className="leaf-words">{t(`settings.devices.reach.${state}`, { address, by, words })}</p>
      {state === 'taken' && toEnd && <Code text={toEnd} />}
      {state === 'on' && (toEnd ? <details><summary>{t('settings.devices.toEnd')}</summary><Code text={toEnd} /></details> : <p className="leaf-words">{t('settings.devices.endThere')}</p>)}
      {trouble && <Notice level="trouble">{trouble}</Notice>}
      <div className="leaf-acts">
        {state === 'off' && <Button label={t('settings.devices.turnOn')} onPress={() => turn(true)} />}
        {state === 'on' && toEnd && <Button kind="bare" label={t('settings.devices.turnOff')} onPress={() => turn(false)} />}
        {(state === 'not-installed' || state === 'not-allowed') && <a className="leaf-link" href={link ?? 'https://tailscale.com/download'} target="_blank" rel="noreferrer">{t('settings.devices.getTailscale')}</a>}
        {state !== 'on' && state !== 'off' && <Button label={t('settings.devices.checkAgain')} onPress={again} />}
      </div>
      {gone && (
        <>
          <p className="leaf-words">{t('settings.devices.gone', { ...gone })}</p>
          <div className="leaf-acts"><Button label={t('settings.devices.takeOver')} onPress={() => turn(true, gone.by)} /></div>
        </>
      )}
    </div>
  );
}

/** A phone that follows such a link only finds itself. */
export const opensOnlyHere = (link: string) => /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])/.test(link);

/** The picture is for a phone, so it is there only when a phone can follow it. */
export function CodeShown({ code: { code, until, link, picture }, children }: { code: Code; /** Who can open it. */ children?: ReactNode }) {
  const isHere = opensOnlyHere(link);
  return (
    <div className="code-here">
      {!isHere && <img src={`data:image/svg+xml,${encodeURIComponent(picture)}`} alt={t('settings.devices.codeName')} />}
      <div>
        <bdi className="code-text" dir="ltr">{code}</bdi>
        <p>{t(isHere ? 'settings.devices.codeNoteHere' : 'settings.devices.codeNote', { time: moment(until) })}</p>
        <Code text={link} />
        {children}
      </div>
    </div>
  );
}

/** A code only on a press: whoever sees the screen can use it. It goes away when it ends, or when a device came in with it. */
function CodeHere({ devices, look }: { devices: Device[]; look: () => void }) {
  const [shown, setShown] = useState<{ code: Code; before: string[] } | null>(null);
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
    await ask(CodeSchema, '/api/codes', { method: 'POST' }).then(
      (code) => setShown({ code, before: devices.map(({ id }) => id) }),
      (error: Error) => setTrouble(error.message),
    );
  };
  return (
    <>
      {isOpen ? (
        <CodeShown code={shown.code}>{opensOnlyHere(shown.code.link) && <p>{t('settings.devices.codeHere')}</p>}</CodeShown>
      ) : (
        <div className="leaf-acts"><Button label={t('settings.devices.showCode')} onPress={show} /></div>
      )}
      {cameIn && <Notice level="info" onClose={() => setShown(null)}>{t('settings.devices.cameIn', { device: cameIn.name })}</Notice>}
      {trouble && <Notice level="trouble">{trouble}</Notice>}
    </>
  );
}

function DeviceLine({ device: { id, name, seenAt, here, rings, self }, look, onRemove }: { device: Device; look: () => void; onRemove: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const its = [self && t('settings.devices.self'), here ? t('settings.devices.here') : t('settings.devices.lastSeen', { time: moment(seenAt) }), rings && t('settings.devices.rings')];
  const { trouble, attempt } = useAttempt();
  const save = async () => {
    const wanted = draft?.trim();
    if (!wanted || !(await attempt(() => ask(nothing, `/api/devices/${encodeURIComponent(id)}`, { method: 'POST', body: { name: wanted } })))) return;
    setDraft(null);
    look();
  };
  return (
    <>
      <Line lead={/iphone|ipad|android/i.test(name) ? <Smartphone /> : <Monitor />} name={<bdi>{name}</bdi>} note={facts(...its)}>
        <Menu button={<Button icon={Ellipsis} hint={name} />} items={[{ label: t('settings.devices.rename'), onPress: () => setDraft(name) }, { label: t('settings.devices.remove'), danger: true, onPress: onRemove }]} />
      </Line>
      {draft !== null && (
        <form className="leaf-text" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <Field label={t('settings.devices.newName')} value={draft} onChange={setDraft} />
          <Button label={t('settings.devices.save')} off={!draft.trim()} onPress={save} />
          {trouble}
        </form>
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
  const [turns, setTurns] = useState(0);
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
        {!guest && <ReachHere onTurned={() => setTurns((count) => count + 1)} />}
        {value && <CodeHere key={turns} devices={devices} look={again} />}
        {!guest && <AtLoginOffer devices={devices.length} />}
      </Part>
      <RingsHere />
      <Part name={t('settings.devices.list')}>
        {error && !value && <Notice level="trouble">{t('settings.devices.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
        {trouble && <Notice level="trouble">{trouble}</Notice>}
        {devices.toSorted((a, b) => Number(b.self) - Number(a.self) || b.seenAt - a.seenAt).map((device) => <DeviceLine key={device.id} device={device} look={again} onRemove={() => setLeaving(device)} />)}
        {devices.length > 1 && <div className="leaf-acts"><Button kind="bare" label={t('settings.devices.removeOthers')} onPress={() => setLeaving('others')} /></div>}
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
