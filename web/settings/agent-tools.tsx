import { SimulatorThereSchema } from '../../protocol/browser.ts';
import { AgentSwitch } from '../browser/switches.tsx';
import { useAnswer } from '../live/answers.ts';
import { Choice } from '../parts/choice.tsx';
import { Switch } from '../parts/switch.tsx';
import { t } from '../words/words.ts';
import { useSettings, type SettingsHere } from './ask.ts';
import { AsAll, GiveBack, Leaf, Part, ScopeMenu, sourceOf, Troubles, useScope, withSource } from './pieces.tsx';

const reaches = ['off', 'read', 'write'] as const;
const arranges = ['off', 'asked', 'free'] as const;

/** What agents get besides their own tools: each costs tokens in every chat and lets them do more, so it is off until the person wants it. */
export function AgentTools() {
  const [scope] = useScope();
  const settings = useSettings(scope);
  const { answer, change } = settings;
  const { value: simulator } = useAnswer(SimulatorThereSchema, '/api/simulator/there');
  return (
    <Leaf name={t('settings.tools.name')} aside={<ScopeMenu />} note={t('settings.tools.note')}>
      <Troubles settings={settings} />
      {answer && (
        <Part name={t('settings.tools.chats')} aside={<AsAll settings={settings} names={['agentsChats']} />}>
          <Choice name={t('settings.tools.chats')} value={answer.values.agentsChats} options={reaches.map((value) => ({ value, label: t(`settings.tools.reach.${value}`) }))} onChange={(agentsChats) => change({ set: { agentsChats } })} />
          <p className="leaf-sum">{t('settings.tools.chatsNote')}</p>
          {answer.values.agentsChats !== 'off' && (
            <div className="leaf-switch">
              <Switch label={t('settings.tools.wide')} hint={withSource(t('settings.tools.wideNote'), sourceOf(answer, ['agentsChatsWide']))} on={answer.values.agentsChatsWide} onChange={(agentsChatsWide) => change({ set: { agentsChatsWide } })} />
              <GiveBack settings={settings} names={['agentsChatsWide']} />
            </div>
          )}
        </Part>
      )}
      {answer && (
        <Part name={t('settings.tools.shells')}>
          <div className="leaf-switch">
            <Switch label={t('settings.tools.run')} hint={withSource(t('settings.tools.runNote'), sourceOf(answer, ['agentsShells']))} on={answer.values.agentsShells} onChange={(agentsShells) => change({ set: { agentsShells } })} />
            <GiveBack settings={settings} names={['agentsShells']} />
          </div>
          {/* One for all projects, so it stands where all of them are meant. */}
          {scope === null && <div className="leaf-switch"><Switch label={t('settings.tools.readShells')} hint={t('settings.tools.readShellsNote')} on={answer.values.agentsReadShells} onChange={(agentsReadShells) => change({ set: { agentsReadShells } })} /></div>}
        </Part>
      )}
      {answer && (
        <Part name={t('settings.tools.screen')} aside={<AsAll settings={settings} names={['agentsScreen']} />}>
          <Choice name={t('settings.tools.screen')} value={answer.values.agentsScreen} options={arranges.map((value) => ({ value, label: value === 'off' ? t('settings.tools.reach.off') : t(`settings.tools.screenHow.${value}`) }))} onChange={(agentsScreen) => change({ set: { agentsScreen } })} />
          <p className="leaf-sum">{t('settings.tools.screenNote')}</p>
        </Part>
      )}
      {answer && (
        <Part name={t('browser.inSettings')}>
          <Besides name="agentsBrowser" settings={settings} />
          {answer.values.agentsBrowser && <Besides name="agentsLook" settings={settings} />}
          {simulator?.there && <Besides name="agentsSimulator" settings={settings} />}
        </Part>
      )}
    </Leaf>
  );
}

function Besides({ name, settings }: { name: 'agentsBrowser' | 'agentsLook' | 'agentsSimulator'; settings: SettingsHere }) {
  return <div className="leaf-switch"><AgentSwitch name={name} settings={settings} /><GiveBack settings={settings} names={[name]} /></div>;
}
