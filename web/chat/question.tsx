import { useRef, type ReactNode } from 'react';

import type { Ask } from '../../protocol/events.ts';
import { AskedText } from '../parts/asked-text.tsx';
import { Button } from '../parts/button.tsx';
import { Options } from '../parts/options.tsx';
import { OwnWords } from '../parts/own-words.tsx';
import { t } from '../words/words.ts';
import type { AnswerProps } from './ask-card.tsx';
import { useUnsent } from './asks.ts';
import { AddFiles, Attachments } from './attachments.tsx';
import { useDraft } from './draft.ts';
import { OnePress } from './one-press.tsx';
import { isOnePress, suggestedIn } from './suggested.ts';
import { addFiles } from './uploads.ts';

type Questions = Extract<Ask, { kind: 'question' }>;
interface Half {
  step: number;
  options: Record<string, string[]>;
  texts: Record<string, string>;
  /** All that was typed, for the message box if the question goes away. */
  words: string;
}

/** One question after the other. The only one is answered by the press on an answer, unless several may be chosen or there is something to see first. */
export function QuestionAnswers({ ask, name, busy, along, agent, secrets, onSecrets, onAnswer, onLook }: AnswerProps<Questions> & { secrets: Record<string, string>; onSecrets(secrets: Record<string, string>): void }): ReactNode {
  const [half, setHalf] = useUnsent<Half>(name, { step: 0, options: {}, texts: {}, words: '' });
  const hasFiles = useDraft(along.name).files.length > 0;
  /** The next question takes the focus: the button that was pressed goes with the one before. */
  const isTurned = useRef(false);
  const { questions, from } = ask;
  const step = Math.min(half.step, questions.length - 1);
  const question = questions[step];
  if (!question) return <div className="answers"><Button off={busy} onPress={() => onAnswer({ kind: 'replies', replies: {} })} label={t('ask.skip')} /></div>;

  if (isOnePress(questions)) return <OnePress questions={questions} name={name} off={busy} onAnswer={onAnswer} />;

  const { id, options, many, free, secret } = question;
  const isOnly = questions.length === 1;
  const isLast = step === questions.length - 1;
  /** A press on an answer sends it. */
  const isDirect = isOnly && !many && !question.commands && options.every(({ picture }) => !picture);
  const chosen = half.options[id] ?? suggestedIn(question);
  const due = suggestedIn(question)[0] ?? options[0]?.id;
  const typed = (secret ? secrets[id] : half.texts[id]) ?? '';
  const hasText = free || options.length === 0;

  function send(last: Half): void {
    const replies = Object.fromEntries(questions.flatMap((one) => {
      const text = ((one.secret ? secrets[one.id] : last.texts[one.id]) ?? '').trim();
      const picked = last.options[one.id] ?? suggestedIn(one);
      return picked.length || text ? [[one.id, { options: picked, ...(text && { text }) }]] : [];
    }));
    // Nothing at all would say that the question was passed over.
    onAnswer({ kind: 'replies', replies: hasFiles && Object.keys(replies).length === 0 ? { [id]: { options: [] } } : replies });
  }
  function turnTo(next: Half, to: number): void {
    isTurned.current = true;
    setHalf({ ...next, step: to });
    onLook?.(questions[to]!.id, next.options[questions[to]!.id]?.at(-1));
  }
  const go = (next: Half) => (isLast ? send(next) : turnTo(next, step + 1));
  function pick(optionId: string): void {
    const picked = many ? (chosen.includes(optionId) ? chosen.filter((one) => one !== optionId) : [...chosen, optionId]) : [optionId];
    // One choice takes the place of own words: both together would say two things.
    const next = { ...half, options: { ...half.options, [id]: picked }, ...(!many && { texts: { ...half.texts, [id]: '' } }) };
    if (picked.includes(optionId)) onLook?.(id, optionId);
    if (isDirect) onAnswer({ kind: 'replies', replies: { [id]: { options: picked } } }, half.words);
    else setHalf(next);
  }
  function write(text: string): void {
    if (secret) return onSecrets({ ...secrets, [id]: text });
    const texts = { ...half.texts, [id]: text };
    setHalf({ ...half, texts, words: Object.values(texts).filter(Boolean).join('\n'), ...(!many && text && { options: { ...half.options, [id]: [] } }) });
  }
  /** Own words, or files alone: what is recommended goes only where it is pressed. */
  const sendOwn = () => onAnswer({ kind: 'replies', replies: { [id]: { options: [], ...(typed.trim() && { text: typed.trim() }) } } });
  const isOwn = typed.trim() !== '' || hasFiles;
  const isAnswered = chosen.length > 0 || isOwn;
  const files = from !== 'app' && <AddFiles {...along} />;
  const skip = from !== 'app' && <Button kind="bare" off={busy} onPress={() => onAnswer({ kind: 'replies', replies: {} }, half.words)} label={t('ask.skip')} />;

  return (
    <div className="question" key={id} tabIndex={-1} ref={(element) => { if (element && isTurned.current) { isTurned.current = false; element.focus(); } }}>
      {!isOnly && <p className="step">{t('ask.step', { step: step + 1, count: questions.length })}{question.label && <> <bdi>{question.label}</bdi></>}</p>}
      <AskedText text={question.text} isOnly={isOnly} rolls />
      {secret && <p className="note">{t('ask.secretNote')}</p>}
      {(options.length > 0 || hasText) && (
        <Options about={question.text} options={options} chosen={isDirect ? undefined : chosen} many={many} isCode={question.commands} due={due} advised={many ? [] : suggestedIn(question)} off={busy} onPick={pick}>
          {hasText && (
            <OwnWords label={options.length ? t('ask.otherAnswer') : question.text} hint={t(options.length ? 'ask.otherAnswer' : 'ask.yourAnswer')} value={typed} secret={secret} off={busy} canSend={isDirect && isOwn} onFiles={(files) => addFiles(along.name, along.chatId, files)} onChange={write} onSend={() => (isDirect ? sendOwn() : go(half))}>
              {files}
              {isDirect && skip}
            </OwnWords>
          )}
        </Options>
      )}
      <Attachments {...along} canSee agent={agent} />
      {!(isDirect && hasText) && (
        <div className="answers">
          {!hasText && files}
          {skip}
          {step > 0 && <Button off={busy} onPress={() => turnTo(half, step - 1)} label={t('ask.before')} />}
          {!isDirect && <Button kind="main" off={busy || (!isAnswered && isLast && isOnly)} onPress={() => go(half)} label={t(isLast ? 'ask.send' : 'ask.next')} />}
        </div>
      )}
    </div>
  );
}
