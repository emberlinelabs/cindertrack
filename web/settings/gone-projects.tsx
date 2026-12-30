import { useState } from 'react';
import { putAway } from '../list/project-acts.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Fold } from '../parts/fold.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { t } from '../words/words.ts';
import { Line, Part, useAttempt } from './pieces.tsx';

/** Projects without their folder: a drive that is not plugged in, or a folder that was deleted or moved. They are offered nowhere. */
export function GoneProjects() {
  const gone = useLists().projects.filter(({ missing }) => missing);
  const [isOpen, setOpen] = useState(false);
  const { trouble, attempt } = useAttempt();
  if (gone.length === 0) return trouble;

  return (
    <Fold name={t('settings.projects.goneOnes')} sum={gone.length} open={isOpen} onOpen={setOpen}>
      <Part>
        <p className="leaf-words">{t('settings.projects.goneNote')}</p>
        {gone.map((project) => (
          <Line key={project.id} lead={<ProjectMark of={project} />} name={<bdi>{project.name}</bdi>} note={<bdi className="leaf-path">{project.path}</bdi>}>
            <Button label={t('settings.projects.putAway')} hint={t('settings.projects.putAwayOf', { project: project.name })} onPress={async () => void (await attempt(() => putAway([project])))} />
          </Line>
        ))}
        {gone.length > 1 && <div className="leaf-acts"><Button label={t('settings.projects.putAllAway')} onPress={async () => void (await attempt(() => putAway(gone)))} /></div>}
        {trouble}
      </Part>
    </Fold>
  );
}
