import { AgentVersionsSchema, type AgentVersion } from '../../protocol/more-settings.ts';
import { z } from 'zod';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Logo } from '../parts/logo.tsx';
import { Notice } from '../parts/notice.tsx';
import { said, t } from '../words/words.ts';
import { useAgents } from './ask.ts';
import { Line, Part, useAttempt } from './pieces.tsx';

const where = '/api/agents/versions';
const NotLoaded = ({ error, again }: { error: Error; again: () => void }) => <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>;

/** The version of an agent, and the one press that brings a newer one, with the command it runs in full view. */
export function VersionPart({ id }: { id: string }) {
  const { value, error, again } = useAnswer(AgentVersionsSchema, where);
  const { trouble, attempt } = useAttempt();
  const agent = value?.agents.find((one) => one.id === id);
  if (!agent) return error && <Part name={t('settings.versions.name')}><NotLoaded error={error} again={again} /></Part>;
  const { version, newest, isOlder, command, update, waits, why } = agent;
  const isRunning = update?.state === 'running';
  const start = () => attempt(async () => {
    await ask(z.unknown(), `/api/agents/${encodeURIComponent(id)}/update`, { method: 'POST', body: { command } });
    again();
  });
  return (
    <Part name={t('settings.versions.name')}>
      <Line name={<bdi dir="ltr">{version ?? '?'}</bdi>} note={newest === null ? t('settings.versions.unknown') : isOlder ? t('settings.versions.older', { newest }) : t('settings.versions.newest')}>
        {command !== null && waits !== 'turn' && (isOlder || newest === null || isRunning) && <Button label={t('settings.versions.update')} busy={isRunning && t('settings.versions.running')} onPress={async () => void (await start())} />}
      </Line>
      {command !== null && (isOlder || newest === null) && <div className="leaf-text"><Code text={command} /><small>{t('settings.versions.runs')}</small></div>}
      {command === null && isOlder && <p className="leaf-words">{t('settings.versions.byHand')}</p>}
      {waits && <p className="leaf-words">{t(`settings.versions.${waits}`)}</p>}
      {update?.state === 'done' && <Notice level="info">{t('settings.versions.done', { was: update.was ?? '?' })}</Notice>}
      {update?.state === 'same' && <Notice level="info">{t('settings.versions.same')}</Notice>}
      {update?.state === 'failed' && <Notice level="trouble">{t('settings.versions.failed', { id })}</Notice>}
      {isRunning && <p className="leaf-words">{t('settings.versions.runningIn', { id })}</p>}
      {why && !trouble && <Notice level="trouble">{t('chat.couldNot', { why: said(why) })}</Notice>}
      {trouble}
    </Part>
  );
}

function Says({ id, version, newest, isOlder, command, update, waits, why }: AgentVersion) {
  const says = waits ? t(`settings.versions.${waits}`)
    : why ? t('chat.couldNot', { why: said(why) })
    : update?.state === 'done' ? t('settings.versions.done', { was: update.was ?? '?' })
    : update ? t(update.state === 'running' ? 'settings.versions.runningIn' : `settings.versions.${update.state}`, { id })
    : command === null && t('settings.versions.byHand');
  return <><bdi dir="ltr">{[version, isOlder && newest].filter(Boolean).join(' → ')}</bdi>{says && <> · {says}</>}</>;
}

/** All agents with a newer version, and the press that brings them one after the other. Nothing is drawn while each is the newest. */
export function NewerAgents() {
  const { value, error, again } = useAnswer(AgentVersionsSchema, where);
  const { value: known } = useAgents();
  const { trouble, attempt } = useAttempt();
  const name = t('settings.versions.agents');
  if (!value) return error && <Part name={name}><NotLoaded error={error} again={again} /></Part>;
  const shown = value.agents.filter(({ isOlder, update, waits }) => isOlder || update || waits);
  const due = shown.flatMap(({ id, isOlder, command, update, waits }) => (isOlder && command !== null && !waits && update?.state !== 'running' ? [{ id, command }] : []));
  if (shown.length === 0) return null;
  const go = (when: 'now' | 'quiet' | 'never') => async () => {
    if (await attempt(() => ask(z.unknown(), where, { method: 'POST', body: { agents: when === 'never' ? [] : due, when } }))) again();
  };
  return (
    <Part name={name}>
      {shown.map((agent) => (
        <Line key={agent.id} lead={<Logo of={agent.id} />} name={known?.agents.find(({ id }) => id === agent.id)?.label ?? agent.id} note={<Says {...agent} />} />
      ))}
      {shown.some(({ waits }) => waits) && <div className="leaf-acts"><Button label={t('settings.restart.never')} onPress={go('never')} /></div>}
      {due.length > 0 && (
        <>
          <div className="leaf-text"><Code text={due.map(({ command }) => command).join('\n')} /><small>{t(due.length > 1 ? 'settings.versions.runsAll' : 'settings.versions.runs')}</small></div>
          <div className="leaf-acts">
            <Button label={t(due.length > 1 ? 'settings.versions.updateAll' : 'settings.versions.update')} onPress={go('now')} />
            <Button label={t('settings.restart.quiet')} onPress={go('quiet')} />
          </div>
        </>
      )}
      {trouble}
    </Part>
  );
}
