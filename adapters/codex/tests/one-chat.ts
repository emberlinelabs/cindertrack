import { newId } from '../../../protocol/ids.ts';
import { codex } from '../index.ts';

/** A process with one chat, to be killed in the middle of a turn. Tells its events, one a line. */
const agent = await codex.open({
  chatId: 'c', adapter: 'codex', folder: process.argv[2]!, options: { model: null, effort: null, permission: 'ask', fast: false }, resume: null, skills: [], helpers: false,
  tools: null, preface: null, moreFolders: [], environment: process.env as Record<string, string>,
}, (event) => {
  console.log(JSON.stringify(event));
  if (event.type === 'turn-over') void agent.send({ id: newId(), text: 'serve and wait', files: [] });
});
await agent.send({ id: newId(), text: 'talk again', files: [] });
