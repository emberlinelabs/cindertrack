import './avatar.css';

/** The first letters of the first and the last word, whole as one reads them: an emoji or "Đ" is one. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter((word) => word && !/^(?:jr|sr|i{2,3}|iv)\.?$/i.test(word));
  const first = (word: string) => [...new Intl.Segmenter().segment(word)][0]?.segment.toLocaleUpperCase() ?? '';
  return words.length === 0 ? '?' : first(words[0]!) + (words.length > 1 ? first(words.at(-1)!) : '');
}

/** A person, by their letters. An agent has its own mark (`Logo`), a project its own too (`ProjectMark`). The name stands beside it, or is `isNamed` here. */
export const Avatar = ({ name, isNamed = false }: { name: string; isNamed?: boolean }) => <span className="avatar" role={isNamed ? 'img' : undefined} aria-label={isNamed ? name : undefined} aria-hidden={!isNamed || undefined} title={isNamed ? name : undefined}>{initialsOf(name)}</span>;

/** Several, one over the other, and how many more there are. */
export function Avatars({ names, most = 4 }: { names: string[]; most?: number }) {
  return (
    <span className="avatars">
      {names.slice(0, most).map((name, at) => <Avatar key={at} name={name} isNamed />)}
      {names.length > most && <span className="avatar" title={names.slice(most).join(', ')}>+{names.length - most}</span>}
    </span>
  );
}
