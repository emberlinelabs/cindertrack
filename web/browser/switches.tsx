import { X } from 'lucide-react';
import { useState } from 'react';
import { BrowserOwnSchema } from '../../protocol/browser.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { useSettings, type SettingsHere } from '../settings/ask.ts';
import { sourceOf, Troubles } from '../settings/pieces.tsx';
import { t } from '../words/words.ts';
import './switches.css';

export const ownOf = (projectId: string) => `/api/browser/projects/${encodeURIComponent(projectId)}`;
/** Changes what is set for the browser of a project; wherever it is shown, it is another one at once. */
export async function changeOwn(projectId: string, body: { allow?: string; close?: string; keepsCookies?: boolean }): Promise<void> {
  putAnswer(ownOf(projectId), await ask(BrowserOwnSchema, ownOf(projectId), { method: 'POST', body }));
}

/** What the browser of a project keeps, and lets agents open. It stands beside the browser and in the settings. */
export function BrowserSwitches({ projectId }: { projectId: string }) {
  const { value: own } = useAnswer(BrowserOwnSchema, ownOf(projectId));
  const [trouble, setTrouble] = useState<string | null>(null);
  if (!own) return null;
  const change = (body: Parameters<typeof changeOwn>[1]) => changeOwn(projectId, body).then(() => setTrouble(null), (error: Error) => setTrouble(error.message));
  return (
    <div className="switches">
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

export const ofAgents = { agentsBrowser: 'browser.forAgents', agentsLook: 'browser.looks', agentsSimulator: 'simulator.forAgents' } as const;

/** What agents may use besides, for one project or for all. */
export function AgentSwitch({ name, why = name === 'agentsLook' ? t('browser.looksWhy') : undefined, saysFrom = false, settings: { answer, change } }: { name: keyof typeof ofAgents; why?: string; /** Where no way back beside it says that it is set for this project. */ saysFrom?: boolean; settings: SettingsHere }) {
  if (!answer) return null;
  const hint = [why, saysFrom && sourceOf(answer, [name])].filter(Boolean).join('\n');
  return <Switch label={t(ofAgents[name])} hint={hint || undefined} on={answer.values[name]} onChange={(on) => void change({ set: { [name]: on } })} />;
}

/** The same beside the browser or the simulator of a chat: there it is set for the project of the chat. */
export function AgentSwitches({ of, projectId }: { of: 'browser' | 'simulator'; projectId: string }) {
  const settings = useSettings(projectId);
  return (
    <div className="switches">
      <AgentSwitch name={of === 'browser' ? 'agentsBrowser' : 'agentsSimulator'} why={t('browser.forAgentsWhy')} saysFrom settings={settings} />
      {of === 'browser' && settings.answer?.values.agentsBrowser && <AgentSwitch name="agentsLook" saysFrom settings={settings} />}
      <Troubles settings={settings} />
    </div>
  );
}
