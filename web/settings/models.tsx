import { Eye, EyeOff, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { AgentsSchema, type Agent } from '../../protocol/services.ts';
import { nameOf } from '../chat/models.ts';
import { answersChanged } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Field } from '../parts/field.tsx';
import { facts, t } from '../words/words.ts';
import { FindField, plain } from './desk/shared.tsx';
import { Line, Part, useAttempt } from './pieces.tsx';

type Model = Agent['models'][number];
type Lists = Partial<Record<'own' | 'hidden' | 'first', string[]>>;
/** So many stand there without a word to find one by. */
const most = 12;

/** What of an agent's models stands in the choice, and in which order; and those the agent does not tell of. */
export function ModelsPart({ agent: { id, label, models } }: { agent: Agent }) {
  const { trouble, attempt } = useAttempt();
  const [typed, setTyped] = useState('');
  const [added, setAdded] = useState('');
  /** What was pressed since the list was told: a second press right after the first does not undo it. */
  const [ahead, setAhead] = useState<{ of: Model[]; lists: Lists } | null>(null);
  const since = ahead?.of === models ? ahead.lists : {};
  const those = (is: keyof Lists) => since[is] ?? models.filter((one) => one[is]).map((one) => one.id);
  async function keep(part: Lists): Promise<boolean> {
    setAhead({ of: models, lists: { ...since, ...part } });
    const isKept = await attempt(() => ask(AgentsSchema, `/api/agents/${encodeURIComponent(id)}/models`, { method: 'POST', body: part }));
    if (!isKept) setAhead(null);
    answersChanged(['agents']);
    return isKept;
  }
  const turn = (is: 'hidden' | 'first', { id: model }: Model) => keep({ [is]: those(is).includes(model) ? those(is).filter((one) => one !== model) : [...those(is), model] });
  const wanted = plain(typed.trim());
  const found = models.filter((one) => plain([one.label, one.maker, one.id].join(' ')).includes(wanted)).toSorted((a, b) => Number(b.first ?? false) - Number(a.first ?? false));
  const add = async () => { if (added.trim() && (await keep({ own: [...those('own'), added.trim()] }))) setAdded(''); };
  return (
    <Part name={t('settings.agent.models.name')}>
      {trouble}
      {models.length > most && <FindField label={t('settings.agent.models.find')} value={typed} onChange={setTyped} />}
      {found.slice(0, most).map((one) => {
        const model = nameOf(one);
        return (
          <Line key={one.id} name={<bdi>{model}</bdi>} note={facts(one.maker, one.id !== model && one.id, one.hidden && t('settings.agent.models.isHidden'))}>
            <Button icon={Star} hint={t('settings.agent.models.first', { model })} on={one.first ?? false} onPress={async () => void (await turn('first', one))} />
            {one.own
              ? <Button icon={Trash2} hint={t('settings.agent.models.remove', { model })} onPress={async () => void (await keep({ own: those('own').filter((other) => other !== one.id) }))} />
              : <Button icon={one.hidden ? EyeOff : Eye} hint={t(one.hidden ? 'settings.agent.models.show' : 'settings.agent.models.hide', { model })} on={one.hidden ?? false} onPress={async () => void (await turn('hidden', one))} />}
          </Line>
        );
      })}
      {found.length > most && <p className="leaf-words">{t('settings.agent.models.more', { count: found.length - most })}</p>}
      <form className="leaf-text" onSubmit={(event) => { event.preventDefault(); void add(); }}>
        <Field label={t('settings.agent.models.add')} value={added} onChange={setAdded} />
        <small>{t('settings.agent.models.addNote', { agent: label })}</small>
        <Button label={t('desk.add')} off={!added.trim()} onPress={add} />
        <input type="submit" hidden />
      </form>
    </Part>
  );
}
