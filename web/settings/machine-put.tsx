import type { ReactNode } from 'react';
import type { Machine } from '../../protocol/machines.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Notice } from '../parts/notice.tsx';
import { megabytes, number, said, t } from '../words/words.ts';

/** Why nothing came of the last try to put our app there. */
export const NotPut = ({ why }: { why: string }): ReactNode => why && <Notice level="trouble">{t('settings.machineThere.notPut', { why: said(why) })}</Notice>;

/** How much of what is under way is through; nothing where that is not known. It stands beside the state and is not read aloud: it changes with each megabyte. */
export const Through = ({ machine: { putting } }: { machine: Machine }): ReactNode =>
  putting && putting.all > 0 && <>, {t('settings.machineThere.through', { done: number(Math.floor(putting.done / 1e6)), all: megabytes(putting.all) })}</>;

/** What stands under a computer without a CinderTrack: what goes there and the yes to it, that it goes on by itself, or what is missing for that. */
export function ToPut({ machine: { state, words, there, offers, brings, noNode }, onYes }: { machine: Machine; onYes: () => Promise<unknown> }): ReactNode {
  if (state === 'putting') return <p>{t('settings.machineThere.goesOn')}</p>;
  if (state === 'no-node') return <><p>{t(`settings.machineThere.noNode.${noNode ?? 'unknown'}`, { system: words })}</p>{noNode === 'musl' && <Code text="apk add nodejs npm" />}</>;
  if (offers === null) return <p>{t('settings.machines.noPack')}</p>;
  return (
    <>
      <NotPut why={words} />
      <p>{t('settings.machines.putWhat', { folder: `~/.cindertrack/app/${offers}` })}</p>
      <p>{brings ? t('settings.machineThere.nodeComes', { version: brings.node, size: megabytes(brings.bytes) }) : t('settings.machineThere.nodeFits', { version: there?.node ?? '' })}</p>
      <div className="leaf-acts"><Button label={t('settings.machines.putYes')} onPress={async () => void (await onYes())} /></div>
    </>
  );
}
