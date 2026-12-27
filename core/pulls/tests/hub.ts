import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { commit, newFolder, newProject, sh } from '../../git/tests/repositories.ts';

const usualPath = process.env.PATH!;
/** A stand-in for `gh`: answers by the words it is called with, and keeps what it was given to read. */
export function hub(answers: Record<string, unknown>) {
  const folder = newFolder('bin');
  const lines = Object.entries(answers).map(([words, answer], at) => {
    writeFileSync(path.join(folder, `${at}.json`), typeof answer === 'string' ? answer : JSON.stringify(answer));
    return `"${words}"*) cat "${folder}/${at}.json"; exit 0;;`;
  });
  writeFileSync(path.join(folder, 'gh'), `#!/bin/sh\necho "$*" >> "${folder}/calls"\ncase "$*" in *"--input -"*) cat > "${folder}/given";; esac\ncase "$*" in\n${lines.join('\n')}\nesac\necho unexpected >&2; exit 1\n`, { mode: 0o755 });
  process.env.PATH = `${folder}:${usualPath}`;
  return { given: () => JSON.parse(readFileSync(path.join(folder, 'given'), 'utf8')), calls: () => (existsSync(path.join(folder, 'calls')) ? readFileSync(path.join(folder, 'calls'), 'utf8') : '') };
}

/** A project whose server has pull request 7: one line changed, one file new, cut from a commit before the last one of `main`. */
export function withPull(files: Record<string, string> = {}) {
  const { folder, server } = newProject({ 'a.txt': 'one\ntwo\nthree\n', ...files });
  sh(folder, 'checkout', '-q', '-b', 'work');
  const head = commit(folder, 'Change two', { 'a.txt': 'one\nTWO\nthree\n', 'new.txt': 'new\n' });
  sh(folder, 'push', '-q', 'origin', 'work');
  sh(server, 'update-ref', 'refs/pull/7/head', head);
  sh(folder, 'checkout', '-q', 'main');
  commit(folder, 'Meanwhile', { 'b.txt': 'b\n' });
  sh(folder, 'push', '-q', 'origin', 'main');
  sh(folder, 'branch', '-q', '-D', 'work');
  return { folder, server, head };
}
/** Request 7 as `gh` tells it. */
export const view = {
  number: 7, url: 'https://github.com/o/r/pull/7', title: 'Two in capitals', state: 'OPEN', isDraft: false, author: { login: 'ada' }, baseRefName: 'main', headRefName: 'work', headRefOid: '', updatedAt: '2026-01-02T00:00:00Z', reviewDecision: '', body: 'Because @you asked',
  mergeable: 'MERGEABLE', autoMergeRequest: null, comments: [], isCrossRepository: false, statusCheckRollup: [{ name: 'test', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/o/r/actions/runs/12/job/345' }],
};
export const said = (body: string, at: string, association = 'MEMBER') => ({ author: { login: 'eve' }, authorAssociation: association, body, createdAt: at });
export const reviews = (threads: object[], bodies: object[]) => ({ data: { repository: { pullRequest: { reviewThreads: { nodes: threads }, reviews: { nodes: bodies } } } } });
