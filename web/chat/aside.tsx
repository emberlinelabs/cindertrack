import { CornerDownLeft, ExternalLink, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ItemOf } from '../../protocol/items.ts';
import { newId } from '../../protocol/ids.ts';
import { idBeside } from '../../protocol/machines.ts';
import { confirmsWord, sendsWords } from '../files/match.ts';
import { go } from '../frame/place.ts';
import { act } from '../live/act.ts';
import { useChat, useChatRows } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Fuse } from '../parts/fuse.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { useAgentsAsked } from './asked.ts';
import { useAside, type KeptAside } from './asides.ts';
import { Clock } from './clock.tsx';
import { putBehind } from './draft.ts';
import { Prose } from './markdown.tsx';
import { quoted } from './quote.tsx';
import './aside.css';

/** Only a chat that was put away can go for good. Should that be refused, it stays among those that were put away. */
async function goes(chatId: string): Promise<void> {
  await act({ type: 'archive', chatId, archived: true });
  void act({ type: 'delete', chatId }).catch(() => {});
}

/**
 * A question about the chat that does not enter it: a branch of the chat answers, which may only read, and is put away as soon as it has. What
 * comes of it is for the person to say: into the message box, a chat of its own, or gone.
 */
export function Aside({ chatId, agent }: { chatId: string; agent: string }) {
  const [kept, keep] = useAside(chatId);
  const chat = useChat(chatId);
  if (!kept || !chat) return null;
  return kept.chatId ? <Answered key={kept.chatId} from={chatId} kept={kept} agent={agent} onClose={() => keep(null)} /> : <Asking from={chatId} kept={kept} keep={keep} />;
}

function Asking({ from, kept, keep }: { from: string; kept: KeptAside; keep(next: KeptAside | null): void }) {
  const chat = useChat(from)!;
  const { value: agents, error, again } = useAgentsAsked(chat.projectId);
  /** Undefined while nobody knows. Nothing is asked then: the branch has what the chat may do, until it is told to only read. */
  const mayRead = agents?.agents.find(({ id }) => id === chat.adapter)?.abilities.permissions.includes('read');
  const [isGoing, setGoing] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current!.focus({ preventScroll: true }), []);
  const isBusy = chat.state === 'working' || chat.state === 'asking';
  async function send(): Promise<void> {
    const question = kept.question.trim();
    if (!question || isGoing || isBusy || mayRead === undefined) return;
    setGoing(true);
    setTrouble(null);
    const chatId = idBeside(from, newId());
    try {
      await act({ type: 'branch', chatId: from, itemId: null, newChatId: chatId, beside: true });
      await act({ type: 'name', chatId, title: t('chat.aside.title', { question: question.slice(0, 80) }) });
      if (mayRead) await act({ type: 'change', chatId, options: { permission: 'read' } });
      await act({ type: 'send', chatId, message: { id: newId(), text: (kept.about ? quoted(kept.about) : '') + question, files: [] } });
      keep({ ...kept, question, chatId });
    } catch (error) {
      setTrouble((error as Error).message);
      setGoing(false);
    }
  }
  return (
    <section
      className="aside" aria-label={t('chat.aside.name')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        // A slip of the finger takes no words away, nor does the key that ends a word of an input method. The cross does.
        if (!confirmsWord(event.nativeEvent) && !kept.question.trim()) keep(null);
      }}
    >
      <Top onClose={() => keep(null)} />
      {kept.about && <blockquote dir="auto">{kept.about}</blockquote>}
      <form onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <textarea
          // The answer takes the place of the field: what is written while the question is on its way would be lost.
          ref={field} rows={2} value={kept.question} readOnly={isGoing} aria-label={t('chat.aside.field')} placeholder={t('chat.aside.field')} dir="auto"
          onChange={(event) => keep({ ...kept, question: event.target.value })}
          onKeyDown={(event) => { if (sendsWords(event.nativeEvent)) { event.preventDefault(); void send(); } }}
        />
        <Button icon={CornerDownLeft} hint={t('chat.aside.ask')} off={!kept.question.trim() || isBusy || mayRead === undefined} busy={isGoing && t('chat.aside.asking')} onPress={send} />
      </form>
      {error && !agents
        ? <Notice level="trouble">{t('chat.couldNot', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>
        : <p>{t(isBusy ? 'chat.aside.busy' : mayRead === undefined ? 'desk.looking' : mayRead ? 'chat.aside.note' : 'chat.aside.noteMay')}</p>}
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t('chat.couldNot', { why: trouble })}</Notice>}
    </section>
  );
}

const Top = ({ onClose }: { onClose(): void }) => (
  <header>
    <h2>{t('chat.aside.name')}</h2>
    <Button icon={X} hint={t('chat.close')} onPress={onClose} />
  </header>
);

function Answered({ from, kept, agent, onClose }: { from: string; kept: KeptAside; agent: string; onClose(): void }) {
  const chatId = kept.chatId!;
  const chat = useChat(chatId);
  const { rows } = useChatRows(chatId);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [isLeaving, setLeaving] = useState(false);
  const answer = useMemo(() => {
    const last = rows.findLast((row): row is ItemOf<'turn'> => row.kind === 'turn');
    const asked = rows.findLast((row) => row.kind === 'words' && row.body.who === 'person');
    // Until its own turn has begun, the last one is that of the chat it came from.
    if (!last || !asked || asked.turnId !== last.itemId) return null;
    return { turn: last, words: rows.filter((row): row is ItemOf<'words'> => row.kind === 'words' && row.turnId === last.itemId && row.parent === null && row.body.who === 'agent') };
  }, [rows]);
  const isAsked = answer !== null && rows.some((row) => row.kind === 'words' && row.turnId === answer.turn.itemId && row.body.who === 'person' && row.body.text.trimEnd().endsWith(kept.question));
  const isOver = isAsked && answer.turn.body.how !== 'running' && chat?.state !== 'working' && chat?.state !== 'asking';
  const text = isAsked ? answer.words.map(({ body }) => body.text.trim()).join('\n\n') : '';

  // It has answered: out of the list, where it was only while it worked.
  useEffect(() => {
    if (!isOver || isLeaving) return;
    void act({ type: 'seen', chatId }).catch(() => {});
    void act({ type: 'archive', chatId, archived: true }).catch(() => {});
  }, [isOver, isLeaving, chatId]);

  const attempt = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      setTrouble((error as Error).message);
    }
  };
  const drop = () =>
    attempt(async () => {
      setLeaving(true);
      if (!isOver) return act({ type: 'stop', chatId });
      await goes(chatId);
      onClose();
    });
  // One that was stopped can go only when it has stopped.
  const wasStopped = useRef(false);
  useEffect(() => {
    if (isLeaving && !isOver) wasStopped.current = true;
    if (isLeaving && isOver && wasStopped.current) void attempt(async () => { await goes(chatId); onClose(); });
  }, [isLeaving, isOver]);
  const take = () =>
    attempt(async () => {
      putBehind(from, quoted(`${kept.question}\n\n${text}`));
      await goes(chatId);
      onClose();
    });
  const open = () =>
    attempt(async () => {
      // Also of one that still answers: from here on it is a chat like the others.
      await act({ type: 'archive', chatId, archived: false });
      onClose();
      go({ view: 'chat', chatId });
    });
  return (
    <section className="aside" aria-label={t('chat.aside.name')}>
      <Top onClose={drop} />
      <h3 dir="auto">{kept.question}</h3>
      <div className="says" tabIndex={0} role="region" aria-label={t('chat.aside.answer')} aria-live={isOver ? 'polite' : undefined}>
        {text ? <Prose text={text} grows={!isOver} /> : isOver && <p>{answer.turn.body.error?.text ?? t('chat.aside.nothing')}</p>}
        {!isOver && <p className="works">{t(chat?.state === 'asking' ? 'chat.aside.waits' : 'chat.aside.works', { agent })} {answer && isAsked && <Clock since={answer.turn.at} />}</p>}
      </div>
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t('chat.couldNot', { why: trouble })}</Notice>}
      <footer>
        <Button label={t('chat.aside.take')} off={!isOver || !text} onPress={take} />
        <Button kind="bare" icon={ExternalLink} label={t('chat.aside.keep')} onPress={open} />
        <Button kind="bare" icon={Trash2} label={t('chat.aside.drop')} busy={isLeaving && t('chat.aside.dropping')} onPress={drop} />
      </footer>
      {!isOver && <Fuse working />}
    </section>
  );
}
