import { useEffect, useRef, type ReactNode } from 'react';

import { beginsMark, isBeginning, type Act, type Ask } from '../../protocol/events.ts';
import { visible } from '../../protocol/visible.ts';
import { useOverSsh } from '../live/machines.ts';
import { Button } from '../parts/button.tsx';
import { around, facts, t, type WordKey } from '../words/words.ts';
import { isOfFiles } from './act-words.ts';
import type { AnswerProps } from './ask-card.tsx';
import { partOf } from './ask-fields.ts';
import { useUnsent } from './asks.ts';
import { useHome } from './asked.ts';
import { CopyButton } from './copy.tsx';
import { ownTool } from './own-tools.ts';
import { WordsInstead } from './words-instead.tsx';

type Permission = Extract<Ask, { kind: 'permission' }>;
type Choice = Permission['choices'][number];
type Lasting = Choice & { lasts: Exclude<Choice['lasts'], 'once'> };

/** The sentence over a request, and the one thing it is about. */
export function wantsOf(act: Act): { key: WordKey; what: string; /** Whose tool it is, where `what` says more. */ tool?: string } {
  switch (act.kind) {
    case 'run': return { key: 'ask.wants.run', what: act.command };
    case 'read': return { key: 'ask.wants.read', what: act.path };
    case 'change': return { key: 'ask.wants.change', what: facts(...act.files.map(({ path }) => path)) };
    case 'search': return { key: 'ask.wants.search', what: act.query };
    case 'fetch': return { key: 'ask.wants.fetch', what: act.address };
    case 'helper': return { key: 'ask.wants.helper', what: act.title };
    case 'plan': return { key: 'ask.wants.plan', what: act.steps.map(({ text }) => text).join('\n') };
    case 'other': {
      const tool = ownTool('other', act.name);
      return tool ? { key: 'ask.wants.unknown', what: t(`act.own.${tool}.doing`), tool: 'CinderTrack' } : { key: 'ask.wants.unknown', what: act.name };
    }
  }
}

/** The path in fewer words than it stands above, or the text before or after that the difference shows. */
function isInChange({ name, value }: Permission['fields'][number], files: Extract<Act, { kind: 'change' }>['files']): boolean {
  if (/path$/i.test(name)) return files.some(({ path }) => path.endsWith(value.startsWith('/') ? value : `/${value}`));
  const sign = /^old_?(?:string|text|str)$/i.test(name) ? '-' : /^(?:new_?(?:string|text|str)|content)$/i.test(name) ? '+' : null;
  const sideOf = (diff: string) => diff.split('\n').filter((line) => line[0] === sign || line[0] === ' ').map((line) => line.slice(1)).join('\n');
  return sign !== null && files.some(({ diff }) => diff !== undefined && sideOf(diff).includes(value.replace(/\n$/, '')));
}

/** Everything the agent sent, whole: what is shown above is not said twice, and nothing else is left out. */
export function WhatIsAsked({ ask, agent, chatId = '' }: { ask: Permission; agent: string; chatId?: string }): ReactNode {
  const { act, reason } = ask;
  const over = useOverSsh(chatId);
  const there = over && isOfFiles(act) && t('list.onMachine', { machine: over.name });
  const home = useHome();
  const { what } = wantsOf(act);
  const folder = act.kind === 'run' ? act.folder : act.kind === 'search' ? act.where : undefined;
  const short = home && (folder === home || folder?.startsWith(`${home}/`)) ? `~${folder.slice(home.length)}` : folder;
  const shown = new Set([what, folder, reason, act.kind === 'other' ? JSON.stringify(act.input) : undefined, ...(act.kind === 'change' ? act.files.map(({ path }) => path) : [])]);
  const fields = ask.fields.filter((field) => !shown.has(field.value) && field.value !== '' && !(act.kind === 'change' && isInChange(field, act.files)));

  return (
    <>
      <div className="what">
        {act.kind === 'change' ? <Changes files={act.files} there={there} /> : <pre tabIndex={0} dir="ltr"><code>{visible(what)}</code></pre>}
        {act.kind === 'run' && <CopyButton text={what} label={t('frame.copy')} />}
        {(folder || there) && act.kind !== 'change' && <span className="folder" title={folder && visible(folder)}><span className="word">{t('ask.folder')}</span> {short && <code dir="ltr">{visible(short)}</code>} {there && <bdi>{there}</bdi>}</span>}
      </div>
      {reason && <p className="reason"><span className="word">{t('ask.says', { agent })}<span className="colon">:</span></span> <q><bdi>{reason}</bdi></q></p>}
      {fields.length > 0 && (
        <dl className="fields" aria-label={t('ask.fields')} tabIndex={0}>
          {fields.map(partOf).map(({ name, value }, at) => (
            <div key={`${at} ${name}`}><dt>{visible(name)}</dt><dd><code dir="ltr">{visible(value)}</code></dd></div>
          ))}
        </dl>
      )}
    </>
  );
}

function Changes({ files, there }: { files: Extract<Act, { kind: 'change' }>['files']; there: string | false | null }): ReactNode {
  return (
    <div className="changes" tabIndex={0}>
      {files.map((file, at) => (
        <figure key={`${at} ${file.path}`}>
          <figcaption><code dir="ltr">{visible(file.from ? `${file.from} → ${file.path}` : file.path, true)}</code> <span><bdi>{facts(t(`ask.changes.${file.how}`), there)}</bdi></span></figcaption>
          {file.diff && (
            <pre dir="ltr"><code>{visible(file.diff).split('\n').map((line, index) => (
              <span key={index} data-sign={line[0] === '+' || line[0] === '-' ? line[0] : undefined}>{`${line}\n`}</span>
            ))}</code></pre>
          )}
        </figure>
      ))}
    </div>
  );
}

/** One once, one no, and behind "always" every rule that would last, each with its own words. */
export function PermissionAnswers({ ask, agent, name, busy, onAnswer, hasRules, onRules }: AnswerProps<Permission> & { hasRules: boolean; onRules(open: boolean): void }): ReactNode {
  const [{ words }, setWords] = useUnsent(name, { words: '' });
  const { choices } = ask;
  const once = (allows: boolean) => choices.find((choice) => choice.allows === allows && choice.lasts === 'once');
  const [yes, no] = [once(true), once(false)];
  const lasting = choices.filter((choice): choice is Lasting => choice.lasts !== 'once');
  // What the agent puts first is what one stray key takes: for something dangerous that is the no.
  const main = choices.find(({ lasts }) => lasts === 'once');
  const give = ({ id }: Choice, note = '') => onAnswer({ kind: 'choice', choiceId: id, ...(note.trim() && { note: note.trim() }) }, note.trim() ? '' : words);
  const button = (choice: Choice | undefined, text: string) =>
    choice && <Button kind={choice === main ? 'main' : 'plain'} hint={choice === main ? '⏎' : choice === no ? 'esc' : undefined} off={busy} onPress={() => give(choice, choice === no ? words : '')} label={text} />;

  return (
    <>
      <div className="answers">
        {no && <WordsInstead label={t('ask.insteadName', { agent })} hint={t('ask.instead', { agent })} value={words} off={busy} onChange={(next) => setWords({ words: next })} onSend={() => give(no, words)} />}
        {button(no, t('ask.refuse'))}
        {lasting.length > 0 && <Button off={busy} on={hasRules} onPress={() => onRules(!hasRules)} label={t('ask.always')} />}
        {button(yes, t(ask.act.kind === 'run' ? 'ask.allowRun' : 'ask.allowOnce'))}
      </div>
      {hasRules && <Rules choices={lasting} busy={busy} onChoose={(choice) => give(choice)} />}
    </>
  );
}

function Rules({ choices, busy, onChoose }: { choices: Lasting[]; busy: boolean; onChoose(choice: Choice): void }): ReactNode {
  const first = useRef<HTMLDivElement>(null);
  // They open below the buttons, which on a phone is out of sight.
  useEffect(() => { first.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  return [true, false].map((allows) => {
    const some = choices.filter((choice) => choice.allows === allows);
    return some.length > 0 && (
      <div key={String(allows)} ref={allows ? first : undefined} className="lasting" role="group" aria-label={t(allows ? 'ask.alwaysHead' : 'ask.neverHead')}>
        <p>{t(allows ? 'ask.alwaysHead' : 'ask.neverHead')}</p>
        <ul>
          {some.map((choice) => (
            <li key={choice.id}>
              {isBeginning(choice.id) ? <span>{around('ask.begins', 'what')[0]}<code dir="ltr">{visible(choice.id.slice(beginsMark.length))}</code>{around('ask.begins', 'what')[1]}</span> : choice.rule && <code dir="ltr" tabIndex={0}>{visible(choice.rule)}</code>}
              <Button off={busy} onPress={() => onChoose(choice)} label={t(`ask.lasts.${choice.lasts}`)} />
            </li>
          ))}
        </ul>
      </div>
    );
  });
}
