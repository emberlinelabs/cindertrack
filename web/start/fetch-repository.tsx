import { useEffect, useState } from 'react';
import { z } from 'zod';
import { ProjectAddedSchema, ProjectsSchema, type Project } from '../../protocol/services.ts';
import { putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Field } from '../parts/field.tsx';
import { Notice } from '../parts/notice.tsx';
import { share, t } from '../words/words.ts';

const way = '/api/projects';

/** What is being fetched on this computer, also what was begun on another page, and the address of the next. What was begun here is chosen once it is whole. */
export function FetchRepository({ parent, folder, onChosen, onBack }: { /** Its new folder is made in this one; `folder` is how that is said. */ parent: string; folder: string; onChosen: (project: Project) => void; onBack: () => void }) {
  const { value: known, again } = useAnswer(ProjectsSchema, way);
  const [address, setAddress] = useState('');
  const [wrong, setWrong] = useState<string>();
  const [mine, setMine] = useState<string | null>(null);
  const clones = known?.clones.filter(({ state }) => state === 'running' || state === 'failed') ?? [];
  const done = known?.clones.find(({ id, state }) => id === mine && state === 'done');
  const project = done && known?.projects.find(({ id }) => id === done.projectId);
  useEffect(() => {
    if (!project) return;
    setMine(null);
    onChosen(project);
  }, [project, onChosen]);

  const drop = async (id: string) => {
    await ask(z.unknown(), `/api/clones/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    again();
  };
  const fetchIt = async () => {
    setWrong(undefined);
    try {
      const { clone } = await ask(ProjectAddedSchema, way, { method: 'POST', body: { kind: 'clone', address: address.trim(), parent } });
      if (!clone) return;
      setMine(clone.id);
      setAddress('');
      // It stands there at once; the core says how far it is.
      if (known) putAnswer(way, { ...known, clones: [...known.clones.filter(({ id }) => id !== clone.id), clone] });
      again();
    } catch (error) {
      setWrong((error as Error).message);
    }
  };
  return (
    <form className="fetch-repository" onSubmit={(event) => { event.preventDefault(); if (address.trim()) void fetchIt(); }}>
      {clones.map((one) => (one.state === 'failed' ? (
        <Notice key={one.id} level="trouble" name={t('frame.fetchFailed', { address: one.address })} onClose={() => drop(one.id)}>{one.text}</Notice>
      ) : (
        <div key={one.id} className="fetching" role="status">
          <span><bdi>{one.address}</bdi></span>
          <output>{one.share === null ? t('frame.fetching') : share(one.share)}</output>
          <Button label={t('chat.stop')} onPress={() => drop(one.id)} />
        </div>
      )))}
      <Field label={t('frame.repositoryAddress')} value={address} onChange={(next) => { setAddress(next); setWrong(undefined); }} wrong={wrong} />
      <p className="hollow">{t('frame.fetchInto', { folder })}</p>
      <footer>
        <Button kind="bare" label={t('frame.back')} onPress={onBack} />
        <Button label={t('frame.fetch')} off={!address.trim()} onPress={fetchIt} />
      </footer>
    </form>
  );
}
