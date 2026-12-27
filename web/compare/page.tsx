import { Archive } from 'lucide-react';
import { useMemo } from 'react';
import { z } from 'zod';
import type { ChatLine } from '../../protocol/wire.ts';
import { useFolderChanges } from '../changes/changes-here.ts';
import { Prose } from '../chat/markdown.tsx';
import { ChatPlaceContext, useChatPlace } from '../chat/chat-place.tsx';
import { tookOf, turnReader, type Turn } from '../chat/turns.ts';
import { stateOf } from '../crew/state.ts';
import { addressOf } from '../frame/place.ts';
import { Talk } from '../frame/shell.tsx';
import { knownOf } from '../goals/facts.ts';
import { HomeBar } from '../goals/home-bar.tsx';
import { LandBar } from '../goals/land-bar.tsx';
import { archive } from '../list/own.ts';
import { useAsked } from '../live/use-asked.ts';
import { useChatRows, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Counts } from '../parts/counts.tsx';
import { Logo } from '../parts/logo.tsx';
import { Notice } from '../parts/notice.tsx';
import { moneyOf } from '../stats/numbers.ts';
import { facts, share, short, t, took } from '../words/words.ts';
import './page.css';

/** The name of a chat begins with that of its model, set when it began; one that was named anew may be any. */
const modelIn = ({ title }: ChatLine) => title.split(': ')[0]!;
const wordsIn = ({ title }: ChatLine) => title.split(': ').slice(1).join(': ') || title;

/** Chats that got the same words, one beside the other: what each answered and changed, what is proven of it, and what it took. */
export function Compare({ id }: { id: string }) {
  const { chats, goals } = useLists();
  const all = chats.filter((chat) => chat.compared === id).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  const there = all.filter((chat) => chat.archivedAt === null);
  // It came home, so its folder is gone.
  const taken = all.find((chat) => goals.some((goal) => goal.leadChatId === chat.id && goal.state === 'done'));
  const others = taken ? there.filter((chat) => chat !== taken) : [];
  return (
    <Talk head={<h1><bdi>{all[0] ? wordsIn(all[0]) : t('compare.name')}</bdi></h1>}>
      <div className="compare-page">
        {taken && (
          <Notice level="info">
            {t('compare.taken', { name: modelIn(taken) })} {others.length > 0 && <Button icon={Archive} label={t('compare.putAway', { count: others.length })} onPress={async () => { for (const chat of others) await archive(chat.id); }} />}
          </Notice>
        )}
        {there.length === 0 ? <p className="hollow">{t('compare.gone')}</p> : <div className="compare">{there.map((chat) => <One key={chat.id} chat={chat} isOver={taken !== undefined} />)}</div>}
      </div>
    </Talk>
  );
}

const SpentSchema = z.object({ used: z.number().nullable(), paid: z.number().nullable().optional() });
const spent = (turns: Turn[]) => turns.reduce((sum, { row }) => sum + (row ? Object.values(row.body.used).reduce((all, one) => all + one, 0) : 0), 0);
const worked = (turns: Turn[]) => turns.reduce((sum, { row, items, pauses }) => sum + (row && row.body.how !== 'running' ? tookOf(row, items, pauses) : 0), 0);

function One({ chat, isOver }: { chat: ChatLine; isOver: boolean }) {
  const { id, projectId } = chat;
  const { rows } = useChatRows(id);
  const read = useMemo(() => turnReader(false), []);
  const turns = read(rows);
  const goal = useLists().goals.find((one) => one.leadChatId === id && one.state !== 'dropped');
  const { changes } = useFolderChanges({ projectId, chatId: id }, { chat: id });
  const files = changes?.state === 'here' ? changes.files : [];
  const { value: cost } = useAsked(SpentSchema, `/api/chats/${encodeURIComponent(id)}/goals`, `${chat.changedAt}`);
  const answer = rows.findLast((row) => row.kind === 'words' && row.body.who === 'agent' && !row.parent && row.body.text.trim() !== '');
  const place = useChatPlace();
  const here = useMemo(() => ({ ...place, projectId, folder: chat.folder, adapter: chat.adapter }), [place, projectId, chat.folder, chat.adapter]);
  const isAtWork = chat.state === 'working' || chat.state === 'asking';
  return (
    <article className="compare-one" aria-label={modelIn(chat)}>
      <header><Logo of={chat.adapter} /><h2><a href={addressOf({ view: 'chat', chatId: id })}><bdi>{modelIn(chat)}</bdi></a></h2><span role="status">{stateOf(chat)}</span></header>
      <dl>
        <dt>{t('compare.changes')}</dt>
        <dd><a href={addressOf({ view: 'changes', chatId: id })}>{t('file.count', { count: files.length })}</a> {files.length > 0 && <Counts added={files.reduce((sum, { added }) => sum + (added ?? 0), 0)} removed={files.reduce((sum, { removed }) => sum + (removed ?? 0), 0)} />}</dd>
        <dt>{t('compare.proof')}</dt><dd>{(goal && knownOf(goal)) || t('compare.noProof')}</dd>
        <dt>{t('compare.time')}</dt><dd>{isAtWork ? '…' : took(worked(turns))}</dd>
        <dt>{t('compare.cost')}</dt>
        <dd>{facts(t('compare.tokens', { count: short(spent(turns)) }), cost?.used != null && t('goal.share', { share: share(cost.used) }), cost?.paid != null && t('goal.paid', { price: moneyOf(cost.paid) }))}</dd>
      </dl>
      <div className="compare-answer wrote" tabIndex={0} role="region" aria-label={t('compare.answer')}>
        {answer?.kind === 'words' && <ChatPlaceContext value={here}><Prose text={answer.body.text} /></ChatPlaceContext>}
      </div>
      <div className="compare-take">
        {!isOver && (goal ? <LandBar goalId={goal.id} /> : <HomeBar chatId={id} stamp={files.map(({ mark }) => mark).join()} name={t('compare.take')} />)}
      </div>
    </article>
  );
}
