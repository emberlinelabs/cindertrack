import type { Outgoing } from '../../protocol/commands.ts';
import type { Attachment } from '../../protocol/events.ts';
import { wordsOf } from '../../protocol/reply.ts';
import { agentsIn, type Preset } from '../../protocol/services.ts';
import { withSlugs } from '../presets.ts';
import type { Store } from '../store/open.ts';
import type { Files } from './files.ts';
import { keepOutline } from './mention.ts';

/** As it is compared: "@đọc-kỹ" is "@doc-ky". */
const folded = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();

/** The presets that a text names, such as "@review-safe" or "@Review safe". */
export function namedIn(text: string, presets: Preset[]): Preset[] {
  const all = text.includes('@') ? withSlugs(presets).filter(({ slug }) => slug !== undefined) : [];
  if (all.length === 0) return [];
  const byName = new Map(all.flatMap((one) => [one.slug!, folded(one.name)].map((name) => [name, one])));
  // The longest first: of "Review" and "Review safe" the second is meant where both fit.
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // Neither in an address or a path, nor the beginning of one, nor a part of a longer word.
  const named = new RegExp(`(?<![\\p{L}\\p{N}_.@/-])@"?(${names.join('|')})(?![\\p{L}\\p{N}_-]|[./@][\\p{L}\\p{N}])`, 'gu');
  const said = new Set([...folded(text).matchAll(named)].map(([, name]) => byName.get(name!)));
  return all.filter((one) => said.has(one));
}

function outlineOf(slug: string, preset: Preset): string {
  const all = agentsIn(preset);
  return `${[
    `# Preset “${preset.name}”`,
    'The message names this preset of the person by "@", which is not a file. It says who is to do the work they ask for with it.',
    `Call helper_start once, with name "${slug}" and the task, and without provider, model or effort. That begins ${all.length === 1 ? 'one helper' : `${all.length} helpers, which all get the same task`}. A helper knows nothing of this chat: say in the task what to look at, where it is, and what to give back.`,
    'If there is no helper_start here, or it says no, tell the person why. Do not do the work in their place unless the person agrees.',
    ...(preset.note ? [`What the person noted about it: ${preset.note}`] : []),
    all.map(({ adapter, model, effort }) => `- ${[adapter, model && `model ${model}`, effort && `effort ${effort}`].filter(Boolean).join(', ')}`).join('\n'),
  ].join('\n\n')}\n`;
}

/** A file of ours, which has its name from its words (`files.keep`), and not one the person attached. */
const isOurs = ({ name, path }: Attachment) => /^preset .+\.md$/.test(name) && /[\\/][0-9a-f]{12}\.md$/.test(path);

/**
 * Whoever names a preset in a message wants it to be used, but an agent knows only those there were when its chat began, and may take the name for a
 * file. So a file goes along that says what it is, also where the name was typed by hand.
 */
export const presetsNamedOn = ({ store, files, presets }: { store: Store; files: Pick<Files, 'keep'>; presets(): Preset[] }) => (chatId: string, message: Outgoing): Outgoing => {
  if (message.from === 'app' || store.chats.get(chatId)!.parentChatId !== null) return message;
  const its = namedIn(wordsOf(message.text), presets()).map((one) => keepOutline(files, chatId, `preset ${one.name}`, outlineOf(one.slug!, one), true));
  // One that was taken back, changed and sent again still has those its words named before.
  const others = message.files.filter((file) => !isOurs(file));
  // Also beyond the most a person may attach: left out, nobody would know that the name says nothing to the agent.
  return its.length === 0 && others.length === message.files.length ? message : { ...message, files: [...others, ...its] };
};
