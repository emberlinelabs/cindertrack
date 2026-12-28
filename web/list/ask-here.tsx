import { useRef, useState } from 'react';
import type { ChoiceSchema } from '../../protocol/events.ts';
import type { z } from 'zod';
import type { Answer, Ask } from '../../protocol/events.ts';
import { visible } from '../../protocol/visible.ts';
import { partOf } from '../chat/ask-fields.ts';
import { repliesTo } from '../chat/asks.ts';
import { OnePress } from '../chat/one-press.tsx';
import { isLight, isOnePress, letsRun, suggestedIn, useBeginning } from '../chat/suggested.ts';
import { act } from '../live/act.ts';
import { AskedText } from '../parts/asked-text.tsx';
import { Button } from '../parts/button.tsx';
import { Options } from '../parts/options.tsx';
import { KeptWords } from '../parts/own-words.tsx';
import { useWhole } from '../parts/whole.ts';
import { facts, t } from '../words/words.ts';
import type { Asked } from './asked.ts';
import { askSaying } from './saying.ts';
import { failed, tell } from './way-back.ts';
import './ask-here.css';

type Choice = z.infer<typeof ChoiceSchema>;

/** What fits in a line of the list: a permission, one question with nothing to see first and nothing to hide, or several that one press answers. All else is answered in the chat. */
export function canAnswerHere(ask: Ask): boolean {
  if (ask.kind === 'permission') return true;
  if (ask.kind !== 'question' || ask.pictures?.length) return false;
  if (isOnePress(ask.questions)) return true;
  if (ask.questions.length !== 1) return false;
  const [{ many, secret, options }] = ask.questions as [(typeof ask.questions)[0]];
  return !many && !secret && options.every(({ picture }) => !picture);
}

interface Here<Kind extends Ask['kind'] = Ask['kind']> {
  chatId: string;
  title: string;
  askId: string;
  ask: Extract<Ask, { kind: Kind }>;
  isDue: boolean;
}

/** It comes by itself, under a finger that was on its way to another line: until one can have seen it, a press answers nothing. */
const unseen = 600;

/** A question answered without opening its chat. Shown on a phone only. */
export function AskHere({ asked: { askId, ask }, ...chat }: { chatId: string; title: string; asked: Asked; isDue: boolean }) {
  const [shownAt] = useState(() => performance.now());
  const root = useRef<HTMLDivElement>(null);
  const whole = useWhole(root);
  return (
    <div ref={root} className="ask-here" onClickCapture={(event) => performance.now() - shownAt < unseen && event.stopPropagation()}>
      {ask.kind === 'permission' && <Allow {...chat} askId={askId} ask={ask} whole={whole} />}
      {ask.kind === 'question' && (isOnePress(ask.questions) ? <AllAtOnce {...chat} askId={askId} ask={ask} whole={whole} /> : <Choose {...chat} askId={askId} ask={ask} />)}
    </div>
  );
}

/** Before it begins: what the agent recommends is chosen, and one press sends it. */
function AllAtOnce({ chatId, title, askId, ask, isDue, whole: { mayAgree, more } }: Here<'question'> & { whole: ReturnType<typeof useWhole> }) {
  const [busy, setBusy] = useState(false);
  const beginning = useBeginning(ask);
  async function send(answer: Answer): Promise<void> {
    if (busy || (letsRun(ask, answer) && !mayAgree())) return;
    setBusy(true);
    try {
      await act({ type: 'answer', chatId, askId, answer });
      tell(() => t('list.did.answered', { title, what: facts(...repliesTo(ask, answer).map(({ reply }) => reply)) }));
    } catch (error) {
      setBusy(false);
      tell(() => failed(error));
    }
  }
  return (
    <>
      <OnePress questions={ask.questions} name={`${chatId}/${askId}`} off={busy} leads={isDue} onAnswer={(answer) => void send(answer)} />
      {beginning && <p className="beginning">{beginning}</p>}
      {more > 0 && <p role="status">{t('ask.below', { count: more })}</p>}
    </>
  );
}

/** One of its answers, or words of one's own. */
function Choose({ chatId, title, askId, ask, isDue }: Here<'question'>) {
  const question = ask.questions[0]!;
  const { id, text, options, free } = question;
  const advised = suggestedIn(question);
  const send = (reply: { options: string[]; text?: string }, what: string) => {
    const answer: Answer = { kind: 'replies', replies: { [id]: reply } };
    return act({ type: 'answer', chatId, askId, answer }).then(() => tell(() => t('list.did.answered', { title, what })));
  };
  return (
    <>
      <AskedText text={text} />
      <Options
        about={text} options={options} isCode={question.commands} due={isDue ? advised[0] ?? options[0]?.id : undefined} advised={advised} off={false}
        onPick={(optionId) => send({ options: [optionId] }, options.find((one) => one.id === optionId)!.label).catch((error) => tell(() => failed(error)))}
      >
        {(free || options.length === 0) && <KeptWords about={t('ask.otherAnswer')} keptAs={`answer ${chatId}/${askId}`} off={false} onSend={(words) => send({ options: [], text: words }, words)} />}
      </Options>
    </>
  );
}

/** What lasts longer than this once is chosen in the chat. */
function Allow({ chatId, askId, ask, isDue, whole: { mayAgree, more } }: Here<'permission'> & { whole: ReturnType<typeof useWhole> }) {
  const once = (allows: boolean) => ask.choices.find((choice) => choice.allows === allows && choice.lasts === 'once');
  const [yes, no] = [once(true), once(false)];
  const { code = '' } = askSaying(ask);
  // A change is agreed to with every line of it: that stands nowhere else in the request.
  const command = ask.act.kind === 'run' ? ask.act.command
    : ask.act.kind === 'change' ? ask.act.files.map(({ path, from, how, diff }) => [facts(from ? `${from} → ${path}` : path, t(`ask.changes.${how}`)), diff].filter(Boolean).join('\n')).join('\n\n') : code;
  const paths = ask.act.kind === 'change' ? ask.act.files.map(({ path }) => path) : [];
  const folder = ask.act.kind === 'run' ? ask.act.folder : undefined;
  // As in the chat: nothing is said twice.
  const fields = ask.fields.filter(({ value }) => value !== '' && ![command, folder, ask.reason, ...paths].includes(value));

  const answer = async (choice: Choice) => {
    if (choice.allows && !mayAgree(isLight(ask))) return;
    try {
      await act({ type: 'answer', chatId, askId, answer: { kind: 'choice', choiceId: choice.id } });
      tell(() => t(choice.allows ? 'list.did.allowed' : 'list.did.refused', { what: code || askSaying(ask, true).before }));
    } catch (error) {
      tell(() => failed(error));
    }
  };
  return (
    <>
      {command && <pre dir="ltr"><code>{visible(command)}</code></pre>}
      {(folder || fields.length > 0 || ask.reason) && (
        <dl>
          {folder && <div><dt>{t('ask.folder')}</dt><dd><bdi>{visible(folder)}</bdi></dd></div>}
          {fields.map(partOf).map(({ name, value }) => <div key={name}><dt><bdi>{visible(name)}</bdi></dt><dd><bdi>{visible(value)}</bdi></dd></div>)}
          {ask.reason && <div><dt>{t('ask.reason')}</dt><dd><bdi>{ask.reason}</bdi></dd></div>}
        </dl>
      )}
      <div className="answers">
        {no && <Button label={t('ask.refuse')} onPress={() => answer(no)} />}
        {yes && <Button kind={isDue ? 'main' : 'plain'} label={t(ask.act.kind === 'run' ? 'ask.allowRun' : 'ask.allowOnce')} onPress={() => answer(yes)} />}
      </div>
      {more > 0 && <p role="status">{t('ask.below', { count: more })}</p>}
    </>
  );
}
