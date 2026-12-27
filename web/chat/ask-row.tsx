import { ClipboardList, MessageCircleQuestion, ShieldCheck, ShieldX } from 'lucide-react';
import { memo } from 'react';
import type { Answer, Ask } from '../../protocol/events.ts';
import type { ItemOf } from '../../protocol/items.ts';
import { visible } from '../../protocol/visible.ts';
import { asksParent } from '../crew/state.ts';
import { useChat } from '../live/use-store.ts';
import { said, t, withMore } from '../words/words.ts';
import { sentenceOf } from './act-words.ts';
import { repliesTo } from './asks.ts';
import { ActLine } from './act-row.tsx';
import { useChatPlace } from './chat-place.tsx';
import type { Entry } from './entries.ts';
import { Prose } from './markdown.tsx';
import { wantsOf } from './permission.tsx';
import { LastingAnswer } from './undo-rule.tsx';
import './ask-row.css';

type AskRow = ItemOf<'ask'>;

/** What a question was and what was answered. One that is still open is answered over the message box; here it says that it waits. */
export const Asking = memo(function Asking({ entry, isOpen, onOpen }: { entry: Extract<Entry, { kind: 'row' }>; isOpen: boolean; onOpen(): void }) {
  const { agent, chatId } = useChatPlace();
  const chat = useChat(chatId);
  const row = entry.item as AskRow;
  const { ask, answer, state, by } = row.body;
  const device = by && state === 'answered' ? <span className="by">{t('ask.answeredBy', { device: by })}</span> : null;

  if (ask.kind === 'permission') {
    const isYes = answer?.kind === 'choice' && ask.choices.find(({ id }) => id === answer.choiceId)?.allows === true;
    const Icon = isYes ? ShieldCheck : ShieldX;
    const about = { ...row, kind: 'act', body: { act: ask.act, state: 'running', endedAt: null } } as ItemOf<'act'>;
    return (
      <div className="mark-line">
        <Icon aria-hidden />
        <div>
          <p>
            {state === 'open' ? sentenceOf(about, true) : <bdi className="asked-for">{withMore(t(isYes ? 'act.allowed' : state === 'gone' ? 'act.lapsed' : 'act.refused'), visible(wantsOf(ask.act).what))}</bdi>}
            {answer?.kind === 'choice' && answer.note && <span><bdi>{said(answer.note)}</bdi></span>}
            {device}
          </p>
          <LastingAnswer chatId={chatId} body={row.body} />
        </div>
      </div>
    );
  }
  if (ask.kind === 'plan') {
    const agreed = answer?.kind === 'plan' ? answer.agreed : null;
    return (
      <div className="ask-row">
        <ActLine icon={<ClipboardList aria-hidden />} isOpen={isOpen} onOpen={onOpen} end={agreed === null ? t(state === 'open' ? 'state.asking' : 'ask.gone') : t(agreed ? 'act.agreed' : 'act.sentBack')}>
          {t('ask.plan', { agent })}
        </ActLine>
        {isOpen && <Prose text={ask.text} />}
        {answer?.kind === 'plan' && answer.note && <p className="answer" dir="auto">{answer.note}</p>}
      </div>
    );
  }
  const all = asked(ask, answer);
  const noAnswer = state === 'answered' ? 'ask.did.skipped' : state === 'gone' ? 'act.lapsed' : chat && asksParent(chat) ? 'crew.asksParent' : 'state.asking';
  return (
    <div className="ask-row">
      <div className="mark-line">
        <MessageCircleQuestion aria-hidden />
        <div>
          {all.map(({ question, reply }, index) => (
            <div key={index}>
              <p dir="auto">{question}</p>
              {reply ? <p className="answer" dir="auto">{reply}</p> : <p className="by">{t(noAnswer)}</p>}
            </div>
          ))}
          {all.some(({ reply }) => reply) && device}
        </div>
      </div>
    </div>
  );
});

function asked(ask: Extract<Ask, { kind: 'question' | 'form' }>, answer: Answer | null): { question: string; reply: string | null }[] {
  if (ask.kind === 'form') return [{ question: `${ask.server}: ${ask.text}`, reply: answer?.kind === 'form' ? t(answer.sent ? 'chat.formSent' : 'act.refused') : null }];
  return repliesTo(ask, answer);
}
