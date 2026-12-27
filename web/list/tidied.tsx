import { X } from 'lucide-react';
import { TidiedSchema } from '../../protocol/more-settings.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';

const address = '/api/tidied';
const answers = async (back: boolean) => putAnswer(address, await ask(TidiedSchema, address, { method: 'POST', body: { back } }));

/** How many chats were put away by themselves since somebody last looked, and the way back. */
export function Tidied() {
  const { value } = useAnswer(TidiedSchema, address);
  if (!value || value.chats.length === 0) return null;
  return (
    <div className="list-tidied" role="status">
      <span title={value.chats.map(({ title }) => title).join('\n')}>{t('tidy.did', { count: value.chats.length })}</span>
      <Button kind="bare" label={t('tidy.back')} onPress={() => answers(true)} />
      <Button kind="bare" icon={X} hint={t('state.dismiss')} onPress={() => answers(false)} />
    </div>
  );
}
