import { useRef, type ReactNode } from 'react';

import type { Ask } from '../../protocol/events.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import type { AnswerProps } from './ask-card.tsx';
import { useUnsent } from './asks.ts';
import { AddFiles, Attachments } from './attachments.tsx';
import { useDraft } from './draft.ts';
import { OnePress, Options } from './one-press.tsx';
import { isOnePress, suggestedIn } from './suggested.ts';
import { addFiles } from './uploads.ts';
import { WordsInstead } from './words-instead.tsx';

type Questions = Extract<Ask, { kind: 'question' }>;
interface Half {
  step: number;
  options: Record<string, string[]>;
  texts: Record<string, string>;
  /** All that was typed, for the message box if the question goes away. */
  words: string;
}

/** One question after the other; the only one is answered by the press on a button where its choices are no more than a word each. */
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
  /** Buttons in place of a list. */
  const isPlain = isOnly && !many && options.every(({ note, label }) => !note && label.length <= 40);
  const chosen = half.options[id] ?? suggestedIn(question);
  /** The one that is due among the buttons. */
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
    // A button sends, a round choice only chooses: a slip can still be taken back.
    if (isPlain) send(next);
    else setHalf(next);
  }
  function write(text: string): void {
    if (secret) return onSecrets({ ...secrets, [id]: text });
    const texts = { ...half.texts, [id]: text };
    setHalf({ ...half, texts, words: Object.values(texts).filter(Boolean).join('\n'), ...(!many && text && { options: { ...half.options, [id]: [] } }) });
  }
  const isAnswered = chosen.length > 0 || typed.trim() !== '' || hasFiles;

  return (
    <div className="question" key={id} tabIndex={-1} ref={(element) => { if (element && isTurned.current) { isTurned.current = false; element.focus(); } }}>
      {!isOnly && <p className="step">{t('ask.step', { step: step + 1, count: questions.length })}{question.label && <> <bdi>{question.label}</bdi></>}</p>}
      <p className="asked" data-only={isOnly || undefined}><bdi>{question.text}</bdi></p>
      {options.length > 0 && !isPlain && (
        <Options question={question} chosen={chosen} off={busy} onPick={pick} />
      )}
      {secret && <p className="note">{t('ask.secretNote')}</p>}
      <Attachments {...along} canSee agent={agent} />
      <div className="answers">
        {from !== 'app' && <AddFiles {...along} />}
        {hasText && (
          <WordsInstead label={options.length ? t('ask.otherAnswer') : question.text} hint={options.length ? t('ask.otherAnswer') : ''} value={typed} secret={secret} off={busy} onFiles={(files) => addFiles(along.name, along.chatId, files)} onChange={write} onSend={() => go(half)} />
        )}
        {from !== 'app' && <Button kind="bare" off={busy} onPress={() => onAnswer({ kind: 'replies', replies: {} }, half.words)} label={t('ask.skip')} />}
        {step > 0 && <Button off={busy} onPress={() => turnTo(half, step - 1)} label={t('ask.before')} />}
        {isPlain && options.toReversed().map((option) => (
          <Button key={option.id} kind={option.id === due && !typed && !hasFiles ? 'main' : 'plain'} off={busy} onPress={() => pick(option.id)} label={option.label} />
        ))}
        {(!isPlain || typed.trim() !== '' || hasFiles || options.length === 0) && (
          <Button kind="main" off={busy || (!isAnswered && isLast && isOnly)} onPress={() => go(half)} label={t(isLast ? 'ask.send' : 'ask.next')} />
        )}
      </div>
    </div>
  );
}
