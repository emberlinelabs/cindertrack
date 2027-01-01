import { Globe, SquareTerminal } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import { RunningSchema, type Restart, type Running as Runs } from '../../protocol/more-settings.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Logo } from '../parts/logo.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { copy } from '../chat/copy.tsx';
import { useAppUpdate, type AppWish } from '../start/app-update.ts';
import { notHeld, useRestart } from '../start/newer.tsx';
import { moment, number, said, t } from '../words/words.ts';
import { AppByItself, NewerApp } from './app-update.tsx';
import { useSettings } from './ask.ts';
import { Line, Part, Troubles, useAttempt } from './pieces.tsx';
import { sizeOf } from './size.ts';

const where = '/api/running';
export const useRunning = () => useAnswer(RunningSchema, where);

interface Wish { name: string; tells: string; how: () => Promise<unknown> }

const weightOf = ({ bytes, since }: Runs['core']) => [bytes !== null && sizeOf(bytes), since !== null && t('settings.running.since', { time: moment(since) })];
const joined = (parts: (string | false | null)[]) => parts.filter(Boolean).join(' · ');
const byWeight = <T extends { bytes: number | null }>(all: T[]) => all.toSorted((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0));

/** Of the whole computer. */
const loadOf = ({ computer }: Runs) => computer !== undefined && t('settings.running.load', { load: number(Math.round(computer.load * 10) / 10), cores: computer.cores });
/** For a message to somebody who helps: a line for each, as the page shows it. The log has a button of its own. */
export const asText = (all: Runs): string => [
  ['CinderTrack', ...weightOf(all.core), loadOf(all)],
  ...byWeight(all.chats).map((chat) => [chat.title, chat.adapter, t(chat.isBusy ? 'settings.running.busy' : 'settings.running.rests'), ...weightOf(chat)]),
  ...byWeight(all.shells).map((shell) => [shell.name, shell.program, ...weightOf(shell)]),
  ...all.servers.map((server) => [server.program, `:${server.port}`, ...weightOf(server)]),
].map(joined).join('\n');

/** Each thing that runs, the heaviest of its kind first, and the way to end just that one. */
export function WhatRuns() {
  const { value, error, again } = useRunning();
  const [wish, setWish] = useState<Wish | null>(null);
  const { trouble, attempt } = useAttempt();
  const post = (address: string, body?: object, method: 'POST' | 'DELETE' = 'POST') => ask(z.unknown(), address, { method, body });
  const end = async ({ how }: Wish) => {
    await attempt(how);
    setWish(null);
    again();
  };
  const line = (key: string, lead: ReactNode, name: string, facts: (string | false | null)[], one: Wish | null, isAsked = true) => (
    <Line key={key} lead={lead} name={<bdi>{name}</bdi>} note={joined(facts)}>
      {one && <Button label={t('settings.server.stopYes')} hint={t('shell.agentStop', { agent: name })} onPress={() => (isAsked ? setWish(one) : end(one))} />}
    </Line>
  );
  return (
    <Part name={t('settings.running.name')} aside={<>{value && <Button kind="bare" label={t('frame.copy')} onPress={() => void copy(asText(value))} />}<Button kind="bare" label={t('settings.running.again')} onPress={again} /></>}>
      {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })}</Notice>}
      {value && (
        <>
          {line('core', null, 'CinderTrack', [...weightOf(value.core), loadOf(value)], null)}
          {byWeight(value.chats).map((chat) => line(
            chat.id, <Logo of={chat.adapter} />, chat.title, [t(chat.isBusy ? 'settings.running.busy' : 'settings.running.rests'), ...weightOf(chat)],
            { name: chat.title, tells: t('settings.running.stopTells'), how: () => post(`${where}/${chat.id}/stop`) }, chat.isBusy,
          ))}
          {byWeight(value.shells).map((shell) => line(
            shell.id, <SquareTerminal />, shell.name, [shell.program, ...weightOf(shell)],
            { name: shell.name, tells: shell.program ? t('shell.closeWhy', { program: shell.program }) : '', how: () => post(`/api/shells/${shell.id}?force=1`, undefined, 'DELETE') }, shell.program !== null,
          ))}
          {value.servers.map((server) => line(
            String(server.port), <Globe />, server.program, [`:${server.port}`, ...weightOf(server)],
            server.pid === null ? null : { name: server.program, tells: t('shell.stopWhy', { port: String(server.port) }), how: () => post(`/api/projects/${server.projectId}/ports/stop${server.chatId ? `?chat=${server.chatId}` : ''}`, { port: server.port, pid: server.pid }) },
          ))}
        </>
      )}
      {trouble}
      <Dialog
        name={t('shell.stopAsk', { program: wish?.name ?? '' })} open={wish !== null} onClose={() => setWish(null)}
        answers={<><Button label={t('settings.server.stopNo')} onPress={() => setWish(null)} /><Button label={t('settings.server.stopYes')} onPress={() => wish ? end(wish) : undefined} /></>}
      >
        <p>{wish?.tells}</p>
      </Dialog>
    </Part>
  );
}

const restart = '/api/restart';

/** A row: now, or as soon as nothing is at work. Agents live through both; what waits only wants no gap. */
export function StartAnew() {
  const { value } = useRestart();
  const { trouble, attempt } = useAttempt();
  if (!value?.can) return null;
  const when = (when: 'now' | 'quiet' | 'never') => async () => void (await attempt(() => ask(z.unknown(), restart, { method: 'POST', body: { when } })));
  return (
    <>
      <Line name={t('settings.restart.name')} note={t(value.waits ? 'settings.restart.waits' : 'settings.restart.note')}>
        {value.waits ? <Button label={t('settings.restart.never')} onPress={when('never')} /> : <Button label={t('settings.restart.quiet')} onPress={when('quiet')} />}
        <Button label={t('settings.restart.now')} onPress={when('now')} />
      </Line>
      {trouble}
    </>
  );
}

/** What became of an update that did not come to stay. */
const NotHeld = ({ failed }: { failed: NonNullable<Restart['failed']> }) => (failed.why === null ? <Notice level="trouble">{notHeld(failed)}</Notice> : <Notice level="trouble" name={t('settings.newer.notBrought', { version: failed.version })}><bdi>{said(failed.why)}</bdi></Notice>);

/** Whether a newer version is out, asked now, and when that was last known. */
function CheckNow({ at, isNewest, check }: { at: number | null; isNewest: boolean; check: () => Promise<void> }) {
  const [isChecking, setChecking] = useState(false);
  const press = () => {
    setChecking(true);
    return check().finally(() => setChecking(false));
  };
  return (
    // The status is there before its first words, or a screen reader would not say them.
    <Line name={t('settings.newer.check')} note={<span role="status">{at !== null && joined([isNewest && t('settings.newer.upToDate'), t('settings.newer.checked', { time: moment(at) })])}</span>}>
      <Button label={t('settings.newer.checkNow')} busy={isChecking && t('settings.newer.checking')} onPress={press} />
    </Line>
  );
}

/** A version that is out and not here, the press that brings it, the way back to the one before, and whether one wants to hear of it. */
export function NewerVersion() {
  const { value } = useRestart();
  const settings = useSettings(null);
  const app = useAppUpdate();
  const { trouble, attempt } = useAttempt();
  const checking = useAttempt((why) => why);
  const { newer, press = false, under = null, failed = null, before = null, checked = null } = value ?? {};
  const askApp = async (wish?: AppWish) => void (await attempt(() => app!.ask(wish)));
  const check = async () => void (await checking.attempt(() => ask(z.unknown(), '/api/releases', { method: 'POST' })));
  const go = (to: 'newer' | 'before') => async () => void (await attempt(() => ask(z.unknown(), '/api/update', { method: 'POST', body: { to } })));
  return (
    <Part name={t('settings.newer.name')}>
      {under ? (
        <Line name={<span role="status">{t(`settings.newer.${under.step}`, { version: under.version })}</span>} note={t('settings.newer.agentsGoOn')} />
      ) : (
        <>
          {/* Before all that a check can bring: a second press must not land on Update. */}
          {checked && <CheckNow at={checked.at} isNewest={newer === null} check={check} />}
          {failed && <NotHeld failed={failed} />}
          {app && <NewerApp now={app.now} ask={askApp} page={newer?.page ?? null} />}
          {newer && (press || newer.command || !app?.now.next) && (
            <>
              <Line name={t('settings.newer.out', { version: newer.version })} note={press && t('settings.newer.comesBack')}>
                <a className="leaf-link" href={newer.page} target="_blank" rel="noreferrer">{t('settings.newer.page')}</a>
                {press && (failed?.version === newer.version ? <Button label={t('state.tryAgain')} onPress={go('newer')} /> : <Button kind={app?.now.next ? 'plain' : 'main'} label={t('settings.newer.update')} onPress={go('newer')} />)}
              </Line>
              {!press && newer.command && <Code text={newer.command} />}
            </>
          )}
          {before && <Line name={t('settings.newer.before', { version: before })} note={t('settings.newer.beforeNote')}><Button label={t('settings.newer.goBack')} onPress={go('before')} /></Line>}
        </>
      )}
      {trouble}
      <Troubles settings={settings} />
      {settings.answer && <div className="leaf-switch"><Switch label={t('settings.newer.tell')} hint={t('settings.newer.tellNote')} on={settings.answer.values.tellNewer} onChange={(tellNewer) => settings.change({ set: { tellNewer } })} /></div>}
      {app && settings.answer?.values.tellNewer && <AppByItself now={app.now} ask={askApp} />}
      {checking.trouble}
    </Part>
  );
}
