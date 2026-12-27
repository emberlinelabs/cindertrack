import { AgentVersionsSchema } from '../../protocol/more-settings.ts';
import { z } from 'zod';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { Line, Part, useAttempt } from './pieces.tsx';

/** The version of an agent, and the one press that brings a newer one, with the command it runs in full view. */
export function VersionPart({ id }: { id: string }) {
  const { value, error, again } = useAnswer(AgentVersionsSchema, '/api/agents/versions');
  const { trouble, attempt } = useAttempt();
  const agent = value?.agents.find((one) => one.id === id);
  if (!agent) return error && <Part name={t('settings.versions.name')}><Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice></Part>;
  const { version, newest, isOlder, command, update } = agent;
  const isRunning = update?.state === 'running';
  const start = () => attempt(async () => {
    await ask(z.unknown(), `/api/agents/${encodeURIComponent(id)}/update`, { method: 'POST', body: { command } });
    again();
  });
  return (
    <Part name={t('settings.versions.name')}>
      <Line name={<bdi dir="ltr">{version ?? '?'}</bdi>} note={newest === null ? t('settings.versions.unknown') : isOlder ? t('settings.versions.older', { newest }) : t('settings.versions.newest')}>
        {command !== null && (isOlder || newest === null || isRunning) && <Button label={t('settings.versions.update')} busy={isRunning && t('settings.versions.running')} onPress={async () => void (await start())} />}
      </Line>
      {command !== null && (isOlder || newest === null) && <div className="leaf-text"><Code text={command} /><small>{t('settings.versions.runs')}</small></div>}
      {command === null && isOlder && <p className="leaf-words">{t('settings.versions.byHand')}</p>}
      {update?.state === 'done' && <Notice level="info">{t('settings.versions.done', { was: update.was ?? '?' })}</Notice>}
      {update?.state === 'same' && <Notice level="info">{t('settings.versions.same')}</Notice>}
      {update?.state === 'failed' && <Notice level="trouble">{t('settings.versions.failed', { id })}</Notice>}
      {trouble}
    </Part>
  );
}
