import { TroublesSchema, type Troubles as Amiss } from '../../protocol/troubles.ts';
import { addressOf, type Place } from '../frame/place.ts';
import { useAnswer } from '../live/answers.ts';
import { Notice } from '../parts/notice.tsx';
import { list, t, withMore } from '../words/words.ts';
import './troubles.css';

const placeOf = ({ of, id }: Amiss['lost'][number]): Place =>
  of === 'agent' ? { view: 'settings', page: `agent-${id}` } : of === 'project' ? { view: 'settings', page: `projects:${id}` } : { view: 'schedules', id };

/** What is amiss with the data itself, wherever one is; it stays until it is mended. */
export function Troubles() {
  const { value } = useAnswer(TroublesSchema, '/api/troubles');
  if (!value || (value.lost.length === 0 && !value.isFull)) return null;
  return (
    <div className="newer-page troubles">
      {value.isFull && (
        <Notice level="trouble" name={t('settings.troubles.full')}>
          {t('settings.troubles.fullWhy')}
          <ul><li><a href={addressOf({ view: 'settings', page: 'space' })}>{t('settings.space.name')}</a></li></ul>
        </Notice>
      )}
      {value.lost.length > 0 && (
        <Notice level="trouble" name={t('settings.troubles.lost')}>
          {t('settings.troubles.lostWhy')}
          <ul>
            {value.lost.map((one) => (
              <li key={`${one.of} ${one.id}`}><a href={addressOf(placeOf(one))}>{withMore(one.label, one.of === 'schedule' ? t('settings.troubles.newKey') : list(one.names))}</a></li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  );
}
