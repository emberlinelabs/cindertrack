import { Languages } from 'lucide-react';
import { languageOf, languages, languageTags } from '../../protocol/languages.ts';
import { Button } from '../parts/button.tsx';
import { Menu } from '../parts/menu.tsx';
import { lowerFirst, t, withMore } from './words.ts';

/** Every language by its own name, so that whoever cannot read the one shown finds theirs. `value` null: as the browser has it. `quiet`: nothing beside it says that it is the language. */
export function LanguageMenu({ value, onChange, quiet }: { value: string | null; onChange: (language: string | null) => void; quiet?: boolean }) {
  const chosen = value && languageOf(value);
  return (
    <Menu
      find
      button={<Button opens kind={quiet ? 'bare' : 'plain'} icon={quiet ? Languages : undefined} label={quiet ? withMore(t('settings.look.language'), chosen ? languages[chosen] : lowerFirst(t('settings.look.asBrowser'))) : chosen ? languages[chosen] : t('settings.look.asBrowser')} />}
      items={[
        { label: t('settings.look.asBrowser'), on: !chosen, onPress: () => onChange(null) },
        'line',
        ...languageTags.map((tag) => ({ label: languages[tag], on: tag === chosen, onPress: () => onChange(tag) })),
      ]}
    />
  );
}
