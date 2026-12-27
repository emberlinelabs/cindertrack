import type { ReactNode } from 'react';
import { putBehind } from '../chat/draft.ts';
import { fenced } from '../panels/into-chat.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import type { Stop } from './stuck.ts';

/** What did not work, in place, with the way on that there is. */
export function Stopped({ stop, chatId, onClose, children }: { stop: Stop; chatId: string; onClose: () => void; children?: ReactNode }) {
  return (
    <Notice level="trouble" onClose={onClose}>
      <p>{stop.text}</p>
      {stop.said && <pre className="said" dir="ltr" tabIndex={0}>{stop.said}</pre>}
      <div className="acts">
        {children}
        {stop.ways?.map(({ label, onPress }) => <Button key={label} label={label} onPress={onPress} />)}
        {stop.forAgent && <Button label={t('change.letFix')} onPress={() => { putBehind(chatId, `${stop.text}${stop.said ? `\n${fenced(stop.said.length > 8000 ? `${stop.said.slice(0, 3000)}\n…\n${stop.said.slice(-5000)}` : stop.said)}` : ''}`); onClose(); }} />}
      </div>
    </Notice>
  );
}
