import { ChevronLeft, Plus } from 'lucide-react';
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { addressOf, go, goBack, settingsPage } from '../frame/place.ts';
import { isUnderThumb } from '../frame/width.ts';
import { confirmsWord } from '../files/match.ts';
import { BrandHome } from '../frame/brand.tsx';
import { Side, Talk } from '../frame/shell.tsx';
import { Button } from '../parts/button.tsx';
import { Fold } from '../parts/fold.tsx';
import { Logo } from '../parts/logo.tsx';
import { Notice } from '../parts/notice.tsx';
import { PageTabs } from '../parts/page-tabs.tsx';
import { t, type WordKey } from '../words/words.ts';
import { AddAgent, AgentPage } from './agents.tsx';
import { useGuest } from '../live/guest.ts';
import { useLists } from '../live/use-store.ts';
import { useAgents } from './ask.ts';
import { FoundThings } from './desk/found.tsx';
import { useInUse } from './in-use.ts';
import { jumpTo } from './jump.ts';
import { calledOfAgent, forGuest, homes, pages, type Called, type SettingsHome, type SettingsPage } from './pages.tsx';
import { Leaf, Sought, TabOf } from './pieces.tsx';
import './settings.css';
import './desk/desk.css';
import '../layouts/settings.css';

const plain = (text: string) => text.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll('đ', 'd').replaceAll('Đ', 'D').toLowerCase();

interface Entry {
  id: string;
  /** Of one thing on a page, whose id is not that of a page. */
  href?: string;
  name: string;
  lead: ReactNode;
  end?: string;
  /** What it is about, for a thing found by that. */
  under?: string;
  /** The rows on the page that were looked for, by their words. */
  found?: string[];
  /** Its own name was looked for, and not only one of its rows: it leads to its top. */
  isNamed?: boolean;
  /** The open page is a tab of it. */
  isOpen?: boolean;
}
/** What stands on the page of every agent. shortcut: some of it is missing for some agents, such as credits, which only asking for each would tell; more when agents say so themselves. */
const ofAgent: WordKey[] = ['settings.credits.name', 'settings.habits.style', 'settings.habits.reserve', 'settings.habits.foldAt', 'settings.habits.sandbox', 'settings.habits.auto', 'settings.habits.excluded', 'settings.habits.summary', 'settings.habits.checkup', 'frame.as', 'settings.agent.start', 'settings.agent.rules', 'settings.agent.model', 'settings.agent.effort', 'settings.agent.permission', 'settings.agent.models.name', 'settings.agent.models.add', 'settings.versions.name', 'settings.env.name', 'settings.env.byKey', 'settings.env.args'];
/** Only where somebody is signed in, or may be. */
const ofAccount: WordKey[] = ['settings.agent.account', 'settings.limits.ask'];

const most = 5;
const foundIn = (holds: WordKey[], wanted: string, agent = '') => [...new Set(holds.map((key) => t(key, { agent })))].filter((text) => plain(text).includes(wanted)).slice(0, most);

const fits = (key: WordKey, wanted: string) => plain(t(key)).includes(wanted);
/** The one of these other names that was looked for. */
const nameIn = (names: WordKey, wanted: string) => t(names).split(/[,、]\s*/).find((name) => plain(name).includes(wanted));
/** Another name people have for a page, or for one of the groups. */
const alsoOf = (id: string, wanted: string) => nameIn(`settings.also.${id}` as WordKey, wanted);

/** The rows that were looked for, by their own words (`isByName`) or by another name people have for them (`other`). `agent`: the name of the one whose page it is. */
function rowsFor(holds: WordKey[], called: Called[] = [], wanted: string, agent?: string): { found: string[]; isByName: boolean; other: string | undefined } {
  const byName = foundIn(holds, wanted, agent);
  const others = called.filter(({ names }) => nameIn(names, wanted));
  const found = [...new Set([...byName, ...others.flatMap(({ rows }) => rows.map((key) => t(key)))])].slice(0, most);
  return { found, isByName: byName.length > 0, other: others[0] && nameIn(others[0].names, wanted) };
}

/** `isAll`: the group it is in was looked for. */
const entryOf = ({ id, name, tab, icon: Icon, holds, called, ofAll = [], ofProject = [] }: SettingsPage, wanted: string, isAll: boolean): Entry | null => {
  const entry = { id, name: t(name), lead: <Icon /> };
  if (!wanted) return entry;
  const isNamed = fits(name, wanted);
  const { found, isByName, other } = rowsFor([...holds, ...ofAll, ...ofProject], called, wanted);
  if (isByName || isNamed) return { ...entry, isNamed, found };
  const under = tab && fits(tab, wanted) ? t(tab) : other ?? alsoOf(id, wanted);
  return under || isAll ? { ...entry, found, ...(under && { under }) } : null;
};

const hitsIn = (list: HTMLElement) => [...list.querySelectorAll('a')];
/** Marks the hit that Enter opens, and tells the field, which keeps the focus. It stands behind all hits, also those that come late, so it looks anew with each of them. */
function MarkHit({ at, list, field }: { at: number; list: RefObject<HTMLElement | null>; field: RefObject<HTMLElement | null> }) {
  const id = useId();
  const marked = useRef<HTMLElement | null>(null);
  const mark = (hit: HTMLElement | null) => {
    // Told anew, it would also be read aloud anew.
    if (hit === marked.current) return;
    marked.current?.removeAttribute('id');
    delete marked.current?.dataset.marked;
    field.current?.removeAttribute('aria-activedescendant');
    marked.current = hit;
    if (!hit) return;
    hit.id = id;
    hit.dataset.marked = '';
    field.current?.setAttribute('aria-activedescendant', id);
  };
  useLayoutEffect(() => {
    const hits = hitsIn(list.current!);
    mark(hits[Math.min(at, hits.length - 1)] ?? null);
  });
  useLayoutEffect(() => () => mark(null), []);
  return null;
}

function Entries({ name, entries, current, onFound }: { name?: string; entries: (Entry | null)[]; current: string; onFound: (page: string, text: string) => void }) {
  const shown = entries.filter((entry) => entry !== null);
  if (shown.length === 0) return null;
  return (
    <section>
      {name && <h2>{name}</h2>}
      {shown.map(({ id, name: label, lead, end, under, found = [], isNamed, href: own, isOpen }) => {
        const open = (event: MouseEvent, text = isNamed ? undefined : found[0]) => {
          if (own || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          // From page to page is no step to go back by: back leads to where one came from.
          go({ view: 'settings', page: id }, { replace: true });
          if (text !== undefined) onFound(id, text);
        };
        const href = own ?? addressOf({ view: 'settings', page: id });
        return (
          <Fragment key={id}>
            <a href={href} aria-current={(isOpen ?? id === current) ? 'page' : undefined} onClick={(event) => open(event)}>
              {lead}
              <span>{label}</span>
              {end && <small>{end}</small>}
              {under && <small className="under">{under}</small>}
            </a>
            {found.map((text) => <a key={text} className="found" href={href} onClick={(event) => open(event, text)}><span>{text}</span></a>)}
          </Fragment>
        );
      })}
    </section>
  );
}

/** The settings: their pages on the left and one of them beside it; on a phone the list, or the page. */
export function Settings({ page }: { page?: string }) {
  const [typed, setTyped] = useState('');
  const [showsLess, setShowsLess] = useState(false);
  const { value } = useAgents();
  const wanted = plain(typed.trim());
  const { page: asked, thing } = settingsPage(page ?? 'work');
  const agents = value?.agents ?? [];
  const guest = useGuest();
  const isThumb = isUnderThumb();
  const mine = homes.flatMap((home) => home.pages.map((id) => pages.find((one) => one.id === id)!)).filter(({ isOwners, isOfKeys }) => !(guest && isOwners) && !(isThumb && isOfKeys)).map((one) => (guest ? forGuest(one) : one));
  const isAgent = asked === 'add-agent' || (asked.startsWith('agent-') && (!value || agents.some(({ id }) => asked === `agent-${id}`)));
  const isThere = isAgent || mine.some(({ id }) => id === asked);
  // An old address, or one of somebody with other pages: the first one, with a word.
  const current = isThere ? asked : mine[0]!.id;
  // To the chat one came from. A page opened by its address came from nowhere, and then it is the list.
  const leave = () => goBack({ view: 'list' });

  // Whoever looks for something gets the pages by their own names; the list as it stands shows what they are tabs of.
  const homesHere = homes.map((home) => ({ ...home, tabs: home.pages.flatMap((id) => mine.find((one) => one.id === id) ?? []) })).filter(({ tabs }) => tabs.length > 0);
  const home = homesHere.find(({ tabs }) => tabs.some(({ id }) => id === current));
  const ofHomes = (group: SettingsHome['group']): Entry[] => homesHere.filter((one) => one.group === group).map(({ name, icon: Icon, tabs }) => ({
    id: tabs[0]!.id, name: t(tabs.length > 1 && name ? name : tabs[0]!.name), lead: <Icon />, isOpen: tabs.some(({ id }) => id === current),
  }));
  const isHome = (page: string) => homesHere.some(({ name, tabs }) => name && fits(name, wanted) && tabs.some(({ id }) => id === page));
  const isGroup = (group: 'desk' | 'machine') => wanted !== '' && (fits(`settings.groups.${group}`, wanted) || alsoOf(group, wanted) !== undefined);
  const of = (group: SettingsPage['group']) => mine.filter((one) => one.group === group).map((one) => entryOf(one, wanted, (group !== 'app' && isGroup(group)) || isHome(one.id)));
  const here = agents.filter(({ installed, own }) => installed || own);
  // Those nobody can work with yet stand folded, unless there are no others; so do those of many that are not in use.
  const isLess = ({ signedIn }: (typeof here)[number]) => signedIn === false;
  const inUse = useInUse(here.every(isLess) ? here : here.filter((one) => !isLess(one)));
  const less = wanted ? [] : here.filter((one) => !inUse.includes(one)).toSorted((a, b) => Number(isLess(a)) - Number(isLess(b)));
  const isAgents = fits('settings.groups.agents', wanted) || alsoOf('agent', wanted) !== undefined;
  const entriesOf = (some: typeof here): (Entry | null)[] =>
    some.map(({ id, label, signedIn, models, start, hasRules, hasCloud }) => {
      // Only a model that can be fast has the switch for it.
      const isFast = models.some((model) => model.id === start.model && model.fast);
      const isOut = signedIn === false;
      const called = calledOfAgent.filter(({ rows }) => !isOut || !rows.some((key) => ofAccount.includes(key)));
      const holds: WordKey[] = [...ofAgent, ...(isOut ? [] : ofAccount), ...(isFast ? ['settings.agent.fast' as const] : []), ...(hasRules ? ['settings.ownRules.name' as const] : []), ...(hasCloud && !isOut ? ['settings.cloud.name' as const] : [])];
      const { found, isByName, other } = wanted ? rowsFor(holds, called, wanted, label) : { found: [] };
      const isNamed = plain(label).includes(wanted);
      return isNamed || isAgents || found.length > 0 ? { id: `agent-${id}`, name: label, lead: <Logo of={id} />, isNamed, found, ...(!isNamed && !isByName && other && { under: other }), ...(isOut && { end: t('settings.work.notSignedIn') }) } : null;
    });
  const ofAgents = entriesOf(here.filter((one) => !less.includes(one)));
  const foundInAdd = wanted ? foundIn(['settings.agent.own', 'settings.agent.found'], wanted) : [];
  const isAdd = fits('settings.agent.add', wanted);
  const add: (Entry | null)[] = [isAdd || foundInAdd.length > 0 ? { id: 'add-agent', name: t('settings.agent.add'), lead: <Plus />, isNamed: isAdd, found: foundInAdd } : null];
  const isNothing = [...of('app'), ...of('desk'), ...ofAgents, ...add, ...of('machine')].every((entry) => entry === null);
  const [target, setTarget] = useState<{ page: string; text: string } | null>(null);
  useEffect(() => {
    if (target?.page === current) return jumpTo(document.querySelector<HTMLElement>('.talk-body')!, target.text);
  }, [target, current]);
  const { projects } = useLists();
  const onFound = (page: string, text: string) => {
    const { ofAll = [], ofProject = [] } = pages.find(({ id }) => id === page) ?? {};
    const isIn = (keys: WordKey[]) => keys.some((key) => t(key) === text);
    // What stands only on the page of a project is shown on that of the first one.
    const thingOf = isIn(ofAll) ? 'all' : isIn(ofProject) && projects.find(({ missing }) => !missing)?.id;
    if (thingOf) go({ view: 'settings', page: `${page}:${thingOf}` }, { replace: true });
    setTarget({ page, text });
  };
  /** The marked hit, by its place in the list. */
  const [at, setAt] = useState(0);
  const [field, list, listId] = [useRef<HTMLInputElement>(null), useRef<HTMLDivElement>(null), useId()];
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const hits = wanted && !confirmsWord(event.nativeEvent) ? hitsIn(list.current!) : [];
    if (hits.length === 0 || (step === undefined && event.key !== 'Enter')) return;
    event.preventDefault();
    // The list may have become shorter since.
    const now = Math.min(at, hits.length - 1);
    if (step === undefined) return hits[now]!.click();
    const next = (now + step + hits.length) % hits.length;
    hits[next]!.scrollIntoView?.({ block: 'nearest' });
    setAt(next);
  };
  // Led there by an address or by "?" a page is shown, also where the list leaves it out as of no use.
  const tabOf = home && home.name && home.tabs.length > 1 ? {
    name: t(home.name),
    tabs: (
      <PageTabs
        name={t(home.name)} tabs={home.tabs.map(({ id, name, tab }) => ({ href: addressOf({ view: 'settings', page: id }), label: t(tab ?? name), isOpen: id === current }))}
        // As in the list: no step to go back by.
        onOpen={(href) => go({ view: 'settings', page: href.split('/').at(-1)! }, { replace: true })}
      />
    ),
  } : null;
  const { Page, hasTabs } = pages.find(({ id, isOwners }) => id === current && !(guest && isOwners)) ?? {};
  return (
    <>
      <Side name={t('settings.name')} head={<><BrandHome /><Button icon={ChevronLeft} hint={t('settings.back')} onPress={leave} /><h1>{t('settings.name')}</h1></>}>
        <input
          className="settings-find" type="search" ref={field} aria-label={t('settings.find')} aria-controls={listId} placeholder={t('settings.find')} value={typed} autoComplete="off" spellCheck={false} enterKeyHint="go"
          onChange={(event) => { setTyped(event.target.value); setAt(0); }} onKeyDown={onKeyDown}
        />
        <div className="settings-pages" ref={list} id={listId}>
          <Entries name={t('settings.groups.agents')} entries={ofAgents} current={current} onFound={onFound} />
          {less.length > 0 && (
            <Fold name={t('settings.agent.others', { count: less.length })} open={showsLess || less.some(({ id }) => `agent-${id}` === current)} onOpen={setShowsLess}>
              <Entries entries={entriesOf(less)} current={current} onFound={onFound} />
            </Fold>
          )}
          <Entries entries={add} current={current} onFound={onFound} />
          <Entries name={t('settings.groups.app')} entries={wanted ? of('app') : ofHomes('app')} current={current} onFound={onFound} />
          {wanted && <Entries name={t('settings.groups.desk')} entries={of('desk')} current={current} onFound={onFound} />}
          <Entries name={t('settings.groups.machine')} entries={wanted ? of('machine') : ofHomes('machine')} current={current} onFound={onFound} />
          {wanted && (
            <FoundThings wanted={wanted}>
              {(found) => (
                <>
                  <Entries name={t('settings.groups.files')} entries={found.map(({ key: id, ...one }) => ({ id, ...one }))} current={current} onFound={onFound} />
                  {isNothing && found.length === 0 && <p>{t('settings.nothingFound')}</p>}
                  <MarkHit at={at} list={list} field={field} />
                </>
              )}
            </FoundThings>
          )}
        </div>
      </Side>
      <Talk key={hasTabs ? current : (page ?? current)} head={<span className="settings-here">{t('settings.name')}</span>}>
        {!isThere && <div className="leaf leaf-lost"><Notice level="info">{t('settings.noPage')}</Notice></div>}
        <Sought value={target?.page === current ? target : null}>
          {current === 'add-agent' ? <AddAgent /> : Page ? <TabOf value={tabOf}><Page at={(isThere && thing) || undefined} /></TabOf> : <AgentPage id={current.slice('agent-'.length)} />}
        </Sought>
      </Talk>
    </>
  );
}
