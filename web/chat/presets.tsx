import { useRef, useState, type ReactNode } from 'react';

import type { AgentOptions } from '../../protocol/commands.ts';
import { AgentsSchema, type Agent, type Agents, type PresetWish } from '../../protocol/services.ts';
import { answersChanged } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { wayBeside } from '../live/machines.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import './presets.css';

/** `beside`: a project of the computer that keeps them. `id` null makes a new one, `wish` null deletes it. */
export async function changePreset(beside: string, id: string | null, wish: PresetWish | null): Promise<Agents> {
  const where = wayBeside(beside, `/api/agents/presets${id === null ? '' : `/${encodeURIComponent(id)}`}`);
  const now = await ask(AgentsSchema, where, wish ? { method: 'POST', body: wish } : { method: 'DELETE' });
  answersChanged(['agents']);
  return now;
}

/** Makes one out of what the box shows now. It asks for no more than a name; the rest stands in the settings. */
export function KeepPreset({ agent, options, beside }: { agent: Agent | undefined; options: AgentOptions; beside: string }): ReactNode {
  const [name, setName] = useState<string | null>(null);
  const [said, setSaid] = useState<{ is: 'kept' | 'trouble'; text: string } | null>(null);
  const isSaving = useRef(false);
  if (!agent) return null;
  async function keep(): Promise<void> {
    if (isSaving.current || !name?.trim()) return;
    isSaving.current = true;
    try {
      // A preset has one effort: the highest it might have taken.
      const { model, effort: at, climbs, permission } = options;
      const effort = climbs?.at(-1) ?? at;
      await changePreset(beside, null, { name, adapter: agent!.id, model, effort, permission });
      setSaid({ is: 'kept', text: t('box.presets.kept', { name: name.trim() }) });
      setName(null);
    } catch (error) {
      setSaid({ is: 'trouble', text: t('box.notDone', { reason: (error as Error).message }) });
    } finally {
      isSaving.current = false;
    }
  }
  return (
    <>
      {said && <p role={said.is === 'kept' ? 'status' : 'alert'}>{said.text}</p>}
      {name === null ? <Button kind="bare" label={t('box.presets.keep')} onPress={() => { setName(''); setSaid(null); }} /> : (
        <div className="keep-preset">
          <input
            type="text" autoFocus aria-label={t('desk.field.name')} placeholder={t('desk.field.name')} maxLength={40} autoComplete="off" value={name} onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              void keep();
            }}
          />
          <Button label={t('desk.edit.save')} off={!name.trim()} onPress={keep} />
        </div>
      )}
    </>
  );
}
