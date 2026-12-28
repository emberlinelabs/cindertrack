import { useState } from 'react';
import { ProgramsSchema } from '../../protocol/more-settings.ts';
import type { SettingName } from '../../protocol/services.ts';
import { keyWords } from '../frame/keys.ts';
import { isUnderThumb } from '../frame/width.ts';
import { useAnswer } from '../live/answers.ts';
import { useGuest } from '../live/guest.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Field } from '../parts/field.tsx';
import { Menu } from '../parts/menu.tsx';
import { Switch } from '../parts/switch.tsx';
import { number, t } from '../words/words.ts';
import { useAgents, useSettings, type SettingsHere } from './ask.ts';
import { Names } from './names.tsx';
import { countIn, GiveBack, Leaf, Line, sourceOf, TextLine, Troubles, wholeFrom, withSource } from './pieces.tsx';

const htmlPlaces = { app: () => t('settings.chat.htmlApp'), computer: () => t('settings.chat.htmlComputer') };

/** What opens a file from a link: our own page, a program that was found, or a command. */
function OpenIn({ settings, value, source }: { settings: SettingsHere; value: string; source: string }) {
  const { value: found } = useAnswer(ProgramsSchema, '/api/programs');
  const [command, setCommand] = useState<string | null>(null);
  const nameOf = ({ id, label }: { id: string; label: string }) => (id === 'system' ? t('settings.chat.system', { system: label }) : label);
  const programs = found?.programs ?? [];
  const chosen = programs.find(({ id }) => id === value);
  const isOwn = value.includes('{file}');
  const isWrong = command !== null && command.trim() !== '' && !command.includes('{file}');
  const choose = async (openIn: string) => { if (await settings.change({ set: { openIn } })) setCommand(null); };
  const use = () => { if (command !== null && command.trim() !== '' && !isWrong) return choose(command.trim()); };
  return (
    <>
      <Line name={t('settings.chat.openIn')} note={withSource(t('settings.chat.openInNote'), source)}>
        <GiveBack settings={settings} names={['openIn']} />
        <Menu
          button={<Button opens label={chosen ? nameOf(chosen) : isOwn ? value.split(' ')[0]! : value || t('settings.chat.ownPage')} />}
          items={[
            { label: t('settings.chat.ownPage'), on: value === '', onPress: () => void choose('') },
            ...programs.map((program) => ({ label: nameOf(program), on: program.id === value, onPress: () => void choose(program.id) })),
            'line' as const,
            { label: t('settings.chat.ownCommand'), on: isOwn, onPress: () => setCommand(isOwn ? value : '') },
          ]}
          find={programs.length > 9}
        />
      </Line>
      {command !== null && (
        <form className="leaf-text" onSubmit={(event) => { event.preventDefault(); void use(); }}>
          <Field label={t('settings.chat.command')} value={command} onChange={setCommand} wrong={isWrong ? t('settings.chat.commandWrong', { file: '{file}' }) : undefined} />
          <small>{t('settings.chat.commandNote', { file: '{file}', line: '{line}' })}</small>
          <Button label={t('settings.chat.useCommand')} off={isWrong || command.trim() === ''} onPress={use} />
          <input type="submit" hidden />
        </form>
      )}
    </>
  );
}

/** Only where an agent is there that can. */
function SuggestNext({ settings, isOn, source }: { settings: SettingsHere; isOn: boolean; source: string }) {
  const agents = useAgents().value?.agents.filter(({ installed, abilities }) => installed && abilities.suggests) ?? [];
  if (agents.length === 0) return null;
  const note = t('settings.chat.suggestNote', { agents: agents.map(({ label }) => label).join(', ') });
  return <div className="leaf-switch"><Switch label={t('settings.chat.suggest')} hint={withSource(note, source)} on={isOn} onChange={(suggestNext) => settings.change({ set: { suggestNext } })} /><GiveBack settings={settings} names={['suggestNext']} /></div>;
}

export function ChatSettings() {
  const settings = useSettings(null);
  const { answer, change } = settings;
  // It opens on the owner's screen.
  const guest = useGuest();
  const values = answer?.values;
  const source = (name: SettingName) => sourceOf(answer!, [name]);
  return (
    <Leaf name={t('settings.chat.name')} note={t('settings.look.from')}>
      <Troubles settings={settings} />
      {values && (
        <section className="leaf-part">
          {/* Under a thumb Enter is a new line, and the button sends. */}
          {!isUnderThumb() && (
            <Line name={t('settings.chat.sendWith')} note={source('sendWith')}>
              <GiveBack settings={settings} names={['sendWith']} />
              <Choice name={t('settings.chat.sendWith')} value={values.sendWith} options={[{ value: 'enter', label: t('settings.chat.enter') }, { value: 'mod-enter', label: keyWords('⌘Enter') }]} onChange={(sendWith) => change({ set: { sendWith } })} />
            </Line>
          )}
          {!isUnderThumb() && <div className="leaf-switch"><Switch label={t('settings.chat.vim')} hint={withSource(t('settings.chat.vimNote'), source('vimKeys'))} on={values.vimKeys} onChange={(vimKeys) => change({ set: { vimKeys } })} /><GiveBack settings={settings} names={['vimKeys']} /></div>}
          <SuggestNext settings={settings} isOn={values.suggestNext} source={source('suggestNext')} />
          <div className="leaf-switch"><Switch label={t('settings.chat.thoughts')} hint={withSource(t('settings.chat.thoughtsNote'), source('thoughts'))} on={values.thoughts} onChange={(thoughts) => change({ set: { thoughts } })} /><GiveBack settings={settings} names={['thoughts']} /></div>
          <div className="leaf-switch"><Switch label={t('settings.chat.goOn')} hint={withSource(t('settings.chat.goOnNote'), source('goOnAfterLimit'))} on={values.goOnAfterLimit} onChange={(goOnAfterLimit) => change({ set: { goOnAfterLimit } })} /><GiveBack settings={settings} names={['goOnAfterLimit']} /></div>
          <div className="leaf-switch"><Switch label={t('early.setting')} hint={withSource(t('early.settingNote'), source('foldEarly'))} on={values.foldEarly} onChange={(foldEarly) => change({ set: { foldEarly } })} /><GiveBack settings={settings} names={['foldEarly']} /></div>
          {values.foldEarly && <TextLine label={t('early.from')} kind="number" unit={t('early.tokens')} value={number(values.foldFrom)} faultOf={wholeFrom(20_000, 2_000_000)} onKeep={(text) => void change({ set: { foldFrom: countIn(text)! } })} />}
          <Line name={t('tidy.after')} note={withSource(t('tidy.afterNote'), source('tidyAfter'))}>
            <GiveBack settings={settings} names={['tidyAfter']} />
            <Menu
              button={<Button opens label={values.tidyAfter === 'never' ? t('settings.work.never') : t('tidy.days', { count: Number(values.tidyAfter) })} />}
              items={(['never', '7', '14', '30'] as const).map((tidyAfter) => ({ label: tidyAfter === 'never' ? t('settings.work.never') : t('tidy.days', { count: Number(tidyAfter) }), on: values.tidyAfter === tidyAfter, onPress: () => void change({ set: { tidyAfter } }) }))}
            />
          </Line>
          <div className="leaf-switch"><Switch label={t('tidy.landed')} hint={withSource(t('tidy.landedNote'), source('tidyLanded'))} on={values.tidyLanded} onChange={(tidyLanded) => change({ set: { tidyLanded } })} /><GiveBack settings={settings} names={['tidyLanded']} /></div>
          <Names settings={settings} values={values} />
          {!guest && <OpenIn settings={settings} value={values.openIn} source={source('openIn')} />}
          {!guest && (
            <Line name={t('settings.chat.htmlIn')} note={withSource(t('settings.chat.openInNote'), source('htmlIn'))}>
              <GiveBack settings={settings} names={['htmlIn']} />
              <Menu
                button={<Button opens label={htmlPlaces[values.htmlIn]()} />}
                items={(['app', 'computer'] as const).map((htmlIn) => ({ label: htmlPlaces[htmlIn](), on: values.htmlIn === htmlIn, onPress: () => void change({ set: { htmlIn } }) }))}
              />
            </Line>
          )}
        </section>
      )}
    </Leaf>
  );
}
