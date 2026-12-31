import { Check, X } from 'lucide-react';
import { use, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import type { Answer, Ask } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { AsksParent } from '../crew/asks-parent.tsx';
import { asksParent } from '../crew/state.ts';
import { placeOfChat } from '../crew/where.ts';
import { InPanel, useInFocus } from '../frame/in-focus.ts';
import { addressOf } from '../frame/place.ts';
import { useClock } from '../list/clock.ts';
import { goneFor, warmthOf } from '../list/times.ts';
import { tellFailed } from '../list/way-back.ts';
import { onCard, onQuestion } from '../frame/keys.ts';
import { act } from '../live/act.ts';
import { here } from '../live/here.ts';
import { useLineTo } from '../live/machines.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Fuse } from '../parts/fuse.tsx';
import { Logo } from '../parts/logo.tsx';
import { Mark } from '../parts/mark.tsx';
import { Stop } from '../parts/stop.ts';
import { useWhole } from '../parts/whole.ts';
import { t } from '../words/words.ts';
import { answerInWords, forgetUnsent, mayAnswer, mine, noteAnswer, openOf, repliesTo, unsentWords, useAsks, type AskRow } from './asks.ts';
import { useAgents } from './asked.ts';
import { useDrop } from './attachments.tsx';
import { draftOf, putBehind, writeDraft } from './draft.ts';
import { FormAnswers } from './form-answers.tsx';
import { Missing, Pictures, useSeeFirst } from './pictures.tsx';
import { PermissionAnswers, wantsOf, WhatIsAsked } from './permission.tsx';
import { PlanAnswers } from './plan.tsx';
import { isLight, letsRun, useBeginning } from './suggested.ts';
import { QuestionAnswers } from './question.tsx';
import { LastingAnswer } from './undo-rule.tsx';
import { addFiles, moveUploads, useUploads } from './uploads.ts';
import './ask-card.css';

/** What every kind of answer gets. `left`: words that were typed and are no part of the answer; they go to the message box. */
export interface AnswerProps<A extends Ask = Ask> {
  ask: A;
  agent: string;
  /** Names what is half answered. */
  name: string;
  busy: boolean;
  /** Where what goes with the answer is gathered: the name of its draft, and the chat that keeps the files. */
  along: { name: string; chatId: string };
  onAnswer(answer: Answer, left?: string): void;
  /** Something was chosen, or another question has its turn: its picture is brought into view. */
  onLook?(questionId: string, optionId?: string): void;
}

const nameOf = (chatId: string, { body }: AskRow) => `${chatId}/${body.askId}`;
const nothing = { text: '', files: [] };

/**
 * The questions of a chat, the longest waiting first, one at a time in the place of the message box; then those of its helpers, with whose
 * they are: the chat itself goes on meanwhile, so its box stays. `forParent`: these are a helper's, and how many more wait in the others,
 * null while another one has its turn.
 */
export function Asks({ chatId, forParent, only }: { chatId: string; forParent?: { others: number | null }; /** Those of a part of the chat, by their rows. */ only?: ReadonlySet<string> }): ReactNode {
  const chat = useChat(chatId);
  const all = useAsks(chatId, !forParent && !only);
  const asks = only ? all.filter(({ itemId }) => only.has(itemId)) : all;
  const [open] = openOf(asks);
  const agents = useAgents(chat?.projectId ?? '');
  const inPanel = use(InPanel);
  // One that its parent has to answer is not brought here: it is answered in a moment, mostly.
  const helpers = useLists().chats.filter((one) => !forParent && !only && one.parentChatId === chatId && one.id !== inPanel && one.state === 'asking' && one.helper?.asks === 'person');
  const [seenHelpers, setSeenHelpers] = useState<string[]>([]);
  const news = helpers.filter(({ id }) => !seenHelpers.includes(id));
  if (news.length > 0) setSeenHelpers([...seenHelpers, ...news.map(({ id }) => id)]);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  /** Questions for the agent this one works for, which the person answers all the same. */
  const [taken, take] = useState<string | null>(null);
  if (open && !seen.has(open.itemId)) setSeen(new Set(seen).add(open.itemId));
  const over = asks.filter(({ itemId, body }) => body.state !== 'open' && seen.has(itemId) && !folded.has(itemId));
  // Once its turn is over an answer is told in the talk only.
  const isAtWork = chat?.state === 'working' || chat?.state === 'asking';
  // On a phone that lies on the table they would pile up.
  const latest = over.filter(({ turnId, body }) => isAtWork || turnId === null || body.state !== 'answered').slice(-3);
  const names = over.map((row) => nameOf(chatId, row)).join(' ');

  useEffect(() => {
    for (const name of names.split(' ').filter(Boolean)) {
      const words = mine.has(name) ? '' : unsentWords(name);
      forgetUnsent(name);
      // Closed from elsewhere while somebody wrote here: their words are not lost.
      if (words) putBehind(chatId, words);
      filesToBox(chatId, `ask:${name}`);
    }
  }, [chatId, names]);

  if (!chat) return null;
  const agent = agents?.agents.find(({ id }) => id === chat.adapter)?.label ?? chat.adapter;
  // The one that asked first stays until it has its answer.
  const turnOf = seenHelpers.find((id) => helpers.some((one) => one.id === id));
  return (
    <>
      {latest.length > 0 && <Over rows={latest} chatId={chatId} agent={agent} of={forParent && (chat.helper?.name ?? chat.title)} onElsewhere={() => setFolded(new Set([...folded, ...over.map(({ itemId }) => itemId)]))} />}
      {open && !forParent && asksParent(chat) && taken !== open.itemId ? <AsksParent row={open} chat={chat} agent={agent} onTake={() => take(open.itemId)} /> : open && forParent?.others !== null && (
        <AskCard key={open.itemId} row={open} chat={chat} agent={agent} more={openOf(asks).length - 1 + (forParent?.others ?? helpers.length)} isForParent={Boolean(forParent)} />
      )}
      {seenHelpers.filter((id) => id !== inPanel).map((id) => <Asks key={id} chatId={id} forParent={{ others: id === turnOf && !open ? helpers.length - 1 : null }} />)}
    </>
  );
}

/** Files that went with no answer are not lost either. */
function filesToBox(chatId: string, along: string): void {
  moveUploads(along, chatId);
  const { files } = draftOf(along);
  if (files.length === 0) return;
  writeDraft(along, () => nothing);
  writeDraft(chatId, (now) => ({ ...now, files: [...now.files, ...files] }));
}

/** An answer has room for words only: it says that files come, and they go right after it. */
function sayingFiles(answer: Answer, ask: Ask, count: number): Answer {
  const follow = t('ask.filesFollow', { count });
  const join = (words?: string) => [words, follow].filter(Boolean).join('\n');
  if (answer.kind === 'plan') return { ...answer, note: join(answer.note) };
  if (answer.kind !== 'replies' || ask.kind !== 'question') return answer;
  const last = ask.questions.findLast(({ secret }) => !secret);
  if (!last) return answer;
  const reply = answer.replies[last.id] ?? { options: [] };
  return { ...answer, replies: { ...answer.replies, [last.id]: { ...reply, text: join(reply.text) } } };
}

/** What was answered stays in view until the person looks elsewhere: a wrong press has to be seen. */
function Over({ rows, chatId, agent, of, onElsewhere }: { rows: AskRow[]; chatId: string; agent: string; of: string | undefined; onElsewhere(): void }): ReactNode {
  const list = useRef<HTMLUListElement>(null);
  const away = useRef(onElsewhere);
  useEffect(() => void (away.current = onElsewhere));
  useEffect(() => {
    const look = ({ target }: Event) => {
      if (!list.current?.contains(target as Node)) away.current();
    };
    const names = ['pointerdown', 'keydown'];
    // On the way down: the box keeps its keys to itself.
    for (const name of names) document.addEventListener(name, look, true);
    return () => {
      for (const name of names) document.removeEventListener(name, look, true);
    };
  }, []);
  return (
    <ul ref={list} className="asks-over" role="status">
      {rows.map((row) => {
        const { ask, answer, state, by } = row.body;
        // Several questions at once: each with its own answer.
        const said = ask.kind === 'question' && ask.questions.length > 1 && answer?.kind === 'replies' && Object.keys(answer.replies).length > 0
          ? repliesTo(ask, answer).map(({ question, reply }) => ({ what: question, how: reply ? t('ask.did.answered', { what: reply }) : t('ask.did.skipped') }))
          : [{ what: shortOf(ask), how: state === 'gone' ? t('ask.gone') : answerInWords(ask, answer) }];
        const isNo = state === 'gone' || (ask.kind === 'permission' && answer?.kind === 'choice' && !ask.choices.find(({ id }) => id === answer.choiceId)?.allows);
        return said.map(({ what, how }, at) => (
          <li key={`${row.itemId} ${at}`}>
            {isNo ? <X data-no="" /> : <Check />}
            {of && <span>{t('ask.helper', { name: of })}</span>}
            <span className="what"><bdi>{what}</bdi></span>
            <span><bdi>{how}</bdi></span>
            {at === 0 && <LastingAnswer chatId={chatId} body={row.body} />}
            {at === 0 && by && state !== 'gone' && !mine.has(nameOf(chatId, row)) && <span>{t('ask.answeredBy', { device: by })}</span>}
          </li>
        ));
      })}
    </ul>
  );
}

function shortOf(ask: Ask): string {
  if (ask.kind === 'permission') return wantsOf(ask.act).what;
  if (ask.kind === 'question') return ask.questions[0]?.text ?? '';
  return ask.text.split('\n').find((line) => line.trim())?.replace(/^#+\s*/, '') ?? '';
}

function headOf({ askId, ask }: AskRow['body'], agent: string): string {
  if (ask.kind === 'permission') {
    const { key, what, tool = what } = wantsOf(ask.act);
    return t(key, { agent, tool });
  }
  if (ask.kind === 'form') return t(ask.address === undefined ? 'ask.form' : 'ask.page', { server: ask.server });
  if (ask.kind === 'question' && ask.beginsAt !== undefined) return t('ask.beginning', { agent });
  if (ask.kind === 'question' && askId.startsWith('app:credits:')) return t('ask.planOver');
  return t(ask.kind === 'plan' ? 'ask.plan' : 'ask.question', { agent });
}

function AskCard({ row, chat, agent, more, isForParent }: { row: AskRow; chat: ChatLine; agent: string; more: number; isForParent: boolean }): ReactNode {
  const { askId, ask } = row.body;
  const name = nameOf(chat.id, row);
  const { is } = useLineTo(chat.id);
  const waited = useClock((now) => (now - row.at < 1000 ? t('ask.justNow') : t('ask.waited', { time: goneFor(now - row.at) })));
  const left = useClock((now) => warmthOf(chat, now));
  const beginning = useBeginning(ask);
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  /** Secret words by their question: never into the browser's store, so they are kept here while the answers go from the question to the pictures and back. */
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  /** The rules behind "always" are open. */
  const [hasRules, setHasRules] = useState(false);
  // Some agents tell their plan as an answer: it stands right above then, unless the chat on the screen is another one.
  const [isAbove] = useState(() => ask.kind === 'plan' && !isForParent && here().store.view(chat.id).rows.some((one) => one.kind === 'words' && one.body.who === 'agent' && one.body.text.trim() === ask.text));
  // Pictures belong to the turn: a second question of it does not show them again.
  const seeing = useSeeFirst(ask, `${chat.id}/${row.turnId ?? askId}`);
  const card = useRef<HTMLElement>(null);
  const [shownAt] = useState(() => performance.now());
  const heading = useId();
  const { mayAgree, more: below } = useWhole(card);

  // In the place of the box: the keys come here, but to no button, so that an Enter on its way allows nothing. Also when the pictures close.
  const isMine = useInFocus();
  useEffect(() => {
    if (!isForParent && isMine() && !seeing.isOpen && document.activeElement === document.body) card.current!.focus({ preventScroll: true });
  }, [isForParent, isMine, seeing.isOpen]);

  async function answer(given: Answer, words = ''): Promise<void> {
    if (busy || !mayAnswer()) return;
    if ((ask.kind === 'permission' ? ask.choices.some(({ id, allows }) => allows && given.kind === 'choice' && id === given.choiceId) : letsRun(ask, given)) && !mayAgree(isLight(ask))) return;
    noteAnswer();
    mine.add(name);
    setBusy(true);
    setTrouble(null);
    try {
      const { files } = draftOf(along.name);
      // Passed over: then there is nothing they could belong to.
      const goAlong = files.length > 0 && (given.kind === 'plan' || (given.kind === 'replies' && Object.keys(given.replies).length > 0));
      await act({ type: 'answer', chatId: chat.id, askId, answer: goAlong ? sayingFiles(given, ask, files.length) : given });
      forgetUnsent(name);
      if (goAlong) {
        writeDraft(along.name, () => nothing);
        void act({ type: 'steer', chatId: chat.id, message: { id: newId(), text: t('ask.filesOf', { what: shortOf(ask) }), files } }).catch((error) => {
          writeDraft(chat.id, (now) => ({ ...now, files: [...now.files, ...files] }));
          tellFailed(error);
        });
      } else filesToBox(chat.id, along.name);
      if (words.trim()) putBehind(chat.id, words.trim());
    } catch (error) {
      mine.delete(name);
      setBusy(false);
      const { code, message } = error as Error & { code?: string };
      setTrouble(code === 'ask-gone' ? t('ask.tooLate', { agent }) : code === 'away' ? t('ask.away') : t('ask.notTaken', { reason: message }));
    }
  }

  /** Not an answer: the question lapses with its turn. One that came between two turns has none. */
  const stop = row.turnId === null || is !== 'on' ? null : () => act({ type: 'stop', chatId: chat.id });

  /**
   * On a permission, Enter on the card itself: the first choice, which is the careful one when the agent says so. Escape closes the rules where they
   * are open, and then says no, also from a button. On all else Escape stops, as in the message box, also from a field.
   */
  function onKeyDown(event: KeyboardEvent): void {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing || performance.now() - shownAt < 400) return;
    // An open window or menu closes by this key.
    if (event.key === 'Escape' && (event.shiftKey || document.querySelector('dialog:modal, .over:popover-open:not(.tip)'))) return;
    if (ask.kind !== 'permission') {
      if (!(event.key in onQuestion) || !stop) return;
      event.preventDefault();
      event.stopPropagation();
      return void stop().catch(tellFailed);
    }
    if (event.key === 'Escape' && hasRules) {
      event.preventDefault();
      event.stopPropagation();
      // What has the focus may go with them.
      card.current!.querySelector<HTMLElement>('.answers [aria-pressed]')?.focus();
      return setHasRules(false);
    }
    if (event.target !== card.current && !(event.key === 'Escape' && (event.target as HTMLElement).closest('button'))) return;
    const no = ask.choices.find(({ allows, lasts }) => !allows && lasts === 'once');
    const answers: Record<keyof typeof onCard, typeof no> = { Enter: ask.choices.find(({ lasts }) => lasts === 'once'), Escape: no };
    const choice = answers[event.key as keyof typeof onCard];
    if (!choice) return;
    event.preventDefault();
    event.stopPropagation();
    void answer({ kind: 'choice', choiceId: choice.id });
  }

  const along = { name: `ask:${name}`, chatId: chat.id };
  const uploading = useUploads(along.name).length > 0;
  const takesFiles = ask.kind === 'question' || ask.kind === 'plan';
  const boxOf = (isForParent && chat.parentChatId) || chat.id;
  useDrop(useCallback((files: File[]) => (takesFiles && !isForParent ? addFiles(`ask:${name}`, chat.id, files) : addFiles(boxOf, boxOf, files)), [takesFiles, isForParent, name, chat.id, boxOf]), boxOf);
  const props = { agent, name, along, busy: busy || uploading || is !== 'on', onAnswer: (given: Answer, words?: string) => void answer(given, words), onLook: seeing.look };
  const answers =
    ask.kind === 'permission' ? <PermissionAnswers {...props} ask={ask} hasRules={hasRules} onRules={setHasRules} />
      : ask.kind === 'question' ? <QuestionAnswers {...props} ask={ask} secrets={secrets} onSecrets={setSecrets} />
        : ask.kind === 'plan' ? <PlanAnswers {...props} ask={ask} isAbove={isAbove} />
          : <FormAnswers {...props} ask={ask} />;
  const count = seeing.pictures.length - seeing.missing.length;
  const notes = (
    <>
      {beginning && <p className="beginning">{beginning}</p>}
      {is !== 'on' && <p role="status">{t('ask.away')}</p>}
      {trouble && <p className="trouble" role="alert">{trouble}</p>}
      {below > 0 && <p role="status">{t('ask.below', { count: below })}</p>}
    </>
  );

  return (
    <section ref={card} className="ask-card" data-kind={ask.kind} aria-labelledby={heading} tabIndex={-1} onKeyDown={onKeyDown}>
      <Fuse left={left} rim />
      <header>
        <Logo of={chat.adapter} />
        <div className="who">
          <h2 id={heading}>{headOf(row.body, agent)}</h2>
          {ask.kind === 'permission' && ask.helper && <span className="helper">{t('ask.helper', { name: ask.helper })}</span>}
          {isForParent && <a className="helper" href={addressOf(placeOfChat(chat))}>{t('ask.helper', { name: chat.helper?.name ?? chat.title })}</a>}
          <time>{waited}</time>
        </div>
        {row.turnId !== null && <Button kind="bare" icon={Stop} label={t('chat.stop')} hint={`${t('ask.stops')}${ask.kind === 'permission' ? '' : ' (Esc)'}`} off={!stop} onPress={() => stop?.()} />}
      </header>
      {ask.kind === 'permission' && <WhatIsAsked ask={ask} agent={agent} chatId={chat.id} />}
      {count > 0 && <div className="see-again"><Button onPress={seeing.open} label={t('ask.seePictures', { count })} /></div>}
      {!seeing.isOpen && (
        <>
          <Missing pictures={seeing.missing} />
          {answers}
          {notes}
        </>
      )}
      {more > 0 && <p className="more-asks"><Mark state="asks" /> {t('ask.more', { count: more })}</p>}
      <Pictures name={`${chat.id}/${row.turnId ?? askId}`} title={ask.kind === 'question' && ask.questions.length === 1 ? ask.questions[0]!.text : headOf(row.body, agent)} seeing={seeing}>
        {answers}
        {notes}
      </Pictures>
    </section>
  );
}
