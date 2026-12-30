import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { AgentOptions } from '../../protocol/commands.ts';
import { agentsIn, mostInPreset, type Agent, type Agents, type Preset, type PresetAgent } from '../../protocol/services.ts';
import { ModelMenu } from '../chat/model-menu.tsx';
import { saysOf } from '../chat/models.ts';
import { PermissionMenu } from '../chat/permission-menu.tsx';
import { changePreset } from '../chat/presets.tsx';
import { failed, tell } from '../list/way-back.ts';
import { Button } from '../parts/button.tsx';
import { Field } from '../parts/field.tsx';
import { facts, t } from '../words/words.ts';
import { useAgents } from './ask.ts';
import { Form, Leaf, Line, Part, useAttempt } from './pieces.tsx';

/** Everything about the presets of this person. In the message box they are chosen and made. */
export function Presets() {
  const { value } = useAgents();
  /** The one that is changed, by id; '' is a new one. */
  const [open, setOpen] = useState<string | null>(null);
  const { trouble, attempt } = useAttempt();
  const done = () => setOpen(null);
  const remove = ({ id, gone: _, ...was }: Preset) => attempt(async () => {
    await changePreset('', id, null);
    tell(() => t('desk.gone', { name: was.name }), () => changePreset('', null, was).then(() => {}, (error) => tell(() => failed(error))));
  });
  return (
    <Leaf name={t('box.presets.name')} note={t('box.presets.note')}>
      <Part
        name={t('box.presets.name')} onAdd={value !== null && (() => setOpen(''))} none={value?.presets.length === 0 && t('box.presets.none')}
        form={value !== null && open === '' && <PresetForm known={value} onDone={done} />}
      >
        {value?.presets.map((preset) => (open === preset.id ? <PresetForm key={preset.id} known={value} was={preset} onDone={done} /> : (
          <Line key={preset.id} name={<bdi>{preset.name}</bdi>} note={<bdi>{preset.gone ? <span role="alert">{t(`box.presets.gone.${preset.gone}`)}</span> : facts(saysOf(preset, value.agents), preset.note)}</bdi>}>
            <Button kind="bare" icon={Pencil} hint={t('desk.commands.change', { name: preset.name })} onPress={() => setOpen(preset.id)} />
            <Button kind="bare" icon={Trash2} hint={t('desk.commands.remove', { name: preset.name })} onPress={async () => void (await remove(preset))} />
          </Line>
        )))}
        {trouble}
      </Part>
    </Leaf>
  );
}

const optionsOf = ({ model, effort, permission }: PresetAgent): AgentOptions => ({ model, effort, permission, fast: false });

function PresetForm({ known: { agents, first }, was, onDone }: { known: Agents; was?: Preset; onDone: () => void }) {
  const [name, setName] = useState(was?.name ?? '');
  const [note, setNote] = useState(was?.note ?? '');
  const agentOf = (adapter: string): Agent | undefined => agents.find(({ id }) => id === adapter);
  const begun = (adapter: string): PresetAgent => {
    const { model = null, effort = null, permission = 'ask' } = agentOf(adapter)?.start ?? {};
    return { adapter, model, effort, permission };
  };
  const [all, setAll] = useState<PresetAgent[]>(() => (was ? agentsIn(was) : [begun(first ?? '')]));
  const isWhole = name.trim() !== '' && all.every(({ adapter }) => agentOf(adapter));
  const change = (at: number, part: Partial<PresetAgent>) => setAll(all.map((one, n) => (n === at ? { ...one, ...part } : one)));
  /** Another provider first, for it sees what the others do not. */
  const add = () => setAll([...all, begun(agents.find(({ id, installed, signedIn }) => installed && signedIn !== false && all.every(({ adapter }) => adapter !== id))?.id ?? all[0]!.adapter)]);

  async function save(): Promise<void> {
    const [one, ...others] = all;
    await changePreset('', was?.id ?? null, { name, note, ...one!, ...(others.length > 0 && { others }) });
    onDone();
  }
  return (
    <Form act={t('desk.edit.save')} off={!isWhole} onDo={save} onLeave={onDone}>
      <Field look="row" label={t('desk.field.name')} value={name} onChange={(next) => setName(next.slice(0, 40))} />
      <Field look="row" label={t('box.presets.about')} value={note} onChange={(next) => setNote(next.slice(0, 200))} />
      {all.map((one, at) => {
        const agent = agentOf(one.adapter);
        const setOptions = ({ model = one.model, effort = one.effort, permission = one.permission }: Partial<AgentOptions>) => change(at, { model, effort, permission });
        return (
          <Line key={at} name={all.length > 1 ? `${t('schedule.agent')} ${at + 1}` : t('schedule.agent')}>
            <ModelMenu
              agents={agents} agent={agent} options={optionsOf(one)} beside=""
              onChange={setOptions}
              onPick={({ adapter, model, options: used }) => {
                const its = agentOf(adapter)!;
                const efforts = its.models.find(({ id }) => id === model)?.efforts;
                change(at, { adapter, model, ...(used ? { effort: used.effort } : one.effort && !efforts?.includes(one.effort) && { effort: null }), ...(!its.abilities.permissions.includes(one.permission) && { permission: its.start.permission }) });
              }}
            />
            <PermissionMenu agent={agent} options={optionsOf(one)} onChange={setOptions} />
            {all.length > 1 && <Button kind="bare" icon={X} hint={t('box.remove', { name: `${t('schedule.agent')} ${at + 1}` })} onPress={() => setAll(all.filter((_, n) => n !== at))} />}
          </Line>
        );
      })}
      <Line name={t('settings.agent.add')} note={t('box.presets.several', { count: mostInPreset })}>
        <Button icon={Plus} hint={t('settings.agent.add')} off={all.length >= mostInPreset} onPress={add} />
      </Line>
    </Form>
  );
}
