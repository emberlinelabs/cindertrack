import { ArrowUp } from 'lucide-react';
import { useState } from 'react';
import { mostAtFoot, PlanSchema, type SettingValues } from '../../protocol/services.ts';
import { useAnswer } from '../live/answers.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Logo } from '../parts/logo.tsx';
import { Switch } from '../parts/switch.tsx';
import { t } from '../words/words.ts';
import { useAgents, type SettingsHere } from './ask.ts';
import { GiveBack, Line } from './pieces.tsx';

type Chosen = Exclude<SettingValues['usageAtFoot'], 'chat'>;

/** Which plans stand at the foot of the list of chats. One that was chosen stays chosen while nothing can be read of it. */
export function UsageAtFoot({ settings }: { settings: SettingsHere }) {
  const kept = settings.answer!.values.usageAtFoot;
  const { value: plan } = useAnswer(PlanSchema, '/api/plan');
  const { value: agents } = useAgents();
  // Those that are switched off keep their place on the page until one leaves it.
  const [before, setBefore] = useState<Chosen>([]);
  const chosen = kept === 'chat' ? [] : kept;
  const readable = plan?.agents.filter(({ meters }) => meters.length > 0) ?? [];
  const labelOf = (id: string) => (readable.find(({ adapter }) => adapter === id) ?? agents?.agents.find((agent) => agent.id === id))?.label ?? id;
  const others = readable.map(({ adapter }) => adapter).filter((id) => !chosen.includes(id));
  const change = (next: (now: Chosen) => Chosen) => settings.change(({ usageAtFoot: now }) => ({ set: { usageAtFoot: next(now === 'chat' ? [] : now).slice(0, mostAtFoot) } }));
  const choose = (how: 'chat' | 'own') => {
    if (how === 'own') return change(() => before);
    setBefore(chosen);
    return settings.change({ set: { usageAtFoot: 'chat' } });
  };
  return (
    <>
      <Line name={t('settings.usageAtFoot.name')} back={<GiveBack settings={settings} names={['usageAtFoot']} of={t('settings.usageAtFoot.name')} />}>
        <Choice name={t('settings.usageAtFoot.name')} value={kept === 'chat' ? 'chat' : 'own'} options={(['chat', 'own'] as const).map((value) => ({ value, label: t(`settings.usageAtFoot.${value}`) }))} onChange={(how) => void choose(how)} />
      </Line>
      {/* Behind the choice: over it, it would push away what was just pressed. */}
      {kept !== 'chat' && <p className="leaf-sum">{t('settings.usageAtFoot.note')}</p>}
      {kept !== 'chat' && [...chosen, ...others].map((id) => {
        const at = chosen.indexOf(id);
        return (
          <div key={id} className="provider">
            <Logo of={id} />
            <Switch
              label={labelOf(id)} on={at >= 0} hint={at >= 0 && !readable.some(({ adapter }) => adapter === id) ? t('settings.usageAtFoot.unread') : undefined}
              off={at < 0 && chosen.length >= mostAtFoot ? t('settings.usageAtFoot.full') : undefined}
              onChange={(on) => void change((now) => (on ? [...now.filter((one) => one !== id), id] : now.filter((one) => one !== id)))}
            />
            {at > 0 && <span className="provider-up"><Button icon={ArrowUp} hint={t('settings.usageAtFoot.earlier', { agent: labelOf(id) })} onPress={async () => void (await change((now) => { const place = now.indexOf(id); return place > 0 ? now.with(place, now[place - 1]!).with(place - 1, id) : now; }))} /></span>}
          </div>
        );
      })}
    </>
  );
}
