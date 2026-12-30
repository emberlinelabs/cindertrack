import { useState } from 'react';
import { SkippedSchema } from '../../protocol/more-settings.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Field } from '../parts/field.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { Form, Leaf, Line, Part, useAttempt } from './pieces.tsx';

const where = '/api/outside/skipped';

/** Folders whose chats, begun in the agents' own programs, are not listed. */
export function OutsideChats() {
  const { value, error, again } = useAnswer(SkippedSchema, where);
  /** Null: none is being added. */
  const [folder, setFolder] = useState<string | null>(null);
  const { trouble, attempt } = useAttempt();
  const skip = async (one: string, on: boolean) => putAnswer(where, await ask(SkippedSchema, where, { method: 'POST', body: { folder: one, on } }));
  return (
    <Leaf name={t('settings.outside.name')} note={t('settings.outside.note')}>
      <Part
        name={t('settings.outside.folders')} onAdd={() => setFolder('')} none={value?.folders.length === 0 && t('settings.outside.none')}
        form={folder !== null && (
          <Form act={t('settings.outside.add')} off={!folder.trim()} onDo={async () => { await skip(folder.trim(), true); setFolder(null); }} onLeave={() => setFolder(null)}>
            <Field look="row" label={t('settings.outside.folder')} note={t('settings.outside.folderNote')} value={folder} onChange={setFolder} />
          </Form>
        )}
      >
        {error && !value && <Notice level="trouble">{t('settings.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>}
        {value?.folders.map(({ folder: one, chats }) => (
          <Line key={one} name={<bdi dir="ltr"><code>{one}</code></bdi>} note={chats > 0 ? t('settings.outside.hides', { count: chats }) : t('settings.outside.hidesNone')}>
            <Button label={t('settings.outside.back')} onPress={async () => void (await attempt(() => skip(one, false)))} />
          </Line>
        ))}
        {trouble}
      </Part>
    </Leaf>
  );
}
