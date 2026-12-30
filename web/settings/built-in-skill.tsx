import type { SkillId } from '../../protocol/goals.ts';
import { machineOf } from '../../protocol/machines.ts';
import { SkillWordsSchema } from '../../protocol/services.ts';
import { answersChanged } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { t } from '../words/words.ts';
import { useSettings } from './ask.ts';
import { Inner } from './desk/shared.tsx';
import { TextEdit } from './desk/text-edit.tsx';
import { Part, useScope } from './pieces.tsx';

/** What a skill of ours tells an agent, for the person to change. A chosen project says only on which computer: the words hold for all of them. */
export function BuiltInSkill({ id }: { id: SkillId }) {
  const [project] = useScope();
  const { answer } = useSettings(project);
  const where = `/api/settings/skills/${id}`;
  /** Words that were not saved stay with the computer they were written for. */
  const computer = project && machineOf(project);
  return (
    <Inner page="work" back={t('settings.work.name')} name={t(`settings.work.skill.${id}.name`)} note={t('settings.work.skillHolds')}>
      <Part>
        <TextEdit
          path={computer ? `${computer}/${id}/SKILL.md` : `${id}/SKILL.md`}
          keeper={{
            isOriginal: !answer?.skills.find((skill) => skill.id === id)?.edited,
            read: () => ask(SkillWordsSchema, `${where}${project === null ? '' : `?project=${encodeURIComponent(project)}`}`),
            async write(version, text) {
              try {
                return await ask(SkillWordsSchema, where, { method: 'POST', body: { version, text, ...(project !== null && { project }) } });
              } finally {
                answersChanged(['settings']);
              }
            },
          }}
        />
      </Part>
    </Inner>
  );
}
