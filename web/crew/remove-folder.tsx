import { useEffect, useState } from 'react';
import type { ChatLine } from '../../protocol/wire.ts';
import { halfDone } from '../changes/stuck.ts';
import { failed, tell } from '../list/way-back.ts';
import { Refused } from '../live/connection.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { removeFolder, type Loss } from './helpers.ts';
import './remove-folder.css';

const most = 8;

/** Takes the own folder of a helper away at once when nothing in it could be lost; else it says first what would go with it. */
export function RemoveFolder({ chat: { id, title }, onClose }: { chat: ChatLine; onClose: () => void }) {
  const [loss, setLoss] = useState<Loss | null>(null);
  const [isNew, setNew] = useState(false);

  const remove = async (agreed?: string) => {
    try {
      const left = await removeFolder(id, agreed);
      if (left) {
        setNew(agreed !== undefined);
        return setLoss(left);
      }
      tell(() => t('crew.did.folder', { name: title }));
    } catch (error) {
      tell(() => (error instanceof Refused && error.code === 'cannot' ? t('crew.did.noFolder', { name: title }) : failed(error)));
    }
    onClose();
  };
  useEffect(() => void remove(), []);

  if (!loss) return null;
  return (
    <Dialog
      name={t('crew.folder.ask', { name: title })} open onClose={onClose}
      answers={
        <>
          <Button label={t('crew.folder.keep')} onPress={onClose} />
          {!loss.locked && <Button kind="main" label={t('crew.folder.do')} onPress={() => remove(loss.token)} />}
        </>
      }
    >
      <div className="would-go">
        {isNew && <Notice level="info">{t('crew.folder.changed')}</Notice>}
        <WouldGo loss={loss} />
      </div>
    </Dialog>
  );
}

function WouldGo({ loss: { files, commits, repositories, running, busy, locked } }: { loss: Loss }) {
  if (locked) return <p>{t('crew.folder.locked')}</p>;
  const lists = [
    { name: t('crew.folder.files', { count: files.length }), all: files },
    { name: t('crew.folder.commits', { count: commits.length }), all: commits.map((one) => one.title) },
    { name: t('crew.folder.repositories', { count: repositories.length }), all: repositories },
  ].filter(({ all }) => all.length > 0);
  return (
    <>
      {lists.length > 0 ? <p>{t('crew.folder.tells')}</p> : <p>{t('crew.folder.notMerged')}</p>}
      {lists.map(({ name, all }) => (
        <section key={name}>
          <h3>{name}</h3>
          <ul>
            {all.slice(0, most).map((one, index) => <li key={index}><bdi>{one}</bdi></li>)}
            {all.length > most && <li>{t('crew.folder.more', { count: all.length - most })}</li>}
          </ul>
        </section>
      ))}
      {running.length > 0 && <p>{t('crew.folder.running', { names: running.map(({ name }) => name) })}</p>}
      {busy && <p>{halfDone(busy)}</p>}
    </>
  );
}
