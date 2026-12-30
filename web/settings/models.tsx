import { Eye, EyeOff, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { AgentsSchema, type Agent } from '../../protocol/services.ts';
import { nameOf } from '../chat/models.ts';
import { tell } from '../list/way-back.ts';
import { answersChanged } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Field } from '../parts/field.tsx';
import { facts, t } from '../words/words.ts';
import { inTurn } from './ask.ts';
import { FindField, plain } from './desk/shared.tsx';
import { Form, Line, Part, useAttempt } from './pieces.tsx';

type Model = Agent['models'][number];
type Lists = Partial<Record<'own' | 'hidden' | 'first', string[]>>;
/** So many stand there without a word to find one by. */
const most = 12;

/** What of an agent's models stands in the choice, and in which order; and those the agent does not tell of. */
export function ModelsPart({ agent: { id, label, models } }: { agent: Agent }) {
  const { trouble, attempt } = useAttempt();
  const [typed, setTyped] = useState('');
  /** What was pressed since the list was told: a second press right after the first does not undo it. */
  const [ahead, setAhead] = useState<{ of: Model[]; lists: Lists } | null>(null);
  const since = ahead?.of === models ? ahead.lists : {};
  const those = (is: keyof Lists) => since[is] ?? models.filter((one) => one[is]).map((one) => one.id);
  const send = (part: Lists) => ask(AgentsSchema, `/api/agents/${encodeURIComponent(id)}/models`, { method: 'POST', body: part });
  async function put(part: Lists): Promise<void> {
    setAhead({ of: models, lists: { ...since, ...part } });
    try {
      await send(part);
    } catch (error) {
      setAhead(null);
      throw error;
    } finally {
      answersChanged(['agents']);
    }
  }
  const keep = (part: Lists) => attempt(() => put(part));
  async function remove(model: string): Promise<void> {
    const at = those('own').indexOf(model);
    // Pressed again before the list was told anew.
    if (at < 0) return;
    if (!(await keep({ own: those('own').filter((one) => one !== model) }))) return;
    // Each way back writes the whole list, so two of them go one after the other.
    tell(() => t('desk.gone', { name: model }), () => inTurn(async () => {
      // Into the list as it is by then.
      const { agents } = await ask(AgentsSchema, '/api/agents');
      const own = agents.find((one) => one.id === id)!.models.filter((one) => one.own).map((one) => one.id);
      if (!own.includes(model)) await send({ own: own.toSpliced(at, 0, model) });
      answersChanged(['agents']);
    }));
  }
  const turn = (is: 'hidden' | 'first', { id: model }: Model) => keep({ [is]: those(is).includes(model) ? those(is).filter((one) => one !== model) : [...those(is), model] });
  const wanted = plain(typed.trim());
  const found = models.filter((one) => plain([one.label, one.maker, one.id].join(' ')).includes(wanted)).toSorted((a, b) => Number(b.first ?? false) - Number(a.first ?? false));
  /** The id of one that is to be added; null: nobody adds one. */
  const [added, setAdded] = useState<string | null>(null);
  const add = async () => { await put({ own: [...those('own'), added!.trim()] }); setAdded(null); };
  return (
    <Part
      name={t('settings.agent.models.name')} onAdd={() => setAdded('')}
      form={added !== null && (
        <Form act={t('desk.add')} off={!added.trim()} onDo={add} onLeave={() => setAdded(null)}>
          <Field look="row" label={t('settings.agent.models.add')} note={t('settings.agent.models.addNote', { agent: label })} value={added} onChange={setAdded} />
        </Form>
      )}
    >
      {models.length > most && <FindField label={t('settings.agent.models.find')} value={typed} onChange={setTyped} />}
      {found.slice(0, most).map((one) => {
        const model = nameOf(one);
        return (
          <Line key={one.id} name={<bdi>{model}</bdi>} note={facts(one.maker, one.id !== model && one.id, one.hidden && t('settings.agent.models.isHidden'))}>
            <Button icon={Star} hint={t('settings.agent.models.first', { model })} on={one.first ?? false} onPress={async () => void (await turn('first', one))} />
            {one.own
              ? <Button icon={Trash2} hint={t('settings.agent.models.remove', { model })} onPress={() => remove(one.id)} />
              : <Button icon={one.hidden ? EyeOff : Eye} hint={t(one.hidden ? 'settings.agent.models.show' : 'settings.agent.models.hide', { model })} on={one.hidden ?? false} onPress={async () => void (await turn('hidden', one))} />}
          </Line>
        );
      })}
      {found.length > most && <p className="leaf-sum">{t('settings.agent.models.more', { count: found.length - most })}</p>}
      {trouble}
    </Part>
  );
}
