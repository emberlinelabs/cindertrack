import { Anchor, Bookmark, ChartNoAxesColumn, Contrast, Files, FileText, FlaskConical, FolderGit2, HardDrive, History, Info, Keyboard, KeyRound, MessageSquare, MessageSquareDashed, Monitor, Puzzle, ShieldCheck, Smartphone, Sparkles, SquareTerminal, Unplug, UserRound, Users, Webhook, Wrench, type LucideIcon } from 'lucide-react';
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
import { RulesPage } from './rules.tsx';
import { Projects } from './projects.tsx';
import { Server } from './server.tsx';
import { KeysPage } from './shortcuts.tsx';
import { Webhooks } from './webhooks.tsx';
import { SpacePage } from './space.tsx';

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
  /** What stands there only while one looks at a project. */
  ofProject?: WordKey[];
}

/**
 * Every page of the settings, each with an address of its own. Another one is one more entry here and one more tab in `homes`; what it needs (a head,
 * parts, lines) is in `pieces.tsx`, and reading and changing a setting is `useSettings`. The pages of the agents make themselves out of the agents there are.
 */
export const pages: SettingsPage[] = [
  {
    id: 'work', group: 'app', name: 'settings.work.name', icon: FlaskConical, Page: HowItWorks,
    holds: [
      'settings.work.level', 'settings.levels.plain', 'settings.levels.saver', 'settings.levels.balanced', 'settings.levels.thorough', 'settings.work.skills', 'settings.work.skill.lean.name', 'settings.work.skill.land.name',
      'settings.work.skill.read-again.name', 'settings.work.skill.try-it.name', 'settings.work.skill.explain.name', 'settings.work.goals', 'settings.work.surfaces', 'settings.work.holds', 'settings.work.delegation', 'settings.work.atOnce', 'settings.work.layers', 'settings.work.parentAllows', 'settings.chat.helpers', 'settings.work.effort', 'box.asMuch', 'settings.work.stop', 'settings.work.goOn',
    ],
  },
  {
    id: 'look', group: 'app', name: 'settings.look.name', icon: Contrast, Page: Look,
    holds: ['settings.look.layout', 'settings.look.inline', 'settings.look.beside', 'settings.look.track', 'settings.look.shape', 'settings.look.colours', 'settings.look.night', 'settings.look.day', 'settings.look.size', 'settings.look.talkSize', 'settings.look.talkSpace', 'settings.look.talkWidth', 'settings.code.size', 'settings.code.lines', 'settings.code.wrap', 'settings.look.font.app', 'settings.look.font.talk', 'settings.look.font.code', 'settings.look.language', 'settings.look.palette', 'settings.look.startScene', 'settings.usageAtFoot.name'],
  },
  {
    id: 'chat', group: 'app', name: 'settings.chat.name', tab: 'settings.homes.general', icon: MessageSquare, Page: ChatSettings,
    holds: ['settings.chat.sendWith', 'settings.chat.vim', 'settings.chat.suggest', 'settings.chat.thoughts', 'settings.chat.goOn', 'settings.chat.names.on', 'settings.chat.names.by', 'settings.chat.openIn', 'settings.chat.htmlIn', 'early.setting', 'early.from', 'tidy.after', 'tidy.landed'],
  },
  { id: 'presets', group: 'app', name: 'box.presets.name', icon: Bookmark, Page: Presets, holds: ['settings.agent.model', 'settings.agent.effort', 'settings.agent.permission'] },
  {
    id: 'rules', group: 'app', name: 'settings.rules.name', icon: ShieldCheck, Page: RulesPage,
    holds: ['settings.rules.yours', 'settings.rules.add', 'settings.rules.how.allow', 'settings.rules.how.ask', 'settings.rules.how.refuse', 'settings.agent.rules', 'stats.asked.name'],
  },
  {
    id: 'projects', group: 'app', name: 'settings.projects.name', icon: FolderGit2, Page: Projects,
    holds: ['settings.projects.goneOnes', 'settings.projects.landing', 'settings.projects.into', 'settings.projects.after', 'goal.committer', 'settings.projects.trees', 'settings.projects.treesIn', 'settings.projects.branchNames', 'settings.projects.tests', 'settings.projects.minutes', 'settings.projects.credits', 'settings.projects.commands'],
    ofProject: ['settings.projects.label', 'settings.projects.folder', 'settings.projects.alone.name', 'settings.projects.alone.read', 'settings.projects.alone.lines', 'settings.projects.alone.files', 'settings.projects.alone.never', 'settings.git.name', 'settings.git.author', 'settings.git.email', 'settings.git.account', 'settings.projects.may', 'settings.env.name', 'settings.servers.name', 'frame.browser', 'browser.keepsCookies'],
  },
  { id: 'tools', group: 'app', name: 'settings.tools.name', icon: Wrench, Page: AgentTools, holds: ['settings.tools.chats', 'settings.tools.wide', 'settings.tools.shells', 'settings.tools.run', 'settings.tools.readShells', 'settings.tools.screen', 'browser.inSettings', 'browser.forAgents', 'browser.looks', 'simulator.forAgents'] },
  { id: 'keys', group: 'app', name: 'keys.name', icon: Keyboard, Page: KeysPage, isOfKeys: true, holds: [] },
  {
    id: 'skills', group: 'desk', name: 'desk.skills.name', icon: Sparkles, Page: Skills,
    holds: ['desk.gets', 'desk.skills.ours', 'desk.skills.make', 'desk.copyTo'],
  },
  {
    id: 'servers', group: 'desk', name: 'desk.servers.name', icon: Unplug, Page: Servers,
    holds: ['desk.servers.known', 'desk.gets', 'desk.servers.make', 'desk.servers.paste', 'desk.servers.ask', 'desk.servers.env', 'desk.servers.headers'],
  },
  {
    id: 'instructions', group: 'desk', name: 'desk.instructions.name', tab: 'settings.homes.instructions', icon: FileText, Page: Instructions,
    holds: ['desk.instructions.names', 'desk.instructions.ofPerson'],
  },
  {
    id: 'helpers', group: 'desk', name: 'desk.helpers.name', tab: 'settings.homes.subagents', icon: Users, Page: Helpers,
    holds: ['desk.helpers.make'],
  },
  {
    id: 'hooks', group: 'desk', name: 'desk.hooks.name', icon: Anchor, Page: Hooks,
    holds: ['desk.hooks.make', 'desk.hooks.try', 'desk.hooks.matcher'],
  },
  {
    id: 'plugins', group: 'desk', name: 'desk.plugins.name', icon: Puzzle, Page: Plugins,
    holds: ['desk.plugins.install', 'desk.plugins.ofAgent', 'desk.plugins.what'],
  },
  {
    id: 'commands', group: 'app', name: 'desk.commands.name', icon: SquareTerminal, Page: QuickCommands,
    holds: ['desk.commands.command', 'desk.commands.key'],
  },
  {
    id: 'copies', group: 'desk', name: 'desk.copies.name', icon: History, Page: Copies,
    holds: ['desk.copies.bring'],
  },
  {
    id: 'machines', group: 'machine', name: 'settings.machines.name', icon: Monitor, Page: Machines,
    holds: ['settings.machines.list', 'settings.machines.add', 'settings.machines.host'],
  },
  {
    id: 'stats', group: 'app', name: 'stats.name', icon: ChartNoAxesColumn, Page: Stats,
    hasTabs: true,
    holds: ['stats.byWhat', 'stats.projects', 'stats.chats', 'stats.goals', 'stats.models', 'stats.efforts', 'stats.activity.name'],
  },
  {
    id: 'devices', group: 'machine', name: 'settings.devices.name', icon: Smartphone, Page: Devices,
    holds: ['settings.devices.phone', 'settings.devices.showCode', 'settings.devices.net.name', 'settings.devices.anywhere.name', 'settings.devices.wifi.name', 'settings.devices.list', 'settings.rings.name', 'settings.rings.hidden', 'settings.rings.on', 'settings.rings.when', 'settings.rings.open', 'settings.rings.sound', 'settings.rings.voice'],
  },
  {
    id: 'people', group: 'machine', name: 'settings.people.title', icon: UserRound, Page: PeoplePage, isOwners: true,
    holds: ['settings.people.invite', 'settings.people.list', 'settings.people.share', 'settings.people.withTerminal', 'settings.people.askFirst'],
  },
  { id: 'outside', group: 'app', name: 'settings.outside.name', icon: MessageSquareDashed, Page: OutsideChats, holds: ['settings.outside.folders'] },
  {
    id: 'space', group: 'machine', name: 'settings.space.name', icon: HardDrive, Page: SpacePage,
    holds: ['settings.space.kind.chats', 'settings.space.kind.files', 'settings.space.kind.logs', 'settings.space.kind.worktrees', 'settings.space.kind.steps', 'settings.space.kind.browser', 'settings.space.kind.agents'],
  },
  {
    id: 'api', group: 'machine', name: 'settings.api.name', icon: KeyRound, Page: Keys,
    holds: ['settings.api.list', 'settings.api.add', 'settings.api.budget', 'settings.api.repositories', 'settings.api.push', 'settings.api.free', 'settings.api.example', 'settings.api.new', 'settings.api.end', 'settings.api.wait'],
  },
  { id: 'webhooks', group: 'machine', name: 'settings.webhooks.name', icon: Webhook, Page: Webhooks, holds: ['settings.webhooks.list', 'settings.webhooks.add', 'settings.webhooks.address', 'settings.webhooks.words', 'settings.webhooks.last'] },
  { id: 'server', isOwners: true, group: 'machine', name: 'settings.server.name', icon: Info, Page: Server, holds: ['settings.running.name', 'settings.newer.name', 'settings.newer.update', 'settings.versions.agents', 'settings.versions.updateAll', 'settings.newer.goBack', 'settings.newer.tell', 'settings.restart.name', 'settings.server.atLogin', 'settings.awake.name', 'settings.report.name', 'settings.report.note', 'settings.server.log', 'settings.server.stop', 'settings.server.start', 'settings.server.licence'] },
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
  { group: 'app', name: 'settings.chat.name', icon: MessageSquare, pages: ['chat', 'presets', 'commands', 'outside'] },
  { group: 'app', icon: FolderGit2, pages: ['projects'] },
  { group: 'app', name: 'settings.homes.permissions', icon: ShieldCheck, pages: ['rules', 'tools'] },
  { group: 'app', icon: Keyboard, pages: ['keys'] },
  { group: 'app', icon: ChartNoAxesColumn, pages: ['stats'] },
  { group: 'app', name: 'settings.groups.desk', icon: Files, pages: ['skills', 'servers', 'instructions', 'helpers', 'hooks', 'plugins', 'copies'] },
  { group: 'machine', name: 'settings.homes.devices', icon: Smartphone, pages: ['devices', 'people', 'machines'] },
  { group: 'machine', name: 'settings.homes.api', icon: KeyRound, pages: ['api', 'webhooks'] },
  { group: 'machine', name: 'settings.homes.app', icon: Info, pages: ['server', 'space'] },
];
