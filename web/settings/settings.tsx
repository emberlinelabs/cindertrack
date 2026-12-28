import { ChevronLeft, Plus } from 'lucide-react';
import { Fragment, useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { addressOf, go, goBack, settingsPage } from '../frame/place.ts';
import { isUnderThumb } from '../frame/width.ts';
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
import { homes, pages, type SettingsHome, type SettingsPage } from './pages.tsx';
import { Leaf, TabOf, useScope } from './pieces.tsx';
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
  /** The open page is a tab of it. */
  isOpen?: boolean;
}
/** What stands on the page of every agent. */
const ofAgent: WordKey[] = ['settings.habits.style', 'settings.habits.reserve', 'settings.habits.foldAt', 'settings.habits.sandbox', 'settings.habits.auto', 'settings.habits.excluded', 'settings.habits.summary', 'settings.habits.checkup', 'frame.as', 'settings.agent.start', 'settings.agent.rules', 'settings.agent.model', 'settings.agent.effort', 'settings.agent.permission', 'settings.agent.models.name', 'settings.agent.models.add', 'settings.limits.name', 'settings.limits.ask', 'settings.versions.name', 'settings.env.name', 'settings.env.byKey', 'settings.env.args'];

const foundIn = (holds: WordKey[], wanted: string) => [...new Set(holds.map((key) => t(key)))].filter((text) => plain(text).includes(wanted)).slice(0, 5);

const fits = (key: WordKey, wanted: string) => plain(t(key)).includes(wanted);
/** Another name people have for a page, or for one of the groups, that was looked for. */
const alsoOf = (id: string, wanted: string) => t(`settings.also.${id}` as WordKey).split(/[,、]\s*/).find((name) => plain(name).includes(wanted));

/** `isAll`: the group it is in was looked for. */
const entryOf = ({ id, name, tab, icon: Icon, holds, ofProject = [] }: SettingsPage, wanted: string, isAll: boolean): Entry | null => {
  const entry = { id, name: t(name), lead: <Icon /> };
  if (!wanted) return entry;
  const found = foundIn([...holds, ...ofProject], wanted);
  if (found.length > 0 || fits(name, wanted)) return { ...entry, found };
  const under = tab && fits(tab, wanted) ? t(tab) : alsoOf(id, wanted);
  return under || isAll ? { ...entry, ...(under && { under }) } : null;
};

function Entries({ name, entries, current, onFound }: { name?: string; entries: (Entry | null)[]; current: string; onFound: (page: string, text: string) => void }) {
  const shown = entries.filter((entry) => entry !== null);
  if (shown.length === 0) return null;
  return (
    <section>
      {name && <h2>{name}</h2>}
      {shown.map(({ id, name: label, lead, end, under, found = [], href: own, isOpen }) => {
        const open = (event: MouseEvent, text?: string) => {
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
  const mine = homes.flatMap((home) => home.pages.map((id) => pages.find((one) => one.id === id)!)).filter(({ isOwners, isOfKeys }) => !(guest && isOwners) && !(isThumb && isOfKeys));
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
  const foundOfAgent = wanted ? foundIn(ofAgent, wanted) : [];
  const isAgents = foundOfAgent.length > 0 || fits('settings.groups.agents', wanted) || alsoOf('agent', wanted) !== undefined;
  const entriesOf = (some: typeof here): (Entry | null)[] =>
    some.map(({ id, label, signedIn }) => (
      isAgents || plain(label).includes(wanted)
        ? { id: `agent-${id}`, name: label, lead: <Logo of={id} />, found: foundOfAgent, ...(signedIn === false && { end: t('settings.work.notSignedIn') }) }
        : null
    ));
  const ofAgents = entriesOf(here.filter((one) => !less.includes(one)));
  const add: (Entry | null)[] = [
    plain(t('settings.agent.add')).includes(wanted) ? { id: 'add-agent', name: t('settings.agent.add'), lead: <Plus /> } : null,
  ];
  const isNothing = [...of('app'), ...of('desk'), ...ofAgents, ...add, ...of('machine')].every((entry) => entry === null);
  const [target, setTarget] = useState<{ page: string; text: string } | null>(null);
  useEffect(() => {
    if (target?.page === current) return jumpTo(document.querySelector<HTMLElement>('.talk-body')!, target.text);
  }, [target, current]);
  const [scope] = useScope();
  const { projects } = useLists();
  const onFound = (page: string, text: string) => {
    const project = scope === null && pages.find(({ id }) => id === page)?.ofProject?.some((key) => t(key) === text) && projects.find(({ missing }) => !missing)?.id;
    if (project) go({ view: 'settings', page, project }, { replace: true });
    setTarget({ page, text });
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
        <input className="settings-find" type="search" aria-label={t('settings.find')} placeholder={t('settings.find')} value={typed} autoComplete="off" spellCheck={false} onChange={(event) => setTyped(event.target.value)} />
        <div className="settings-pages">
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
                </>
              )}
            </FoundThings>
          )}
        </div>
      </Side>
      <Talk key={hasTabs ? current : (page ?? current)} head={<span className="settings-here">{t('settings.name')}</span>}>
        {!isThere && <div className="leaf leaf-lost"><Notice level="info">{t('settings.noPage')}</Notice></div>}
        {current === 'add-agent' ? <AddAgent /> : Page ? <TabOf value={tabOf}><Page at={(isThere && thing) || undefined} /></TabOf> : <AgentPage id={current.slice('agent-'.length)} />}
      </Talk>
    </>
  );
}
