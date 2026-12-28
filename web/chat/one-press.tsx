import type { ReactNode } from 'react';

import type { Answer, Ask } from '../../protocol/events.ts';
import { AskedText } from '../parts/asked-text.tsx';
import { Button } from '../parts/button.tsx';
import { Options } from '../parts/options.tsx';
import { useUnsent } from './asks.ts';
import { suggestedIn } from './suggested.ts';
import './ask-card.css';

type Question = Extract<Ask, { kind: 'question' }>['questions'][number];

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
          <AskedText text={one.text} />
          <Options about={one.text} options={one.options} chosen={chosenIn(one)} many={one.many} isCode={one.commands} advised={one.many ? [] : suggestedIn(one)} off={off} onPick={(optionId) => pick(one, optionId)} />
        </div>
      ))}
      <div className="answers" data-stands>
        {last.options.toReversed().map((option) => (
          <Button key={option.id} kind={leads && option === last.options[0] ? 'main' : 'plain'} off={off} onPress={() => press(option.id)} label={option.label} />
        ))}
      </div>
    </div>
  );
}
