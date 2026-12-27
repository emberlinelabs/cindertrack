import { FolderLock } from 'lucide-react';
import { useState } from 'react';
import type { ProjectLine } from '../../protocol/wire.ts';
import { forBrowser } from '../live/key.ts';
import { isLoose } from '../live/loose.ts';
import './project-mark.css';

/** What `useLists` and the answers of the core have of a project; `icon` and `sign` are left out where it has none. */
export type Marked = Pick<ProjectLine, 'id' | 'name'> & { sign?: string | null | undefined; icon?: ProjectLine['icon'] | undefined };

type Look = 'broken' | 'dark' | 'light' | 'coloured';
const side = 16;
/** What there is to see of a picture that has loaded: only near black or only near white would be gone on a ground of that colour. */
function lookOf(picture: HTMLImageElement, isDrawing: boolean): Look {
  const pen = Object.assign(document.createElement('canvas'), { width: side, height: side }).getContext('2d');
  if (!pen) return 'coloured';
  pen.drawImage(picture, 0, 0, side, side);
  const { data } = pen.getImageData(0, 0, side, side);
  let [darkest, lightest] = [255, 0];
  for (let at = 0; at < data.length; at += 4) {
    if (data[at + 3]! < 128) continue;
    // By each colour for itself: a dark blue is seen by its blue.
    const [red, green, blue] = [data[at]!, data[at + 1]!, data[at + 2]!];
    [darkest, lightest] = [Math.min(darkest, red, green, blue), Math.max(lightest, red, green, blue)];
  }
  // A picture that breaks off after its first bytes loads without an error and shows nothing. Of a drawing without a size not every browser draws one here.
  if (darkest > lightest) return isDrawing ? 'coloured' : 'broken';
  return lightest < 80 ? 'dark' : darkest > 200 ? 'light' : 'coloured';
}

/** What one knows a project by, before its name: the sign the person gave it, else the icon found in its folder, else its first letter. The name beside it says it all to a screen reader. */
export function ProjectMark({ of }: { of: Marked | undefined }) {
  const [seen, setSeen] = useState<{ version: string; look: Look } | null>(null);
  if (!of) return null;
  const { id, name, sign, icon } = of;
  if (isLoose(id)) return <span className="project-mark" data-is="none" aria-hidden="true"><FolderLock /></span>;
  if (sign) return <span className="project-mark" data-is="sign" data-drawn={sign} aria-hidden="true" />;
  const look = seen?.version === icon?.version ? seen?.look : undefined;
  if (icon && look !== 'broken') {
    // A picture and never a part of the page: what a repository brings along may not run in here.
    const address = forBrowser(`/api/projects/${encodeURIComponent(id)}/files/bytes?${new URLSearchParams(icon)}`);
    // Safari says that it has loaded before it can be drawn.
    const see = (is: Look) => setSeen({ version: icon.version, look: is });
    return (
      <span className="project-mark" data-is="icon" data-look={look} aria-hidden="true">
        <img src={address} alt="" loading="lazy" decoding="async" draggable={false} onError={() => see('broken')} onLoad={({ currentTarget: it }) => void it.decode().then(() => see(lookOf(it, icon.path.toLowerCase().endsWith('.svg'))), () => see('broken'))} />
      </span>
    );
  }
  const [first = ''] = [...new Intl.Segmenter().segment(name.replace(/^[^\p{L}\p{N}]+/u, '') || name)].map(({ segment }) => segment);
  return <span className="project-mark" data-is="letter" data-drawn={first.toLocaleUpperCase()} aria-hidden="true" />;
}

/** Where it is named in passing: its mark and its name, which stay together. */
export const ProjectName = ({ of }: { of: Marked }) => <span className="project-name"><ProjectMark of={of} /><bdi>{of.name}</bdi></span>;
