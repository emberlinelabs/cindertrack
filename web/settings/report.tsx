import { useState } from 'react';
import { ReportSchema } from '../../protocol/more-settings.ts';
import { copy } from '../chat/copy.tsx';
import { useKept } from '../frame/kept.ts';
import { goUp } from '../frame/place.ts';
import { useAsked } from '../live/use-asked.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { Inner, Lines, open } from './desk/shared.tsx';
import { Form, Line, Part } from './pieces.tsx';
import { issueOf, reportLink } from './report-link.ts';

/** On the page of the server: the way to the form, which has a page of its own. */
export const ReportBug = () => (
  <Part name={t('settings.report.name')}>
    <Line name={t('settings.report.note')}><Button label={t('settings.report.open')} onPress={() => open('server', 'report')} /></Line>
  </Part>
);

/** An issue about the app itself. Nothing goes out before the person has seen it and opens GitHub. */
export function ReportPage() {
  const [what, setWhat] = useKept('report what', '');
  /** Null: as the core tells it. */
  const [changed, setChanged] = useKept<string | null>('report about', null);
  const { value, error, again } = useAsked(ReportSchema, '/api/report');
  const told = value && [value.about, `Browser: ${navigator.userAgent}, ${innerWidth} × ${innerHeight}`].join('\n') + (value.log && `\n\n${value.log}`);
  const about = changed ?? told ?? '';
  const { address, isAll } = reportLink(what, about);
  /** What was copied last: with another text the button says again what it does. */
  const [copied, setCopied] = useState('');
  const whole = issueOf(what, about);
  return (
    <Inner page="server" back={t('settings.server.name')} name={t('settings.report.name')} note={t('settings.report.note')}>
      <Part>
        <Form act={t('settings.report.go')} onDo={() => void window.open(address, '_blank', 'noopener')} onLeave={() => goUp({ view: 'settings', page: 'server' })}>
          <Lines label={t('settings.report.what')} rows={4} code={false} value={what} onChange={setWhat} />
          <Lines label={t('settings.report.about')} hint={t(value || error ? 'settings.report.aboutNote' : 'settings.loading')} rows={14} value={about} onChange={setChanged} />
          {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
          {!isAll && <Notice level="info">{t('settings.report.tooLong')}</Notice>}
          <Line name={t('settings.report.public')}><Button label={t(copied === whole ? 'frame.copied' : 'settings.report.copy')} onPress={async () => { if (await copy(whole)) setCopied(whole); }} /></Line>
        </Form>
      </Part>
    </Inner>
  );
}
