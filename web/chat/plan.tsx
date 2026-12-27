import { useRef, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import type { Ask } from '../../protocol/events.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import type { AnswerProps } from './ask-card.tsx';
import { useUnsent } from './asks.ts';
import { AddFiles, Attachments } from './attachments.tsx';
import { draftOf } from './draft.ts';
import { Link } from './markdown.tsx';
import { addFiles } from './uploads.ts';
import { WordsInstead } from './words-instead.tsx';

/** Nothing of a stranger's text loads by itself, and a link says where it leads. */
const quiet = { img: ({ alt }: { alt?: string }) => <>{alt}</>, a: Link };

/** `isAbove`: the plan stands in the talk already, right above. */
export function PlanAnswers({ ask, name, busy, along, agent, onAnswer, isAbove }: AnswerProps<Extract<Ask, { kind: 'plan' }>> & { isAbove: boolean }): ReactNode {
  const [{ words }, setWords] = useUnsent(name, { words: '' });
  const note = words.trim();
  const answers = useRef<HTMLDivElement>(null);
  function sendBack(): void {
    // Without a word the agent would not know what to change.
    if (!note && draftOf(along.name).files.length === 0) return answers.current!.querySelector<HTMLElement>('.instead')!.focus();
    onAnswer({ kind: 'plan', agreed: false, ...(note && { note }) });
  }
  return (
    <>
      {!isAbove && <div className="plan" dir="auto" tabIndex={0} role="region" aria-label={t('ask.fields')}><Markdown remarkPlugins={[remarkGfm]} components={quiet}>{ask.text}</Markdown></div>}
      <Attachments {...along} canSee agent={agent} />
      <div className="answers" ref={answers}>
        <AddFiles {...along} />
        <WordsInstead label={t('ask.changeWhat')} hint={t('ask.changeWhat')} value={words} off={busy} onFiles={(files) => addFiles(along.name, along.chatId, files)} onChange={(next) => setWords({ words: next })} onSend={() => onAnswer({ kind: 'plan', agreed: false, note })} />
        <Button off={busy} onPress={sendBack} label={t('ask.sendBack')} />
        <Button kind="main" off={busy} onPress={() => onAnswer({ kind: 'plan', agreed: true }, words)} label={t('ask.accept')} />
      </div>
    </>
  );
}
