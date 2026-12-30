import type { Abilities } from '../../adapters/contract.ts';
import type { Offer, StartInput } from '../../protocol/commands.ts';
import { standardLayers } from '../../protocol/goals.ts';
import { machineOf } from '../../protocol/machines.ts';
import { mayCredit } from '../git/credits.ts';
import { serversOff } from '../project-servers.ts';
import type { Far } from '../hands/far.ts';
import type { Settings } from '../settings.ts';
import { briefOf } from '../crew/report.ts';
import { usesOf } from '../goals/on-way.ts';
import { asPreface, skillsFor } from '../skills/choose.ts';
import type { Shelf } from '../skills/shelf.ts';
import type { Store } from '../store/open.ts';
import { usageOfAll } from './command.ts';
import { whenToOpen, type Desk } from './tools.ts';

const seeFirst = 'Before you ask a person to choose between things that can be seen, show them as Markdown pictures in the same message.';
const orOwnScreen = 'What is better pressed, moved or watched than looked at, such as a design to try, a form, a chart or a live board, you put on a screen of your own: read the skill draw. You need not be asked for one.';

const askFirst = 'If you cannot do what the person asked for in the way they asked, such as with another agent, model or effort, say so and ask before you do it another way.';

const lookAtIt = 'When you have changed what a page shows, look at it before you end your turn: start the development server unless it runs, open the page with page_open, look at it with page_look and a picture, and mend what is wrong. Say it if you could not.';
const byTerminal = 'terminal_read without a terminal names the servers of the project, and terminal_run starts one by its name under "saved".';

/**
 * The part of a chat's start that hangs on its settings: tools, skills and the words before the first message. To be called for each run of
 * the chat, once `settings.fix` has kept what it began with.
 */
export function startsWith(ports: { store: Store; settings: Settings; desk: Desk; shelf: Shelf; /** The folder does not say no to it itself. */ wantsLook(folder: string): boolean; /** What agents are told of projects on another computer that is reached over ssh alone. */ far?: Pick<Far, 'wordsFor' | 'folderOf'> }) {
  const { store, settings, desk, shelf, wantsLook, far } = ports;
  return (chatId: string, abilities: Pick<Abilities, 'tools' | 'skills'>): Pick<StartInput, 'skills' | 'helpers' | 'layers' | 'creditLines' | 'serversOff' | 'preface'> & { offers: Offer[] } => {
    const chat = store.chats.get(chatId)!;
    const project = store.projects.list().find(({ id }) => id === chat.projectId)!;
    const way = settings.ofChat(chatId, chat.projectId);
    const isHelper = chat.parentChatId !== null;
    const helper = store.helpers.get(chatId);
    const mine = store.goalChats.ofChat(chatId).map(({ goalId }) => store.goals.get(goalId)!).filter(({ leadChatId }) => leadChatId === chatId);
    const goal = mine.find(({ state }) => state === 'working');
    const waits = goal ? undefined : mine.find(({ state }) => state === 'ready');
    const listed = desk.tools(chatId);
    const skills = skillsFor(way, project, shelf);
    // In a project over ssh it has no shell, and gets them as tools instead.
    const byCommand = abilities.tools === 'command' && machineOf(chat.projectId) === null;
    const hasGoals = listed.some(({ name }) => name === 'goal_prove');
    const words = [
      far?.wordsFor(chat.projectId),
      helper && briefOf(helper, helper.goalId ? store.goals.get(helper.goalId) : null, far?.folderOf(chat.projectId) ?? chat.folder),
      byCommand && listed.length > 0 ? `In your shell you have these commands of CinderTrack:\n\n${usageOfAll(listed)}` : !isHelper && hasGoals && whenToOpen,
      // Opened by the person or a program: its agent has not called `goal_open` and would never call it ready.
      goal && [`A goal is open: "${goal.title}".`, usesOf(way), 'Show with goal_prove that it is reached, then call goal_ready.', way.workflow && 'It says what this project still wants shown.'].filter(Boolean).join(' '),
      waits && hasGoals && `The goal "${waits.title}" is ready, and waits for the person. Once they have said in this chat that they are content, and all of it is merged, call goal_ready: that ends it.`,
      hasGoals && (way.surfaces ? `${seeFirst} ${orOwnScreen}` : seeFirst),
      hasGoals && !isHelper && askFirst,
      settings.moreOfChat(chatId, chat.projectId).looks && listed.some(({ name }) => name === 'page_open') && wantsLook(chat.folder) && (listed.some(({ name }) => name === 'terminal_run') ? `${lookAtIt} ${byTerminal}` : lookAtIt),
      abilities.skills === 'as-text' && asPreface(skills),
    ];
    return {
      offers: listed,
      // Also for an agent that has them as words: those may send it to a file beside them, which it then reads unasked.
      skills: skills.map(({ id, folder }) => ({ id, folder })),
      // Its own ones would come with tools of their own.
      helpers: (way.delegation.how !== 'off' || !way.goals) && !isHelper && machineOf(chat.projectId) === null,
      layers: way.delegation.layers ?? standardLayers,
      creditLines: mayCredit(store.settings, chat.projectId),
      serversOff: serversOff(store.settings, chat.projectId, chat.adapter),
      preface: words.filter(Boolean).join('\n\n'),
    };
  };
}
