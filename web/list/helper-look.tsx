import { effortWord } from '../chat/models.ts';
import { useNames } from '../goals/names.ts';
import { Badge } from '../parts/badge.tsx';
import { Logo } from '../parts/logo.tsx';
import './helper-look.css';

export interface RunsOnProps { title: string; adapter: string; model?: string | null | undefined; effort?: string | null | undefined }

/** In the tip of a helper's line: the model and effort it runs on, and its name where that is likely to be cut. */
export function HelperRunsOn({ title, adapter, model = null, effort }: RunsOnProps) {
  const name = useNames()({ adapter, model });
  return (
    <div className="helper-look">
      {title.length > 18 && <b><bdi>{title}</bdi></b>}
      <span><Logo of={adapter} /><bdi>{name}</bdi>{effort && <Badge>{effortWord(effort)}</Badge>}</span>
    </div>
  );
}
