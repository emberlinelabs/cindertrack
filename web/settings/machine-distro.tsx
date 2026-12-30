import type { ReactNode } from 'react';
import type { Machine } from '../../protocol/machines.ts';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { said, t } from '../words/words.ts';

/** What stands under a Windows until the person has said in which Linux of it they work, or while it has none. */
export function PickDistro({ machine: { distro, words }, onPick }: { machine: Machine; onPick: (distro: string) => Promise<unknown> }): ReactNode {
  if (!distro?.all.length) {
    return (
      <>
        {words && <p>{t('settings.machineThere.noLinuxWhy', { why: said(words) })}</p>}
        <p>{t('settings.machineThere.noLinuxHow')}</p>
        <Code text="wsl --install" />
        <Code text="wsl --update" />
      </>
    );
  }
  return (
    <>
      <p>{t('settings.machineThere.inLinux')}</p>
      <div className="leaf-acts" role="group" aria-label={t('settings.machineThere.isWindows')}>
        {distro.all.map((one) => <Button key={one} label={one} onPress={async () => void (await onPick(one))} />)}
      </div>
    </>
  );
}
