import { ChevronLeft, ChevronUp, Ellipsis, ExternalLink, Fullscreen, Minimize2, PanelRight, Pin, PinOff, Save, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import type { SurfaceLine } from '../../protocol/surfaces.ts';
import type { Shown } from '../chat/chat-place.tsx';
import { Viewer } from '../chat/viewer.tsx';
import { useTurn } from '../frame/in-focus.ts';
import { useKey } from '../frame/keys.ts';
import { back, go, goUp } from '../frame/place.ts';
import { act } from '../live/act.ts';
import { reasonIn } from '../live/ask.ts';
import { Refused } from '../live/connection.ts';
import { here } from '../live/here.ts';
import { useLineState, useSurface, useSurfaceLine } from '../live/use-store.ts';
import type { SurfaceNow } from '../live/surfaces.ts';
import { Button } from '../parts/button.tsx';
import { Field } from '../parts/field.tsx';
import { Logo } from '../parts/logo.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { moment, t } from '../words/words.ts';
import { askedOf, Asks, Troubles } from './asks.tsx';
import { Drawing, usePartsOf } from './drawing.tsx';
import type { Ground } from './ground.ts';
import { hasBrowser, openInBrowser } from './mention.tsx';
import { agentOf, useFolderOf } from './names.ts';
import { PageFrame } from './page.tsx';
import { isFields } from './values.ts';
import './surface.css';
import { toCore } from '../live/key.ts';

type Where = 'talk' | 'panel' | 'full' | 'goal';

/**
 * A screen an agent made, in a frame of ours: whose it is and what it wants to run stand outside of what the agent drew, and there is always a way
 * out. `in`: the talk and a goal show it in its own height, the panel and the full screen are filled by it.
 */
export function SurfaceView({ surfaceId, in: where, onFold }: { surfaceId: string; in: Where; /** Back to the line it was opened from. */ onFold?: () => void }) {
  const line = useSurfaceLine(surfaceId);
  const now = useSurface(surfaceId);
  const { is } = useLineState();
  const leave = () => (line?.chatId ? goUp({ view: 'surface', surfaceId }) : history.length > 1 ? back() : go({ view: 'list' }));
  useKey('Escape', () => (where === 'full' ? leave() : false));
  if (!line && !now) {
    // Before the lists have come nothing is known, and a word would only flash.
    return is === 'on' && <section className="surface" data-in={where}><Empty where={where} onLeave={leave} /></section>;
  }
  return <Framed key={surfaceId} {...{ surfaceId, line, now, where, onFold }} onLeave={leave} />;
}

const Empty = ({ where, onLeave }: { where: Where; onLeave: () => void }) => (
  <>
    {where === 'full' && <header><span className="who" /><Button icon={X} hint={t('surface.leaveFull')} onPress={onLeave} /></header>}
    <p className="nothing">{t('surface.gone')}</p>
  </>
);

function Framed({ surfaceId, line, now, where, onLeave, onFold }: { surfaceId: string; line: SurfaceLine | undefined; now: SurfaceNow | null; where: Where; onLeave: () => void; onFold: (() => void) | undefined }) {
  const [trouble, setTrouble] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [picture, setPicture] = useState<Shown | null>(null);
  const turn = useTurn(line?.chatId ?? '');
  const folder = useFolderOf(line);
  const agent = agentOf(line?.madeBy ?? '');
  const isClosed = line !== undefined && line.closedAt !== null;
  // Told with what stands there, so that the last piece and leave to press it come in the same moment.
  const isGrowing = now ? now.version === 0 : line?.beingMadeIn !== undefined;
  const isStill = isClosed || isGrowing;
  const asked = useMemo(() => (isClosed ? [] : askedOf(now?.bindings ?? [])), [now?.bindings, isClosed]);
  const typing = here().store.surfaces.trouble(surfaceId);

  const reason = (error: Error) => ((error as Refused).code === 'away' ? t('surface.away') : error.message);
  const tell = async (name: string, values: Record<string, unknown>) => {
    setTrouble(null);
    setSaid(null);
    try {
      await here().store.surfaces.tell(surfaceId, name, values);
      setSaid(t('surface.told', { agent }));
    } catch (error) {
      setTrouble(t('surface.notTold', { reason: reason(error as Error) }));
    }
  };
  const run = async (bindingId: string) => {
    setTrouble(null);
    try {
      await act({ type: 'surface-run', surfaceId, bindingId });
      const its = here().store.surfaces.now(surfaceId)?.bindings.find(({ id }) => id === bindingId);
      if (its?.does.type === 'open-file' && its.state !== 'failed' && line?.chatId) turn({ view: 'files', chatId: line.chatId, path: its.does.path }, {});
    } catch (error) {
      setTrouble(reason(error as Error));
    }
  };
  const fails = (error: Error) => setTrouble(reason(error));

  const isAsked = asked.length > 0;
  const body = now?.body;
  const parts = usePartsOf(body?.kind === 'drawing' ? body.parts : null);
  const hasRest = isGrowing && (body?.kind === 'drawing' ? (body.parts as { hasRest?: boolean }).hasRest === true : !body);
  const ground = useMemo<Ground>(() => ({
    surfaceId, parts, chatId: line?.chatId ?? null,
    mainId: isAsked ? null : ([...parts.values()].find((one) => one.component === 'Button' && one.variant === 'primary')?.id ?? null),
    tell, run, openPicture: (src, name) => setPicture({ src, name }),
  }), [surfaceId, parts, isAsked, line?.chatId, agent]);

  return (
    <section className="surface" data-in={where} data-kind={body?.kind} aria-label={line?.title || t('surface.drawing', { agent })} aria-busy={isGrowing}>
      <header>
        {where === 'panel' && line?.chatId && <span className="on-phone"><Button icon={ChevronLeft} hint={t('frame.back')} onPress={() => goUp({ view: 'chat', chatId: line.chatId! })} /></span>}
        {line && <Logo of={line.madeBy} />}
        <div className="who">
          <h2><bdi>{line?.title}</bdi></h2>
          <small>{!line || isGrowing ? t('surface.drawing', { agent }) : t(line.kind === 'page' ? 'surface.pageBy' : 'surface.by', { agent, time: moment(line.changedAt) })}</small>
        </div>
        {line && <Tools line={line} where={where} onLeave={onLeave} onFold={onFold} onSave={() => setSaving(true)} onTrouble={fails} />}
      </header>
      {isSaving && line && <SaveAs line={line} onEnd={(name) => { setSaving(false); if (name) setSaid(t('surface.saved', { name })); }} />}
      {isClosed && <Notice level="info" answers={<Button label={t('surface.bringBack')} onPress={() => act({ type: 'surface-close', surfaceId, closed: false }).catch(fails)} />}>{t('surface.closed')}</Notice>}
      {line?.kind === 'page' && line.chatId === null && <Notice level="info">{t('surface.fromFiles')}</Notice>}
      <Asks surfaceId={surfaceId} asked={asked} folder={folder} wordsOf={(id) => wordsOn(parts, id)} onTrouble={fails} />
      {!isClosed && <Troubles surfaceId={surfaceId} bindings={now?.bindings ?? []} onTrouble={fails} />}
      {(trouble ?? typing) && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble ?? typing}</Notice>}
      <div className="made">
        {now && body?.kind === 'drawing' && (parts.size > 0 ? <div inert={isStill}><Drawing ground={ground} /></div> : <p className="nothing">{t('surface.notYet')}</p>)}
        {hasRest && <div className="to-come" aria-hidden><i /><i /></div>}
        {now && body?.kind === 'page' && <PageFrame surfaceId={surfaceId} now={{ ...now, body }} isGrowing={isGrowing} agent={agent} isOff={isStill} onTell={(name, values) => void tell(name, values)} onRun={(id) => void run(id)} />}
      </div>
      <p className="said" role="status">{said}</p>
      {picture && <Viewer pictures={[picture]} first={0} onClose={() => setPicture(null)} />}
    </section>
  );
}

/** The plain words of the button that runs an action. */
function wordsOn(parts: Ground['parts'], bindingId: string): string | undefined {
  const button = [...parts.values()].find(({ action }) => isFields(action) && isFields(action.functionCall) && isFields(action.functionCall.args) && action.functionCall.args.id === bindingId);
  const words = parts.get(String(button?.child))?.text;
  return typeof words === 'string' ? words : undefined;
}

const VersionsSchema = z.object({ versions: z.array(z.looseObject({ version: z.number(), title: z.string(), madeBy: z.string(), byChat: z.string().nullable(), at: z.number() })) });
type Versions = z.infer<typeof VersionsSchema>['versions'];

function Tools({ line, where, onLeave, onFold, onSave, onTrouble }: { line: SurfaceLine; where: Where; onLeave: () => void; onFold: (() => void) | undefined; onSave: () => void; onTrouble: (error: Error) => void }) {
  const { id, version, pinned, closedAt } = line;
  const [versions, setVersions] = useState<Versions>([]);
  useEffect(() => {
    if (version < 2) return;
    const gone = new AbortController();
    toCore(`/api/surfaces/${encodeURIComponent(id)}/versions`, { signal: gone.signal })
      .then(async (answer) => { if (answer.ok) setVersions(VersionsSchema.parse(await answer.json()).versions.toSorted((a, b) => b.version - a.version)); else throw new Refused(await reasonIn(answer)); })
      .catch((error: Error) => { if (!gone.signal.aborted) onTrouble(new Error(t('surface.versionsFailed', { reason: error.message }))); });
    return () => gone.abort();
  }, [id, version]);
  const does = (work: () => Promise<void>) => () => void work().catch(onTrouble);
  const items: (MenuItem | 'line')[] = [
    { label: t('surface.save'), icon: Save, onPress: onSave },
    { label: t(pinned ? 'surface.unpin' : 'surface.pin'), icon: pinned ? PinOff : Pin, onPress: does(() => act({ type: 'surface-pin', surfaceId: id, pinned: !pinned })) },
    ...(hasBrowser() ? [{ label: t('browser.onComputer'), icon: ExternalLink, onPress: does(() => openInBrowser(id)) }] : []),
    'line',
    ...(closedAt === null ? [{ label: t('surface.close'), icon: X, onPress: does(() => act({ type: 'surface-close', surfaceId: id, closed: true })) }] : []),
  ];
  // Of what is not there yet nothing can be kept or brought back; one can only look at it elsewhere.
  const isNew = line.beingMadeIn !== undefined;
  return (
    <div className="tools">
      {version > 1 && (
        <Menu
          button={<Button kind="bare" label={t('surface.version', { version })} opens />}
          items={versions.map((one) => ({
            label: t('surface.version', { version: one.version }), on: one.version === version,
            fact: one.byChat === null ? t('surface.broughtBack', { time: moment(one.at) }) : t('surface.versionBy', { agent: agentOf(one.madeBy), time: moment(one.at) }),
            onPress: does(async () => { if (one.version !== version) await act({ type: 'surface-back', surfaceId: id, version: one.version }); }),
          }))}
        />
      )}
      {!isNew && <Menu button={<Button icon={Ellipsis} hint={t('surface.more')} />} items={items} />}
      {(where === 'talk' || where === 'goal') && <Button icon={PanelRight} hint={t('surface.open')} onPress={() => go({ view: 'surface', surfaceId: id })} />}
      {/* On a phone a screen has the whole of it already. */}
      {where !== 'full' ? <span className="on-desk"><Button icon={Fullscreen} hint={t('surface.full')} onPress={() => go({ view: 'surface', surfaceId: id, full: true })} /></span> : <Button icon={Minimize2} hint={t('surface.leaveFull')} onPress={onLeave} />}
      {onFold && <Button icon={ChevronUp} hint={t('surface.fold')} onPress={onFold} />}
    </div>
  );
}

const asName = (title: string) => title.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll(/[đĐ]/g, 'd').toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');

function SaveAs({ line, onEnd }: { line: SurfaceLine; onEnd: (name: string | null) => void }) {
  const [name, setName] = useState(line.savedAs ?? (asName(line.title) || 'surface'));
  const [wrong, setWrong] = useState<string>();
  const save = () => act({ type: 'surface-save', surfaceId: line.id, name }).then(() => onEnd(name), (error: Error) => setWrong(error.message));
  return (
    <form className="save-as" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Field label={t('surface.saveAs')} value={name} onChange={setName} wrong={wrong} />
      <Button label={t('surface.saveNow')} onPress={save} />
      <Button kind="bare" icon={X} hint={t('frame.close')} onPress={() => onEnd(null)} />
    </form>
  );
}
