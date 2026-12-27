import type { ReactNode } from 'react';

import type { Answer, Ask } from '../../protocol/events.ts';
import { visible } from '../../protocol/visible.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { useUnsent } from './asks.ts';
import { suggestedIn } from './suggested.ts';
import './ask-card.css';

type Question = Extract<Ask, { kind: 'question' }>['questions'][number];

/** The options of one question to tick or to choose from; the one its agent recommends says so. */
export function Options({ question, chosen, off, onPick }: { question: Question; chosen: string[]; off: boolean; onPick(optionId: string): void }): ReactNode {
  const { text, options, many, commands } = question;
  const advised = many ? [] : suggestedIn(question);
  return (
    <ul className="options" role={many ? 'group' : 'radiogroup'} aria-label={text}>
      {options.map((option) => (
        <li key={option.id}>
          <button type="button" role={many ? 'checkbox' : 'radio'} aria-checked={chosen.includes(option.id)} disabled={off} onClick={() => onPick(option.id)}>
            <span className="tick" aria-hidden="true" />
            {commands ? <code dir="ltr">{visible(option.label)}</code> : <bdi>{option.label}</bdi>}
            {option.note && <small><bdi>{option.note}</bdi></small>}
            {advised.includes(option.id) && <small>{t('ask.recommended')}</small>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Questions that come with what the agent recommends: chosen already, so that a press on one of the buttons, the options of the last one, answers all. */
export function OnePress({ questions, name, off, leads = true, onAnswer }: { questions: Question[]; /** Names what is half answered. */ name: string; off: boolean; /** Its first button is the act that is due. */ leads?: boolean; onAnswer(answer: Answer): void }): ReactNode {
  const [{ options: picked }, setHalf] = useUnsent<{ options: Record<string, string[]> }>(name, { options: {} });
  const [asked, last] = [questions.slice(0, -1), questions.at(-1)!];
  const chosenIn = (one: Question) => picked[one.id] ?? suggestedIn(one);

  function pick(one: Question, optionId: string): void {
    const chosen = chosenIn(one);
    const next = !one.many ? [optionId] : chosen.includes(optionId) ? chosen.filter((id) => id !== optionId) : [...chosen, optionId];
    setHalf({ options: { ...picked, [one.id]: next } });
  }
  const press = (optionId: string) =>
    onAnswer({ kind: 'replies', replies: { ...Object.fromEntries(asked.map((one) => [one.id, { options: chosenIn(one) }])), [last.id]: { options: [optionId] } } });

  return (
    <div className="question">
      {asked.map((one) => (
        <div key={one.id} className="asked-of">
          <p className="asked"><bdi>{one.text}</bdi></p>
          <Options question={one} chosen={chosenIn(one)} off={off} onPick={(optionId) => pick(one, optionId)} />
        </div>
      ))}
      <div className="answers">
        {last.options.toReversed().map((option) => (
          <Button key={option.id} kind={leads && option === last.options[0] ? 'main' : 'plain'} off={off} onPress={() => press(option.id)} label={option.label} />
        ))}
      </div>
    </div>
  );
}
