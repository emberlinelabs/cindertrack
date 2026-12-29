import { useEffect, useState } from 'react';
import { z } from 'zod';
import { useLineState } from '../live/use-store.ts';
import { AtLoginSchema, AwakeSchema, type Awake } from '../../protocol/more-settings.ts';
import { HouseSchema } from '../../protocol/services.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { toCore } from '../live/key.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Code } from '../parts/code.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Fold } from '../parts/fold.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { t } from '../words/words.ts';
import { useSettings } from './ask.ts';
import { AsAll, Leaf, Line, Part, Troubles, useAttempt } from './pieces.tsx';
import { guides } from './report-link.ts';
import { ReportBug, ReportPage } from './report.tsx';
import { NewerVersion, StartAnew, useRunning, WhatRuns } from './running.tsx';
import { NewerAgents } from './versions.tsx';

const where = '/api/at-login';
const useAtLogin = () => useAnswer(AtLoginSchema, where);
const say = async (on?: boolean) => putAnswer(where, await ask(AtLoginSchema, where, { method: 'POST', body: { on } }));

/** Asked once, after the first phone came in: it finds nobody there when the server is off. */
export function AtLoginOffer({ devices }: { /** How many are joined: another one may be that phone. */ devices: number }) {
  const { value, again } = useAtLogin();
  useEffect(() => { if (devices > 1) again(); }, [devices, again]);
  const { trouble, attempt } = useAttempt();
  if (!value?.offer) return trouble;
  return (
    <Notice
      level="info"
      answers={<><Button label={t('settings.server.offerYes')} onPress={async () => void (await attempt(() => say(true)))} /><Button kind="bare" label={t('settings.server.offerNo')} onPress={async () => void (await attempt(() => say()))} /></>}
    >
      {t('settings.server.offer')}
    </Notice>
  );
}

/** What holds the computer awake now, in one line. */
function holdsNow({ state, by }: Awake): string {
  if (state !== 'held') return t(state === 'cannot' ? 'settings.awake.cannot' : 'settings.awake.free');
  if (by.chats.length > 0) return t('settings.awake.holdsChats', { count: by.chats.length });
  if (by.runs.length > 0) return t('settings.awake.holdsRuns', { name: by.runs[0]!.name });
  if (by.people > 0) return t('settings.awake.holdsPeople');
  return t(by.rings > 0 ? 'settings.awake.holdsRings' : 'settings.awake.holds');
}

function KeepAwake() {
  const settings = useSettings(null);
  const { value: awake } = useAnswer(AwakeSchema, '/api/awake');
  const { answer, change } = settings;
  if (!answer) return <Troubles settings={settings} />;
  return (
    <Part name={t('settings.awake.name')} aside={<AsAll settings={settings} names={['keepAwake']} />}>
      <Troubles settings={settings} />
      <Choice
        name={t('settings.awake.name')} value={answer.values.keepAwake} onChange={(keepAwake) => change({ set: { keepAwake } })}
        options={(['never', 'working', 'always'] as const).map((value) => ({ value, label: t(`settings.awake.${value}`) }))}
      />
      {awake && <p className="leaf-words awake-now">{holdsNow(awake)}</p>}
      <p className="leaf-sum">{t('settings.awake.note')}</p>
    </Part>
  );
}

/** Ours, and those of all that ships with it, which `npm run licences` has written. In the page: an installed app has no way back from a file. */
function Licence() {
  const [isOpen, setOpen] = useState(false);
  const [notices, setNotices] = useState<string | null>(null);
  const [isGone, setGone] = useState(false);
  const open = async (is: boolean) => {
    setOpen(is);
    if (!is || notices !== null) return;
    const answer = await toCore('/notices.txt').catch(() => null);
    setGone(!answer?.ok);
    if (answer?.ok) setNotices(await answer.text());
  };
  return (
    <Part name={t('settings.server.licence')}>
      <Line name="MIT" note={<bdi dir="ltr">Copyright (c) 2026 CinderTrack contributors</bdi>} />
      <Fold name={t('settings.server.notices')} open={isOpen} onOpen={(is) => void open(is)}>
        {isGone && <p className="leaf-words">{t('settings.server.noNotices')}</p>}
        {notices !== null && <div className="leaf-notices" tabIndex={0} role="region" aria-label={t('settings.server.notices')} dir="ltr">{notices}</div>}
      </Fold>
    </Part>
  );
}

export const Server = ({ at }: { at?: string }) => (at === 'report' ? <ReportPage /> : <TheServer />);

function TheServer() {
  const { value: house, again: lookAgain } = useAnswer(HouseSchema, '/api/house');
  const { value, error, again } = useAtLogin();
  const { value: running, again: whatRuns } = useRunning();
  // Started another way, what stands in the file of the start at login is old.
  const log = (value?.isSo && value.log) || running?.log || value?.log;
  const [isAsking, setAsking] = useState(false);
  /** `sent`: it still answers; `gone`: the line to it broke, and once that is there again so is the server. */
  const [stopping, setStopping] = useState<'sent' | 'gone' | null>(null);
  const isStopped = stopping !== null;
  const { is } = useLineState();
  useEffect(() => {
    if (stopping === 'sent' && is !== 'on') setStopping('gone');
    if (stopping !== 'gone' || is !== 'on') return;
    setStopping(null);
    again();
    lookAgain();
    whatRuns();
  }, [is, stopping]);
  const { trouble, attempt } = useAttempt();
  const [notStopped, setNotStopped] = useState<string | null>(null);
  const stop = async () => {
    setNotStopped(null);
    await ask(z.unknown(), '/api/stop', { method: 'POST' }).then(() => setStopping('sent'), (error: Error) => setNotStopped(error.message));
    setAsking(false);
  };
  const computer = house?.computer.name ?? '';
  return (
    <Leaf name={t('settings.server.name')} note={house && <><span>{t('settings.server.version', { version: house.version })}</span><span>{t('settings.server.on', { computer })}</span><span><a className="leaf-link" href={guides} target="_blank" rel="noreferrer">{t('settings.server.guides')}</a></span></>}>
      <NewerVersion />
      <NewerAgents />
      <WhatRuns />
      {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
      {value && (
        <Part name={t('settings.server.start')}>
          <div className="leaf-switch">
            <Switch
              label={t('settings.server.atLogin')} hint={[t('settings.server.atLoginNote'), value.isSo && t('settings.server.isSo')].filter(Boolean).join('. ')}
              on={value.state === 'on' || value.state === 'blocked'} off={value.can ? (value.state === 'other' ? t('settings.server.another') : undefined) : t('settings.server.cannot')}
              onChange={(on) => void attempt(() => say(on))}
            />
          </div>
          {value.state === 'blocked' && <Notice level="trouble">{t('settings.server.blocked')}</Notice>}
          {trouble}
        </Part>
      )}
      <KeepAwake />
      <ReportBug />
      {(log || running) && <Part name={t('settings.server.log')} note={value && log === value.log && <bdi dir="ltr">{value.logFile}</bdi>}>{log ? <Code text={log} /> : <p className="leaf-sum">{t('settings.server.noLog')}</p>}</Part>}
      <Licence />
      <StartAnew />
      <Part name={t('settings.server.stop')}>
        <Line name={t(isStopped ? 'settings.server.stopped' : 'settings.server.on', { computer })} note={t('settings.server.stopNote')}><Button label={t('settings.server.stop')} off={isStopped} onPress={() => setAsking(true)} /></Line>
        {notStopped && <Notice level="trouble" onClose={() => setNotStopped(null)}>{t('chat.couldNot', { why: notStopped })}</Notice>}
      </Part>
      <Dialog
        name={t('settings.server.stopAsk', { computer })} open={isAsking} onClose={() => setAsking(false)}
        answers={<><Button label={t('settings.server.stopNo')} onPress={() => setAsking(false)} /><Button label={t('settings.server.stopYes')} onPress={stop} /></>}
      >
        <p>{t('settings.server.stopTells')}</p>
      </Dialog>
    </Leaf>
  );
}
