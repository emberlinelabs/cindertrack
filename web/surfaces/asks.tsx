import type { Binding } from '../../protocol/surfaces.ts';
import { visible } from '../../protocol/visible.ts';
import { act } from '../live/act.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { around, duration, t } from '../words/words.ts';

/** What a person agrees to, word for word; null: nothing has to be agreed to. */
export const agreedWords = (does: Binding['does']): string | null => (does.type === 'command' ? does.command : does.type === 'begin-goal' ? does.wish : null);

const agree = (surfaceId: string, { id, does }: Binding, agreed: boolean): Promise<void> | undefined => {
  const words = agreedWords(does);
  if (words === null) return;
  return act({ type: 'surface-agree', surfaceId, bindingId: id, command: words, ...(does.type === 'command' && does.every !== undefined && { every: does.every }), agreed });
};

/** The same words asked twice under one label are one question: the core takes one answer for both. */
export const askedOf = (bindings: Binding[]): Binding[] => {
  const seen = new Set<string>();
  return bindings.filter(({ state, does, path, label }) => {
    const words = JSON.stringify([does, path === null && label]);
    return state === 'asked' && !seen.has(words) && seen.add(words);
  });
};

/** What the surface wants to run, asked by the app itself and outside of what the agent drew: word for word, with where and when. */
export function Asks({ surfaceId, asked, folder, wordsOf, onTrouble }: { surfaceId: string; asked: Binding[]; folder: string; /** What stands on the button that runs it. */ wordsOf(bindingId: string): string | undefined; onTrouble(error: Error): void }) {
  return asked.map((one, index) => {
    const { id, does, path } = one;
    const label = wordsOf(id) ?? one.label;
    if (does.type !== 'command' && does.type !== 'begin-goal') return null;
    const isCommand = does.type === 'command';
    const answer = (agreed: boolean) => () => agree(surfaceId, one, agreed)?.catch(onTrouble);
    const when = path === null ? t('surface.onPress') : isCommand && does.every !== undefined ? t('surface.every', { time: duration(does.every * 1000) }) : t('surface.onceSeen');
    return (
      <section key={id} className="surface-ask" aria-label={t('surface.wantsRun')}>
        <h3>{path !== null ? t('surface.wantsRun') : t(isCommand ? 'surface.wantsPress' : 'surface.wantsGoal', { label })}</h3>
        {isCommand ? <Code text={does.command} language="sh" wraps /> : <blockquote dir="auto">{visible(does.wish)}</blockquote>}
        <p>{isCommand && <>{when}. {t('surface.folder')} <code dir="ltr">{visible(folder)}</code></>}</p>
        <footer><Button label={t('surface.refuse')} onPress={answer(false)} /><Button kind={index === 0 ? 'main' : 'plain'} label={t(isCommand ? 'surface.allow' : 'surface.allowGoal')} onPress={answer(true)} /></footer>
      </section>
    );
  });
}

/** Sources that give nothing, and what was refused: quiet lines, each with its way on. */
export function Troubles({ surfaceId, bindings, onTrouble }: { surfaceId: string; bindings: Binding[]; onTrouble(error: Error): void }) {
  const wrong = bindings.filter(({ state, path }) => state === 'refused' || (state === 'failed' && path !== null));
  return wrong.length > 0 && (
    <ul className="surface-troubles">
      {wrong.map((one) => {
        const isRefused = one.state === 'refused';
        const [before, after] = around(isRefused ? 'surface.refused' : 'surface.sourceFailed', 'label');
        return (
          <li key={one.id}>
            <div><p>{before}<code dir="ltr">{one.label}</code>{after}</p>{!isRefused && one.ran?.said && <pre dir="ltr">{one.ran.said}</pre>}</div>
            <Button kind="bare" label={t(isRefused ? 'surface.allow' : 'surface.again')} onPress={() => (isRefused ? agree(surfaceId, one, true) : act({ type: 'surface-run', surfaceId, bindingId: one.id }))?.catch(onTrouble)} />
          </li>
        );
      })}
    </ul>
  );
}
