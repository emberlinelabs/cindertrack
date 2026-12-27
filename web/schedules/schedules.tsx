import { ChevronLeft, Plus } from 'lucide-react';
import { go, goUp } from '../frame/place.ts';
import { Talk } from '../frame/shell.tsx';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { useSchedules } from './ask.ts';
import { ScheduleForm } from './schedule-form.tsx';
import { ScheduleList } from './schedule-list.tsx';
import { SchedulePage } from './schedule-page.tsx';
import './schedules.css';
import '../layouts/schedules.css';

/** What runs while nobody is here, and whether it did: all of them, one of them, or the sheet to make or change one. */
export function Schedules({ id, change = false }: { id?: string; change?: boolean }) {
  const { value, error, again } = useSchedules();
  const schedules = value?.schedules;
  const isNew = id === 'new';
  const one = id && !isNew ? schedules?.find((schedule) => schedule.id === id) : undefined;
  const back = <span className="on-desk"><span className="schedule-back"><Button kind="bare" icon={ChevronLeft} label={change ? one?.name : t('schedule.back')} onPress={() => goUp({ view: 'schedules', ...(change && { id }) })} /></span></span>;
  const head = isNew ? <>{back}<h1>{t('schedule.new')}</h1></>
    : change ? <>{back}<h1>{t('schedule.edit')}</h1></>
    : id ? <>{back}<h1 className="on-phone">{t('schedule.name')}</h1></>
    : <><h1>{t('schedule.name')}</h1>{schedules && schedules.length > 0 && <Button icon={Plus} label={t('schedule.new')} onPress={() => go({ view: 'schedules', id: 'new' })} />}</>;
  return (
    <Talk head={head}>
      <div className="schedules">
        {error && <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{t('schedule.failed', { why: error.message })}</Notice>}
        {isNew ? <ScheduleForm key="new" />
          : !schedules ? !error && <p className="schedules-note">{t('schedule.loading')}</p>
          : !id ? <ScheduleList schedules={schedules} />
          : !one ? <p className="schedules-note">{t('schedule.gone')}</p>
          : change ? <ScheduleForm key={id} schedule={one} /> : <SchedulePage key={id} schedule={one} />}
      </div>
    </Talk>
  );
}
