import { Anchor, Bell, Bookmark, ChartNoAxesColumn, Contrast, Files, FileText, FlaskConical, FolderGit2, HardDrive, History, Info, Keyboard, KeyRound, MessageSquare, MessageSquareDashed, Monitor, Puzzle, ShieldCheck, Smartphone, Sparkles, SquareTerminal, Unplug, UserRound, Users, Webhook, Wrench, type LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import { Stats } from '../stats/stats.tsx';
import type { WordKey } from '../words/words.ts';
import { AgentTools } from './agent-tools.tsx';
import { ChatSettings } from './chat.tsx';
import { Copies } from './desk/copies.tsx';
import { Helpers } from './desk/helpers.tsx';
import { Hooks } from './desk/hooks.tsx';
import { Instructions } from './desk/instructions.tsx';
import { Plugins } from './desk/plugins.tsx';
import { QuickCommands } from './desk/quick-commands.tsx';
import { Servers } from './desk/servers.tsx';
import { Skills } from './desk/skills.tsx';
import { Devices } from './devices.tsx';
import { HowItWorks } from './how-it-works.tsx';
import { Keys } from './keys.tsx';
import { Look } from './look.tsx';
import { Machines } from './machines.tsx';
import { OutsideChats } from './outside.tsx';
import { PeoplePage } from './people.tsx';
import { Presets } from './presets.tsx';
import { Notifications } from './rings-here.tsx';
import { RulesPage } from './rules.tsx';
import { Projects } from './projects.tsx';
import { Server } from './server.tsx';
import { KeysPage } from './shortcuts.tsx';
import { Webhooks } from './webhooks.tsx';
import { SpacePage } from './space.tsx';

export interface Called { names: WordKey; rows: WordKey[] }

export interface SettingsPage {
  /** Its place in the address: `/settings/<id>`; `/settings/<id>:<thing>` is about one thing of its list, which the page gets as `at`. */
  id: string;
  group: 'app' | 'desk' | 'machine';
  name: WordKey;
  icon: LucideIcon;
  Page: ComponentType<{ at?: string }>;
  /** Of the computer, and so its owner's alone. */
  isOwners?: true;
  /** Of no use without a keyboard. */
  isOfKeys?: true;
  /** Its things are tabs: from one to another it stays the same page, and what has the focus keeps it. */
  hasTabs?: true;
  /** What its tab says where the name is that of the whole page, or longer than a tab needs. */
  tab?: WordKey;
  /** What stands on it, for whoever looks for a setting and does not know the page. Other names people have for it are the words `settings.also.<id>`. */
  holds: WordKey[];
  /** Rows of it that people call otherwise: by one of these `names` one is led to its `rows`, and not only to the page. */
  called?: Called[];
  /** What stands on the page of one project. */
  ofProject?: WordKey[];
  /** What stands on the page for all of them. */
  ofAll?: WordKey[];
  /** Those of its rows that a guest does not get to see. */
  ofOwner?: WordKey[];
}

/**
 * Every page of the settings, each with an address of its own. Another one is one more entry here and one more tab in `homes`; what it needs (a head,
 * parts, lines) is in `pieces.tsx`, and reading and changing a setting is `useSettings`. The pages of the agents make themselves out of the agents there are.
 */
export const pages: SettingsPage[] = [
  {
    id: 'work', group: 'app', name: 'settings.work.name', icon: FlaskConical, Page: HowItWorks,
    holds: [
      'settings.work.level', 'settings.flow.new', 'settings.levels.plain', 'settings.levels.saver', 'settings.levels.balanced', 'settings.levels.thorough', 'settings.flow.planned', 'settings.work.skills', 'settings.work.skill.lean.name', 'settings.work.skill.land.name',
      'settings.work.skill.read-again.name', 'settings.work.skill.try-it.name', 'settings.work.skill.explain.name', 'settings.work.tools', 'settings.work.goals', 'settings.work.surfaces', 'settings.work.holds', 'settings.work.delegation', 'settings.work.atOnce', 'settings.work.layers', 'settings.work.parentAllows', 'settings.chat.helpers', 'settings.work.effort', 'box.asMuch', 'settings.work.stop', 'settings.work.goOn',
    ],
  },
  {
    id: 'look', group: 'app', name: 'settings.look.name', icon: Contrast, Page: Look,
    called: [{ names: 'settings.also.colours', rows: ['settings.look.colours'] }],
    holds: ['settings.look.layout', 'settings.look.inline', 'settings.look.beside', 'settings.look.track', 'settings.look.shape', 'settings.look.colours', 'settings.look.night', 'settings.look.day', 'settings.look.size', 'settings.look.talkSize', 'settings.look.talkSpace', 'settings.look.talkWidth', 'settings.code.size', 'settings.code.lines', 'settings.code.wrap', 'settings.look.font.app', 'settings.look.font.talk', 'settings.look.font.code', 'settings.look.language', 'settings.look.palette', 'settings.look.startScene', 'settings.agentsDrawn.name', 'settings.usageAtFoot.name', 'settings.look.text', 'settings.look.fonts', 'settings.code.name'],
  },
  {
    id: 'notifications', group: 'app', name: 'settings.rings.name', icon: Bell, Page: Notifications,
    called: [{ names: 'settings.also.notifications', rows: ['settings.rings.here'] }, { names: 'settings.also.sound', rows: ['settings.rings.sound'] }],
    holds: ['settings.rings.here', 'settings.rings.on', 'settings.rings.test', 'settings.rings.when', 'settings.rings.for.asks', 'settings.rings.for.ready', 'settings.rings.for.failed', 'settings.rings.for.done', 'settings.rings.hidden', 'settings.rings.open', 'settings.rings.sound', 'settings.rings.voice'],
  },
  {
    id: 'chat', group: 'app', name: 'settings.chat.name', tab: 'settings.homes.general', icon: MessageSquare, Page: ChatSettings,
    called: [{ names: 'settings.also.archive', rows: ['tidy.after', 'tidy.landed'] }],
    holds: ['settings.chat.box', 'settings.chat.sendWith', 'settings.chat.suggest', 'settings.chat.vim', 'settings.chat.working', 'settings.chat.thoughts', 'settings.chat.goOn', 'early.setting', 'early.from', 'early.ahead', 'settings.chat.names.name', 'settings.chat.names.on', 'settings.chat.names.by', 'tidy.name', 'tidy.after', 'tidy.landed', 'settings.chat.files', 'settings.chat.openIn', 'settings.chat.htmlIn'],
  },
  {
    id: 'presets', group: 'app', name: 'box.presets.name', icon: Bookmark, Page: Presets,
    called: [{ names: 'settings.agent.model', rows: ['box.presets.name'] }, { names: 'settings.agent.effort', rows: ['box.presets.name'] }, { names: 'settings.agent.permission', rows: ['box.presets.name'] }],
    holds: [],
  },
  {
    id: 'rules', group: 'app', name: 'settings.rules.name', icon: ShieldCheck, Page: RulesPage,
    called: [{ names: 'settings.rules.how.allow', rows: ['settings.rules.yours'] }, { names: 'settings.rules.how.ask', rows: ['settings.rules.yours'] }, { names: 'settings.rules.how.refuse', rows: ['settings.rules.yours'] }],
    holds: ['settings.rules.yours', 'settings.agent.rules', 'stats.asked.name'],
  },
  {
    id: 'projects', group: 'app', name: 'settings.projects.name', icon: FolderGit2, Page: Projects,
    holds: ['settings.projects.list', 'settings.projects.forAll', 'settings.projects.goneOnes'],
    ofProject: [
      'settings.projects.label', 'settings.projects.folder', 'settings.projects.may', 'settings.projects.alone.name', 'settings.projects.alone.on', 'settings.projects.alone.read', 'settings.projects.alone.lines', 'settings.projects.alone.files', 'settings.projects.alone.never', 'settings.servers.name',
      'settings.projects.setup', 'settings.projects.cleanup', 'settings.git.name', 'settings.git.author', 'settings.git.email', 'settings.git.account', 'frame.browser', 'browser.keepsCookies', 'settings.env.name', 'settings.projects.archive',
    ],
    ofAll: ['settings.projects.landing', 'settings.projects.ready', 'settings.projects.into', 'settings.projects.after', 'goal.committer', 'settings.projects.credits', 'settings.projects.commands', 'settings.projects.tests', 'settings.projects.minutes', 'settings.projects.trees', 'settings.projects.treesIn', 'settings.projects.branchNames'],
  },
  { id: 'tools', group: 'app', name: 'settings.tools.name', icon: Wrench, Page: AgentTools, holds: ['settings.tools.here', 'settings.tools.chats', 'settings.tools.wide', 'settings.tools.shells', 'settings.tools.run', 'settings.tools.readShells', 'settings.tools.screen', 'browser.inSettings', 'browser.forAgents', 'browser.looks', 'simulator.forAgents'] },
  { id: 'keys', group: 'app', name: 'keys.name', icon: Keyboard, Page: KeysPage, isOfKeys: true, holds: [] },
  {
    id: 'skills', group: 'desk', name: 'desk.skills.name', icon: Sparkles, Page: Skills,
    holds: ['desk.gets', 'desk.skills.ours'],
  },
  {
    id: 'servers', group: 'desk', name: 'desk.servers.name', icon: Unplug, Page: Servers,
    holds: ['desk.gets'],
  },
  {
    id: 'instructions', group: 'desk', name: 'desk.instructions.name', tab: 'settings.homes.instructions', icon: FileText, Page: Instructions,
    holds: ['desk.instructions.ofPerson'],
  },
  {
    id: 'helpers', group: 'desk', name: 'desk.helpers.name', tab: 'settings.homes.subagents', icon: Users, Page: Helpers,
    holds: [],
  },
  {
    id: 'hooks', group: 'desk', name: 'desk.hooks.name', icon: Anchor, Page: Hooks,
    holds: [],
  },
  {
    id: 'plugins', group: 'desk', name: 'desk.plugins.name', icon: Puzzle, Page: Plugins,
    holds: [],
  },
  {
    id: 'commands', group: 'app', name: 'desk.commands.name', icon: SquareTerminal, Page: QuickCommands,
    holds: [],
  },
  {
    id: 'copies', group: 'desk', name: 'desk.copies.name', icon: History, Page: Copies,
    holds: [],
  },
  {
    id: 'machines', group: 'machine', name: 'settings.machines.name', icon: Monitor, Page: Machines,
    holds: ['settings.machines.list'],
  },
  {
    id: 'stats', group: 'app', name: 'stats.name', icon: ChartNoAxesColumn, Page: Stats,
    hasTabs: true,
    called: (['stats.projects', 'stats.chats', 'stats.goals', 'stats.models', 'stats.efforts'] as const).map((names) => ({ names, rows: ['stats.byWhat'] })),
    holds: ['stats.byWhat', 'stats.activity.name'],
  },
  {
    id: 'devices', group: 'machine', name: 'settings.devices.name', icon: Smartphone, Page: Devices,
    holds: ['settings.devices.phone', 'settings.devices.showCode', 'settings.devices.net.name', 'settings.devices.anywhere.name', 'settings.devices.wifi.name', 'settings.devices.list'],
  },
  {
    id: 'people', group: 'machine', name: 'settings.people.title', icon: UserRound, Page: PeoplePage, isOwners: true,
    holds: ['settings.people.list'],
  },
  { id: 'outside', group: 'app', name: 'settings.outside.name', icon: MessageSquareDashed, Page: OutsideChats, holds: ['settings.outside.folders'] },
  {
    id: 'space', group: 'machine', name: 'settings.space.name', icon: HardDrive, Page: SpacePage,
    called: [{ names: 'settings.also.backup', rows: ['settings.space.folder'] }],
    ofOwner: ['settings.space.folder'],
    holds: ['settings.space.folder', 'settings.space.takes', 'settings.space.kind.chats', 'settings.space.kind.files', 'settings.space.kind.logs', 'settings.space.kind.worktrees', 'settings.space.kind.steps', 'settings.space.kind.browser', 'settings.space.kind.agents'],
  },
  {
    id: 'api', group: 'machine', name: 'settings.api.name', icon: KeyRound, Page: Keys,
    holds: ['settings.api.list', 'settings.api.example'],
  },
  { id: 'webhooks', group: 'machine', name: 'settings.webhooks.name', icon: Webhook, Page: Webhooks, holds: ['settings.webhooks.list', 'settings.webhooks.last'] },
  { id: 'server', isOwners: true, group: 'machine', name: 'settings.server.name', icon: Info, Page: Server, holds: ['settings.running.name', 'settings.newer.name', 'settings.newer.check', 'settings.newer.checkNow', 'settings.newer.update', 'settings.versions.agents', 'settings.versions.updateAll', 'settings.newer.goBack', 'settings.newer.tell', 'settings.server.start', 'settings.server.atLogin', 'settings.awake.name', 'settings.server.power', 'settings.restart.name', 'settings.server.stop', 'settings.report.name', 'settings.report.note', 'settings.server.log', 'settings.server.licence'] },
];

export interface SettingsHome {
  group: 'app' | 'machine';
  /** Of several pages, which are its tabs. One page alone has its own. */
  name?: WordKey;
  icon: LucideIcon;
  /** The ids of its pages, the most used one first. */
  pages: string[];
}

/** What the list shows, in its order: eleven lines and no more (DESIGN.md), so a new page becomes a tab of the one it is nearest to. */
export const homes: SettingsHome[] = [
  { group: 'app', icon: FlaskConical, pages: ['work'] },
  { group: 'app', icon: Contrast, pages: ['look'] },
  { group: 'app', icon: Bell, pages: ['notifications'] },
  { group: 'app', name: 'settings.chat.name', icon: MessageSquare, pages: ['chat', 'presets', 'commands', 'keys'] },
  { group: 'app', name: 'settings.projects.name', icon: FolderGit2, pages: ['projects', 'outside'] },
  { group: 'app', name: 'settings.homes.permissions', icon: ShieldCheck, pages: ['rules', 'tools'] },
  { group: 'app', icon: ChartNoAxesColumn, pages: ['stats'] },
  { group: 'app', name: 'settings.groups.desk', icon: Files, pages: ['skills', 'servers', 'instructions', 'helpers', 'hooks', 'plugins', 'copies'] },
  { group: 'machine', name: 'settings.homes.devices', icon: Smartphone, pages: ['devices', 'people', 'machines'] },
  { group: 'machine', name: 'settings.homes.api', icon: KeyRound, pages: ['api', 'webhooks'] },
  { group: 'machine', name: 'settings.homes.app', icon: Info, pages: ['server', 'space'] },
];

/** Without the rows that only the owner of the computer sees. */
export const forGuest = ({ ofOwner = [], holds, called = [], ...page }: SettingsPage): SettingsPage => ({ ...page, holds: holds.filter((key) => !ofOwner.includes(key)), called: called.filter(({ rows }) => !rows.some((key) => ofOwner.includes(key))) });

/** On the page of every agent. */
export const calledOfAgent: Called[] = [{ names: 'settings.also.account', rows: ['settings.agent.account'] }, { names: 'settings.also.start', rows: ['settings.agent.start'] }];
