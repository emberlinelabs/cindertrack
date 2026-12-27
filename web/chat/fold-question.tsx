import type { ChatLine } from '../../protocol/wire.ts';
import { useClock } from '../list/clock.ts';
import { act } from '../live/act.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { t } from '../words/words.ts';
import { foldChat, saidFull } from './context-word.tsx';

/** What the summary leaves out the agent does not know any more, so it is asked about once. */
export default function FoldQuestion({ chat, onTrouble, onClose }: { chat: ChatLine; onTrouble(text: string): void; onClose(): void }) {
  const isCold = useClock((now) => chat.warmUntil !== null && chat.warmUntil <= now);
  const full = saidFull(chat);
  const go = (what: Promise<unknown>) => what.catch((error: Error) => onTrouble(t('box.notDone', { reason: error.message }))).then(onClose);
  return (
    <Dialog
      name={t('box.foldAsk', { title: chat.title })} open onClose={onClose}
      answers={
        <>
          <Button label={t('box.foldNot')} onPress={onClose} />
          {!chat.helper && <Button label={t('afresh.menu')} onPress={() => go(act({ type: 'fresh', chatId: chat.id }))} />}
          <Button kind="main" label={t('box.fold')} onPress={() => go(foldChat(chat.id))} />
        </>
      }
    >
      {full !== null && <p>{t('box.foldTells', { share: full })}</p>}
      {isCold && <p>{t('box.foldCold')}</p>}
    </Dialog>
  );
}
