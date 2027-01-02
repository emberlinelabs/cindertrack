import { useState } from 'react';
import { ProgramsSchema } from '../../protocol/more-settings.ts';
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
import { countIn, Form, GiveBack, Leaf, Line, Part, TextLine, Troubles, wholeFrom } from './pieces.tsx';

const htmlPlaces = { app: () => t('settings.chat.htmlApp'), computer: () => t('settings.chat.htmlComputer') };

/** What opens a file from a link: our own page, a program that was found, or a command. */
function OpenIn({ settings, value }: { settings: SettingsHere; value: string }) {
  const { value: found } = useAnswer(ProgramsSchema, '/api/programs');
  const [command, setCommand] = useState<string | null>(null);
  const nameOf = ({ id, label }: { id: string; label: string }) => (id === 'system' ? t('settings.chat.system', { system: label }) : label);
  const programs = found?.programs ?? [];
  const chosen = programs.find(({ id }) => id === value);
  const isOwn = value.includes('{file}');
  const isWrong = command !== null && command.trim() !== '' && !command.includes('{file}');
  const choose = async (openIn: string) => { if (await settings.change({ set: { openIn } })) setCommand(null); };
  return (
    <>
      <Line name={t('settings.chat.openIn')} back={<GiveBack settings={settings} names={['openIn']} of={t('settings.chat.openIn')} />}>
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
        <Form act={t('settings.chat.useCommand')} off={isWrong || command.trim() === ''} onDo={() => choose(command.trim())} onLeave={() => setCommand(null)}>
          <Field look="row" label={t('settings.chat.command')} note={t('settings.chat.commandNote', { file: '{file}', line: '{line}' })} value={command} onChange={setCommand} wrong={isWrong ? t('settings.chat.commandWrong', { file: '{file}' }) : undefined} />
        </Form>
      )}
    </>
  );
}

export function ChatSettings() {
  const settings = useSettings(null);
  const { answer, change } = settings;
  // It opens on the owner's screen.
  const guest = useGuest();
  const values = answer?.values;
  const isThumb = isUnderThumb();
  const agents = useAgents().value?.agents.filter(({ installed }) => installed) ?? [];
  const suggesting = agents.filter(({ abilities }) => abilities.suggests);
  const ahead = agents.filter(({ abilities }) => abilities.notesAhead);
  return (
    <Leaf name={t('settings.chat.name')}>
      {values && (
        <>
          {(!isThumb || suggesting.length > 0) && (
            <Part name={t('settings.chat.box')}>
              {/* Under a thumb Enter is a new line, and the button sends. */}
              {!isThumb && (
                <Line name={t('settings.chat.sendWith')} back={<GiveBack settings={settings} names={['sendWith']} of={t('settings.chat.sendWith')} />}>
                  <Choice name={t('settings.chat.sendWith')} value={values.sendWith} options={[{ value: 'enter', label: t('settings.chat.enter') }, { value: 'mod-enter', label: keyWords('⌘Enter') }]} onChange={(sendWith) => change({ set: { sendWith } })} />
                </Line>
              )}
              {suggesting.length > 0 && <div className="leaf-switch"><Switch label={t('settings.chat.suggest')} hint={t('settings.chat.suggestNote', { agents: suggesting.map(({ label }) => label).join(', ') })} on={values.suggestNext} onChange={(suggestNext) => change({ set: { suggestNext } })} /><GiveBack settings={settings} names={['suggestNext']} of={t('settings.chat.suggest')} /></div>}
              {!isThumb && <div className="leaf-switch"><Switch label={t('settings.chat.vim')} hint={t('settings.chat.vimNote')} on={values.vimKeys} onChange={(vimKeys) => change({ set: { vimKeys } })} /><GiveBack settings={settings} names={['vimKeys']} of={t('settings.chat.vim')} /></div>}
            </Part>
          )}
          <Part name={t('settings.chat.working')}>
            <div className="leaf-switch"><Switch label={t('settings.chat.thoughts')} hint={t('settings.chat.thoughtsNote')} on={values.thoughts} onChange={(thoughts) => change({ set: { thoughts } })} /><GiveBack settings={settings} names={['thoughts']} of={t('settings.chat.thoughts')} /></div>
            <div className="leaf-switch"><Switch label={t('settings.chat.goOn')} hint={t('settings.chat.goOnNote')} on={values.goOnAfterLimit} onChange={(goOnAfterLimit) => change({ set: { goOnAfterLimit } })} /><GiveBack settings={settings} names={['goOnAfterLimit']} of={t('settings.chat.goOn')} /></div>
            <div className="leaf-switch"><Switch label={t('early.setting')} hint={t('early.settingNote')} on={values.foldEarly} onChange={(foldEarly) => change({ set: { foldEarly } })} /><GiveBack settings={settings} names={['foldEarly']} of={t('early.setting')} /></div>
            {values.foldEarly && <TextLine label={t('early.from')} kind="number" step={10_000} least={20_000} most={2_000_000} unit={t('early.tokens')} value={number(values.foldFrom)} faultOf={wholeFrom(20_000, 2_000_000)} onKeep={(text) => change({ set: { foldFrom: countIn(text)! } })} />}
            {ahead.length > 0 && <div className="leaf-switch"><Switch label={t('early.ahead')} hint={t('early.aheadNote', { agents: ahead.map(({ label }) => label).join(', ') })} on={values.notesAhead} onChange={(notesAhead) => change({ set: { notesAhead } })} /><GiveBack settings={settings} names={['notesAhead']} of={t('early.ahead')} /></div>}
          </Part>
          <Part name={t('settings.chat.names.name')}><Names settings={settings} values={values} /></Part>
          <Part name={t('tidy.name')}>
            <Line name={t('tidy.after')} note={t('tidy.afterNote')} back={<GiveBack settings={settings} names={['tidyAfter']} of={t('tidy.after')} />}>
              <Menu
                button={<Button opens label={values.tidyAfter === 'never' ? t('tidy.never') : t('tidy.days', { count: Number(values.tidyAfter) })} />}
                items={(['never', '7', '14', '30'] as const).map((tidyAfter) => ({ label: tidyAfter === 'never' ? t('tidy.never') : t('tidy.days', { count: Number(tidyAfter) }), on: values.tidyAfter === tidyAfter, onPress: () => void change({ set: { tidyAfter } }) }))}
              />
            </Line>
            <div className="leaf-switch"><Switch label={t('tidy.landed')} hint={t('tidy.landedNote')} on={values.tidyLanded} onChange={(tidyLanded) => change({ set: { tidyLanded } })} /><GiveBack settings={settings} names={['tidyLanded']} of={t('tidy.landed')} /></div>
          </Part>
          {!guest && (
            <Part name={t('settings.chat.files')} note={t('settings.chat.openInNote')}>
              <OpenIn settings={settings} value={values.openIn} />
              <Line name={t('settings.chat.htmlIn')} back={<GiveBack settings={settings} names={['htmlIn']} of={t('settings.chat.htmlIn')} />}>
                <Menu
                  button={<Button opens label={htmlPlaces[values.htmlIn]()} />}
                  items={(['app', 'computer'] as const).map((htmlIn) => ({ label: htmlPlaces[htmlIn](), on: values.htmlIn === htmlIn, onPress: () => void change({ set: { htmlIn } }) }))}
                />
              </Line>
            </Part>
          )}
        </>
      )}
      <Troubles settings={settings} />
    </Leaf>
  );
}
