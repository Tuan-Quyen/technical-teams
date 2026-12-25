// Tests for skills/triage-board/scripts/triage-board.mjs: grouping, batch states, results read from the branch, merge, page.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import * as ts from '../plugins/team/tools/team-state.mjs';
import * as tb from '../plugins/team/skills/triage-board/scripts/triage-board.mjs';

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const issue = (n, o = {}) => ({ id: `I${n}`, title: `Issue ${n}`, type: 'bug', severity: 'minor', priority: 'P3', area: 'APP', status: 'open', files: [`src/f${n}.js`], ...o });
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
// A git project whose .team/ is tracked, as in a real repository.
const project = (issues, { tracked = true } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-triage-'));
  made.push(root);
  const team = path.join(root, '.team');
  fs.mkdirSync(path.join(team, 'stories'), { recursive: true });
  ts.writeBacklog(team, { ...ts.emptyBacklog(), nextIssue: 100, issues });
  ts.renderTeam(team);
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n');
  if (!tracked) fs.writeFileSync(path.join(root, '.gitignore'), '.team\n');
  git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  return { root, team, run: (...a) => tb.exec(team, a).join('\n'), state: (id) => tb.view(team).batches.find((b) => b.id === id) };
};
const ids = (batches) => batches.map((b) => b.map((i) => i.id).join(' '));
// What a batch session leaves in its worktree: the issue moved to a story, closed by the hooks or not.
const fixIn = (team, id, closed = true) => {
  const s = ts.fromIssue(team, id);
  if (closed) { s.tickets[0].status = 'done'; s.issues[0].status = 'fixed'; ts.writeStory(team, s); }
};

test('group: one file never in two batches, packed by area up to the cap, small leftovers together', () => {
  const g = tb.group([issue(1, { files: ['src/a.js:10'] }), issue(2, { files: ['./src/a.js'], area: 'DB' }), issue(3, { files: ['src'], area: 'CI' })], 1);
  assert.deepEqual(ids(g), ['I1 I2 I3'], 'a shared file or a parent folder keeps issues together, over the cap');
  const many = Array.from({ length: 8 }, (_, n) => issue(n + 1));
  assert.deepEqual(tb.group(many, 4).map((b) => b.length), [4, 4]);
  assert.deepEqual(ids(tb.group([...many.slice(0, 3), issue(11, { area: 'CI' }), issue(12, { area: 'DOCS' })])), ['I1 I2 I3', 'I11 I12']);
});

test('group: dependencies first inside a batch; batches that wait on each other are merged; ranked by the top issue', () => {
  assert.deepEqual(ids(tb.group([issue(1, { depends: ['I2'] }), issue(2)])), ['I2 I1']);
  const a = [1, 2, 3].map((n) => issue(n, { area: 'A' })), b = [4, 5, 6].map((n) => issue(n, { area: 'B' }));
  a[0].depends = ['I4']; b[1].depends = ['I2'];
  assert.equal(tb.group([...a, ...b]).length, 1, 'a cycle between batches');
  b[1].depends = []; b[2].priority = 'P1';
  assert.deepEqual(tb.group([...a, ...b]).map((x) => x[0].area), ['B', 'A']);
  assert.equal(tb.group([issue(1, { depends: ['I2'] }), issue(2, { depends: ['I1'] })])[0].length, 2, 'an issue cycle ends');
});

const TWO = () => [issue(1, { area: 'A', priority: 'P1' }), issue(2, { area: 'A' }), issue(3, { area: 'A' }),
  ...[4, 5, 6].map((n) => issue(n, { area: 'B', depends: n === 4 ? ['I1'] : [] })), issue(7, { status: 'needs-info' }), issue(8, { type: 'risk' })];

test('plan: every open issue in a batch, the rest listed as left out; an invalid backlog is refused', () => {
  const p = project(TWO());
  const out = p.run('plan', '--lang', 'vi', '--project', 'Demo');
  assert.match(out, /B1 A \| Chạy được ngay \| – \| I1 I2 I3/);
  assert.match(out, /B2 B \| Bị chặn \| – \| I4 I5 I6 \| I1 \(B1\)/);
  assert.match(out, /Ngoài batch: I7 \(needs-info\), I8 \(risk\)/);
  assert.equal(git(p.root, 'status', '--porcelain'), '', 'the triage folder is git-ignored');
  const bad = project([issue(1)]);
  ts.writeBacklog(bad.team, { ...ts.emptyBacklog(), issues: [{ ...issue(1), title: '' , area: 'low' }] });
  assert.throws(() => bad.run('plan'), /backlog\.json is invalid[\s\S]*area/);
});

test('run → collect → merged: results come from the stories on the branch, and only a merge unblocks the next batch', () => {
  const p = project(TWO());
  p.run('plan');
  const out = p.run('run', 'all');
  assert.match(out, /B2 queued: waits for I1/);
  const [brief] = JSON.parse(out.slice(out.indexOf('[')));
  assert.equal(brief.source_branch, 'main');
  assert.match(brief.prompt, /^\/technical-team:run batch B1 · A: I1, I2, I3\n/);
  p.run('running', 'B1', '--session', 'local_1');
  assert.throws(() => p.run('running', 'B1', '--session', 'local_2'), /already running/);
  assert.match(p.run('run', 'B1'), /B1 is running: not started/);
  assert.throws(() => p.run('move', 'I2', 'new'), /B1 is running/);

  const wt = path.join(p.root, '..', `${path.basename(p.root)}-wt`);
  made.push(wt);
  git(p.root, 'worktree', 'add', '-q', '-b', 'batch-b1', wt);
  const own = path.join(wt, '.team');
  p.run('priority', 'I2', 'P2');
  assert.match(brief.prompt, /the line `BATCH B1 DONE/);
  const pulled = tb.pull(p.team, own).join();
  assert.match(pulled, /backlog copied/);
  assert.doesNotMatch(pulled, /warning/);
  assert.equal(ts.readBoard(own).backlog.issues.find((i) => i.id === 'I2').priority, 'P2', 'the worktree gets the uncommitted triage');
  fixIn(own, 'I1'); fixIn(own, 'I2', false);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'fixed\n');
  git(wt, 'add', 'a.txt', '.team/stories'); git(wt, 'commit', '-qm', 'I1');

  const live = p.run('progress', 'B1', '--branch', 'batch-b1');
  assert.match(live, /B1 running: 1\/3 closed\nI1 ok/);
  assert.match(live, /I2 todo — intake/, 'where the session is, from its worktree');
  const seen = (id) => tb.view(p.team).issues.find((i) => i.id === id);
  assert.deepEqual([seen('I1').state, seen('I2').state, seen('I3').live], ['review', 'running', 'todo']);

  const c = p.run('collect', 'B1', '--branch', 'batch-b1', '--note', 'I1=fixed: 12 tests pass', '--note', 'I3=checked: nothing to change');
  assert.equal(seen('I3').status, 'open', 'only a check is closed by `checked`');
  assert.throws(() => p.run('progress', 'B1'), /nothing is running/);
  assert.equal(seen('I1').note, '12 tests pass');
  assert.equal(seen('I1').commits[0].s, 'I1');
  assert.deepEqual(p.state('B1').stat, { commits: 1, files: 1, add: 1, del: 1 });
  assert.match(p.run('summary'), /B1 A \| To merge \| 1\/3 passed, 2 not passed[\s\S]*- I1 passed: 12 tests pass \(/);
  assert.match(c, /B1 review: 1\/3 closed/);
  assert.match(c, /I2 open — story todo: intake/);
  assert.match(c, /I3 open — nothing to change/);
  assert.match(c, /1 commit\(s\) on batch-b1/);
  assert.equal(p.state('B1').retry, true);
  const again = p.run('run', 'B1');
  assert.match(JSON.parse(again.slice(again.indexOf('[')))[0].prompt, /: I2, I3\n/, 'a retry leaves out what passed on the branch');
  assert.equal(p.state('B2').state, 'blocked', 'fixed on a branch is not merged');
  assert.throws(() => p.run('merged', 'B1'), /not merged into the current branch/);
  git(p.root, 'checkout', '-q', '--', '.team');
  git(p.root, 'merge', '-q', '--no-ff', '-m', 'merge', 'batch-b1');
  const m = p.run('merged', 'B1');
  assert.match(m, /off the backlog: I1 I2/);
  assert.match(m, /now ready: B2 \(queued by the user: run it now\)/);
  assert.deepEqual(ts.driftTeam(p.team, { commits: [] }), [], 'the board is in sync after the merge');
});

test('issues on one file share a story: grouped in the brief, both results read from it', () => {
  const g = (l) => tb.storyGroups(l).map((x) => x.map((i) => i.id).join('+')).join(' ');
  const f = { files: ['src/a.js:4'] };
  assert.equal(g([issue(1, f), issue(2, { files: ['./src/a.js'] }), issue(3)]), 'I1+I2 I3');
  assert.equal(g([issue(1, f), issue(2, { ...f, type: 'enhancement' }), issue(3, { files: ['src'] })]), 'I1 I2 I3', 'another command, only the folder');
  assert.equal(g([issue(1, f), issue(2, { depends: ['I1'] }), issue(3, { ...f, depends: ['I2'] })]), 'I1 I2 I3', 'never before what it waits for');

  const p = project([issue(1, f), issue(2, f), issue(3)]);
  p.run('plan');
  const out = p.run('run', 'B1');
  const [brief] = JSON.parse(out.slice(out.indexOf('[')));
  assert.match(brief.prompt, /: I1 \+ I2, I3\n[\s\S]*one story, one ticket/);
  p.run('running', 'B1', '--session', 's');
  const wt = path.join(p.root, '..', `${path.basename(p.root)}-wt`);
  made.push(wt);
  git(p.root, 'worktree', 'add', '-q', '-b', 'batch-b1', wt);
  const own = path.join(wt, '.team');
  const s = ts.fromIssue(own, ['I1', 'I2']);
  assert.match(p.run('progress', 'B1', '--branch', 'batch-b1'), /I2 todo — intake/, 'live state of an issue in a shared story');
  s.tickets[0].status = 'done'; s.issues.forEach((i) => { i.status = 'fixed'; }); ts.writeStory(own, s);
  git(wt, 'add', '.team/stories'); git(wt, 'commit', '-qm', 'the fix');
  // A story with a key of its own is found too.
  const o = ts.fromIssue(own, 'I3');
  fs.rmSync(ts.storyPath(own, 'I3'));
  ts.writeStory(own, { ...o, key: 'TMPL', tickets: [{ ...o.tickets[0], id: 'TMPL-T1', status: 'done' }], issues: [{ ...o.issues[0], ticket: 'TMPL-T1', status: 'fixed' }] });
  git(wt, 'add', '.team/stories'); git(wt, 'commit', '-qm', 'more');
  const c = p.run('collect', 'B1');
  assert.match(c, /B1 review: 3\/3 closed/);
  assert.match(c, /I2 ok.*\([0-9a-f]+\)/, 'the commit of the shared story counts for both');
  assert.doesNotMatch(c, /warning/);
});

test('a git-ignored .team/ is linked into the worktree, and results are read from the shared board', () => {
  const p = project([issue(1), issue(2)], { tracked: false });
  p.run('plan'); p.run('running', 'B1', '--session', 's');
  const wt = path.join(p.root, '..', `${path.basename(p.root)}-wt`);
  made.push(wt);
  git(p.root, 'worktree', 'add', '-q', '-b', 'batch-b1', wt);
  assert.match(tb.pull(p.team, path.join(wt, '.team')).join(), /shared board/);
  fixIn(path.join(wt, '.team'), 'I1');
  const c = p.run('collect', 'B1', '--branch', 'batch-b1');
  assert.match(c, /1\/2 closed/);
  assert.match(c, /closed but the branch has no commit/);
  fs.writeFileSync(path.join(wt, 'b.txt'), 'b\n');
  git(wt, 'add', 'b.txt'); git(wt, 'commit', '-qm', 'I2 fix');
  assert.match(p.run('collect', 'B1'), /warning: I2 has commits but is in no story/);
  assert.match(tb.pull(p.team, path.join(wt, '.team')).join(), /1 commit\(s\) here are not in main/);
  fs.writeFileSync(path.join(p.root, 'c.txt'), 'c\n');
  git(p.root, 'add', 'c.txt'); git(p.root, 'commit', '-qm', 'main moves on');
  assert.match(tb.pull(p.team, path.join(wt, '.team')).join(), /not based on main/);
});

test('a failed batch runs again in its session with its open issues only; plan keeps running batches', () => {
  const p = project([issue(1), issue(2), issue(3, { area: 'B' })]);
  p.run('plan', '--max', '2');
  p.run('running', 'B1', '--session', 'local_1');
  p.run('plan', '--max', '2');
  assert.equal(p.state('B1').state, 'running');
  assert.match(p.run('collect', 'B1'), /B1 failed: 0\/2/);
  p.run('close', 'I2', 'wontfix');
  const out = p.run('run', 'B1');
  const [b] = JSON.parse(out.slice(out.indexOf('[')));
  assert.equal(b.send_to, 'local_1');
  assert.match(b.prompt, /: I1\n/);
});

test('a new issue on a file that a running batch changes waits for that batch', () => {
  const p = project([issue(1), issue(2)]);
  p.run('plan'); p.run('running', 'B1', '--session', 's');
  const b = ts.readBoard(p.team).backlog;
  b.issues.push(issue(9, { files: ['src/f1.js:7'] }), issue(10));
  ts.writeBacklog(p.team, b);
  assert.match(p.run('plan', '--max', '1'), /\| B2 APP \| Blocked \| – \| I9 \| I1 \(B1, same file\)/);
  assert.equal(p.state('B3').state, 'ready');
  assert.match(p.run('run', 'B2'), /B2 queued: waits for I1/);
  p.run('reset', 'B1');
  assert.equal(p.state('B2').state, 'ready');
});

test('a check closes itself when all of it was looked at, and is never sent again', () => {
  const p = project([issue(1, { type: 'check', files: ['src/a.js'] }), issue(2, { files: ['src/a.js'] })]);
  p.run('plan'); p.run('running', 'B1', '--session', 's');
  p.run('collect', 'B1', '--note', 'I1=checked: works as asked', '--note', 'I2=failed: red');
  assert.equal(ts.readBoard(p.team).backlog.issues[0].status, 'verified');
  for (let k = 0; k < 2; k++) {
    const out = p.run('run', 'B1');
    assert.match(JSON.parse(out.slice(out.indexOf('[')))[0].prompt, /: I2\n/, `retry ${k + 1}`);
    p.run('running', 'B1', '--session', 's');
    assert.match(p.run('collect', 'B1', '--note', 'I2=failed: red'), /I1 ok — works as asked/);
  }
});

test('plan again keeps a queued run, unless its group now holds something else', () => {
  const p = project([issue(1), issue(2, { depends: ['I1'] })]);
  p.run('plan', '--max', '1'); p.run('run', 'all'); p.run('running', 'B1', '--session', 's');
  p.run('plan', '--max', '1');
  const q = () => tb.view(p.team).batches.find((b) => b.issues.includes('I2'));
  assert.deepEqual([q().state, q().queued], ['blocked', true]);
  const b = ts.readBoard(p.team).backlog;
  b.issues.push(issue(9, { files: ['src/f2.js'] }));
  ts.writeBacklog(p.team, b);
  assert.match(p.run('plan', '--max', '1'), /not queued any more: ask the user/);
  assert.equal(q().queued, false);
});

test('apply: a batch emptied by the moves is left out of the run, and may be filled by a later move', () => {
  const p = project([issue(1), issue(2), issue(3)]);
  p.run('plan', '--max', '1');
  const out = p.run('apply', 'move I1 B2', 'run B1 B2');
  assert.match(out, /B1 emptied by the moves: not started/);
  assert.match(out, /"batch": "B2"/);
  assert.equal(p.state('B1'), undefined);
  p.run('apply', 'move I3 B2', 'move I1 B3');
  assert.deepEqual(p.state('B3').issues, ['I1']);
  assert.throws(() => p.run('apply', 'move I1 B2', 'run B9'), /B9: no such batch/);
  assert.deepEqual(p.state('B3').issues, ['I1'], 'nothing applied for an unknown batch');
});

test('reset never turns unmerged fixes on a shared board into done work', () => {
  const p = project([issue(1), issue(2, { depends: ['I1'] })], { tracked: false });
  p.run('plan', '--max', '1'); p.run('running', 'B1', '--session', 's', '--branch', 'gone');
  fixIn(p.team, 'I1');
  assert.throws(() => p.run('reset', 'B1'), /I1 fixed but not merged/);
  assert.equal(p.state('B2').state, 'blocked');
  assert.match(p.run('reset', 'B1', '--discard'), /open again: I1/);
  assert.deepEqual([p.state('B1').state, p.state('B2').state], ['ready', 'blocked']);
  const b = ts.readBoard(p.team);
  assert.deepEqual([b.stories.length, ts.validateBacklog(b.backlog), ts.fromIssue(p.team, 'I1').key], [0, [], 'I1'], 'it can start over');
});

test('reset after a story was begun: the issue stays runnable, also when planned again', () => {
  const p = project([issue(1), issue(2)], { tracked: false });
  p.run('plan', '--max', '1'); p.run('running', 'B1', '--session', 's');
  ts.fromIssue(p.team, 'I1');
  p.run('reset', 'B1');
  p.run('plan', '--max', '1');
  const b = tb.view(p.team).batches.find((x) => x.issues.includes('I1'));
  assert.equal(b?.state, 'ready');
  assert.match(p.run('run', b.id), /I1 → `\.team\/stories\/I1\.json`\. Resume that story/);
});

test('page: the severity order is the schema\'s', () => {
  const html = fs.readFileSync(new URL('../plugins/team/skills/triage-board/assets/board.html', import.meta.url), 'utf8');
  assert.ok(html.includes(`[${ts.SEVERITIES.map((x) => `'${x}'`).join(',')}].indexOf(i.severity)`));
});

for (const tracked of [true, false]) test(`a partial merge leaves what did not pass in a batch that can run (.team/ ${tracked ? 'tracked' : 'shared'})`, () => {
  const p = project([issue(1), issue(2, { files: ['src/x.js', 'src/y.js'] }), issue(3, { depends: ['I2'] }), issue(4), issue(5)], { tracked });
  p.run('plan', '--max', '1'); p.run('apply', 'move I2 B1', 'move I5 B1');
  git(p.root, 'checkout', '-qb', 'work');
  fixIn(p.team, 'I1');
  const s = ts.fromIssue(p.team, ['I2', 'I5']);
  fs.writeFileSync(path.join(p.root, 'a.txt'), 'b\n');
  git(p.root, 'add', '-A'); git(p.root, 'commit', '-qm', 'I1');
  git(p.root, 'checkout', '-q', 'main');
  p.run('running', 'B1', '--session', 's', '--branch', 'work');
  p.run('collect', 'B1');
  git(p.root, 'merge', '-q', '--no-ff', '-m', 'merge', 'work');
  const out = p.run('merged', 'B1');
  const [, to] = out.match(/not passed: I2 I5 → (B\d+)/);
  assert.deepEqual([p.state('B1').state, p.state('B1').issues, p.state(to).state], ['done', ['I1'], 'ready']);
  const dep = () => tb.view(p.team).batches.find((b) => b.issues.includes('I3'));
  assert.deepEqual([dep().state, dep().waits.map((w) => w.batch)], ['blocked', [to]]);
  // Grouping again keeps them, in one batch as they share a story, over the cap.
  p.run('plan', '--max', '1');
  const b = tb.view(p.team).batches.find((x) => x.issues.includes('I2'));
  assert.deepEqual([b.issues, b.state], [['I2', 'I5'], 'ready']);
  const run = p.run('run', b.id), { prompt } = JSON.parse(run.slice(run.indexOf('[')))[0];
  assert.match(prompt, /: I2 \+ I5\n/);
  assert.match(prompt, /I2 \+ I5 → `\.team\/stories\/I2\.json`\. Resume that story/);
  // Closed there → off the plan; a story of nobody's batch never enters it.
  for (const i of s.issues) i.status = 'fixed';
  s.tickets[0].status = 'done'; ts.writeStory(p.team, s);
  fixIn(p.team, 'I4', false);
  p.run('plan', '--max', '1');
  assert.deepEqual(tb.view(p.team).batches.flatMap((x) => x.issues), ['I3']);
});

test('a retry resumes the stories the batch opened on its branch or left uncommitted in its worktree', () => {
  const p = project([issue(1), issue(2, { files: ['src/x.js'] }), issue(3, { files: ['src/x.js'] }), issue(4)]);
  p.run('plan');
  const wt = path.join(p.root, 'wt'), own = path.join(wt, '.team');
  git(p.root, 'worktree', 'add', '-q', '-b', 'work', wt);
  fixIn(own, 'I1', false);
  git(wt, 'add', '-A'); git(wt, 'commit', '-qm', 'I1 begun');
  p.run('running', 'B1', '--session', 's', '--branch', 'work');
  p.run('collect', 'B1');
  const prompt = () => { const o = p.run('run', 'B1'); return JSON.parse(o.slice(o.indexOf('[')))[0].prompt; };
  assert.match(prompt(), /Already in a story[^\n]*: I1 → `\.team\/stories\/I1\.json`\. Resume/);
  ts.fromIssue(own, ['I2', 'I3']);
  assert.match(prompt(), /I1 → `[^`]*I1\.json`, I2 \+ I3 → `[^`]*I2\.json`\. Resume/);
  git(p.root, 'worktree', 'remove', '--force', wt);
  assert.match(prompt(), /: I1 → `[^`]*I1\.json`\. Resume/, 'from the branch alone');
});

test('the user closes an issue while its story is only on the branch: closed there too after the merge', () => {
  const p = project([issue(1), issue(2)]), row = () => tb.view(p.team).issues.find((i) => i.id === 'I2');
  p.run('plan'); git(p.root, 'checkout', '-qb', 'work');
  fixIn(p.team, 'I1'); fixIn(p.team, 'I2', false);
  git(p.root, 'add', '-A'); git(p.root, 'commit', '-qm', 'I1'); git(p.root, 'checkout', '-q', 'main');
  p.run('running', 'B1', '--session', 's', '--branch', 'work');
  p.run('collect', 'B1', '--note', 'I2=failed: no bug');
  p.run('close', 'I2', 'not-a-bug');
  assert.match(p.run('collect', 'B1'), /2\/2 closed/, 'collected again, it stays closed');
  git(p.root, 'checkout', '-q', '--', '.team/TASKS.md', '.team/ISSUES.md', '.team/backlog.json');
  git(p.root, 'merge', '-q', '--no-ff', '-m', 'merge', 'work');
  ts.writeBacklog(p.team, { ...ts.readBoard(p.team).backlog, issues: [issue(2, { status: 'not-a-bug' })] });
  p.run('merged', 'B1');
  const story = ts.readBoard(p.team).stories.find((s) => s.data.key === 'I2').data;
  assert.deepEqual([row().status, story.status, ts.readBoard(p.team).backlog.issues.length], ['not-a-bug', 'done', 0]);
  assert.throws(() => p.run('close', 'I1', 'wontfix'), /an issue of a story is changed there/);
});

test('a check: own item with no story, its needs asked first, closed as verified by its result, over without a merge', () => {
  const p = project([issue(1, { type: 'check', files: ['src/a.js'], accept: 'The list opens', needs: 'App on :3000, signed in' }), issue(2, { type: 'check', files: ['src/a.js'] })]);
  p.run('plan');
  assert.throws(() => ts.fromIssue(p.team, ['I1']), /is a check/);
  const out = p.run('run', 'B1');
  assert.match(out, /B1 needs first \(I1\): App on :3000, signed in/);
  const { prompt } = JSON.parse(out.slice(out.indexOf('[\n')))[0];
  assert.match(prompt, /: I1, I2\n/, 'checks on one file are not joined');
  assert.match(prompt, /I1, I2: a check, nothing to build/); assert.doesNotMatch(prompt, /from-issue/); assert.match(prompt, /I1: App on :3000, signed in/);
  git(p.root, 'branch', 'batch-b1');
  p.run('running', 'B1', '--session', 's');
  assert.match(p.run('collect', 'B1', '--branch', 'batch-b1', '--note', 'I1=checked: opens', '--note', 'I2=not run: no device'), /B1 review: 1\/2/);
  assert.equal(p.state('B1').retry, true);
  const again = p.run('run', 'B1');
  assert.doesNotMatch(again, /needs first/, 'what was checked is not asked for again');
  p.run('running', 'B1', '--session', 's');
  assert.match(p.run('collect', 'B1', '--note', 'I2=checked: fine'), /^B1 done: nothing to merge\nI1 ok — opens/);
  assert.equal(p.state('B1').state, 'done');
  assert.equal(tb.view(p.team).issues.find((i) => i.id === 'I1').note, 'opens', 'what was checked stays');
  assert.deepEqual(ts.readBoard(p.team).backlog.issues.map((i) => i.status), ['verified', 'verified']);
});

test('apply: edits first, unknown lines refused, a file conflict is warned about', () => {
  const p = project([issue(1), issue(2, { files: ['src/f1.js'] }), issue(3)]);
  p.run('plan');
  assert.throws(() => p.run('apply', 'move I1 new', 'merged B1'), /apply: "merged B1"/);
  assert.equal(p.state('B1').issues.length, 3, 'nothing applied when a line is refused');
  const out = p.run('apply', 'run B2', 'move I1 new', 'priority I3 P1', 'close I2 duplicate');
  assert.match(out, /I1 → B2\nwarning: I1 shares a file with I2/);
  assert.match(out, /"batch": "B2"/);
  assert.match(fs.readFileSync(path.join(p.team, 'ISSUES.md'), 'utf8'), /\| I2 \|.*duplicate/);
  assert.throws(() => p.run('close', 'I3', 'fixed'), /wontfix/);
  p.run('apply', 'move I1 I3 new');
  assert.equal(tb.view(p.team).batches.filter((b) => b.issues.includes('I1') && b.issues.includes('I3')).length, 1, 'moves to `new` in one line share one batch');
});

test('page: data is embedded inert, in the board\'s language, and its script parses', () => {
  const p = project([issue(1, { title: '</script><b>$& x', desc: 'a $1 <img onerror=x>' })]);
  p.run('plan', '--lang', 'vi', '--project', 'A<b>');
  const html = fs.readFileSync(tb.pagePath(p.team), 'utf8');
  assert.match(html, /<html lang="vi">/);
  assert.match(html, /<title>A&#60;b&#62; triage<\/title>/);
  assert.doesNotMatch(html, /__(DATA|TITLE|LANG)__/);
  assert.equal(html.match(/<\/script>/g).length, 1, 'an issue cannot end the script');
  const code = html.match(/<script>([\s\S]*)<\/script>/)[1];
  new vm.Script(code);
  assert.equal(vm.runInNewContext(`(${code.match(/const D=(.*);\n/)[1]})`).issues[0].title, '</script><b>$& x');
  assert.match(code, /merged '\+d\.merge/);
});

test('run: an issue somebody works on in a story outside the batch is not started a second time', () => {
  const p = project([issue(1), issue(2)]);
  p.run('plan');
  ts.fromIssue(p.team, 'I1');
  const out = p.run('run', 'B1');
  assert.match(out, /B1 not started: I1 \(story I1\)/); assert.doesNotMatch(out, /"prompt"/);
  p.run('reset', 'B1'); // the user says that work is dead: the batch resumes the story
  assert.match(p.run('run', 'B1'), /Already in a story[^\n]*I1\.json/);
});
