import { useState } from 'react';
import type { SettingName } from '../../protocol/services.ts';
import { faces, familyOf, isThere, wear, wornBy, type Place, type WornValues } from '../frame/look.ts';
import { useWidth } from '../frame/width.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Field } from '../parts/field.tsx';
import { Menu } from '../parts/menu.tsx';
import { Switch } from '../parts/switch.tsx';
import { t } from '../words/words.ts';
import { useSettings, type SettingsHere } from './ask.ts';
import { LanguageMenu } from '../words/language-menu.tsx';
import { Palettes } from './palettes.tsx';
import { AsAll, GiveBack, Leaf, Line, Part, sourceOf, Troubles, withSource } from './pieces.tsx';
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

function Font({ place, value, onChange }: { place: Place; value: string; onChange: (font: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const ours = faces.filter((face) => face.for.includes(place));
  const isOwn = value !== '' && !ours.some(({ id }) => id === value);
  const first = { id: '', name: t(place === 'talk' ? 'settings.look.asApp' : 'settings.look.ours') };
  const all = [first, ...ours, ...(isOwn ? [{ id: value, name: value }] : [])];
  const isMissing = typed !== null && typed.trim() !== '' && !isThere(typed);
  return (
    <>
      <Line name={t(`settings.look.font.${place}`)} note={<Sample place={place} font={value} />}>
        {value !== '' && <Button kind="bare" label={t('settings.look.toDefault')} onPress={() => { setTyped(null); onChange(''); }} />}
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
        <form className="leaf-text" onSubmit={(event) => { event.preventDefault(); if (!isMissing && typed.trim()) { onChange(typed.trim()); setTyped(null); } }}>
          <Field label={t('settings.look.fontName')} value={typed} onChange={setTyped} wrong={isMissing ? t('settings.look.fontMissing') : undefined} />
          {!isMissing && typed.trim() !== '' && <p><Sample place={place} font={typed} /></p>}
          <Button label={t('settings.look.useFont')} off={isMissing || typed.trim() === ''} onPress={() => { onChange(typed.trim()); setTyped(null); }} />
        </form>
      )}
    </>
  );
}

function TalkLine<Name extends 'talk-size' | 'talk-space' | 'talk-width' | 'code-size'>({ settings, setting, name, values, onChoose }: { settings: SettingsHere; setting: Name; name: string; values: WornValues[Name][]; onChoose: (set: Partial<WornValues>) => void }) {
  const { answer } = settings;
  return (
    <Line name={name} note={sourceOf(answer!, [setting])}>
      <GiveBack settings={settings} names={[setting]} />
      <Choice name={name} value={answer!.values[setting] as WornValues[Name]} options={values.map((value) => ({ value, label: t(`settings.look.${value}`) }))} onChange={(value) => onChoose({ [setting]: value })} />
    </Line>
  );
}

export function Look() {
  const settings = useSettings(null);
  const isPhone = useWidth() === 'phone';
  const { answer, change } = settings;
  const values = answer?.values;

  const source = (name: SettingName) => sourceOf(answer!, [name]);

  const choose = dresser(settings);
  return (
    <Leaf name={t('settings.look.name')} note={t('settings.look.from')}>
      <Troubles settings={settings} />
      {values && (
        <>
          <Part name={t('settings.look.layout')} aside={<AsAll settings={settings} names={['layout']} />}>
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
          </Part>
          <Shapes shape={values.shape} palette={values.palette} onChoose={choose} />
          <Palettes kept={values.palette} onKeep={(palette) => choose({ palette })} />
          <StartScenes kept={values.startScene} onKeep={(startScene) => choose({ startScene })} />
          <UsageAtFoot settings={settings} />
          <section className="leaf-part">
            <Line name={t('settings.look.colours')} note={source('colours')}>
              <GiveBack settings={settings} names={['colours']} />
              <Choice name={t('settings.look.colours')} value={values.colours} options={(['night', 'day', 'computer'] as const).map((value) => ({ value, label: t(`settings.look.${value}`) }))} onChange={(colours) => choose({ colours })} />
            </Line>
            <Line name={t('settings.look.size')} note={source('text-size')}>
              <GiveBack settings={settings} names={['text-size']} />
              <Choice name={t('settings.look.size')} value={values['text-size']} options={(['small', 'normal', 'large'] as const).map((value) => ({ value, label: t(`settings.look.${value}`) }))} onChange={(size) => choose({ 'text-size': size })} />
            </Line>
            <TalkLine settings={settings} setting="talk-size" name={t('settings.look.talkSize')} values={['small', 'normal', 'large']} onChoose={choose} />
            <TalkLine settings={settings} setting="talk-space" name={t('settings.look.talkSpace')} values={['tight', 'normal', 'loose']} onChoose={choose} />
            {/* A phone is as wide as it is. */}
            {!isPhone && <TalkLine settings={settings} setting="talk-width" name={t('settings.look.talkWidth')} values={['narrow', 'normal', 'wide']} onChoose={choose} />}
            {(['app', 'talk', 'code'] as const).map((place) => <Font key={place} place={place} value={values[`font-${place}`]} onChange={(font) => (font === '' ? change({ giveBack: [`font-${place}`] }) : choose({ [`font-${place}`]: font }))} />)}
            <p className="leaf-sum">{t('settings.look.fontNote')}</p>
            <TalkLine settings={settings} setting="code-size" name={t('settings.code.size')} values={['small', 'normal', 'large']} onChoose={choose} />
            <div className="leaf-switch"><Switch label={t('settings.code.lines')} on={values['code-lines']} onChange={(lines) => choose({ 'code-lines': lines })} /></div>
            <div className="leaf-switch"><Switch label={t('settings.code.wrap')} hint={t('settings.code.wrapNote')} on={values['code-wrap']} onChange={(wrap) => choose({ 'code-wrap': wrap })} /></div>
            <Line name={t('settings.look.language')} note={withSource(t('settings.look.languageNote'), source('language'))}>
              <LanguageMenu value={values.language} onChange={(language) => void change(language === null ? { giveBack: ['language'] } : { set: { language } })} />
            </Line>
          </section>
        </>
      )}
    </Leaf>
  );
}
