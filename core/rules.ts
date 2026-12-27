import type { Adapter } from '../adapters/contract.ts';
import { isKept } from '../protocol/events.ts';
import { newId } from '../protocol/ids.ts';
import { RuleWishSchema, type Rule, type RuleWish } from '../protocol/services.ts';
import type { Topic } from '../protocol/wire.ts';
import { refuse } from './chats/refuse.ts';
import { check, type Route } from './http.ts';
import { reachesTooFar, wordsOfRule } from './permissions/beginning.ts';
import type { Judge } from './permissions/judge.ts';
import { Refusal } from './refusal.ts';
import type { RuleRow } from './store/asks.ts';
import type { Store } from './store/open.ts';

export interface RulesPorts {
  store: Store;
  adapterOf(id: string): Promise<Adapter>;
  environment(): NodeJS.ProcessEnv;
  judge: Pick<Judge, 'overrules'>;
  now(): number;
  news(...topics: Topic[]): void;
}
const mostRules = 200;

const reaches = (one: RuleRow): one is RuleRow & { lasts: Rule['lasts'] } => one.lasts === 'project' || one.lasts === 'always';
/** The same rule, given by two answers: it stands in the agent's file once. */
const isSame = (one: RuleRow, other: RuleRow) =>
  isKept(one.choiceId) ? one.choiceId === other.choiceId && one.adapter === other.adapter && one.projectId === other.projectId :
  one.adapter === other.adapter && one.lasts === other.lasts && one.rule === other.rule && one.allows === other.allows &&
  (one.lasts === 'always' || (one.lasts === 'project' ? one.folder === other.folder : one.chatId === other.chatId));

/** What answers allowed or forbade from then on: the agent keeps it in its own files, or we do (`adapters/kept.ts`); we know which answer made it. */
export function rulesOn({ store, adapterOf, environment, judge, now, news }: RulesPorts) {
  const forgetterOf = (id: string) => adapterOf(id).then(({ forget }) => forget, () => undefined);

  async function list(adapter: string | null): Promise<Rule[]> {
    const rows = store.asks.rules().filter(reaches).filter((one) => adapter === null || one.adapter === adapter);
    const once = rows.filter((one, at) => rows.findIndex((other) => isSame(one, other)) === at);
    return Promise.all(once.map(async ({ folder: _, choiceId, ...one }) => ({ ...one, canUndo: isKept(choiceId) || (await forgetterOf(one.adapter)) !== undefined })));
  }

  async function undo(chatId: string, askId: string): Promise<void> {
    const all = store.asks.rules();
    const mine = all.find((one) => one.chatId === chatId && one.askId === askId);
    // Pressed twice, or on two devices: it is done.
    if (!mine) return;
    if (reaches(mine) && !isKept(mine.choiceId)) {
      const forget = await forgetterOf(mine.adapter);
      if (!forget) refuse('cannot', 'Only the agent itself can take this rule back.');
      await forget(mine, environment());
    }
    store.inOne(() => {
      for (const one of all.filter((other) => isSame(mine, other))) store.asks.undo(one.chatId, one.askId, now());
      // A process that has read the rule keeps to it, so the next turn gets a new one.
      for (const { id, adapter, folder, projectId } of store.chats.lines()) {
        if (isKept(mine.choiceId)) {
          // We keep it, so whoever has it is told at once, in the middle of a turn too.
          if (adapter === mine.adapter && projectId === mine.projectId && !store.chats.get(id)!.runOver) store.outbox.command(id, { type: 'forget', choiceId: mine.choiceId }, now());
          continue;
        }
        const knows = mine.lasts === 'always' ? adapter === mine.adapter : mine.lasts === 'project' ? adapter === mine.adapter && folder === mine.folder : id === chatId;
        if (knows && !store.chats.get(id)!.runOver) store.chats.change(id, { runStale: true });
      }
    });
  }

  /** Of a rule a person writes: why it cannot be one. */
  function insistOnSense({ of, how, text, projectId }: RuleWish): void {
    if (projectId !== null && !store.projects.list().some(({ id }) => id === projectId)) throw new Refusal(404, 'not-found', 'There is no such project.');
    if (/\p{C}/u.test(text)) throw new Refusal(400, 'cannot', 'A rule is one line, without hidden characters.');
    if (of === 'file') return;
    const words = wordsOfRule(text);
    if (!words) throw new Refusal(400, 'cannot', 'Write how one command begins, such as: git push');
    if (how === 'allow' && reachesTooFar(words)) throw new Refusal(400, 'too-far', `What begins with "${text}" can run anything. Name more of it, or allow single commands when an agent asks.`);
  }

  function write(wish: RuleWish): void {
    insistOnSense(wish);
    store.inOne(() => {
      const all = store.rules.list();
      // One word on one thing: a later one takes the place of the one before.
      const same = all.filter(({ projectId, of, text }) => projectId === wish.projectId && of === wish.of && text === wish.text);
      if (all.length - same.length >= mostRules) throw new Refusal(400, 'too-many', 'There are 200 rules already. Take one away first.');
      for (const { id } of same) store.rules.remove(id);
      store.rules.add({ ...wish, id: newId(), at: now() });
      if (wish.how === 'allow') return;
      // What runners keep for single commands never comes by the core again, so each hears of it now, in the middle of a turn too.
      for (const { choiceId, rule, adapter, projectId } of store.asks.rules()) {
        if (!isKept(choiceId) || !judge.overrules(projectId, rule)) continue;
        for (const chat of store.chats.lines()) if (chat.adapter === adapter && chat.projectId === projectId && !store.chats.get(chat.id)!.runOver) store.outbox.command(chat.id, { type: 'forget', choiceId }, now());
      }
    });
    news('rules');
  }

  const answer = async (agent: string | null = null) => ({ body: { rules: await list(agent), own: store.rules.list() } });
  const routes: Route[] = [
    { method: 'GET', path: '/api/rules', for: 'device', run: ({ query }) => answer(query.get('agent')) },
    {
      method: 'POST',
      path: '/api/rules',
      for: 'device',
      run({ body }) {
        write(check(RuleWishSchema, body));
        return answer();
      },
    },
    {
      method: 'DELETE',
      path: '/api/rules/:id',
      for: 'device',
      run({ params }) {
        // Pressed twice, or on two devices: it is gone.
        if (store.rules.remove(params.id!)) news('rules');
        return answer();
      },
    },
  ];
  return { undo, routes };
}
