import { PaletteSchema, ShapeSchema } from '../../protocol/services.ts';
import type { Palette, WornValues } from '../frame/look.ts';
import { fetchShape, type Shape } from '../frame/shape.ts';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { Switch } from '../parts/switch.tsx';
import { t } from '../words/words.ts';
import { Part } from './pieces.tsx';

/** Names, not words: they are the same in every language. */
export const names: Record<Shape, string> = {
  cinder: 'CinderTrack', affect: 'Linen', assistant: 'Paper', kokonut: 'Shell', shadcn: 'Pebble', cult: 'Prism', pierre: 'Ink', aion: 'Mist',
};
const none = () => {};
/** The palette with the colours a shape was drawn for has its name. */
const coloursOf = (shape: Shape): Palette | undefined => PaletteSchema.options.find((id) => id === shape);

// Each is shown on parts that wear it, and its colours on a drawing among the palettes, so all of them are needed here.
for (const shape of ShapeSchema.options) void fetchShape(shape, shape);

/** The shapes, each on a few real parts. It leaves the colours as they are, and offers its own. */
export function Shapes({ shape, palette, onChoose }: { shape: Shape; palette: Palette; onChoose: (set: Partial<WornValues>) => Promise<void> }) {
  const colours = coloursOf(shape);
  return (
    <Part name={t('settings.look.shape')} note={t('settings.look.shapeNote')}>
      <div className="small-pictures four" role="radiogroup" aria-label={t('settings.look.shape')}>
        {ShapeSchema.options.map((id) => (
          <div key={id} className="shape">
            <input type="radio" name="shape" aria-label={names[id]} checked={shape === id} onChange={() => void onChoose({ shape: id })} />
            <div className="shape-frame" aria-hidden inert>
              <div className="shape-sample" data-shape={id}>
                <Choice name="" value="night" options={(['night', 'day'] as const).map((value) => ({ value, label: t(`settings.look.${value}`) }))} onChange={none} />
                <Switch label={t('settings.code.lines')} on onChange={none} />
                <Button label={t('settings.look.useFont')} onPress={none} />
              </div>
            </div>
            <span aria-hidden>{names[id]}</span>
          </div>
        ))}
      </div>
      {colours && palette !== colours && <Button label={t('settings.look.shapeColours', { name: names[shape] })} onPress={() => onChoose({ palette: colours })} />}
    </Part>
  );
}
