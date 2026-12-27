import { HardDrive } from 'lucide-react';
import { RoomSchema } from '../../protocol/more-settings.ts';
import { addressOf } from '../frame/place.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { sizeOf } from './size.ts';
import './troubles.css';

const where = '/api/room';

/** That the disk gets full, with the way to what can go. Put away, it is not said again that day. */
export function LowRoom() {
  const { value } = useAnswer(RoomSchema, where);
  if (!value?.low) return null;
  const { free, waits } = value.low;
  // It comes back by itself if this did not arrive.
  const seen = () => void ask(RoomSchema, `${where}/seen`, { method: 'POST' }).then((now) => putAnswer(where, now), () => {});
  return (
    <div className="newer-page troubles">
      <Notice level="info" icon={HardDrive} onClose={seen}>
        {t(waits ? 'settings.space.lowWaits' : 'settings.space.low', { size: sizeOf(free) })} <a href={addressOf({ view: 'settings', page: 'space' })}>{t('settings.space.makeRoom')}</a>
      </Notice>
    </div>
  );
}
