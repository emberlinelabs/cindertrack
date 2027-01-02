import { CornerDownLeft, ExternalLink, Trash2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react';
import type { ItemOf } from '../../protocol/items.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { newId } from '../../protocol/ids.ts';
import { confirmsWord, sendsWords } from '../files/match.ts';
import { go } from '../frame/place.ts';
import { act, dropWaiting } from '../live/act.ts';
import { useChat, useChatRows, useIsAbsent, useWaiting } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Fuse } from '../parts/fuse.tsx';
import { Notice } from '../parts/notice.tsx';
import { ThinkingLoader } from '../parts/thinking-loader.tsx';
import { moment, t } from '../words/words.ts';
import { useAgentsAsked } from './asked.ts';
import { asideNow, besideBox, keepAside, takeOut, useAside, type KeptAside } from './asides.ts';
import { AddFiles, Attachments } from './attachments.tsx';
import { Clock } from './clock.tsx';
import { isEmpty, putBehind, useDraft, writeDraft, type Draft } from './draft.ts';
import { Prose } from './markdown.tsx';
import { quoted } from './quote.tsx';
import { addFiles, dropUploads, useUploads } from './uploads.ts';
import { Attached } from './words.tsx';
import './aside.css';

/** Only a chat that was put away can go for good. Should that be refused, it stays among those that were put away. */
async function goes(chatId: string): Promise<void> {
  await act({ type: 'archive', chatId, archived: true });
  void act({ type: 'delete', chatId }).catch(() => {});
}

/** A question as it was sent, and the words of the chat it is about. */
function apart(text: string): { about: string; question: string } {
  const [, quote, question] = /^((?:>.*\n)+)\n([^]*)$/.exec(text) ?? [];
  return quote === undefined ? { about: '', question: text } : { about: quote.replace(/^> ?/gm, '').trim(), question: question! };
}

/**
 * Questions about the chat that do not enter it, also while it is at work: a branch of the chat answers, which may only read and is put away whenever
 * it has. What comes of it is for the person to say: into the message box, a chat of its own, or gone.
 */
export function Aside({ chatId, agent }: { chatId: string; agent: string }) {
  const [kept, keep] = useAside(chatId);
  const chat = useChat(chatId);
  return kept && chat ? <SideChat key={kept.chatId} from={chatId} kept={kept} keep={keep} agent={agent} /> : null;
}

/** The core has the question: only what went with it is taken out of the field, and a quote only if no other came meanwhile. */
function went(from: string, going: NonNullable<KeptAside['going']>, sent: Draft, about = apart(going.text).about): void {
  const now = asideNow(from);
  // Closed in between.
  if (now?.going?.id !== going.id) return;
  takeOut(besideBox(from), sent);
  keepAside(from, { ...now, asked: going, going: null, about: now.about === about ? '' : now.about });
}

/** What this page is sending now. One that is not here and not with the core either never went. */
const sending = new Set<string>();

function SideChat({ from, kept, keep, agent }: { from: string; kept: KeptAside; keep(next: KeptAside | null): void; agent: string }) {
  const { chatId, about, asked, going = null } = kept;
  const main = useChat(from)!;
  const side = useChat(chatId);
  // With all lists here the store says so of every chat.
  const isGone = useIsAbsent(chatId) && !side;
  const { talk, why, isLoaded, older, loadOlder } = useSideTalk(chatId);
  const unanswered = useWaiting(chatId);
  const box = besideBox(from);
  const draft = useDraft(box);
  const isUploading = useUploads(box).length > 0;
  const { value: agents, error, again } = useAgentsAsked(main.projectId);
  const abilities = agents?.agents.find(({ id }) => id === main.adapter)?.abilities;
  const [isLeaving, setLeaving] = useState(false);
  const [isOver, setOver] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);

  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!kept.isCalled) return;
    field.current!.focus({ preventScroll: true });
    keep({ ...kept, isCalled: undefined });
  }, [kept.isCalled]);

  const isThere = (id: string) => talk.some(({ ids }) => ids.includes(id)) || side?.queue.some((one) => one.id === id) || unanswered.some(({ action, state }) => action.message.id === id && state !== 'refused');
  const isGoing = going !== null && sending.has(going.id);
  // The page was loaded anew while it went out: it has arrived, or its words are in the field still.
  const arrived = going === null || isGoing ? null : isThere(going.id) ? true : isGone || (side && isLoaded) ? false : null;
  useEffect(() => {
    if (arrived === true) went(from, going!, draft);
    else if (arrived === false) keep({ ...kept, going: null });
  }, [arrived]);

  const last = talk.at(-1);
  const newest = going ?? asked;
  const isOnItsWay = newest !== null && !talk.some(({ ids }) => ids.includes(newest.id));
  const isAtRest = side !== undefined && side.state !== 'working' && side.state !== 'asking' && !side.isBeginning;
  // Behind a Stop, for the plan, or because its agent could not begin: it is asked still, and goes on as in any chat.
  const isHeld = asked !== null && going === null && isAtRest && (side.goesOnAt !== undefined || (side.queueHeld && side.queue.length > 0));
  const isAnswered = asked !== null && going === null && !isHeld && isAtRest && !isOnItsWay && last?.turn.body.how !== 'running';

  // It has answered: out of the list, where it was only while it worked. The core does so itself, but not that of an older version on another machine.
  useEffect(() => {
    if (!isAnswered || isLeaving || !side?.isBeside || side.archivedAt !== null) return;
    void act({ type: 'seen', chatId }).catch(() => {});
    void act({ type: 'archive', chatId, archived: true }).catch(() => {});
  }, [isAnswered, isLeaving, chatId, side?.isBeside, side?.archivedAt]);
  // Somebody goes on in it elsewhere, as in any chat: then it is no longer for this place to end it.
  const isOwn = asked !== null && side !== undefined && !side.isBeside;
  useEffect(() => { if (isOwn) keep(null); }, [isOwn]);

  const mayRead = abilities?.permissions.includes('read');
  const isFenced = main.options.permission === 'fenced';
  // Beside a turn that runs nothing may be changed unasked. The core says so too.
  const isHarmless = isFenced || abilities?.permissions.some((one) => one === 'read' || one === 'ask' || one === 'plan');
  const isBlocked = (main.state === 'working' || main.state === 'asking') && isHarmless === false;
  const canAsk = !isEmpty(draft) && !isUploading && going === null && !isLeaving && !isBlocked && mayRead !== undefined && (asked === null || isAnswered);

  async function send(): Promise<void> {
    if (!canAsk) return;
    setTrouble(null);
    const question = draft.text.trim();
    const message = { id: newId(), text: (about ? quoted(about) : '') + question, files: draft.files };
    const now = { id: message.id, text: message.text };
    sending.add(now.id);
    keep({ ...kept, going: now });
    try {
      if (asked === null) {
        await act({ type: 'branch', chatId: from, itemId: null, newChatId: chatId, beside: true });
        await act({ type: 'name', chatId, title: t('chat.aside.title', { question: (question || draft.files[0]!.name).slice(0, 80) }) });
        // Behind a fence it may only read there, and any other mode would lead out.
        if (mayRead && !isFenced) await act({ type: 'change', chatId, options: { permission: 'read' } });
      }
      await act({ type: 'send', chatId, message, beside: true });
      went(from, now, draft, about);
    } catch (error) {
      dropWaiting(chatId, now.id);
      setTrouble((error as Error).message);
      const then = asideNow(from);
      if (then?.going?.id === now.id) keep({ ...then, going: null });
    }
    sending.delete(now.id);
  }

  const attempt = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      setTrouble((error as Error).message);
      setLeaving(false);
    }
  };
  const close = () => {
    dropUploads(box);
    writeDraft(box, () => ({ text: '', files: [] }));
    keep(null);
  };
  const drop = () => (isGone || (newest === null && !side) ? close() : setLeaving(true));
  // One that is on its way, or works, can go only when it has stopped.
  const mayGo = going === null && (asked === null || isAnswered || isHeld);
  useEffect(() => {
    if (!isLeaving || going !== null) return;
    void attempt(async () => {
      if (!mayGo) return act({ type: 'stop', chatId });
      if (side) await goes(chatId);
      close();
    });
  }, [isLeaving, mayGo, going]);
  const take = () =>
    attempt(async () => {
      putBehind(from, talk.map(({ text, answer }) => quoted([apart(text).question, answer].filter(Boolean).join('\n\n'))).join(''));
      await goes(chatId);
      close();
    });
  const open = () =>
    attempt(async () => {
      // Also of one that still answers: from here on it is a chat like the others.
      await act({ type: 'archive', chatId, archived: false });
      close();
      go({ view: 'chat', chatId });
    });

  const holdsFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');
  function onPaste(event: ClipboardEvent): void {
    const files = [...event.clipboardData.files];
    // A table out of an office program comes as text and as a picture: the text is what is meant.
    if (files.length === 0 || event.clipboardData.getData('text/plain')) return;
    event.preventDefault();
    addFiles(box, from, files);
  }
  const label = t(newest ? 'chat.aside.more' : 'chat.aside.field');
  return (
    <section
      // A file dropped here is not for the chat below.
      className="aside" aria-label={t('chat.aside.name')} data-chat={chatId} data-over={isOver || undefined}
      onDragOver={(event) => { if (holdsFiles(event)) { event.preventDefault(); setOver(true); } }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(event) => { setOver(false); if (holdsFiles(event)) { event.preventDefault(); addFiles(box, from, [...event.dataTransfer.files]); } }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        // A slip of the finger takes no words away, nor does the key that ends a word of an input method. The cross does.
        if (!confirmsWord(event.nativeEvent) && newest === null && isEmpty(draft) && !isUploading) drop();
      }}
    >
      <header>
        <h2>{t('chat.aside.name')}</h2>
        <Button icon={X} hint={t('chat.close')} onPress={drop} />
      </header>
      {newest && (
        <Said asked={isOnItsWay ? newest : null} talk={talk} isAnswered={isAnswered || isHeld}>
          {isHeld ? <Held chat={side} why={why} agent={agent} /> : !isAnswered && !isGone && <p className="works"><ThinkingLoader phase={t(side?.state === 'asking' ? 'chat.aside.waits' : 'chat.aside.works', { agent })} end={!isOnItsWay && last && <Clock since={last.turn.at} />} /></p>}
          {older === 'failed' && <Notice level="trouble">{t('chat.olderFailed')} <Button kind="bare" label={t('state.tryAgain')} onPress={() => loadOlder()} /></Notice>}
        </Said>
      )}
      {about && <blockquote dir="auto">{about}</blockquote>}
      <Attachments name={box} chatId={from} canSee={abilities?.images ?? true} agent={agent} />
      <form onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <AddFiles name={box} chatId={from} />
        <textarea
          ref={field} rows={newest ? 1 : 2} value={draft.text} readOnly={isGoing} aria-label={label} placeholder={isOver ? t('box.drop') : label} dir="auto"
          onChange={(event) => { const text = event.target.value; writeDraft(box, (now) => ({ ...now, text })); }} onPaste={onPaste}
          onKeyDown={(event) => { if (sendsWords(event.nativeEvent)) { event.preventDefault(); void send(); } }}
        />
        <Button icon={CornerDownLeft} hint={t('chat.aside.ask')} off={!canAsk} busy={isGoing && t('chat.aside.asking')} onPress={send} />
      </form>
      {error && !agents
        ? <Notice level="trouble">{t('chat.couldNot', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>
        : (newest === null || isBlocked) && <p>{t(isBlocked ? 'chat.aside.busy' : mayRead === undefined ? 'desk.looking' : mayRead ? 'chat.aside.note' : 'chat.aside.noteMay')}</p>}
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t('chat.couldNot', { why: trouble })}</Notice>}
      {newest && (
        <footer>
          <Button label={t('chat.aside.take')} off={!isAnswered || !last?.answer} onPress={take} />
          <Button kind="bare" icon={ExternalLink} label={t('chat.aside.keep')} off={isGone || going !== null} onPress={open} />
          <Button kind="bare" icon={Trash2} label={t('chat.aside.drop')} busy={isLeaving && t('chat.aside.dropping')} onPress={drop} />
        </footer>
      )}
      {newest && !isAnswered && !isHeld && !isGone && <Fuse working />}
    </section>
  );
}

/** Why it waits, as the message box of a chat says it, with what lets it go. */
function Held({ chat: { id: chatId, goesOnAt }, why, agent }: { chat: ChatLine; why: string | null; agent: string }) {
  return (
    <>
      {why && <p>{why}</p>}
      {goesOnAt !== undefined
        ? <p>{t('box.limitGoesOn', { agent, time: moment(goesOnAt) })}</p>
        : <p>{t('box.held')} <Button onPress={() => act({ type: 'queue-go-on', chatId })} label={t('box.goOn')} /></p>}
    </>
  );
}

interface Exchange { turn: ItemOf<'turn'>; /** Of the messages that asked. */ ids: string[]; text: string; files: ItemOf<'words'>['body']['files']; answer: string }
/** What was asked here and answered, without what came along from the chat it stands beside. `why`: what was said last of a question that did not go. */
function useSideTalk(chatId: string) {
  const from = useChat(chatId)?.cameFrom?.itemId;
  const { rows, isLoaded, isComplete, older, loadOlder } = useChatRows(chatId);
  const began = from ? rows.findIndex(({ itemId }) => itemId === from) : -1;
  // An answer for which many files were read has pushed the earlier ones out of the first page.
  useEffect(() => { if (from && rows.length > 0 && began < 0 && !isComplete && older === 'idle') loadOlder(); }, [from, rows, began, isComplete, older]);
  const told = useMemo(() => {
    if (from === undefined) return { talk: [], why: null };
    const own = rows.slice(began + 1);
    const words = (turn: string, who: 'person' | 'agent') => own.filter((row): row is ItemOf<'words'> => row.kind === 'words' && row.turnId === turn && row.parent === null && row.body.who === who);
    const talk: Exchange[] = [];
    for (const turn of own.filter((row) => row.kind === 'turn')) {
      const asked = words(turn.itemId, 'person').filter(({ body }) => body.from !== 'app');
      const answer = words(turn.itemId, 'agent').map(({ body }) => body.text.trim()).join('\n\n');
      const before = talk.at(-1);
      // It goes on with the same question, as after the limit of a plan.
      if (asked.length === 0 && before) talk[talk.length - 1] = { ...before, turn, answer: [before.answer, answer].filter(Boolean).join('\n\n') };
      else talk.push({ turn, ids: asked.flatMap(({ itemId, body }) => [itemId, body.messageId ?? itemId]), text: asked.map(({ body }) => body.text).join('\n\n'), files: asked.flatMap(({ body }) => body.files), answer });
    }
    const end = own.at(-1);
    return { talk, why: end?.kind === 'said' && end.body.level === 'warning' ? end.body.text : null };
  }, [rows, from, began]);
  return { ...told, isLoaded, older, loadOlder };
}

function Said({ asked, talk, isAnswered, children }: { asked: KeptAside['asked']; talk: Exchange[]; isAnswered: boolean; children: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  const placed = useRef({ question: '', at: 0 });
  const newest = asked?.id ?? talk.at(-1)?.ids[0] ?? '';
  // The newest question goes up to the edge as its answer grows, and stays there, unless a hand has scrolled meanwhile.
  useLayoutEffect(() => {
    const box = list.current!;
    if (placed.current.question === newest && Math.abs(box.scrollTop - placed.current.at) > 2) return;
    const question = [...box.querySelectorAll('h3')].at(-1);
    if (question) box.scrollTop += question.getBoundingClientRect().top - box.getBoundingClientRect().top;
    placed.current = { question: newest, at: box.scrollTop };
  }, [newest, talk]);
  return (
    <div className="says" ref={list} tabIndex={0} role="region" aria-label={t('chat.aside.answer')} aria-live={isAnswered ? 'polite' : undefined}>
      {talk.map(({ turn, text, files, answer }, index) => {
        const grows = index === talk.length - 1 && !asked && !isAnswered;
        return (
          <article key={turn.itemId}>
            <Question text={text} /><Attached files={files} />
            {answer ? <Prose text={answer} grows={grows} /> : !grows && <p>{turn.body.error?.text ?? t('chat.aside.nothing')}</p>}
          </article>
        );
      })}
      {asked && <article><Question text={asked.text} /></article>}
      {children}
    </div>
  );
}
function Question({ text }: { text: string }) {
  const { about, question } = apart(text);
  return <>{about && <blockquote dir="auto">{about}</blockquote>}<h3 dir="auto">{question}</h3></>;
}
