import { Check, History, Plus, Search } from 'lucide-react';
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { payerOf } from '../../protocol/accounts.ts';
import { stepsFor } from '../../protocol/efforts.ts';
import { agentsIn, PlanSchema, SettingsSchema, type Agent } from '../../protocol/services.ts';
import { addressOf, go } from '../frame/place.ts';
import { isUnderThumb } from '../frame/width.ts';
import { payerIn, plansIn } from '../list/plans.ts';
import { useAnswer } from '../live/answers.ts';
import { here } from '../live/here.ts';
import { wayBeside } from '../live/machines.ts';
import { Button } from '../parts/button.tsx';
import { Logo } from '../parts/logo.tsx';
import { Menu } from '../parts/menu.tsx';
import { Switch } from '../parts/switch.tsx';
import { facts, share, t } from '../words/words.ts';
import { glance, useMeters } from './asked.ts';
import { EffortSlider } from './effort-slider.tsx';
import { ForNew } from './for-new.tsx';
import type { ModelChoice } from './model-menu.tsx';
import { accountOf, accountsIn, accountWord, effortsOf, effortWord, isDear, isSame, modelOf, nameOf, partsOf, runsOf, saysOf, stopsOf, type Chosen, type Model } from './models.ts';
import { OutputStyle } from './output-style.tsx';
import { KeepPreset, wishOf } from './presets.tsx';

interface Row {
  value: Chosen;
  /** Of a preset with several agents: all of them, marked by one press. */
  all?: Chosen[];
  name: string;
  /** Beside the name: its version, who serves it, its effort. */
  more?: string | undefined;
  /** What its maker says of it. */
  note?: string | undefined;
  isOn: boolean;
  isDear?: boolean;
  /** Whose it is, where several agents stand under each other. */
  hasLogo?: boolean;
  /** What it names is not there any more: a press leads to where it is mended. */
  isGone?: boolean;
  /** Why it cannot be pressed now, in the place of `more`. */
  off?: string | undefined;
  /** Finds it too, though it does not stand in its line. */
  also?: string;
}
interface Group { id: string; head?: ReactNode; aside?: ReactNode; rows: Row[]; /** In place of rows, such as that this agent is not signed in. */ empty?: string }

const most = { lately: 3, compared: 6 };
const plain = (text: string) => text.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll(/đ/gi, 'd').toLowerCase();
const bare = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');
const isReady = ({ installed, signedIn, barred }: Agent) => installed && signedIn !== false && !barred;
const idOf = ({ adapter, model }: Chosen) => `${adapter} ${model}`;
/** The page beside those of the agents. */
const latelyPage = 'lately';

function WeekUsed({ agent, beside }: { agent: Agent; beside: string }): ReactNode {
  const week = useMeters(agent.id, beside).find(({ span, only }) => span === 'week' && only === null);
  return week && <span className="fact">{t('box.weekUsed', { share: share(week.share) })}</span>;
}

/** With which of several accounts the chat works. One that has begun keeps its own (no `onChange`). */
function OfAccount({ agent, options, beside, onChange }: { agent: Agent; options: ModelChoice['options']; beside: string; onChange?: ((account: string) => unknown) | undefined }): ReactNode {
  const now = accountOf(agent, options)!;
  const plans = plansIn(useAnswer(PlanSchema, wayBeside(beside, '/api/plan')).value);
  if (!onChange) return <span className="fact"><bdi>{accountWord(now)}</bdi></span>;
  const factOf = (id: string) => {
    const used = plans.find((one) => payerIn(one) === payerOf(agent.id, id))?.meters.filter(({ span }) => span === 'week').map((meter) => meter.share) ?? [];
    return used.length > 0 ? t('box.weekUsed', { share: share(Math.max(...used)) }) : undefined;
  };
  return (
    <Menu
      button={<Button kind="bare" opens label={accountWord(now)} hint={t('settings.agent.account')} />}
      items={accountsIn(agent).map((one) => ({ label: accountWord(one), fact: factOf(one.id), on: one.id === now.id, off: one.signedIn === false && t('box.notSignedIn'), onPress: () => onChange(one.id) }))}
    />
  );
}

/** The last models that chats ran with, each with its effort and when, but for the one that is chosen. */
export function lately(agents: Agent[], now: Chosen | null): { agent: Agent; model: Model; effort: string | null; at: number }[] {
  const found = new Map<string, { agent: Agent; model: Model; effort: string | null; at: number }>();
  const chats = here().store.lists().chats.filter(({ options }) => options.model !== null).sort((a, b) => b.changedAt - a.changedAt);
  for (const { adapter, options: { model: id, effort }, changedAt: at } of chats) {
    const agent = agents.find((one) => one.id === adapter);
    const model = modelOf(agent, id);
    const key = `${adapter} ${id}`;
    if (agent && model && isReady(agent) && !found.has(key) && !(now && isSame({ adapter, model: id }, now))) found.set(key, { agent, model, effort: effort !== null && model.efforts.includes(effort) ? effort : null, at });
    if (found.size === most.lately) break;
  }
  return [...found.values()];
}

const vertical: Record<string, (at: number, count: number) => number> = { ArrowDown: (at, count) => (at + 1) % count, ArrowUp: (at, count) => (at - 1 + count) % count, Home: () => 0, End: (_, count) => count - 1 };

/** The agents on the side, their models beside them, and under both how much the chosen one thinks. */
export function ModelSheet({ agents, presets = [], agent, options, unchosen, isKept = false, beside, hasGoal = false, isNew = false, inBox = false, several, foot, onPick, onChange, onClose }: ModelChoice & { onClose(): void }): ReactNode {
  const id = useId();
  const model = modelOf(agent, options.model);
  const now: Chosen = { adapter: agent?.id ?? '', model: options.model };
  const marked = several?.marked ?? null;
  const isLone = !marked || marked.length < 2;
  const offered = agents.filter((one) => (one.installed && one.isMet !== false) || one.id === agent?.id);
  const mayGoOn = (one: Agent) => !isKept || one.id === agent?.id;
  const [page, setPage] = useState(agent?.id ?? latelyPage);
  const [wanted, setWanted] = useState('');
  const words = plain(wanted).split(/\s+/).filter(Boolean);
  // What is chosen here must not make the lines jump while one looks at them.
  const [recent] = useState(() => lately(offered.filter(mayGoOn), now));
  const [isChanged, setChanged] = useState(false);
  const opened = useEffectEvent(() => glance(beside));
  useEffect(() => opened(), []);
  const field = useRef<HTMLInputElement>(null);
  // What it lies in has given the focus already, unless this came only now.
  useEffect(() => { if (!isUnderThumb() || field.current!.closest('[data-by="by-key"]')) field.current!.focus(); }, []);

  const list = useRef<HTMLDivElement>(null);
  /** Its line gets the focus as soon as it is drawn. */
  const next = useRef<string | null>(null);
  useLayoutEffect(() => {
    const row = list.current!.querySelector<HTMLElement>('[aria-checked="true"]') ?? list.current!.querySelector<HTMLElement>('[role^=menuitem]');
    // The list alone rolls, never what is around it.
    list.current!.scrollTop = !words.length && row ? row.offsetTop - (list.current!.clientHeight - row.offsetHeight) / 2 : 0;
    if (next.current) list.current!.querySelector<HTMLElement>(`[data-is="${CSS.escape(next.current)}"]`)?.focus();
    next.current = null;
  }, [page, words.length === 0]);

  const rowOf = (one: Agent, its: Model): Row => {
    const [name, version] = partsOf(one, its);
    const isTwin = one.models.some((other) => other !== its && nameOf(other) === nameOf(its) && other.maker === its.maker);
    return {
      value: { adapter: one.id, model: its.id }, name, isOn: isSame(now, { adapter: one.id, model: its.id }), isDear: isDear(one, its), note: its.note === its.maker ? undefined : its.note, also: [one.label, its.maker, its.note, its.id].join(' '),
      // The heading with the maker is soon out of sight in a long list. Where nothing but the note tells two apart, it is seen.
      more: facts(version, its.maker, isTwin && its.note !== its.maker && its.note) || (bare(its.id) === bare(name) ? '' : its.id),
    };
  };
  function groupsOf(one: Agent): Group[] {
    const top = { id: one.id, head: one.label, aside: inBox && one.id === agent?.id && accountOf(one, options) ? <OfAccount agent={one} options={options} beside={beside} onChange={isNew ? (account) => change({ account }) : undefined} /> : <WeekUsed agent={one} beside={beside} /> };
    if (!mayGoOn(one)) return [{ ...top, rows: [], empty: t('box.otherAgents') }];
    if (!isReady(one)) return [{ ...top, rows: [], empty: one.barred ? t('hands.agent', { agent: one.label }) : t(one.installed ? 'box.notSignedIn' : 'box.notHere') }];
    const standard = one.models.find(({ isStandard }) => isStandard);
    const own: Row = { value: { adapter: one.id, model: null }, name: t('box.ownModel'), more: standard && facts(nameOf(standard), standard.maker), isOn: isSame(now, { adapter: one.id, model: null }), also: one.label };
    const shown = one.models.filter((its) => !its.hidden || isSame(now, { adapter: one.id, model: its.id }));
    const byMaker = Map.groupBy(shown.filter(({ first }) => !first), ({ maker }) => maker);
    const without = byMaker.get(undefined) ?? [];
    byMaker.delete(undefined);
    return [
      { ...top, rows: [...(unchosen === undefined ? [own] : []), ...shown.filter(({ first }) => first).map((its) => rowOf(one, its)), ...without.map((its) => rowOf(one, its))] },
      ...[...byMaker].map(([maker, some]) => ({ id: `${one.id} ${maker}`, head: <bdi>{maker}</bdi>, rows: some.map((its) => rowOf(one, its)) })),
    ];
  }
  // One with several agents is only for what can be asked of several.
  const mine: Row[] = presets.filter(({ adapter, others, gone }) => gone || (others?.length ? several : agents.some((one) => one.id === adapter && mayGoOn(one)))).map((one) => {
    const { name, note, adapter, model: its, effort, permission, others, gone } = one;
    if (others?.length && !gone) {
      const all = agentsIn(one).map(({ adapter: whose, model: which, ...rest }): Chosen => ({ adapter: whose, model: which, options: { ...rest, fast: false } }));
      return { value: all[0]!, all, name, more: saysOf(one, agents), note, isOn: false, hasLogo: true, off: several?.cannot ?? undefined, also: note };
    }
    const isOn = isSame(now, { adapter, model: its }) && effort === options.effort && permission === options.permission;
    return { value: { adapter, model: its, options: { effort, permission, fast: false } }, name, more: gone ? t(`box.presets.gone.${gone}`) : saysOf(one, agents, true), note, isOn: isOn && !gone, isGone: gone !== undefined, hasLogo: true, also: `${saysOf(one, agents)} ${note}` };
  });
  const recentRows = (): Row[] => recent.map(({ agent: one, model: its, effort }) => {
    const can = one.abilities.permissions;
    const permission = ([options.permission, 'ask', one.start.permission] as const).find((mode) => can.includes(mode)) ?? one.start.permission;
    const value: Chosen = { adapter: one.id, model: its.id, options: { effort, permission, fast: false } };
    return { value, name: nameOf(its), more: facts(effort !== null && effortWord(effort), its.maker), note: its.note, isOn: isSame(now, value) && effort === options.effort, hasLogo: true };
  });
  /** Every word has to be there, in any order. */
  function found(): Group[] {
    const fits = ({ name, more, also }: Row) => words.every((word) => plain([name, more, also].join(' ')).includes(word));
    return [
      { id: 'presets', head: t('box.presets.name'), rows: marked ? [] : mine.filter(fits) },
      ...offered.filter(isReady).map((one): Group => {
        const rows = one.models.filter(({ hidden }) => !hidden).map((its) => rowOf(one, its)).filter(fits);
        return { id: one.id, head: <><Logo of={one.id} /> {one.label}</>, rows: mayGoOn(one) ? rows : [], ...(!mayGoOn(one) && rows.length > 0 && { empty: t('box.otherAgents') }) };
      }),
    ].filter(({ rows, empty }: Group) => rows.length > 0 || empty);
  }
  const atPage = offered.find((one) => one.id === page);
  const groups: Group[] = words.length > 0 ? found() : atPage ? groupsOf(atPage) : [
    ...(recent.length > 0 ? [{ id: latelyPage, head: t('box.lately'), rows: recentRows() }] : []),
    ...(marked ? [] : [{ id: 'presets', head: t('box.presets.name'), aside: inBox && beside !== '' && agent && <KeepPreset wish={wishOf(agent, options)} beside={beside} />, rows: mine, ...(mine.length === 0 && { empty: t('box.presets.none') }) }]),
  ];

  function press({ value, all, isGone, off }: Row): void {
    if (off) return;
    if (isGone) {
      onClose();
      return go({ view: 'settings', page: 'presets' });
    }
    if (all) {
      several!.onMark(all);
      return onClose();
    }
    if (marked) {
      const others = marked.filter((one) => !isSame(one, value));
      if (others.length < marked.length || others.length < most.compared) several!.onMark(others.length < marked.length ? others : [...others, { adapter: value.adapter, model: value.model }]);
      return;
    }
    if (onPick(value)) return onClose();
    setChanged(true);
    if (words.length === 0) return;
    // What was found is chosen: it stands among its own again.
    next.current = list.current!.contains(document.activeElement) ? idOf(value) : null;
    setWanted('');
    setPage(value.adapter);
  }
  const change: typeof onChange = (part) => {
    setChanged(true);
    return onChange(part);
  };

  const pages = [latelyPage, ...offered.map((one) => one.id)];
  function turn(to: string): void {
    setWanted('');
    setPage(to);
  }
  function onColumnKey(event: KeyboardEvent<HTMLElement>): void {
    const to = vertical[event.key]?.(pages.indexOf(page), pages.length);
    if (to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    turn(pages[to]!);
    event.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')[to]!.focus();
  }
  /** Arrows go through the field and the lines under it; a letter goes on into the field. */
  function onListKey(event: KeyboardEvent<HTMLElement>): void {
    const target = event.target as HTMLElement;
    // The menu of the accounts goes by its own keys.
    if (!target.matches('input[type=search], [role^=menuitem]') || !event.currentTarget.isSameNode(target.closest('[role=tabpanel], [popover]'))) return;
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>('input[type=search], [role^=menuitem]')];
    const at = all.indexOf(target);
    if (at > 0 && event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey) return all[0]!.focus();
    if (at === 0 && (event.key === 'Home' || event.key === 'End')) return;
    // From the field first to the one that is chosen.
    const chosen = at === 0 && event.key === 'ArrowDown' ? all.findIndex((one) => one.getAttribute('aria-checked') === 'true') : -1;
    const to = chosen > 0 ? chosen : vertical[event.key]?.(at, all.length);
    if (to === undefined) return;
    event.preventDefault();
    all[to]!.focus();
  }

  const { value: settings } = useAnswer(SettingsSchema, `/api/settings?${new URLSearchParams(beside ? { project: beside } : {})}`);
  const [climbed] = useState(options.climbs);
  // Offered where it does something and the person allows it; one that climbs already can always be told not to, and here to go on.
  const mayClimb = climbed !== undefined || (hasGoal && settings?.values.climbs);
  const runs = runsOf(agent, options.model);
  const climbs = options.climbs ?? (runs && mayClimb ? stepsFor(runs, climbed?.at(-1) ?? agent?.chosen.project?.effort ?? agent?.chosen.all.effort ?? null) : []);
  function climb(on: boolean): unknown {
    const isOn = options.effort ?? runs?.defaultEffort ?? null;
    if (!on) return change({ effort: options.effort, climbs: undefined });
    const steps = effortsOf(agent, options.model);
    // It goes on from where it stands, or from the last step it may take; what has not begun begins at the bottom.
    const at = isNew || isOn === null ? 0 : steps.indexOf(isOn) > steps.indexOf(climbs.at(-1)!) ? climbs.length - 1 : Math.max(0, climbs.indexOf(isOn));
    return change({ effort: climbs[at]!, climbs });
  }

  return (
    <div
      className="model-sheet"
      // It lies within the form of the message, which Enter in any field would send.
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.nativeEvent.isComposing) return;
        if (event.target.type === 'text') return;
        event.preventDefault();
        if (event.target.type === 'range' || (event.target.type === 'search' && words.length === 0)) return onClose();
        if (event.target.type !== 'search') return;
        const first = groups.flatMap(({ rows }) => rows)[0];
        if (first) press(first);
      }}
    >
      <div className="two">
        <div className="column">
          <div role="tablist" aria-orientation="vertical" aria-label={t('schedule.agent')} onKeyDown={onColumnKey}>
            {pages.map((its) => {
              const one = offered.find((other) => other.id === its);
              const isOn = its === page && words.length === 0;
              const isMarked = marked?.some(({ adapter }) => adapter === its);
              const label = one?.label ?? t('box.latelyAndPresets');
              return (
                <button key={its} type="button" role="tab" id={`${id}-${its}`} aria-selected={isOn} aria-controls={`${id}-page`} tabIndex={its === page ? 0 : -1} aria-label={label} title={one && !mayGoOn(one) ? `${label}. ${t('box.otherAgents')}` : label} data-off={(one && !mayGoOn(one)) || undefined} data-marked={isMarked || undefined} onClick={() => turn(its)}>
                  {one ? <Logo of={one.id} /> : <History />}
                </button>
              );
            })}
          </div>
          <a href={addressOf({ view: 'settings', page: 'add-agent' })} aria-label={t('settings.agent.add')} title={t('settings.agent.add')} onClick={onClose}><Plus /></a>
        </div>
        <div className="page" id={`${id}-page`} role="tabpanel" aria-label={atPage?.label ?? t('box.latelyAndPresets')} onKeyDown={onListKey}>
          <label className="find"><Search /><input ref={field} type="search" autoComplete="off" spellCheck={false} aria-label={t('box.findModel')} placeholder={t('box.findModel')} value={wanted} data-first="" onChange={(event) => setWanted(event.target.value)} /></label>
          <div className="rows" ref={list}>
            {groups.map((group, place) => (
              <section key={group.id}>
                <div className="head"><h4 id={`${id}-head-${place}`}>{group.head}</h4>{group.aside}</div>
                {group.empty && <p>{group.empty}</p>}
                {group.rows.length > 0 && <div role="menu" aria-labelledby={`${id}-head-${place}`}>
                  {group.rows.map((row) => <Line key={`${idOf(row.value)} ${row.name}`} row={row} isOn={marked ? marked.some((one) => isSame(one, row.value)) : row.isOn} isMany={marked !== null} onPress={() => press(row)} />)}
                </div>}
              </section>
            ))}
            {groups.length === 0 && <p role="status">{t('box.noModel')}</p>}
          </div>
        </div>
      </div>
      <div className="foot">
        {isLone && <>
          {stopsOf(agent, options.model).length > 0 && <EffortSlider agent={agent} options={options} beside={beside} onChange={change} />}
          {climbs.length > 0 && <Switch label={t('box.asMuch')} hint={hasGoal || isNew ? t('box.climbsTo', { effort: effortWord(climbs.at(-1)!) }) : t('box.climbsNot')} on={options.climbs !== undefined} onChange={climb} />}
          {model?.fast && <Switch label={t('box.fast')} hint={t('box.fastHint')} on={options.fast} onChange={(fast) => change({ fast })} />}
          {inBox && agent && <OutputStyle key={agent.id} agent={agent} beside={beside} />}
          {foot}
        </>}
        {several && <Switch label={t('compare.several')} hint={t('compare.severalNote')} on={marked !== null} {...(several.cannot && { off: several.cannot })} onChange={(on) => several.onMark(on ? (agent ? [now] : []) : null)} />}
      </div>
      {inBox && isChanged && isLone && <ForNew agent={agent} options={options} parts={isNew ? ['model', 'effort', 'fast', 'account'] : ['model', 'effort', 'fast']} beside={beside} />}
    </div>
  );
}

function Line({ row: { value, all = [value], name, more, note, isDear, hasLogo, isGone, off }, isOn, isMany, onPress }: { row: Row; isOn: boolean; /** More than one may be marked. */ isMany: boolean; onPress(): void }): ReactNode {
  return (
    <button type="button" role={isMany ? 'menuitemcheckbox' : 'menuitemradio'} aria-checked={isOn} tabIndex={-1} title={note || undefined} data-is={idOf(value)} data-gone={isGone || undefined} data-several={all.length > 1 || undefined} aria-disabled={off ? true : undefined} onClick={onPress}>
      {hasLogo && [...new Set(all.map(({ adapter }) => adapter))].map((one) => <Logo key={one} of={one} />)}
      <bdi>{name}</bdi>{' '}
      {(off ?? more) && <small>{off ?? more}</small>}
      {isDear && <small className="dear">{t('box.dear')}</small>}
      {isOn && <Check />}
    </button>
  );
}
