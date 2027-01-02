import type { Agents } from '../../protocol/services.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { exchange } from '../changes/exchange.ts';
import type { View } from '../changes/more.tsx';
import { hasFeature } from '../frame/features.ts';
import { keep } from '../frame/kept.ts';
import { go, panelViews } from '../frame/place.ts';
import { isLoose } from '../live/loose.ts';
import type { MenuItem } from '../parts/menu.tsx';
import type { SettingsHere } from '../settings/ask.ts';
import { dresser } from '../settings/look.tsx';
import { calledOfAgent, forGuest, pages } from '../settings/pages.tsx';
import { guides } from '../settings/report-link.ts';
import { facts, t, withMore, type WordKey } from '../words/words.ts';
import type { Doing } from './finding.ts';

/** What ⌘K finds besides chats and what is said in them. It comes with the first letter somebody types: nothing of it stands there before. */
export interface Here {
  /** The one that is open, with all its menu offers. */
  chat: ChatLine | null;
  items: (MenuItem | 'line')[];
  agents: Agents['agents'];
  settings: SettingsHere;
  isGuest: boolean;
  isThumb: boolean;
}

/** Usual names for what is called otherwise here, by the words that stand on it. */
const others: Partial<Record<WordKey, WordKey>> = {
  'keys.does.stop': 'list.finder.also.stop', 'crew.stop': 'list.finder.also.stop', 'list.menu.archive': 'list.finder.also.archive', 'list.menu.sleep': 'list.finder.also.sleep', 'list.menu.branch': 'list.finder.also.branch',
  'afresh.menu': 'list.finder.also.fresh', 'box.fold': 'list.finder.also.fold', 'chat.takeOut.menu': 'list.finder.also.takeOut', 'crew.rename.menu': 'list.menu.rename',
};

/** The menus of the message box that stands on the page. */
const inBox = { model: 'settings.agent.model', effort: 'settings.agent.effort', permission: 'settings.agent.permission' } as const satisfies Record<string, WordKey>;
const buttonOf = (what: string) => document.querySelector<HTMLElement>(`.composer [data-what~="${what}"]`);

// shortcut: the pages themselves come along, 45 KB once; a list of their names in a file of its own would be lighter.
export function toFind({ chat, items, agents, settings, isGuest, isThumb }: Here): Doing[] {
  const names = new Map(Object.entries(others).map(([label, also]) => [t(label as WordKey), t(also)]));
  const ofChat = chat ? { of: chat.title } : {};
  const flat = (all: (MenuItem | 'line')[], of?: MenuItem): Doing[] => all.flatMap((item): Doing[] => {
    if (item === 'line') return [];
    if (item.items) return flat(item.items, item);
    const { label, onPress } = item;
    const also = names.get(of?.label ?? label);
    return onPress ? [{ name: of ? withMore(of.label, label) : label, ...ofChat, ...(also && { also }), to: () => void onPress() }] : [];
  });
  const values = settings.answer?.values;
  const inSettings = { of: t('settings.name') };
  const all: Doing[] = [
    ...(chat ? [
      { name: t('change.commit'), also: t('list.finder.also.commit'), ...ofChat, to: () => { keep(`changes commit ${chat.id}`, true); go({ view: 'changes', chatId: chat.id }); } },
      ...(isLoose(chat.projectId) ? [] : (['fetch', 'pull', 'push'] as const).map((what): Doing => ({ name: t(`change.${what}`), also: 'git', ...ofChat, to: () => void exchange(what, { projectId: chat.projectId, chatId: chat.id }) }))),
      ...(isLoose(chat.projectId) ? [] : ([...(hasFeature('by-turn') ? [['turns', 'byTurn.name']] as const : []), ['history', 'change.history'], ['branches', 'change.allBranches'], ['trees', 'change.trees'], ['pulls', 'pull.all']] as const).map(([is, name]): Doing => ({
        name: t(name), also: t('list.finder.also.changes'), ...ofChat, to: () => { keep(`changes view ${chat.id}`, { is } satisfies View); go({ view: 'changes', chatId: chat.id }); },
      }))),
      // The page of a subagent is of one of them, which has its line in the chat and in the list.
      ...panelViews.filter((view) => view !== 'agent').map((view): Doing => ({ name: t(`frame.${view}`), also: t(`list.finder.also.${view}`), ...ofChat, to: { view, chatId: chat.id } })),
      ...flat(items),
    ] : []),
    ...(Object.keys(inBox) as (keyof typeof inBox)[]).filter(buttonOf).map((what): Doing => ({ name: t(inBox[what]), also: t(`list.finder.also.${what}`), ...ofChat, to: () => buttonOf(what)?.click() })),
    ...(['night', 'day', 'computer'] as const).filter((look) => values && values.colours !== look).map((look): Doing => ({
      name: t(`settings.look.${look}`), of: t('settings.look.colours'), also: t(`list.finder.also.${look}`), to: () => void dresser(settings)({ colours: look }),
    })),
    ...pages.filter(({ isOwners, isOfKeys }) => !(isGuest && isOwners) && !(isThumb && isOfKeys)).map((page) => (isGuest ? forGuest(page) : page)).map(({ id, name, holds, called = [] }): Doing => ({
      name: t(name), ...inSettings, also: facts(t(`settings.also.${id}` as WordKey), ...[...called.map(({ names }) => names), ...holds].map((key) => t(key))), to: { view: 'settings', page: id },
    })),
    ...agents.filter(({ installed, own }) => installed || own).map(({ id, label }): Doing => ({ name: label, ...inSettings, also: facts(t('settings.also.agent'), ...calledOfAgent.map(({ names }) => t(names))), to: { view: 'settings', page: `agent-${id}` } })),
    { name: t('settings.agent.add'), ...inSettings, to: { view: 'settings', page: 'add-agent' } },
    { name: t('settings.server.guides'), also: t('settings.server.guidesAlso'), to: () => void window.open(guides, '_blank', 'noopener') },
    ...(isGuest ? [] : [{ name: t('settings.report.open'), ...inSettings, also: t('settings.report.also'), to: { view: 'settings', page: 'server:report' } }] satisfies Doing[]),
  ];
  // On a phone the menu of the chat has its panels too.
  const seen = new Set<string>();
  return all.filter(({ name, of }) => !seen.has(`${name} ${of}`) && seen.add(`${name} ${of}`));
}
