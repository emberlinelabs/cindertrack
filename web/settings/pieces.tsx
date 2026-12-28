import { Minus, Plus } from 'lucide-react';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useKept } from '../frame/kept.ts';
import { go, usePlace } from '../frame/place.ts';
import type { SettingName, SettingsAnswer } from '../../protocol/services.ts';
import { ProjectPicker } from '../list/project-picker.tsx';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Field } from '../parts/field.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { number, t } from '../words/words.ts';
import type { SettingsHere } from './ask.ts';

/** The page this one is a tab of, with its row of tabs. */
export const TabOf = createContext<{ name: string; tabs: ReactNode } | null>(null);

/** One page of the settings: its name, what can be chosen for all of it, a line about it, its parts. As a tab it stands under the name of the whole; one thing of its list (`lead`) has a page to itself. */
export function Leaf({ name, lead, aside, note, children }: { name: ReactNode; lead?: ReactNode; aside?: ReactNode; note?: ReactNode; children: ReactNode }) {
  const whole = useContext(TabOf);
  const isTab = whole !== null && !lead;
  // On a phone it stands under the tabs: beside the name it would move them up and down from page to page. So it does under a name of one thing, which may be long
  // and would break anew with each word of the button. shortcut: a phone turned round keeps its order until the page is drawn anew.
  const isUnder = (isTab || lead !== undefined) && matchMedia('(width < 760px)').matches;
  return (
    <article className="leaf">
      <header>{lead}<h1>{isTab ? whole.name : name}</h1>{!isUnder && aside}</header>
      {isTab && <div className="leaf-tabs">{whole.tabs}</div>}
      {isUnder && aside && <div className="leaf-does">{aside}</div>}
      {note && <p>{note}</p>}
      {children}
    </article>
  );
}

export function Part({ name, note, aside, children }: { name: string; note?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="leaf-part">
      <header><h2>{name}</h2>{note && <span>{note}</span>}{aside}</header>
      {children}
    </section>
  );
}

/** A line of a part: what it is about, and what changes it. */
export function Line({ name, note, lead, children }: { name: ReactNode; note?: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <div className="leaf-line">
      {lead}
      <div><span>{name}</span>{note && <small>{note}</small>}</div>
      {children && <div className="leaf-line-end">{children}</div>}
    </div>
  );
}

/** A number that goes by steps. Every press counts, also before the one before is kept. `end`: it cannot go further that way. */
export function Stepper({ name, text, onStep, end }: { name: string; text: string; onStep: (by: 1 | -1) => void; end?: 1 | -1 | false }) {
  return (
    <div className="stepper" role="group" aria-label={name}>
      <Button icon={Minus} hint={t('settings.less')} off={end === -1} onPress={() => { onStep(-1); }} />
      <output>{text}</output>
      <Button icon={Plus} hint={t('settings.more')} off={end === 1} onPress={() => { onStep(1); }} />
    </div>
  );
}

/** Text that is kept when one leaves the field or presses Enter, not at every letter. `faultOf`: what cannot be is not kept, stays in the field, and says why. */
export function TextLine({ label, note, value, onKeep, faultOf = () => undefined, kind, unit }: { label: string; note?: string; value: string; onKeep: (value: string) => void; faultOf?: (value: string) => string | undefined; kind?: 'number'; unit?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string>();
  const keep = () => {
    if (draft === null) return;
    const fault = draft.trim() === value ? undefined : faultOf(draft.trim());
    setWrong(fault);
    if (fault) return;
    if (draft.trim() !== value) onKeep(draft.trim());
    setDraft(null);
  };
  return (
    <form className="leaf-text" onBlur={keep} onSubmit={(event) => { event.preventDefault(); keep(); }}>
      <Field label={label} value={draft ?? value} onChange={(text) => { setDraft(text); setWrong(undefined); }} kind={kind} unit={unit} wrong={wrong} />
      {note && <small>{note}</small>}
    </form>
  );
}

/** A whole number as people write it, also with signs between the thousands; null: it is none. */
export const countIn = (text: string): number | null => (/^\d+$|^\d{1,3}(?:[\s.,_'’]\d{3})+$/.test(text) ? Number(text.replaceAll(/\D/g, '')) : null);
/** The fault of what has to be a whole number from one to another. */
export const wholeFrom = (least: number, most: number) => (text: string): string | undefined => {
  const count = countIn(text);
  return count !== null && count >= least && count <= most ? undefined : t('settings.wholeFrom', { least: number(least), most: number(most) });
};

/** For a press that can fail: what the core said, until the next one. */
export function useAttempt(): { trouble: ReactNode; attempt: (work: () => Promise<unknown>) => Promise<boolean> } {
  const [why, setWhy] = useState<string | null>(null);
  const attempt = async (work: () => Promise<unknown>) => {
    setWhy(null);
    try {
      await work();
      return true;
    } catch (error) {
      setWhy((error as Error).message);
      return false;
    }
  };
  return { trouble: why && <Notice level="trouble" onClose={() => setWhy(null)}>{t('settings.notSaved', { why })}</Notice>, attempt };
}

/** What the settings have to say of themselves: they could not be read, or a change was not kept. */
export function Troubles({ settings: { answer, error, again, trouble } }: { settings: SettingsHere }) {
  return (
    <>
      {error && !answer && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
      {trouble && <Notice level="trouble">{t('settings.notSaved', { why: trouble })}</Notice>}
    </>
  );
}

/**
 * The project the pages that know projects are about; null: all of them. The address says it, for a reload and for another window; from one page
 * of the settings to the next it is kept.
 */
export function useScope(): [string | null, (project: string | null) => void] {
  const place = usePlace();
  const [kept, keep] = useKept<string | null>('settings scope', null);
  const said = place.view === 'settings' ? place.project : undefined;
  useEffect(() => {
    if (place.view !== 'settings') return;
    if (said === undefined && kept !== null) go({ ...place, project: kept }, { replace: true });
    else if (said !== undefined && said !== kept) keep(said);
  }, [place, said, kept, keep]);
  // It stays also when it is taken off the list meanwhile, until somebody chooses: the core refuses a press then, which would else be meant for all.
  return [said ?? kept, (project) => {
    keep(project);
    if (place.view === 'settings') go({ view: 'settings', page: place.page, ...(project !== null && { project }) }, { replace: true });
  }];
}

export function ScopeMenu() {
  const { projects } = useLists();
  const [scope, choose] = useScope();
  if (projects.length === 0 && scope === null) return null;
  const project = projects.find(({ id }) => id === scope);
  return (
    <ProjectPicker
      button={<Button opens icon={project && <ProjectMark of={project} />} label={project?.name ?? t(scope === null ? 'settings.allProjects' : 'settings.projectRemoved')} hint={t('settings.scope')} />}
      value={scope} only={({ id, missing }) => !missing || id === scope} first={[{ label: t('settings.allProjects'), on: scope === null, onPress: () => choose(null) }]} onPick={choose}
    />
  );
}

/** In words where a value comes from: set for all projects, or for this one. As it was from the beginning needs no word. Some that belong together count as one. */
export function sourceOf({ own, all, first }: Pick<SettingsAnswer, 'own' | 'all' | 'first'>, names: SettingName[]): string {
  if (names.some((name) => own.includes(name))) return t(all ? 'settings.source.own' : 'settings.source.set');
  const isSet = all !== null && names.some((name) => JSON.stringify(all[name]) !== JSON.stringify(first[name]));
  return isSet ? t('settings.source.all') : '';
}

/** A note, and on a line of its own where the value comes from. */
export const withSource = (note: string, source: string): string => (source ? `${note}\n${source}` : note);

/** The way back, in place: to what holds for all projects, or to how a new person has it. Not there when nothing was set. */
export function GiveBack({ settings: { answer, change }, names }: { settings: SettingsHere; names: SettingName[] }) {
  if (!answer || !names.some((name) => answer.own.includes(name))) return null;
  return <Button kind="bare" label={t(answer.all ? 'settings.asAll' : 'settings.asFirst')} hint={answer.all ? t('settings.ownHere') : undefined} onPress={async () => void (await change({ giveBack: names }))} />;
}

/** Both, beside the name of a part. */
export function AsAll({ settings, names }: { settings: SettingsHere; names: SettingName[] }) {
  return settings.answer && <span className="source">{sourceOf(settings.answer, names)}<GiveBack settings={settings} names={names} /></span>;
}
