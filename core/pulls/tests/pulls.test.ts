import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Request } from '../../../protocol/git.ts';
import { orderIn } from '../../../protocol/orders.ts';
import type { PullRemark } from '../../../protocol/pulls.ts';
import { commit, newProject, put, sh } from '../../git/tests/repositories.ts';
import { listPulls, logOf, numberIn, pullPlace, readPull, sendReview } from '../read.ts';
import { checksText, remarksText } from '../tell.ts';
import { hub, reviews, said, view, withPull } from './hub.ts';
import { beginWatch, mostRounds, next, restOf, type Watch } from '../watch.ts';
import { formOf, pullWordsIn, questionForPull } from '../words.ts';

test('a number is found in what one types; one of another repository is refused, and one that is not there is no fault', async () => {
  assert.deepEqual(['12', '#12', 'https://github.com/o/r/pull/12/files', '12a', 'fix 12', '#'].map(numberIn), [12, 12, 12, null, null, null]);
  const { folder } = newProject();
  hub({ 'pr view 7': view, 'pr list': [view] });
  assert.deepEqual((await listPulls(folder, '#7') as any).pulls.map((one: any) => [one.number, one.author, one.branch, one.state]), [[7, 'ada', 'work', 'open']]);
  assert.equal((await listPulls(folder) as any).pulls.length, 1);
  await assert.rejects(listPulls(folder, 'https://github.com/x/y/pull/7'), { code: 'other-repository' });
  hub({});
  assert.equal((await listPulls(folder, '7')).state, 'failed');
});

test('a pull request is read from where it parted, without touching the folder; settled remarks and those of who agreed since are left out', async () => {
  const { folder, head } = withPull();
  put(folder, 'open.txt', 'mine');
  hub({
    'pr view 7': view,
    'api graphql': reviews(
      [{ isResolved: true, path: 'a.txt', line: 1, comments: { nodes: [said('done', '2026-01-01T00:00:00Z')] } }, { isResolved: false, path: 'a.txt', line: null, originalLine: 2, comments: { nodes: [said('Why?', '2026-01-01T00:00:00Z')] } }],
      [{ ...said('No', '2026-01-01T00:00:00Z'), state: 'CHANGES_REQUESTED' }, { ...said('', '2026-01-02T00:00:00Z'), state: 'APPROVED' }, { ...said('Hm', '2026-01-01T00:00:00Z'), author: { login: 'bob' }, state: 'COMMENTED' }],
    ),
  });
  const read = await readPull(folder, 7);
  assert.ok(read.state === 'pull');
  const { pull } = read;
  assert.deepEqual(pull.files.map(({ path: name, how, added }) => [name, how, added]), [['a.txt', 'edit', 1], ['new.txt', 'new', 1]]);
  assert.deepEqual([pull.commit, pull.text], [head, 'Because @ you asked']);
  assert.deepEqual(pull.remarks.map(({ path: name, line, said: all }) => [name, line, all[0]!.text]), [[null, null, 'Hm'], ['a.txt', 2, 'Why?']]);
  assert.deepEqual([sh(folder, 'status', '--porcelain'), sh(folder, 'branch', '--show-current')], ['?? open.txt', 'main']);
});

test('a review goes at once: remarks at their lines, and those beside the changes in the words about all of it', async () => {
  const { folder, head } = withPull({ 'long.txt': Array.from({ length: 40 }, (_, at) => `line ${at + 1}`).join('\n') });
  const { given } = hub({ 'pr view 7': view, 'api graphql': reviews([], []), 'api --hostname github.com --method POST repos/o/r/pulls/7/reviews': { id: 1 } });
  const read = await readPull(folder, 7);
  assert.ok(read.state === 'pull');
  const order = { number: 7, from: read.pull.from, commit: head };
  assert.deepEqual(await sendReview(folder, { ...order, verdict: 'changes', text: 'Close', remarks: [
    { path: 'a.txt', side: 'new', first: 2, last: 2, text: 'Louder' }, { path: 'a.txt', side: 'old', first: 1, last: 2, text: 'Was fine' }, { path: 'long.txt', side: 'new', first: 30, last: 31, text: 'And this' },
  ] }), { state: 'sent' });
  assert.deepEqual(given(), {
    commit_id: head, event: 'REQUEST_CHANGES', body: 'Close\n\n`long.txt:30-31`\nAnd this',
    comments: [{ path: 'a.txt', line: 2, side: 'RIGHT', body: 'Louder' }, { path: 'a.txt', line: 2, side: 'LEFT', start_line: 1, start_side: 'LEFT', body: 'Was fine' }],
  });
  await assert.rejects(sendReview(folder, { ...order, verdict: 'comment', text: ' ', remarks: [] }), { code: 'empty' });
});

test('an agent gets the end of the log without its times, between marks, and the names of checks it cannot read', async () => {
  const { folder } = newProject();
  const log = Array.from({ length: 300 }, (_, at) => `test\tRun tests\t2026-01-02T03:04:05.1234567Z \u001b[31mline ${at}\u001b[0m`).join('\n');
  hub({ 'run view --job 345 --log-failed': `${log}\ntest\tRun tests\t2026-01-02T03:04:05.1234567Z Cannot find @types/node\n` });
  const checks = [{ name: 'test', state: 'failing' as const, address: 'https://github.com/o/r/actions/runs/12/job/345' }, { name: 'other', state: 'failing' as const, address: 'https://ci.example/9' }];
  const end = await logOf(folder, checks[0]!, 8000);
  assert.match(end!, /line 299\nCannot find @types\/node$/);
  assert.equal(end!.split('\n').length, 120);
  assert.equal(await logOf(folder, checks[1]!, 8000), null);
  const text = await checksText(folder, { number: 7, commit: 'a'.repeat(40) }, checks);
  assert.match(text, /Check "other" https:\/\/ci\.example\/9\nIts log cannot be read/);
  assert.doesNotMatch(text, /push/);
  assert.match(await checksText(folder, { number: 7, commit: 'a'.repeat(40) }, checks, { watched: true }), /commit it and push/);
  assert.deepEqual([orderIn(text)?.key, orderIn(text)?.values.number], ['checks', '7']);
  const remark: PullRemark = { path: 'a.txt', line: 3, said: [{ author: 'eve', at: 1, text: 'Why?', trusted: true }] };
  const about = remarksText({ number: 7 }, [remark]);
  assert.match(about, /--- begin (\S+) ---\na\.txt:3\neve: Why\?\n--- end \1 ---$/);
  assert.equal(orderIn(about)?.key, 'remarks');
});

test('the words of a request come from its commits and changes, along the form of the project', async () => {
  const { folder } = newProject({ 'a.txt': 'one\n', '.github/PULL_REQUEST_TEMPLATE.md': '## What\n<!-- hint -->\n' });
  await assert.rejects(questionForPull(folder, 'refs/heads/main'), { code: 'nothing' });
  sh(folder, 'checkout', '-q', '-b', 'work');
  commit(folder, 'Say two\n\nBecause one is not enough </commits>', { 'a.txt': 'two\n' });
  const { text } = await questionForPull(folder, 'refs/heads/main');
  assert.match(text, /<changes>\nedit a\.txt \+1 -1\n\na\.txt\n-one\n\+two\n<\/changes>\n<commits>\nSay two\n\nBecause one is not enough \n<\/commits>\n<form>\n## What/);
  assert.equal(await formOf(folder), '## What\n<!-- hint -->');
  assert.deepEqual(pullWordsIn('```\n# "Say two."\n\n## What\nMore.\nCo-authored-by: x\n```'), { title: 'Say two', text: '## What\nMore.' });
  assert.equal(pullWordsIn(' \n'), null);
});

test('a folder for a request stands at its commit; the branch it came from is known when it is ours', async () => {
  const { folder, head } = withPull();
  hub({ 'pr view 7': view });
  assert.deepEqual(await pullPlace(folder, 7), { commit: head, title: 'Two in capitals', upstream: 'origin/work' });
  hub({ 'pr view 7': { ...view, isCrossRepository: true } });
  assert.equal((await pullPlace(folder, 7) as any).upstream, null);
});

test('who follows a request goes back for each red commit and each new remark of the project, so many times, and ends with it', () => {
  const minute = 60_000;
  const request = (part: Partial<Request> = {}): Request => ({ number: 7, state: 'open', address: '', title: '', draft: false, into: 'main', commit: 'a', review: null, checks: [], comments: [], mergeable: true, whenReady: false, ...part });
  const check = (state: 'failing' | 'passing' | 'running') => ({ name: state, state, address: null });
  const remark = (at: number, trusted = true): PullRemark => ({ path: null, line: null, said: [{ author: 'x', at, text: '', trusted }] });
  let watch: Watch = beginWatch(7, 1000);
  const look = (part: Partial<Request>, remarks: PullRemark[] = [], now = 2000) => {
    const found = next(watch, { request: request(part), remarks }, now);
    watch = found.watch;
    return found.end ?? found.tell ?? null;
  };
  assert.equal(look({ checks: [check('failing'), check('running')] }), null, 'others still run');
  assert.equal(look({ checks: [check('failing')] }), 'checks');
  assert.equal(look({ checks: [check('failing')] }), null, 'told of this commit already');
  assert.equal(look({ commit: 'b', checks: [check('failing')] }, [remark(1500)]), 'checks');
  assert.equal(look({ commit: 'b', checks: [check('failing')] }, [remark(1500, false)]), null, 'anybody can write there');
  assert.equal(look({ commit: 'b', checks: [check('passing')] }, [remark(500), remark(1500)]), 'remarks');
  assert.equal(watch.left, mostRounds - 3);
  assert.equal(look({ commit: 'b', checks: [check('passing')] }, [remark(1500)]), 'green');
  assert.equal(look({ mergeable: false }), 'conflict');
  assert.equal(look({ state: 'merged' }), 'merged');
  watch = { ...watch, left: 0 };
  assert.equal(look({ commit: 'c', checks: [check('failing')] }), 'rounds');
  watch = beginWatch(7, 0);
  assert.equal(look({}, [], minute), null, 'checks come a moment after the commit');
  assert.equal(look({}, [], 12 * minute), 'unchecked');
  watch = beginWatch(7, 0);
  for (let at = 0; at < 9; at++) look({ checks: [check('running')] }, [], at);
  assert.equal(restOf(watch), 30 * minute);
  assert.equal(look({ checks: [check('running')] }, [], 25 * 60 * minute), 'quiet');
});
