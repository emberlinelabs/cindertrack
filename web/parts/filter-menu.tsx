import { X } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { t } from '../words/words.ts';
import { Button } from './button.tsx';
import { Checkbox } from './checkbox.tsx';
import { Over } from './over.tsx';
import './filter-menu.css';

interface FilterGroup { id: string; label: string; options: { id: string; label: string; icon?: ReactElement; count?: string }[] }
type Chosen = Record<string, string[]>;

/** What narrows a list, in groups, of which any number may hold. What holds stands on top, each with the way to take it off. `clear`: the words of the act that takes off all. */
export function FilterMenu({ button, name, clear, groups, value, onChange }: { button: ReactNode; name: string; clear: string; groups: FilterGroup[]; value: Chosen; onChange: (value: Chosen) => void }) {
  const set = (group: string, option: string, isOn: boolean) => onChange({ ...value, [group]: [...(value[group] ?? []).filter((one) => one !== option), ...(isOn ? [option] : [])] });
  const held = groups.flatMap((group) => group.options.filter(({ id }) => value[group.id]?.includes(id)).map((option) => ({ group: group.id, ...option })));
  return (
    <Over button={button} kind="dialog" name={name} focus="by-key">
      {() => (
        <div className="filter-menu">
          {held.length > 0 && (
            <div className="held">
              {held.map(({ group, id, label }) => <button key={`${group} ${id}`} type="button" aria-label={t('box.remove', { name: label })} onClick={() => set(group, id, false)}><bdi>{label}</bdi><X className="small" /></button>)}
              <Button kind="bare" label={clear} onPress={() => onChange({})} />
            </div>
          )}
          {groups.map(({ id, label, options }) => (
            <fieldset key={id}>
              <legend>{label}</legend>
              {options.map((option) => <Checkbox key={option.id} label={<>{option.icon}<span>{option.label}</span>{option.count && <small>{option.count}</small>}</>} checked={value[id]?.includes(option.id) ?? false} onChange={({ target }) => set(id, option.id, target.checked)} />)}
            </fieldset>
          ))}
        </div>
      )}
    </Over>
  );
}
