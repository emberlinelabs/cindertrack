import type { Outgoing } from '../../protocol/commands.ts';
import type { Attachment } from '../../protocol/events.ts';
import { fileOfPreset, outsideCode, placesOf, presetOfFile } from '../../protocol/preset-names.ts';
import { wordsOf } from '../../protocol/reply.ts';
import { agentsIn, type Preset } from '../../protocol/services.ts';
import { withSlugs } from '../presets.ts';
import type { Store } from '../store/open.ts';
import type { Files } from './files.ts';
import { keepOutline } from './mention.ts';
import { lookedAtAnew } from './start.ts';

/** The presets that a text names, such as "@review-safe" or "@Review safe". What stands as code calls nothing, as it is not tagged either. */
export function namedIn(text: string, presets: Preset[]): Preset[] {
  const all = withSlugs(presets);
  const said = new Set(placesOf(outsideCode(text), all).map(({ preset }) => preset));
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
const isOurs = ({ name, path }: Attachment) => presetOfFile(name) !== undefined && /[\\/][0-9a-f]{12}\.md$/.test(path);

/** Under this name stand with a chat the presets its person has called for this turn and that have not begun yet. Once there, it stays, also empty, and with it the tool. */
const calledAs = 'called-presets';
export const calledIn = (store: Store, chatId: string): string[] | null => store.settings.get(chatId, calledAs) as string[] | null;
/** True: the person has called this one, which is their yes, for once. */
export function takeCall(store: Store, chatId: string, slug: string | undefined): boolean {
  const called = calledIn(store, chatId);
  if (slug === undefined || !called?.includes(slug)) return false;
  store.settings.set(chatId, calledAs, called.filter((one) => one !== slug));
  return true;
}
/** The turn is over, and with it what the person said yes to for it. */
export function endCalls(store: Store, chatId: string): void {
  if (calledIn(store, chatId)?.length) store.settings.set(chatId, calledAs, []);
}

/**
 * Whoever names a preset in a message wants it to be used, but an agent knows only those there were when its chat began, and may take the name for a
 * file. So a file goes along that says what it is, also where the name was typed by hand.
 */
export const presetsNamedOn = ({ store, files, presets }: { store: Store; files: Pick<Files, 'keep'>; presets(): Preset[] }) => (chatId: string, message: Outgoing): Outgoing => {
  if (message.from === 'app' || store.chats.get(chatId)!.parentChatId !== null) return message;
  const named = namedIn(wordsOf(message.text), presets());
  // Only now, as it goes to the agent: one that still waits may be taken back, and is no yes for the turn before it. What a schedule or a program sends is none at all.
  if (named.length > 0 && message.from === 'person') store.settings.set(chatId, calledAs, [...new Set([...(calledIn(store, chatId) ?? []), ...named.map(({ slug }) => slug!)])]);
  const its = named.map((one) => keepOutline(files, chatId, fileOfPreset(one.name), outlineOf(one.slug!, one), true));
  // One that was taken back, changed and sent again still has those its words named before.
  const others = message.files.filter((file) => !isOurs(file));
  // Also beyond the most a person may attach: left out, nobody would know that the name says nothing to the agent.
  return its.length === 0 && others.length === message.files.length ? message : { ...message, files: [...others, ...its] };
};

/**
 * Delegation that is off keeps an agent from calling others by itself, not the person from having it done. So a chat whose message names a preset gets
 * the tool for it, which comes with the next process of its agent. True: the one that runs has not got it, and the message has to wait for the next.
 * shortcut: with work still running behind its turn a process is not ended, and the message goes to it without the tool, until such a message can wait.
 */
export const callsOn = ({ store, presets }: { store: Store; presets(): Preset[] }) => (chatId: string, message: Outgoing): boolean => {
  const { start, runOver, parentChatId } = store.chats.get(chatId)!;
  if (message.from === 'app' || parentChatId !== null) return false;
  if (namedIn(wordsOf(message.text), presets()).length === 0) return false;
  if (!calledIn(store, chatId)) store.settings.set(chatId, calledAs, []);
  if (!start || start.toolNames.includes('helper_start')) return false;
  if (start.program !== '') store.chats.change(chatId, { start: lookedAtAnew(start), runStale: !runOver });
  return !runOver;
};
