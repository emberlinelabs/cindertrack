import { Talk } from '../frame/shell.tsx';
import { t } from '../words/words.ts';
import './start.css';

export const NoChat = () => (
  <Talk head={<h1>{t('frame.noChat')}</h1>}>
    <p className="hollow">{t('frame.noChatWhy')}</p>
  </Talk>
);
