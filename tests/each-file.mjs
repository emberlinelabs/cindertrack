/** Beside Node's own report: a message to `run.mjs` for each test file that is over. */
export default async function* eachFile(events) {
  for await (const { type, data } of events) if (type === 'test:summary' && data.file) process.send?.('over');
}
