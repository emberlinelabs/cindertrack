import { z } from 'zod';
import type { Alone } from '../../protocol/goals.ts';
import { useAsked } from '../live/use-asked.ts';
import { Switch } from '../parts/switch.tsx';
import { TagInput } from '../parts/tag-input.tsx';
import { t } from '../words/words.ts';
import type { SettingsHere } from './ask.ts';
import { Part, TextLine } from './pieces.tsx';

/** What the rule begins with: small changes, and nothing that a mistake would be dear in. */
const first: Alone = { read: false, lines: 200, files: 5, never: ['package.json', 'migrations/**', '.github/**', '**/auth/**'] };
const LatelySchema = z.object({ yes: z.number(), of: z.number(), alone: z.number(), back: z.number() });
/** With fewer nobody can say how often a rule would have held. */
const enough = 10;

/** Which goals of a project land without a press. Off at first; each line of the rule has to hold. */
export function AlonePart({ project, settings: { answer, change } }: { project: string; settings: SettingsHere }) {
  const { landing, wants, delegation } = answer!.values;
  const rule = landing.alone ?? null;
  const keep = (part: Partial<Alone> | null) => change(({ landing: now }) => ({ set: { landing: { ...now, alone: part && { ...(now.alone ?? first), ...part } } } }));
  const isWhole = (most: number) => (text: string) => (/^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= most ? undefined : t('settings.wholeFrom', { least: 1, most }));
  return (
    <Part name={t('settings.projects.alone.name')} note={t('settings.projects.alone.note')}>
      <div className="leaf-switch">
        <Switch
          label={t('settings.projects.alone.on')} hint={t('settings.projects.alone.always')} on={rule !== null} off={rule === null && wants.length === 0 ? t('settings.projects.alone.noProof') : undefined}
          onChange={(on) => void keep(on ? {} : null)}
        />
      </div>
      {rule && (
        <>
          <div className="leaf-switch"><Switch label={t('settings.projects.alone.read')} on={rule.read} off={delegation.how === 'off' ? t('settings.projects.alone.readNeeds') : undefined} onChange={(read) => void keep({ read })} /></div>
          <TextLine label={t('settings.projects.alone.lines')} kind="number" step={50} least={1} most={100_000} value={String(rule.lines)} faultOf={isWhole(100_000)} onKeep={(lines) => keep({ lines: Number(lines) })} />
          <TextLine label={t('settings.projects.alone.files')} kind="number" step={1} least={1} most={10_000} value={String(rule.files)} faultOf={isWhole(10_000)} onKeep={(files) => keep({ files: Number(files) })} />
          <TagInput look="row" label={t('settings.projects.alone.never')} note={t('settings.projects.alone.neverNote')} value={rule.never} onChange={(never) => keep({ never })} />
        </>
      )}
      <Lately project={project} rule={rule ?? first} isOn={rule !== null} />
    </Part>
  );
}

/** Reckoned from the goals that are there, also before anybody switches it on. */
function Lately({ project, rule, isOn }: { project: string; rule: Alone; isOn: boolean }) {
  const { value } = useAsked(LatelySchema, `/api/projects/${encodeURIComponent(project)}/landed-alone?${new URLSearchParams({ rule: JSON.stringify(rule) })}`);
  if (!value) return null;
  return (
    <>
      <p className="leaf-sum">{value.of < enough ? t('settings.projects.alone.few') : t('settings.projects.alone.would', { count: value.of, yes: value.yes })}</p>
      {isOn && value.alone > 0 && <p className="leaf-sum">{t('settings.projects.alone.did', { count: value.alone, back: value.back })}</p>}
    </>
  );
}
