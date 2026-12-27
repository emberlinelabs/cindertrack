import { X } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { BrowserOwnSchema } from '../../protocol/browser.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { t } from '../words/words.ts';
import './switches.css';

export const ownOf = (projectId: string) => `/api/browser/projects/${encodeURIComponent(projectId)}`;
/** Changes what is set for the browser of a project; wherever it is shown, it is another one at once. */
export async function changeOwn(projectId: string, body: { allow?: string; close?: string; keepsCookies?: boolean; forAgents?: boolean; looks?: boolean }): Promise<void> {
  putAnswer(ownOf(projectId), await ask(BrowserOwnSchema, ownOf(projectId), { method: 'POST', body }));
}

/** What a project lets the browser do. It stands beside the browser and in the settings. */
export function BrowserSwitches({ projectId }: { projectId: string }) {
  const { value: own } = useAnswer(BrowserOwnSchema, ownOf(projectId));
  const [trouble, setTrouble] = useState<string | null>(null);
  if (!own) return null;
  const change = (body: Parameters<typeof changeOwn>[1]) => changeOwn(projectId, body).then(() => setTrouble(null), (error: Error) => setTrouble(error.message));
  return (
    <div className="switches">
      <Switch label={t('browser.forAgents')} hint={t('browser.forAgentsWhy')} on={own.forAgents} onChange={(forAgents) => void change({ forAgents })} />
      {own.forAgents && <Switch label={t('browser.looks')} hint={t('browser.looksWhy')} on={own.looks} onChange={(looks) => void change({ looks })} />}
      <Switch label={t('browser.keepsCookies')} hint={t('browser.keepsCookiesWhy')} on={own.keepsCookies} onChange={(keepsCookies) => void change({ keepsCookies })} />
      {own.allowed.length > 0 && (
        <>
          <h3>{t('browser.allowed')}</h3>
          <ul>
            {own.allowed.map((host) => <li key={host}><code dir="ltr">{host}</code><Button icon={X} hint={t('browser.closeHost', { host })} onPress={() => change({ close: host })} /></li>)}
          </ul>
        </>
      )}
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t('settings.notSaved', { why: trouble })}</Notice>}
    </div>
  );
}

const SimulatorOwnSchema = z.object({ forAgents: z.boolean() });
const simulatorOf = (projectId: string) => `/api/simulator/projects/${encodeURIComponent(projectId)}`;

export function SimulatorSwitch({ projectId }: { projectId: string }) {
  const { value: own } = useAnswer(SimulatorOwnSchema, simulatorOf(projectId));
  const [trouble, setTrouble] = useState<string | null>(null);
  if (!own) return null;
  const change = (forAgents: boolean) =>
    ask(SimulatorOwnSchema, simulatorOf(projectId), { method: 'POST', body: { forAgents } }).then((next) => {
      putAnswer(simulatorOf(projectId), next);
      setTrouble(null);
    }, (error: Error) => setTrouble(error.message));
  return (
    <div className="switches">
      <Switch label={t('simulator.forAgents')} hint={t('browser.forAgentsWhy')} on={own.forAgents} onChange={(on) => void change(on)} />
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t('settings.notSaved', { why: trouble })}</Notice>}
    </div>
  );
}
