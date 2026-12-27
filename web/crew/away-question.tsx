import { useState } from 'react';
import type { ChatLine } from '../../protocol/wire.ts';
import { helpersAtWork, stopAndArchive } from '../list/own.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { facts, t } from '../words/words.ts';

/** Its helpers still work: with the chat away nobody would hear what became of them. */
export function AwayQuestion({ chat, onClose }: { chat: ChatLine; onClose: () => void }) {
  useLists();
  const names = helpersAtWork(chat.id).map(({ title }) => title);
  const [unless] = useState(() => new AbortController());
  const close = () => {
    unless.abort();
    onClose();
  };
  return (
    <Dialog
      name={t('crew.away.ask', { title: chat.title })} open onClose={close}
      answers={
        <>
          <Button label={t('crew.away.keep')} onPress={close} />
          <Button kind="main" label={t('crew.away.do')} onPress={() => stopAndArchive(chat.id, unless.signal).then(onClose)} />
        </>
      }
    >
      <p>{t('crew.away.tells', { count: names.length })}</p>
      <p>{facts(...names)}</p>
    </Dialog>
  );
}
