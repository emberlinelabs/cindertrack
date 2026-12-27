import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { AgentOptions } from '../../protocol/commands.ts';
import type { Agent, Agents, Preset } from '../../protocol/services.ts';
import { ModelMenu } from '../chat/model-menu.tsx';
import { saysOf } from '../chat/models.ts';
import { PermissionMenu } from '../chat/permission-menu.tsx';
import { changePreset } from '../chat/presets.tsx';
import { failed, tell } from '../list/way-back.ts';
import { Button } from '../parts/button.tsx';
import { Field } from '../parts/field.tsx';
import { facts, t } from '../words/words.ts';
import { useAgents } from './ask.ts';
import { Leaf, Line, useAttempt } from './pieces.tsx';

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
    <Leaf name={t('box.presets.name')} aside={<Button icon={Plus} label={t('desk.add')} off={open === '' || !value} onPress={() => setOpen('')} />} note={t('box.presets.note')}>
      {trouble}
      {value && (
        <section className="leaf-part">
          {open === '' && <PresetForm known={value} onDone={done} />}
          {value.presets.length === 0 && open === null && <p className="desk-empty">{t('box.presets.none')}</p>}
          {value.presets.map((preset) => (open === preset.id ? <PresetForm key={preset.id} known={value} was={preset} onDone={done} /> : (
            <Line key={preset.id} name={<bdi>{preset.name}</bdi>} note={<bdi>{preset.gone ? <span role="alert">{t(`box.presets.gone.${preset.gone}`)}</span> : facts(saysOf(preset, value.agents), preset.note)}</bdi>}>
              <Button kind="bare" icon={Pencil} hint={t('desk.commands.change', { name: preset.name })} onPress={() => setOpen(preset.id)} />
              <Button kind="bare" icon={Trash2} hint={t('desk.commands.remove', { name: preset.name })} onPress={async () => void (await remove(preset))} />
            </Line>
          )))}
        </section>
      )}
    </Leaf>
  );
}

function PresetForm({ known: { agents, first }, was, onDone }: { known: Agents; was?: Preset; onDone: () => void }) {
  const [name, setName] = useState(was?.name ?? '');
  const [note, setNote] = useState(was?.note ?? '');
  const [adapter, setAdapter] = useState(was?.adapter ?? first ?? '');
  const agent: Agent | undefined = agents.find(({ id }) => id === adapter);
  const [options, setOptions] = useState<AgentOptions>(() => ({ ...(agent?.start ?? { model: null, effort: null, permission: 'ask' }), ...(was && { model: was.model, effort: was.effort, permission: was.permission }), fast: false }));
  const { trouble, attempt } = useAttempt();
  const change = (part: Partial<AgentOptions>) => setOptions({ ...options, ...part, fast: false });
  const isWhole = name.trim() !== '' && agent !== undefined;

  async function save(): Promise<void> {
    if (!isWhole) return;
    const { model, effort, permission } = options;
    if (await attempt(() => changePreset('', was?.id ?? null, { name, note, adapter, model, effort, permission }))) onDone();
  }
  return (
    <form className="desk-form framed" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Field label={t('desk.field.name')} value={name} onChange={(next) => setName(next.slice(0, 40))} />
      <Field label={t('box.presets.about')} value={note} onChange={(next) => setNote(next.slice(0, 200))} />
      <Line name={t('schedule.agent')}>
        <ModelMenu
          agents={agents} agent={agent} options={options} beside=""
          onChange={change}
          onPick={({ adapter: next, model, options: used }) => {
            const its = agents.find(({ id }) => id === next)!;
            const efforts = its.models.find(({ id }) => id === model)?.efforts;
            setAdapter(next);
            change({ model, ...(used ? { effort: used.effort } : options.effort && !efforts?.includes(options.effort) && { effort: null }), ...(!its.abilities.permissions.includes(options.permission) && { permission: its.start.permission }) });
          }}
        />
        <PermissionMenu agent={agent} options={options} onChange={change} />
      </Line>
      {trouble}
      <div className="leaf-acts">
        <Button kind="main" label={t('desk.edit.save')} off={!isWhole} onPress={save} />
        <Button kind="bare" label={t('desk.cancel')} onPress={onDone} />
      </div>
      <input type="submit" hidden />
    </form>
  );
}
