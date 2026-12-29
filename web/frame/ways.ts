import { useEffect, useRef } from 'react';
import { boxHere } from '../chat/box-here.ts';
import { placeOfChat } from '../crew/where.ts';
import { tell } from '../list/way-back.ts';
import { projectOfNew } from '../live/not-yet.ts';
import { useLists } from '../live/use-store.ts';
import { goalBeside, goalsInOrder, longestWaiting } from './goal-steps.ts';
import { chatAt, chatBeside } from '../list/marked.ts';
import { useDigits, useKey } from './keys.ts';
import { go, isTalk, placeNow, type PanelView } from './place.ts';
import { t } from '../words/words.ts';

/** The form one last wrote in, until it is sent. The message box keeps its words itself, and what is looked for is no loss. */
let written: HTMLElement | null = null;
const wrote = ({ target }: Event) => { written = (target as Element).closest<HTMLElement>('form:not(.composer, [role="search"]), .desk-form') ?? written; };
const sent = ({ target }: Event) => { if (target === written) written = null; };
/** Once for what stands in it: who asks a second time means it. */
function holds(): boolean {
  const form = written?.isConnected ? written : null;
  written = null;
  const isHeld = form !== null && [...form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type="radio"], [type="checkbox"], [type="submit"]), textarea')].some(({ value }) => value.trim() !== '');
  if (isHeld) tell(() => t('frame.stillWritten'));
  return isHeld;
}

/** The keys that lead somewhere, the same in every layout. */
export function useWays(chatId: string | null, goalId: string | null, leave: (() => void) | null): void {
  const { chats, goals } = useLists();
  const step = (by: 1 | -1) => {
    const next = chatId && goalBeside(goalsInOrder(goals, chatId), goalId, by);
    if (next) go({ view: 'goal', goalId: next.id }, { replace: goalId !== null });
  };
  useKey('C', () => go({ view: 'new' }));
  useKey('M', () => (boxHere() ? boxHere()!.focus() : false));
  useKey('N', () => {
    const to = longestWaiting(chats, goals);
    if (to) go('chatId' in to ? placeOfChat(chats.find(({ id }) => id === to.chatId)!) : { view: 'goal', goalId: to.goalId });
  });
  useDigits((digit) => {
    const id = chatAt(digit - 1);
    return id === undefined ? false : go({ view: 'chat', chatId: id });
  });
  useKey('J', () => step(1));
  useKey('K', () => step(-1));
  const toChat = (id: string | undefined): void | false => (id === undefined ? false : go({ view: 'chat', chatId: id }));
  useKey('⇧J', () => toChat(chatBeside(chatId, 1)));
  useKey('⇧K', () => toChat(chatBeside(chatId, -1)));
  /** The chats that were open, the last one at the end. */
  const seen = useRef<string[]>([]);
  useEffect(() => { if (chatId && projectOfNew(chatId) === null) seen.current = [...seen.current.filter((id) => id !== chatId), chatId].slice(-10); }, [chatId]);
  useKey('B', () => toChat(seen.current.findLast((id) => id !== chatId && chats.some((chat) => chat.id === id))));
  // A chat that is not there yet has none of them. Leafing through the pages of the panel is no way one would want to walk back.
  const show = (view: PanelView): void | false => (chatId === null || projectOfNew(chatId) !== null ? false : go({ view, chatId }, { replace: !isTalk(placeNow()) }));
  useKey('W', () => show('flow'));
  useKey('S', () => show('stats'));
  useKey('G', () => show('changes'));
  useKey('F', () => show('files'));
  useKey('T', () => show('terminal'));
  useKey('O', () => show('browser'));
  useKey('I', () => show('simulator'));
  useEffect(() => {
    const ends = new AbortController();
    document.addEventListener('input', wrote, { signal: ends.signal });
    document.addEventListener('submit', sent, { signal: ends.signal });
    return () => ends.abort();
  }, []);
  useKey('Escape', () => (leave ? void (holds() || leave()) : false));
}
