import { useId, useState } from 'react';
import { ReportSchema } from '../../protocol/more-settings.ts';
import { copy } from '../chat/copy.tsx';
import { useKept } from '../frame/kept.ts';
import { useAsked } from '../live/use-asked.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { Inner, open } from './desk/shared.tsx';
import { Line, Part } from './pieces.tsx';
import { issueOf, reportLink } from './report-link.ts';

/** On the page of the server: the way to the form, which has a page of its own. */
export const ReportBug = () => (
  <Part name={t('settings.report.name')}>
    <Line name={t('settings.report.note')}><Button label={t('settings.report.open')} onPress={() => open('server', 'report')} /></Line>
  </Part>
);

/** An issue about the app itself. Nothing goes out before the person has seen it and opens GitHub. */
export function ReportPage() {
  const id = useId();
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
      <section className="leaf-part">
        <div className="leaf-area" data-words>
          <label htmlFor={`${id}-what`}>{t('settings.report.what')}</label>
          <textarea id={`${id}-what`} autoFocus rows={4} value={what} onChange={(event) => setWhat(event.target.value)} />
        </div>
        <div className="leaf-area">
          <label htmlFor={`${id}-about`}>{t('settings.report.about')}</label>
          <textarea id={`${id}-about`} dir="ltr" rows={14} spellCheck={false} placeholder={value || error ? undefined : t('settings.loading')} aria-describedby={`${id}-note`} value={about} onChange={(event) => setChanged(event.target.value)} />
          <small id={`${id}-note`}>{t('settings.report.aboutNote')}</small>
        </div>
        {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
        {!isAll && <Notice level="info">{t('settings.report.tooLong')}</Notice>}
        <p className="leaf-words">{t('settings.report.public')}</p>
        <div className="leaf-acts">
          <Button kind="main" label={t('settings.report.go')} onPress={() => void window.open(address, '_blank', 'noopener')} />
          <Button label={t(copied === whole ? 'frame.copied' : 'settings.report.copy')} onPress={async () => { if (await copy(whole)) setCopied(whole); }} />
        </div>
      </section>
    </Inner>
  );
}
