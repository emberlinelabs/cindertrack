import { Fragment } from 'react';
import { t } from '../words/words.ts';
import { sumOf, type Told } from './act-words.ts';
import './summed.css';

/** The one line of several acts (`sumOf`). */
export function Summed({ acts, folder }: { acts: Told[]; folder: string | undefined }) {
  return (
    <span className="summed">
      {sumOf(acts, folder).map(({ before, what, after, isCode, isWrong }, index) => (
        <Fragment key={index}>
          {index > 0 && t('state.comma')}
          <span className={isWrong ? 'wrong' : undefined}>{before}{isCode ? <code dir="ltr">{what}</code> : <bdi>{what}</bdi>}{after}</span>
        </Fragment>
      ))}
    </span>
  );
}
