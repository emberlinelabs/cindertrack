// Apart from `helper-chat.tsx`, which brings the whole talk along: the line over the message box is there before it.
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { goOn } from './helpers.ts';

export const GoOnHelper = ({ id }: { id: string }) => <Button kind="bare" label={t('crew.goOn')} hint={t('crew.goOnHint')} onPress={() => goOn(id).then(() => {})} />;
