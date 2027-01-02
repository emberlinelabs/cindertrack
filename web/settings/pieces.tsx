import { Minus, Plus, Undo2 } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useKept } from '../frame/kept.ts';
import { go, usePlace } from '../frame/place.ts';
import type { SettingName, SettingsAnswer } from '../../protocol/services.ts';
import { ProjectPicker } from '../list/project-picker.tsx';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { EmptyState } from '../parts/empty-state.tsx';
import { Field } from '../parts/field.tsx';
import { Fold } from '../parts/fold.tsx';
import { Notice } from '../parts/notice.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { around, facts, number, t, upperFirst, withMore, type WordKey } from '../words/words.ts';
import type { SettingsHere } from './ask.ts';

/** The page this one is a tab of, with its row of tabs. */
export const TabOf = createContext<{ name: string; tabs: ReactNode } | null>(null);

/** On most pages a change holds for the chosen project alone; the files of the agents show those of the person there too, which hold everywhere. */
type ScopeSays = 'settings.onlyHere' | 'settings.partlyHere';
/** What a change holds for while one looks at this project. */
export function HoldsHere({ project, says = 'settings.onlyHere' }: { project: string; says?: ScopeSays }) {
  const its = useLists().projects.find(({ id }) => id === project);
  const [before, after] = around(says, 'project');
  return its ? <>{before}<bdi>{its.name}</bdi>{after}</> : t('settings.projectRemoved');
}

/** One project is chosen: what a change on this page holds for then, and the way back. */
export function ScopeWords({ says }: { says: ScopeSays }) {
  const [scope, choose] = useScope();
  return scope !== null && <Notice level="info" answers={<Button label={t('settings.toAll')} onPress={() => choose(null)} />}><HoldsHere project={scope} says={says} /></Notice>;
}

/**
 * One page of the settings: its name, what can be chosen for all of it, a line about it, its parts. As a tab it stands under the name of the whole; one thing of its list (`lead`)
 * has a page to itself. `scope`: a project can be chosen for it, and this is said once one is.
 */
export function Leaf({ name, lead, aside: more, scope, note, children }: { name: ReactNode; lead?: ReactNode; aside?: ReactNode; scope?: ScopeSays; note?: ReactNode; children: ReactNode }) {
  const whole = useContext(TabOf);
  const isTab = whole !== null && !lead;
  const aside = scope ? <>{more}<ScopeMenu /></> : more;
  // On a phone it stands under the tabs: beside the name it would move them up and down from page to page. So it does under a name of one thing, which may be long
  // and would break anew with each word of the button. shortcut: a phone turned round keeps its order until the page is drawn anew.
  const isUnder = (isTab || lead !== undefined) && matchMedia('(width < 760px)').matches;
  return (
    <article className="leaf">
      <header>{lead}<h1>{isTab ? whole.name : name}</h1>{!isUnder && aside}</header>
      {isTab && <div className="leaf-tabs">{whole.tabs}</div>}
      {isUnder && aside && <div className="leaf-does">{aside}</div>}
      {scope && <ScopeWords says={scope} />}
      {note && <p>{note}</p>}
      {children}
    </article>
  );
}

/**
 * A group: its name on the sheet, and one card with its rows. What can be added to a list is added in one way: by the button at the end of its head (`onAdd`), which opens its
 * `form`, or a `picker` that has a frame of its own. While there is nothing in it, `none` says what will stand there, with that button.
 */
export function Part({ name, note, aside, onAdd, form, picker, none, children }: { name?: string; note?: ReactNode; aside?: ReactNode; onAdd?: (() => void) | false; form?: ReactNode; picker?: ReactNode; none?: ReactNode; children?: ReactNode }) {
  const isAdding = Boolean(form || picker);
  const add = onAdd && <Button icon={Plus} label={t('settings.add')} hint={name} off={isAdding} onPress={onAdd} />;
  return (
    <section className="leaf-part">
      {name && <header><div><h2>{name}</h2>{note && <p>{typeof note === 'string' ? upperFirst(note) : note}</p>}</div>{aside}{!none && add}</header>}
      {form && <div className="leaf-rows">{form}</div>}
      {picker && <div className="leaf-picker">{picker}</div>}
      <div className="leaf-rows">{none && !isAdding && <EmptyState look="row" act={add}>{none}</EmptyState>}{children}</div>
    </section>
  );
}

/**
 * What is filled in to add something or to change it: its rows, and at their end the way out and the act, which Enter does too. One begins to write in it at once. An act that rejects
 * says why behind the buttons, where it pushes away nothing one presses, and that ends with the form. `trouble`: what has other words for it says it itself.
 */
export function Form({ act, off = false, busy, trouble, onDo, onLeave, children }: { act: string; off?: boolean; busy?: string | false; trouble?: ReactNode; onDo: () => void | Promise<void>; onLeave: () => void; children: ReactNode }) {
  const form = useRef<HTMLFormElement>(null);
  /** One hold for the button and for Enter: twice at once would make two keys. */
  const held = useRef(false);
  const [isHeld, setHeld] = useState(false);
  const { trouble: refused, attempt } = useAttempt();
  const send = async () => {
    if (off || busy || held.current) return;
    held.current = true;
    setHeld(true);
    await attempt(async () => { await onDo(); });
    held.current = false;
    setHeld(false);
  };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    (form.current!.querySelector<HTMLElement>('.field input, textarea') ?? form.current!.querySelector('button'))?.focus();
    // Who uses the keyboard goes on where they were, unless they have gone elsewhere themselves.
    return () => { if (document.activeElement === document.body) before?.focus({ preventScroll: true }); };
  }, []);
  return (
    <form ref={form} className="leaf-form" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      {children}
      <div className="leaf-acts">
        <Button kind="bare" label={t('desk.cancel')} onPress={onLeave} />
        <Button kind="main" label={act} off={off || isHeld} busy={busy} onPress={send} />
      </div>
      {trouble}
      {refused}
      {/* Enter in a field sends only a form that has a button to send with. */}
      <input type="submit" hidden />
    </form>
  );
}

/** The words somebody has just looked for on this page: what is folded there opens for them. */
export const Sought = createContext<{ text: string } | null>(null);

/**
 * What few people change, folded at the end of a page, and open there again once it was. `about`: what is in it, for whoever sees it closed; `holds`: its rows, so that one that is
 * looked for is found, with the name of the `agent` it belongs to.
 */
export function Advanced({ about, holds, agent = '', children }: { about: Parameters<typeof facts>; holds: WordKey[]; agent?: string; children: ReactNode }) {
  const place = usePlace();
  const [isOpen, setOpen] = useKept(`settings advanced ${place.view === 'settings' ? place.page : ''}`, false);
  const sought = useContext(Sought);
  useEffect(() => { if (sought && holds.some((key) => t(key, { agent }) === sought.text)) setOpen(true); }, [sought]);
  return <Fold name={t('settings.advanced')} sum={facts(...about)} open={isOpen} onOpen={setOpen}>{children}</Fold>;
}

/** A line of a part: what it is about, and what changes it. `back`: the way back to how it was at first (`GiveBack`). */
export function Line({ name, note, lead, back, children }: { name: ReactNode; note?: ReactNode; lead?: ReactNode; back?: ReactNode; children?: ReactNode }) {
  return (
    <div className="leaf-line">
      {lead}
      <div><span>{name}</span>{note && <small>{note}</small>}{back}</div>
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

/**
 * Text that is kept when one leaves the field or presses Enter, not at every letter, and then says so. `faultOf`: what cannot be is not kept, stays in the field, and says
 * why. `onKeep` gives back false for what the core has refused: that stays in the field too. Null: there is nothing to keep, and what was there before comes back.
 */
export function TextLine({ label, note, value, onKeep, faultOf = () => undefined, ...its }: { label: string; note?: ReactNode; value: string; onKeep: (value: string) => unknown; faultOf?: (value: string) => string | undefined; kind?: 'number' } & Pick<Parameters<typeof Field>[0], 'unit' | 'step' | 'least' | 'most'>) {
  const [draft, setDraft] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string>();
  const [isKept, setKept] = useState(false);
  /** As it is in this moment, also for an answer that comes later: what stands in the field, whether it is being kept, and whether it was asked for again meanwhile. */
  const now = useRef({ draft: null as string | null, isKeeping: false, isAsked: false }).current;
  const write = (text: string | null) => { now.draft = text; setDraft(text); };
  const keep = async () => {
    now.isAsked = true;
    // Enter, and leaving the field right after: one of them keeps it.
    if (now.isKeeping) return;
    now.isKeeping = true;
    try {
      for (let known = value; now.isAsked && now.draft !== null; ) {
        now.isAsked = false;
        const text: string = now.draft;
        const next = text.trim();
        const fault = next === known ? undefined : faultOf(next);
        setWrong(fault);
        if (fault) return;
        if (next === known) return write(null);
        setKept(false);
        const came = await onKeep(next);
        const isRefused = came === false;
        setKept(!isRefused && came !== null);
        if (!isRefused) known = next;
        // What was typed meanwhile stays, and is kept too if the field was left with it.
        if (now.draft !== text) continue;
        return isRefused ? undefined : write(null);
      }
    } finally {
      now.isKeeping = false;
    }
  };
  useEffect(() => {
    if (!isKept) return;
    const timer = setTimeout(() => setKept(false), 3000);
    return () => clearTimeout(timer);
  }, [isKept]);
  return (
    <form onBlur={() => void keep()} onSubmit={(event) => { event.preventDefault(); void keep(); }}>
      <Field look="row" label={label} note={note} value={draft ?? value} onChange={(text) => { now.isAsked = false; write(text); setWrong(undefined); }} {...its} onStepped={() => void keep()} wrong={wrong} isKept={draft === null && isKept} />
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

/** For a press that can fail: what the core said, until the next one. `says`: for one that keeps nothing. */
export function useAttempt(says = (why: string) => t('settings.notSaved', { why })): { trouble: ReactNode; attempt: (work: () => Promise<unknown>) => Promise<boolean> } {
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
  return { trouble: why && <Notice level="trouble" onClose={() => setWhy(null)}>{says(why)}</Notice>, attempt };
}

/** What the settings have to say of themselves: they could not be read, or a change was not kept. It goes last on a page: there it pushes nothing away, and `settings.css` keeps it in view. */
export function Troubles({ settings: { answer, error, again, trouble, hush } }: { settings: SettingsHere }) {
  return (
    <>
      {error && !answer && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
      {trouble && <Notice level="trouble" onClose={hush}>{t('settings.notSaved', { why: trouble })}</Notice>}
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

/**
 * In words, at the head of a part, where its values come from: from all projects, or set for this one. As it was from the beginning needs no word, and neither does what somebody
 * has changed for all of them: the way back beside it says that. Some that belong together count as one.
 */
export function sourceOf({ own, all, first }: Pick<SettingsAnswer, 'own' | 'all' | 'first'>, names: SettingName[]): string {
  if (names.some((name) => own.includes(name))) return all ? t('settings.source.own') : '';
  const isSet = all !== null && names.some((name) => JSON.stringify(all[name]) !== JSON.stringify(first[name]));
  return isSet ? t('settings.source.all') : '';
}

interface Backs { settings: SettingsHere; names: SettingName[]; /** What is given back, as it is called on the page: the note that tells of the press, and offers to undo it, says so. */ of: string }

/**
 * The way back, in place: to what holds for all projects, or to the default. Not there when nothing was set. In words where it stands by itself (`isNamed`); in a row it is an
 * arrow at the end of the words, where its room is kept, so that nothing moves when it comes.
 */
export function GiveBack({ settings: { answer, change }, names, of, isNamed = false }: Backs & { isNamed?: boolean }) {
  const isOwn = ({ own }: Pick<SettingsAnswer, 'own'>) => names.some((name) => own.includes(name));
  const words = answer && t(answer.all ? 'settings.asAll' : 'settings.asFirst');
  const back = (was: SettingsAnswer) => (isOwn(was) ? { names, text: withMore(of, t(was.all ? 'settings.undone.all' : 'settings.undone.first')) } : null);
  const press = async () => void (await change({ giveBack: names }, back));
  if (isNamed) return words && isOwn(answer) ? <Button kind="bare" label={words} name={withMore(words, of)} onPress={press} /> : null;
  return <span className="leaf-back">{words && isOwn(answer) && <Button icon={Undo2} hint={words} onPress={press} />}</span>;
}

/** Both, beside the name of a part. On a phone they have their room before anything was set: else the head would grow with the first change, and what was pressed move away. */
export function AsAll({ settings, names, of }: Backs) {
  const { answer } = settings;
  if (!answer) return null;
  const from = sourceOf(answer, names);
  return (
    <span className="source">
      <span>{from && <span>{from}</span>}<GiveBack settings={settings} names={names} of={of} isNamed /></span>
      <span aria-hidden><span className="button" data-kind="bare" data-words={t(answer.all ? 'settings.asAll' : 'settings.asFirst')} /></span>
      {answer.all && <span aria-hidden data-words={t('settings.source.all')} />}
    </span>
  );
}
