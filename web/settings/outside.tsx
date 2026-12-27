import { useState } from 'react';
import { SkippedSchema } from '../../protocol/more-settings.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Field } from '../parts/field.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { Leaf, Line, Part, useAttempt } from './pieces.tsx';

const where = '/api/outside/skipped';

/** Folders whose chats, begun in the agents' own programs, are not listed. */
export function OutsideChats() {
  const { value, error, again } = useAnswer(SkippedSchema, where);
  const [folder, setFolder] = useState('');
  const { trouble, attempt } = useAttempt();
  const skip = (one: string, on: boolean) => attempt(async () => putAnswer(where, await ask(SkippedSchema, where, { method: 'POST', body: { folder: one, on } })));
  const add = async () => { if (folder.trim() && (await skip(folder.trim(), true))) setFolder(''); };
  return (
    <Leaf name={t('settings.outside.name')} note={t('settings.outside.note')}>
      <Part name={t('settings.outside.folders')}>
        {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
        {value?.folders.length === 0 && <p className="leaf-words">{t('settings.outside.none')}</p>}
        {value?.folders.map(({ folder: one, chats }) => (
          <Line key={one} name={<bdi dir="ltr"><code>{one}</code></bdi>} note={chats > 0 ? t('settings.outside.hides', { count: chats }) : t('settings.outside.hidesNone')}>
            <Button label={t('settings.outside.back')} onPress={async () => void (await skip(one, false))} />
          </Line>
        ))}
        <form className="leaf-text" onSubmit={(event) => { event.preventDefault(); void add(); }}>
          <Field label={t('settings.outside.folder')} value={folder} onChange={setFolder} />
          <small>{t('settings.outside.folderNote')}</small>
          <Button label={t('settings.outside.add')} off={!folder.trim()} onPress={add} />
          <input type="submit" hidden />
        </form>
        {trouble}
      </Part>
    </Leaf>
  );
}
