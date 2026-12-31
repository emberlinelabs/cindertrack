import { useState } from 'react';
import { faces, familyOf, isThere, wear, wornBy, type Place, type WornValues } from '../frame/look.ts';
import { useWidth } from '../frame/width.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Field } from '../parts/field.tsx';
import { Menu } from '../parts/menu.tsx';
import { Switch } from '../parts/switch.tsx';
import { t, withMore } from '../words/words.ts';
import { useSettings, type SettingsHere } from './ask.ts';
import { LanguageMenu } from '../words/language-menu.tsx';
import { Palettes } from './palettes.tsx';
import { spread } from './spread.ts';
import { AgentsDrawn } from './agents-drawn.tsx';
import { Advanced, AsAll, GiveBack, Leaf, Line, Part, Troubles } from './pieces.tsx';
import { Shapes } from './shapes.tsx';
import { StartScenes } from './start-scenes.tsx';
import { SmallLayout } from './small-layout.tsx';
import { UsageAtFoot } from './usage-at-foot.tsx';

/** Seen at once; it goes back when it could not be kept. */
export const dresser = ({ answer, change }: SettingsHere) => async (set: Partial<WornValues>): Promise<void> => {
  const { values } = answer!;
  wear(wornBy({ ...values, ...set }));
  if (!(await change({ set }))) wear(wornBy(values));
};

/** Letters with marks and numbers, or a line of code with the signs that are easily mistaken for each other. */
function Sample({ place, font }: { place: Place; font: string }) {
  // A face is chosen by a person, so no style sheet can know it.
  const written = { fontFamily: font ? familyOf(font) : undefined };
  return place === 'code' ? <code style={written}>const last = await draw(ring, 16.4); // 0O 1lI</code> : <bdi style={written}>{t('settings.look.sample')}</bdi>;
}

function Font({ place, settings, onChange }: { place: Place; settings: SettingsHere; onChange: (font: string) => void }) {
  const value = settings.answer!.values[`font-${place}`];
  const [typed, setTyped] = useState<string | null>(null);
  const ours = faces.filter((face) => face.for.includes(place));
  const isOwn = value !== '' && !ours.some(({ id }) => id === value);
  const first = { id: '', name: t(place === 'talk' ? 'settings.look.asApp' : 'settings.look.ours') };
  const all = [first, ...ours, ...(isOwn ? [{ id: value, name: value }] : [])];
  const isMissing = typed !== null && typed.trim() !== '' && !isThere(typed);
  return (
    <>
      <Line name={t(`settings.look.font.${place}`)} note={<Sample place={place} font={value} />} back={<GiveBack settings={settings} names={[`font-${place}`]} of={t(`settings.look.font.${place}`)} />}>
        <Menu
          button={<Button opens label={all.find(({ id }) => id === value)!.name} />}
          items={[
            ...all.map(({ id, name }) => ({ label: name, on: id === value, font: id ? familyOf(id) : undefined, onPress: () => { setTyped(null); onChange(id); } })),
            'line' as const,
            { label: t('settings.look.otherFont'), on: false, onPress: () => setTyped(isOwn ? value : '') },
          ]}
        />
      </Line>
      {typed !== null && (
        <form className="leaf-form" onSubmit={(event) => { event.preventDefault(); if (!isMissing && typed.trim()) { onChange(typed.trim()); setTyped(null); } }}>
          <Field look="row" label={t('settings.look.fontName')} note={!isMissing && typed.trim() !== '' ? <Sample place={place} font={typed} /> : t('settings.look.fontNote')} value={typed} onChange={setTyped} wrong={isMissing ? t('settings.look.fontMissing') : undefined} />
          <div className="leaf-acts">
            <Button kind="bare" label={t('desk.cancel')} onPress={() => setTyped(null)} />
            <Button label={t('settings.look.useFont')} off={isMissing || typed.trim() === ''} onPress={() => { onChange(typed.trim()); setTyped(null); }} />
          </div>
        </form>
      )}
    </>
  );
}

function TalkLine<Name extends 'talk-size' | 'talk-space' | 'talk-width' | 'code-size'>({ settings, setting, name, values, onChoose }: { settings: SettingsHere; setting: Name; name: string; values: WornValues[Name][]; onChoose: (set: Partial<WornValues>) => void }) {
  const { answer } = settings;
  return (
    <Line name={name} back={<GiveBack settings={settings} names={[setting]} of={name} />}>
      <Choice name={name} value={answer!.values[setting] as WornValues[Name]} options={values.map((value) => ({ value, label: t(`settings.look.${value}`) }))} onChange={(value) => onChoose({ [setting]: value })} />
    </Line>
  );
}

export function Look() {
  const settings = useSettings(null);
  const isPhone = useWidth() === 'phone';
  const { answer, change } = settings;
  const values = answer?.values;

  const choose = dresser(settings);
  return (
    <Leaf name={t('settings.look.name')}>
      {values && (
        <>
          <Part name={t('settings.homes.general')}>
            <Line name={t('settings.look.colours')} back={<GiveBack settings={settings} names={['colours']} of={t('settings.look.colours')} />}>
              <Choice name={t('settings.look.colours')} value={values.colours} options={(['night', 'day', 'computer'] as const).map((value) => ({ value, label: t(`settings.look.${value}`) }))} onChange={(colours) => spread(() => void choose({ colours }))} />
            </Line>
            <Line name={t('settings.look.size')} back={<GiveBack settings={settings} names={['text-size']} of={t('settings.look.size')} />}>
              <Choice name={t('settings.look.size')} value={values['text-size']} options={(['small', 'normal', 'large'] as const).map((value) => ({ value, label: t(`settings.look.${value}`) }))} onChange={(size) => choose({ 'text-size': size })} />
            </Line>
            <Line name={t('settings.look.language')} note={t('settings.look.languageNote')}>
              <LanguageMenu value={values.language} onChange={(language) => void change(language === null ? { giveBack: ['language'] } : { set: { language } })} />
            </Line>
          </Part>
          <Palettes kept={values.palette} onKeep={(palette) => choose({ palette })} />
          <Shapes shape={values.shape} palette={values.palette} onChoose={choose} />
          <Part name={t('settings.look.layout')} aside={<AsAll settings={settings} names={['layout']} of={t('settings.look.layout')} />}>
            <div className="layouts" role="radiogroup" aria-label={t('settings.look.layout')}>
              {(['inline', 'beside', 'track'] as const).map((layout) => (
                <label key={layout}>
                  <SmallLayout of={layout} />
                  <input type="radio" name="layout-choice" checked={values.layout === layout} onChange={() => choose({ layout })} />
                  <span>{t(`settings.look.${layout}`)}</span>
                  <small>{t(`settings.look.${layout}Note`)}</small>
                </label>
              ))}
            </div>
            <UsageAtFoot settings={settings} />
          </Part>
          <StartScenes kept={values.startScene} onKeep={(startScene) => choose({ startScene })} />
          <AgentsDrawn kept={values.agentsDrawn} onKeep={(agentsDrawn) => change({ set: { agentsDrawn } })} />
          <Advanced
            about={[t('settings.look.text'), t('settings.look.fonts'), t('settings.code.name')]}
            holds={['settings.look.text', 'settings.look.talkSize', 'settings.look.talkSpace', 'settings.look.talkWidth', 'settings.look.fonts', 'settings.look.font.app', 'settings.look.font.talk', 'settings.look.font.code', 'settings.code.name', 'settings.code.size', 'settings.code.lines', 'settings.code.wrap']}
          >
            <Part name={t('settings.look.text')}>
              <TalkLine settings={settings} setting="talk-size" name={t('settings.look.talkSize')} values={['small', 'normal', 'large']} onChoose={choose} />
              <TalkLine settings={settings} setting="talk-space" name={t('settings.look.talkSpace')} values={['tight', 'normal', 'loose']} onChoose={choose} />
              {/* A phone is as wide as it is. */}
              {!isPhone && <TalkLine settings={settings} setting="talk-width" name={t('settings.look.talkWidth')} values={['narrow', 'normal', 'wide']} onChoose={choose} />}
            </Part>
            <Part name={t('settings.look.fonts')}>
              {(['app', 'talk', 'code'] as const).map((place) => <Font key={place} place={place} settings={settings} onChange={(font) => (font === '' ? change({ giveBack: [`font-${place}`] }, () => ({ names: [`font-${place}`], text: withMore(t(`settings.look.font.${place}`), t('settings.undone.first')) })) : choose({ [`font-${place}`]: font }))} />)}
            </Part>
            <Part name={t('settings.code.name')}>
              <TalkLine settings={settings} setting="code-size" name={t('settings.code.size')} values={['small', 'normal', 'large']} onChoose={choose} />
              <div className="leaf-switch"><Switch label={t('settings.code.lines')} on={values['code-lines']} onChange={(lines) => choose({ 'code-lines': lines })} /></div>
              <div className="leaf-switch"><Switch label={t('settings.code.wrap')} hint={t('settings.code.wrapNote')} on={values['code-wrap']} onChange={(wrap) => choose({ 'code-wrap': wrap })} /></div>
            </Part>
          </Advanced>
        </>
      )}
      <Troubles settings={settings} />
    </Leaf>
  );
}
