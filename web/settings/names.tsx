import type { SettingValues } from '../../protocol/services.ts';
import { Button } from '../parts/button.tsx';
import { Logo } from '../parts/logo.tsx';
import { Menu } from '../parts/menu.tsx';
import { Switch } from '../parts/switch.tsx';
import { t } from '../words/words.ts';
import { useAgents, type SettingsHere } from './ask.ts';
import { GiveBack, Line } from './pieces.tsx';

/** What chats are called: by a name an agent gives, or by their first message. */
export function Names({ settings, values: { nameChats, namedBy } }: { settings: SettingsHere; values: SettingValues }) {
  const { change } = settings;
  const { value } = useAgents();
  const able = value?.agents.filter(({ id, installed, signedIn, canName }) => installed && canName && (signedIn !== false || id === namedBy?.adapter)) ?? [];
  const by = able.find(({ id }) => id === namedBy?.adapter);
  const [own, cheapest] = [t('settings.chat.names.own'), t('settings.chat.names.cheapest')];
  const take = (to: SettingValues['namedBy']) => void change({ set: { namedBy: to } });
  const agents = [
    { label: own, on: namedBy === null, onPress: () => take(null) },
    // Another agent begins with its cheapest model; the same one keeps its own.
    ...able.map(({ id, label }) => ({ label, icon: <Logo of={id} />, on: id === namedBy?.adapter, onPress: () => { if (id !== namedBy?.adapter) take({ adapter: id, model: null }); } })),
  ];
  const models = by ? [
    { label: cheapest, on: namedBy!.model === null, onPress: () => take({ adapter: by.id, model: null }) },
    ...by.models.toSorted((a, b) => a.rank - b.rank).map(({ id, label, note }) => ({ label, fact: note, on: id === namedBy!.model, onPress: () => take({ adapter: by.id, model: id }) })),
  ] : [];
  return (
    <>
      <div className="leaf-switch"><Switch label={t('settings.chat.names.on')} hint={t('settings.chat.names.does')} on={nameChats} onChange={(on) => change({ set: { nameChats: on } })} /><GiveBack settings={settings} names={['nameChats']} of={t('settings.chat.names.on')} /></div>
      <Line name={t('settings.chat.names.by')} note={t('settings.chat.names.byNote')} back={<GiveBack settings={settings} names={['namedBy']} of={t('settings.chat.names.by')} />}>
        <Menu button={<Button opens off={!nameChats} {...(by && { icon: <Logo of={by.id} /> })} label={by?.label ?? namedBy?.adapter ?? own} />} items={agents} />
        {by && <Menu button={<Button opens off={!nameChats} label={by.models.find(({ id }) => id === namedBy!.model)?.label ?? namedBy!.model ?? cheapest} />} items={models} find={models.length > 10} />}
      </Line>
    </>
  );
}
