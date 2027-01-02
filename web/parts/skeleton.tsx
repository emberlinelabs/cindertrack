import './skeleton.css';

/** Where words will stand once they are there, as long as such lines mostly are. It comes late, so that what is there at once never flashes, and lies still. */
export function Loading({ name, lines = 3 }: { /** What is being read, for whoever listens. */ name: string; lines?: number }) {
  return (
    <div className="skeleton" role="status">
      <span className="sr-only">{name}</span>
      {Array.from({ length: lines }, (_, at) => <i key={at} aria-hidden="true" />)}
    </div>
  );
}
