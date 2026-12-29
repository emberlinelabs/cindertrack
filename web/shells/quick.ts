import { useEffect, useEffectEvent, useState } from 'react';
import { newId } from '../../protocol/ids.ts';
import type { SavedCommand, SavedCommands, SavedPrompt } from '../../protocol/shells.ts';
import { boxHere } from '../chat/box-here.ts';
import { putBehind } from '../chat/draft.ts';
import { useInFocus } from '../frame/in-focus.ts';
import { isAppKey, keyWords } from '../frame/keys.ts';
import { go, placeNow } from '../frame/place.ts';
import { act } from '../live/act.ts';
import type { FilesOf } from '../live/looks.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';

/** The person's own quick commands and those of a project, for the menu of a chat, for ⌘K and for their keys. */

const nothing: SavedCommands = { commands: [], wrong: [] };

/** Null until they are there; none when they cannot be had: all else works without them. */
export function useQuickCommands(of: FilesOf | null): SavedCommands | null {
  const [found, setFound] = useState<SavedCommands | null>(null);
  const { projectId, chatId } = of ?? {};
  useEffect(() => {
    if (projectId === undefined) return;
    let isMeant = true;
    setFound(null);
    const read = () => void askCore<SavedCommands>(wayTo({ projectId, chatId }, 'commands')).then((said) => isMeant && setFound(said), () => isMeant && setFound((now) => now ?? nothing));
    read();
    // They may have been changed meanwhile, in an editor or on another device.
    const back = () => { if (document.visibilityState === 'visible') read(); };
    document.addEventListener('visibilitychange', back);
    return () => {
      isMeant = false;
      document.removeEventListener('visibilitychange', back);
    };
  }, [projectId, chatId]);
  return found;
}

/** By their chat: another one may work in another folder. */
const wanted = new Map<string, { command: SavedCommand; at: number }>();
/** The terminal may be long in coming over a bad line. Whoever pressed looks at something else by then, and is asked before it runs. */
const soon = 10_000;
const told = new EventTarget();

/** In the place of the id of a shell: the one in which the agent of this chat runs too, also before it is there. */
export const besideChat = 'chat';

/** Opens the terminal of the chat, which runs it there: it knows how to ask first when a command is long. */
export function runQuick({ chatId }: { projectId: string; chatId: string }, command: SavedCommand): void {
  wanted.set(chatId, { command, at: Date.now() });
  go({ view: 'terminal', chatId });
  told.dispatchEvent(new Event('wanted'));
}
/** Says the words in the chat, or lays them into its box. Those that came with a project are sent only by who has them before their eyes: `isUnseen` by a key. */
export async function sayQuick(chatId: string, { text, send, own }: SavedPrompt, isUnseen = false): Promise<void> {
  if (send && (own || !isUnseen)) return act({ type: 'send', chatId, message: { id: newId(), text, files: [] } });
  putBehind(chatId, text);
  if (placeNow().view !== 'chat' && !boxHere()) go({ view: 'chat', chatId });
  requestAnimationFrame(() => boxHere()?.focus());
}

/** For the terminal of a chat: `run` gets each command once. */
export function useWanted(chatId: string, run: (command: SavedCommand, isLate: boolean) => void): void {
  const take = useEffectEvent(() => {
    const found = wanted.get(chatId);
    if (!found) return;
    wanted.delete(chatId);
    run(found.command, Date.now() - found.at > soon);
  });
  useEffect(() => {
    const hear = () => take();
    hear();
    told.addEventListener('wanted', hear);
    return () => told.removeEventListener('wanted', hear);
  }, [chatId]);
}

const isMac = () => /mac|iphone|ipad/i.test(navigator.platform);
const named: Record<string, string> = { ' ': 'space', arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right' };

/** What was pressed, as a command keeps it: `mod+shift+b`. Null: only a letter, or only a key that goes with others. */
export function shortcutOf(event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): string | null {
  const mod = isMac() ? event.metaKey : event.ctrlKey;
  const parts = [mod && 'mod', isMac() && event.ctrlKey && 'ctrl', event.altKey && 'alt', event.shiftKey && 'shift'].filter(Boolean);
  // With Option or Shift a key gives another sign, so the key itself is meant.
  const key = /^(?:Key([A-Z])|Digit(\d))$/.exec(event.code)?.slice(1).find(Boolean)?.toLowerCase() ?? named[event.key.toLowerCase()] ?? event.key.toLowerCase();
  // Shift alone only makes a capital.
  if (parts.length === 0 || (parts.length === 1 && parts[0] === 'shift') || !/^(?:[a-z0-9]|f\d{1,2}|enter|space|up|down|left|right)$/.test(key)) return null;
  return [...parts, key].join('+');
}

const signs: Record<string, string> = { mod: '⌘', ctrl: '⌃', alt: '⌥', shift: '⇧', enter: '⏎', up: '↑', down: '↓', left: '←', right: '→', space: 'Space' };
/** As it stands on this person's keyboard. */
export const shownKey = (shortcut: string): string => keyWords(signed(shortcut));
/** As the tables of the app's own keys write it. */
export const signed = (shortcut: string): string => shortcut.split('+').map((part) => signs[part] ?? part.toUpperCase()).join('');

/** Keys of the project's commands and words, as long as a chat of it is open. They hold in a field too: they come with ⌘, ⌃ or ⌥. */
export function useQuickKeys<T extends { shortcut?: string }>(commands: T[], run: (command: T) => void): void {
  // Of two chats side by side only the one with the focus runs it, or it would run twice.
  const isMine = useInFocus();
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (!isMine() || event.defaultPrevented || event.isComposing || event.repeat) return;
    const pressed = shortcutOf(event);
    const command = pressed && commands.find(({ shortcut }) => shortcut === pressed);
    // The app's own come first, also where the person has laid one on it since.
    if (!command || isAppKey(signed(pressed)) || document.querySelector('dialog:modal, .over:popover-open:not(.tip)')) return;
    event.preventDefault();
    run(command);
  });
  useEffect(() => {
    const hear = (event: KeyboardEvent) => press(event);
    document.addEventListener('keydown', hear);
    return () => document.removeEventListener('keydown', hear);
  }, []);
}
