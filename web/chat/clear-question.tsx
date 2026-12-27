import type { ChatLine } from '../../protocol/wire.ts';
import { act } from '../live/act.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { t } from '../words/words.ts';

/** What the agent knows of the chat cannot be brought back, so it is asked about once. */
export default function ClearQuestion({ chat, hasGoal, onTrouble, onClose }: { chat: ChatLine; hasGoal: boolean; onTrouble(text: string): void; onClose(): void }) {
  const clear = async () => {
    await act({ type: 'clear', chatId: chat.id }).catch((error: Error) => onTrouble(t('box.notDone', { reason: error.message })));
    onClose();
  };
  return (
    <Dialog
      name={t('afresh.clearAsk', { title: chat.title })} open onClose={onClose}
      answers={<><Button label={t('afresh.clearNot')} onPress={onClose} /><Button kind="main" label={t('afresh.clear')} onPress={clear} /></>}
    >
      <p>{t('afresh.clearTells')}</p>
      {hasGoal && <p>{t('afresh.clearGoal')}</p>}
    </Dialog>
  );
}
