import { useState } from 'react';
import type { ChatLine } from '../../protocol/wire.ts';
import { act } from '../live/act.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Switch } from '../parts/switch.tsx';
import { t } from '../words/words.ts';
import { FilesBack, keepFiles, type Way } from './files-back.tsx';

/** Over the message box after a going back, until something new is said: what went, and the way to have it again. */
export function WentBack({ chatId, went: { at, turns, files } }: { chatId: string; went: NonNullable<ChatLine['wentBack']> }) {
  const [isAsked, setAsked] = useState(false);
  const [withFiles, setWithFiles] = useState(files);
  const [way, setWay] = useState<Way | null>(files ? null : keepFiles);
  const [trouble, setTrouble] = useState<string | null>(null);
  const undo = () => {
    setAsked(false);
    setTrouble(null);
    return act({ type: 'back-undo', chatId, at, ...way! }).catch((error: Error) => setTrouble(error.message));
  };
  const turn = (on: boolean) => {
    setWay(on ? null : keepFiles);
    setWithFiles(on);
  };
  return (
    <div className="blocked" role="status">
      <p>{trouble ? t('chat.couldNot', { why: trouble }) : `${turns === 0 ? t('chat.wentBack.files') : t(files ? 'chat.wentBack.both' : 'chat.wentBack.talk', { count: turns })} ${t('chat.backUndoable')}`}</p>
      <Button label={t(files ? 'chat.wentBack.undo' : 'chat.wentBack.go')} onPress={files ? () => (turn(true), setAsked(true)) : undo} />
      <Dialog
        name={t('chat.wentBack.ask')}
        open={isAsked}
        onClose={() => setAsked(false)}
        answers={
          <>
            <Button label={t('chat.backNot')} onPress={() => setAsked(false)} />
            <Button kind="main" label={t('chat.wentBack.go')} off={way === null} onPress={undo} />
          </>
        }
      >
        {turns > 0 && <Switch label={t('chat.wentBack.filesToo')} on={withFiles} onChange={turn} />}
        {isAsked && withFiles && <FilesBack chatId={chatId} onWay={(found) => setWay(found ?? null)} />}
      </Dialog>
    </div>
  );
}
