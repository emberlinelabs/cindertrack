import type { Outgoing } from '../../protocol/commands.ts';
import type { Attachment } from '../../protocol/events.ts';
import { namedSkills, SkillIdSchema, type SkillId, type Way } from '../../protocol/goals.ts';
import { outsideCode, skillPlacesOf } from '../../protocol/preset-names.ts';
import { wordsOf } from '../../protocol/reply.ts';
import type { Preset } from '../../protocol/services.ts';
import { withSlugs } from '../presets.ts';
import { readSkill, skillsFor } from '../skills/choose.ts';
import type { Shelf } from '../skills/shelf.ts';
import type { Store } from '../store/open.ts';
import type { Files } from './files.ts';
import { keepOutline } from './mention.ts';

/** A file of ours, which has its name from its words (`files.keep`), and not one the person attached. */
const isOurs = ({ name, path }: Attachment) => SkillIdSchema.options.some((id) => name === `skill ${id}.md`) && /[\\/][0-9a-f]{12}\.md$/.test(path);

/**
 * A skill of ours that is off costs a chat nothing, and whoever names it by "@" wants it for this once: its words go along as a file. Also when it
 * is on, for a chat keeps the skills it began with.
 */
export const skillsNamedOn = ({ store, files, shelf, presets }: { store: Store; files: Pick<Files, 'keep'>; shelf: Shelf; presets(): Preset[] }) => (chatId: string, message: Outgoing): Outgoing => {
  if (message.from === 'app') return message;
  const chat = store.chats.get(chatId)!;
  const project = store.projects.list().find(({ id }) => id === chat.projectId)!;
  // A preset of the person that is called the same is meant first; a helper's chat has none.
  const taken = new Set(chat.parentChatId === null ? withSlugs(presets()).map(({ slug }) => slug) : []);
  // What stands as code calls nothing, as it is not tagged either.
  const said = skillPlacesOf(outsideCode(wordsOf(message.text)), namedSkills.filter(({ slug }) => !taken.has(slug)));
  const its = [...new Set(said.map(({ preset }) => preset.slug))]
    .map((id) => keepOutline(files, chatId, `skill ${id}`, outlineOf(id, project, shelf), true));
  const others = message.files.filter((file) => !isOurs(file));
  return its.length === 0 && others.length === message.files.length ? message : { ...message, files: [...others, ...its] };
};

function outlineOf(id: SkillId, project: { path: string }, shelf: Shelf): string {
  const only = Object.fromEntries(SkillIdSchema.options.map((one) => [one, one === id])) as Way['skills'];
  const { folder, from } = skillsFor({ skills: only }, project, shelf)[0]!;
  return `${[
    `# Skill “${id}”`,
    'The message names this skill by "@", which is not a file of the project. Follow it for what is asked with it. What stands here is the skill itself: do not try to load it by its name.',
    ...(from === 'repository' ? [`Its folder is ${folder}: files it names lie there.`] : []),
    readSkill(folder).body,
  ].join('\n\n')}\n`;
}
