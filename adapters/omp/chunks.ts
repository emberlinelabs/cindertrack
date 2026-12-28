import { parse, type JsonRecord } from '../pi/wire.ts';

/** What OMP itself never goes beyond. */
const most = 64 * 1024 * 1024;

/**
 * Puts a record together again that OMP sends in pieces because it is longer than one frame. A sequence that breaks off or does not fit is left
 * out: whoever waits for an answer in it hears that none came.
 */
export function joined(take: (record: JsonRecord) => void): (record: JsonRecord) => void {
  let open: { chunkId: unknown; count: unknown; byteLength: unknown; parts: Buffer[] } | null = null;
  return (record) => {
    const { type, chunkId, index, count, byteLength, data } = record;
    if (type !== 'rpc_chunk') {
      open = null;
      return take(record);
    }
    if (index === 0) open = { chunkId, count, byteLength, parts: [] };
    if (!open || typeof data !== 'string' || Number(byteLength) > most || chunkId !== open.chunkId || count !== open.count || byteLength !== open.byteLength || index !== open.parts.length) return void (open = null);
    open.parts.push(Buffer.from(data, 'base64'));
    if (open.parts.length !== count) return;
    // The bytes, not the texts: a letter may be cut in two.
    const bytes = Buffer.concat(open.parts);
    open = null;
    const whole = bytes.length === byteLength ? parse(bytes) : null;
    if (whole) take(whole);
  };
}
