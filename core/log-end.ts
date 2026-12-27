const most = 20_000;

/** The end of what goes out here from now on: whoever started the core may have thrown it away, or have it in a window nobody finds. */
export function endOf(stream: Pick<NodeJS.WriteStream, 'write'>): () => string {
  let text = '';
  const write = stream.write.bind(stream) as (...given: unknown[]) => boolean;
  stream.write = ((...given: unknown[]) => {
    text = (text + (typeof given[0] === 'string' ? given[0] : Buffer.from(given[0] as Uint8Array).toString())).slice(-most);
    return write(...given);
  }) as typeof stream.write;
  // The first line may be cut.
  return () => (text.length < most ? text : text.slice(text.indexOf('\n') + 1));
}
