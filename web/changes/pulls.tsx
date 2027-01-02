import { useState } from 'react';
import { saidOfHub, type PullList } from '../../protocol/pulls.ts';
import { Nothing } from '../panels/head.tsx';
import { Seek } from '../panels/seek.tsx';
import { Button } from '../parts/button.tsx';
import { Row } from '../parts/row.tsx';
import { Loading } from '../parts/skeleton.tsx';
import { facts, moment, said, t } from '../words/words.ts';
import { useAnswer } from './answer.ts';
import type { MoreProps } from './more.tsx';
import { stopOf } from './stuck.ts';
import './history.css';

/** The open pull requests of the project, or those that fit what is typed: words, a number or an address. */
export function PullsPage({ of, wayOf, onView }: MoreProps) {
  const [text, setText] = useState('');
  const [wanted, setWanted] = useState('');
  // GitHub is asked for this, so not at every letter.
  const { answer, error, again } = useAnswer<PullList>(of, wayOf('pulls', { search: wanted || undefined }), { watched: false });
  return (
    <div className="panel-page git-page">
      <Seek name={t('pull.find')} value={text} onChange={(next) => { setText(next); if (!next) setWanted(''); }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) setWanted(text.trim()); }} focus={false} onClose={() => { setText(''); setWanted(''); }} />
      {error && <Nothing name={t('pull.cannotAsk')} act={<Button label={t('state.tryAgain')} onPress={again} />}>{stopOf(error).text}</Nothing>}
      {answer && answer.state !== 'list' && <Nothing name={t('pull.cannotAsk')} act={<Button label={t('state.tryAgain')} onPress={again} />}>{said(saidOfHub(answer))}</Nothing>}
      {!answer && !error && <div className="git-reading"><Loading name={t('change.reading')} /></div>}
      {answer?.state === 'list' && answer.pulls.length === 0 && <Nothing name={t(wanted ? 'frame.nothingFound' : 'pull.none')} />}
      {answer?.state === 'list' && (
        <ul className="git-rows">
          {answer.pulls.map((one) => (
            <li key={one.number}>
              <Row
                name={`#${one.number} ${one.title}`} onPress={() => onView({ is: 'pull', number: one.number })}
                under={<span>{facts(`\u2068${one.author}\u2069`, moment(one.at), one.draft && t('change.request.draft'), one.state !== 'open' && t(`change.request.${one.state}`), one.review && t(`change.request.${one.review}`))}</span>}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
