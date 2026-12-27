// Tests for plugins/team/tools/team-state.mjs: the board (stories + backlog), its write rule, events, views and commands.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as ts from '../plugins/team/tools/team-state.mjs';

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const tmpTeam = (backlog = ts.emptyBacklog()) => {
  const team = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tt-state-')), '.team');
  made.push(path.dirname(team));
  fs.mkdirSync(path.join(team, 'stories'), { recursive: true });
  ts.writeBacklog(team, backlog);
  return team;
};
const tk = (o = {}) => ({ id: 'CART-T1', title: 'Round the discount', owner: 'developer', status: 'todo', files: ['src/cart.js'], ...o });
const story = (o = {}) => ({ v: 2, key: 'CART', title: 'Fix full discount total', status: 'todo', round: 0, gates: ['code-reviewer'], tickets: [tk()],
  issues: [{ id: 'I1', title: 'Full discount adds a cent', type: 'bug', status: 'open', ticket: 'CART-T1' }], ...o });
const finding = (o = {}) => ({ id: 'F1', title: 'Off by one cent', by: 'code-reviewer', severity: 'major', blocking: true, status: 'open', test: 'test/cart.test.js::full', owner: 'CART-T1', ...o });
const load = (team, k = 'CART') => JSON.parse(fs.readFileSync(ts.storyPath(team, k), 'utf8'));
const DEV = 'technical-team:team-developer', REV = 'technical-team:team-code-reviewer', SEC = 'technical-team:team-security';

test('schema: a minimal story and backlog are valid; ids, owners, limits and blocking tests are enforced', () => {
  assert.deepEqual(ts.validateStory(story(), '/x/stories/CART.json'), []);
  assert.deepEqual(ts.validateBacklog(ts.emptyBacklog()), []);
  const errs = (o, f) => ts.validateStory(story(o), f).join('\n');
  assert.match(errs({}, '/x/stories/SHOP.json'), /file name must be CART\.json/);
  assert.match(errs({ v: 1 }), /v must be 2/);
  assert.match(errs({ title: 'one two three four five six seven eight nine' }), /title: ≤8 words/);
  assert.match(errs({ tickets: [tk({ id: 'SHOP-T1' })] }), /id CART-T<n>/);
  assert.match(errs({ tickets: [tk({ owner: 'qa' })] }), /owner one of developer, dba, devops/);
  assert.match(errs({ tickets: [tk(), tk()] }), /unique/);
  assert.match(errs({ findings: [finding({ test: '' })] }), /blocking finding needs test/);
  assert.match(errs({ findings: [finding({ owner: 'SHOP-T1' })] }), /owner: a ticket of this story/);
  assert.match(errs({ gates: ['writer'] }), /gates/);
  assert.match(errs({ issues: [{ id: 'X1', title: 't', type: 'bug', status: 'open' }] }), /id: I<n>/);
  assert.match(ts.validateBacklog({ ...ts.emptyBacklog(), sprint: { current: { id: 'sprint-1' } } }).join('\n'), /sprint\.current/);
  const iss = (o) => ts.validateIssue({ id: 'I1', title: 't', type: 'bug', status: 'open', ...o }).join();
  assert.equal(iss({ files: ['src/a.js:3'], depends: ['I2'], accept: 'the total is right' }), '');
  assert.match(iss({ files: 'src/a.js' }), /files: a list of paths/);
  assert.match(iss({ depends: ['I1'] }), /depends: a list of other issue IDs/);
});

test('the bar: an issue nobody asked for needs what was seen and whom it hurts; debt, ideas and trivia are the user\'s to ask for', () => {
  const at = (o, known = []) => ts.checkWrite(ts.emptyBacklog(), { ...ts.emptyBacklog(), issues: [{ id: 'I1', title: 't', type: 'bug', status: 'new', severity: 'minor', source: 'CART#F1', ...o }] }, new Set(known)).join('\n');
  const ok = { seen: 'cart.test.js::full discount fails', hurts: 'a buyer pays one cent too much' };
  assert.equal(at(ok), '');
  assert.match(at({ hurts: ok.hurts }), /no `seen`/); assert.match(at({ seen: ok.seen }), /no `hurts`/);
  assert.match(at({ ...ok, severity: 'trivial' }), /trivial/);
  for (const type of ['debt', 'enhancement']) assert.match(at({ ...ok, type }), /only when the user asked/);
  assert.equal(at({ type: 'check', hurts: ok.hurts }), ''); assert.equal(at({ type: 'risk' }), '');
  assert.equal(at({ type: 'debt', severity: 'trivial', source: 'user, notes.md' }), '', 'the user asked');
  assert.match(at({ source: 'CART review, user 2026-12-10' }), /below the bar/, 'a gate\'s finding is not the user\'s request');
  assert.equal(at({}, ['I1']), '', 'an issue already on the board only moves');
});

test('story status is derived from its tickets', () => {
  const st = (...s) => ts.storyStatus({ tickets: s.map((x, i) => tk({ id: `CART-T${i + 1}`, status: x })) });
  assert.equal(ts.storyStatus({ tickets: [] }), 'todo');
  assert.equal(st('todo', 'todo'), 'todo');
  assert.equal(st('todo', 'done'), 'doing');
  assert.equal(st('doing', 'blocked'), 'blocked');
  assert.equal(st('done', 'done'), 'done');
});

test('checkWrite: statuses, verdicts and closed are the hooks\'; plan fields and triage statuses are the writer\'s', () => {
  const b = story();
  const w = (fn) => { const a = structuredClone(b); fn(a); return ts.checkWrite(b, a).join('\n'); };
  assert.equal(w((a) => { a.next = 'Build CART-T1'; a.tickets.push(tk({ id: 'CART-T2' })); }), '');
  assert.match(w((a) => { a.round = 1; }), /story round 0 → 1: the hook counts fix batches/);
  assert.match(w((a) => { a.tickets[0].status = 'done'; }), /CART-T1 status todo → done/);
  assert.match(w((a) => { a.status = 'done'; }), /story status/);
  assert.match(w((a) => { a.verdicts = { 'code-reviewer': { v: 'PASS', round: 0 } }; }), /story verdicts: written by the hook/);
  assert.match(w((a) => { a.tickets.push(tk({ id: 'CART-T2', status: 'doing' })); }), /a new ticket starts todo/);
  assert.match(w((a) => { a.issues[0].status = 'fixed'; }), /in-progress and fixed are the hook's/);
  assert.equal(w((a) => { a.issues[0].status = 'needs-info'; }), '', 'a triage status');
  assert.match(w((a) => { a.issues[0].closed = '2026-12-07'; }), /I1 closed: written by the hook/);
  const doing = structuredClone(b); doing.tickets[0].status = 'doing';
  assert.match(ts.checkWrite(doing, { ...doing, tickets: [] }).join('\n'), /only a todo ticket can be removed/);
  assert.match(ts.checkWrite(null, story({ status: 'doing' })).join('\n'), /a new story starts with status todo/);
});

test('checkWrite: a new blocking finding needs file:line and a scenario; one already on the board, or non-blocking, does not', () => {
  const b = story({ findings: [finding()] });
  const w = (f, before = story()) => ts.checkWrite(before, { ...before, findings: [f] }).join('\n');
  assert.match(w(finding()), /F1: a blocking finding needs file \(path:line\)\nF1: a blocking finding needs detail/);
  assert.match(w(finding({ file: 'src/cart.js', detail: '100% off gives 0.01, not 0' })), /needs file/);
  assert.equal(w(finding({ file: 'src/cart.js:42', detail: '100% off gives 0.01, not 0' })), '');
  assert.equal(w(finding({ file: 'src/cart.js:42', detail: 'x reads another user cart', test: 'api.js:10 → cart.js:42' })), '', 'the call path is evidence');
  assert.equal(w(finding({ blocking: false, test: undefined })), '');
  assert.equal(w(finding({ status: 'fixed' }), b), '', 'written before the rule: its status still moves');
  assert.match(w(finding(), story({ findings: [finding({ blocking: false })] })), /needs file/, 'turned blocking');
});

test('round: the first builder done after a FAIL is a new batch, its other builders are not; a done after a PASS drops that PASS', () => {
  const team = tmpTeam();
  ts.writeStory(team, story({ tickets: [tk(), tk({ id: 'CART-T2', files: ['src/tax.js'] })] }));
  const build = (n) => { ts.onSpawn(team, { agent: DEV, ticket: `CART-T${n}` }); return ts.onHandoff(team, { agent: DEV, ticket: `CART-T${n}`, status: 'done' }); };
  const review = (verdict) => ts.onHandoff(team, { agent: REV, story: 'CART', status: 'done', verdict });
  build(1); build(2);
  assert.equal(load(team).round, 0, 'the first build is no fix batch');
  review('FAIL');
  ts.onSpawn(team, { agent: DEV, ticket: 'CART-T1' });
  ts.onHandoff(team, { agent: DEV, ticket: 'CART-T1', status: 'blocked' });
  assert.equal(load(team).round, 0, 'blocked is no batch');
  assert.ok(build(1).includes('CART round 1 of 3'));
  build(2);
  assert.equal(load(team).round, 1, 'one batch, two builders');
  review('FAIL'); build(1); review('FAIL'); build(1);
  const s = load(team); assert.equal(s.round, 3);
  s.findings = [finding()]; assert.ok(ts.isCapped(s), 'the cap is reached without the orchestrator counting');
  s.gates = ['code-reviewer', 'security']; s.findings = []; ts.writeStory(team, s);
  review('PASS'); build(1);
  assert.deepEqual([load(team).round, load(team).verdicts['code-reviewer']], [3, undefined], 'built after the PASS: reviewed again, no new round');
});

test('close: fixed findings go, unfixed ones stay in the story and the sprint archive', () => {
  const team = tmpTeam();
  const f = (id, o) => finding({ id, file: 'src/cart.js:42', ...o });
  ts.writeStory(team, story({ tickets: [tk({ status: 'doing', built: true })], findings: [f('F1', { status: 'fixed' }), f('F2', { status: 'rejected' }),
    f('F3', { status: 'deferred' }), f('F4', { blocking: false }), f('F5', { blocking: false, status: 'fixed' })] }));
  ts.onHandoff(team, { agent: REV, story: 'CART', status: 'done', verdict: 'PASS' });
  assert.equal(load(team).status, 'done');
  assert.deepEqual(load(team).findings.map((x) => x.id), ['F2', 'F3', 'F4']);
  assert.deepEqual(ts.validateStory(load(team)), []);
  assert.equal(JSON.parse(fs.readFileSync(ts.backlogPath(team), 'utf8')).issues.length, 0, 'none becomes an issue');
  const { sprint } = ts.closeSprint(team);
  const lines = fs.readFileSync(path.join(team, 'archive', `${sprint}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.filter((l) => l.type === 'finding').map((l) => [l.id, l.status, l.file]), [['CART#F2', 'rejected', 'src/cart.js:42'], ['CART#F3', 'deferred', 'src/cart.js:42'], ['CART#F4', 'open', 'src/cart.js:42']]);
});

test('events: spawn → doing; Handoff blocked; done is built; every gate PASS at the round closes, FAIL reopens', () => {
  const team = tmpTeam();
  ts.writeStory(team, story({ gates: ['code-reviewer', 'security'] }));
  assert.deepEqual(ts.onSpawn(team, { agent: REV, ticket: 'CART-T1' }), [], 'a gate is not a builder');
  assert.deepEqual(ts.onSpawn(team, { agent: DEV, ticket: 'CART-T1' }), ['CART-T1 todo → doing', 'I1 → in-progress']);
  assert.match(ts.onSpawn(team, { agent: DEV, ticket: 'CART-T7' })[0], /not a ticket/);
  ts.onHandoff(team, { agent: DEV, ticket: 'CART-T1', status: 'blocked' });
  assert.equal(load(team).tickets[0].status, 'blocked');
  assert.equal(load(team).status, 'blocked');
  ts.onSpawn(team, { agent: DEV, ticket: 'CART-T1' });
  ts.onHandoff(team, { agent: DEV, ticket: 'CART-T1', status: 'done' });
  assert.equal(load(team).tickets[0].built, true);
  ts.onHandoff(team, { agent: REV, story: 'CART', status: 'done', verdict: 'PASS' });
  assert.equal(load(team).tickets[0].status, 'doing', 'security has not passed yet');
  const s = load(team); s.findings = [finding({ by: 'security' })]; s.round = 1; ts.writeStory(team, s);
  ts.onHandoff(team, { agent: SEC, story: 'CART', status: 'done', verdict: 'FAIL' });
  assert.equal(load(team).tickets[0].built, false, 'FAIL: the owner of the open finding builds again');
  const f = load(team); f.findings[0].status = 'fixed'; ts.writeStory(team, f);
  ts.onSpawn(team, { agent: DEV, ticket: 'CART-T1' });
  ts.onHandoff(team, { agent: DEV, ticket: 'CART-T1', status: 'done' });
  ts.onHandoff(team, { agent: SEC, story: 'CART', status: 'done', verdict: 'PASS' });
  assert.equal(load(team).tickets[0].status, 'doing', 'the reviewer PASS was at round 0, this is round 1: the fix diff is unreviewed');
  const out = ts.onHandoff(team, { agent: REV, story: 'CART', status: 'done', verdict: 'PASS' }, Date.parse('2026-12-08T10:00:00Z'));
  assert.ok(out.includes('CART-T1 doing → done') && out.includes('CART done'));
  const done = load(team);
  assert.deepEqual([done.status, done.closed, done.tickets[0].closed, done.issues[0].status], ['done', '2026-12-08', '2026-12-08', 'fixed']);
  assert.ok(!('findings' in done) && !('verdicts' in done) && !('built' in done.tickets[0]), 'compacted');
  ts.onHandoff(team, { agent: REV, story: 'CART', ticket: 'CART-T1', status: 'done', verdict: 'FAIL' });
  assert.equal(load(team).tickets[0].status, 'doing', 'a FAIL on a done ticket reopens it');
});

test('a migration dba built waits for a dba gate of its own', () => {
  const team = tmpTeam(), DBA = 'technical-team:team-dba';
  ts.writeStory(team, story({ gates: ['code-reviewer', 'dba'], tickets: [tk({ owner: 'dba' })] }));
  ts.onSpawn(team, { agent: DBA, ticket: 'CART-T1' });
  ts.onHandoff(team, { agent: DBA, ticket: 'CART-T1', story: 'CART', status: 'done', verdict: 'PASS' });
  assert.equal(load(team).tickets[0].built, true);
  ts.onHandoff(team, { agent: REV, story: 'CART', status: 'done', verdict: 'PASS' });
  assert.equal(load(team).tickets[0].status, 'doing', 'the builder\'s own PASS is no gate');
  ts.onHandoff(team, { agent: DBA, story: 'CART', status: 'done', verdict: 'PASS' });
  assert.equal(load(team).status, 'done');
});

test('views: TASKS.md has the sprint progress, Running, questions and every story; ISSUES.md every issue by priority', () => {
  const team = tmpTeam({ ...ts.emptyBacklog(), nextIssue: 9, sprint: { current: { id: 'S2', goal: 'Checkout', start: '2026-12-01', end: '2026-12-14' }, next: null },
    issues: [{ id: 'I5', title: 'Slow list', type: 'debt', status: 'open', priority: 'P3' }, { id: 'I7', title: 'VAT off', type: 'bug', status: 'open', priority: 'P1', escaped: 'TAX' }] });
  ts.writeStory(team, story({ area: 'SHOP', step: 'review', round: 3, findings: [finding()], questions: [{ q: 'Round up or down?' }],
    tickets: [tk({ status: 'doing', sprint: 'S2' }), tk({ id: 'CART-T2', title: 'Add a test', status: 'done', sprint: 'S2' })] }));
  ts.renderTeam(team);
  const tasks = fs.readFileSync(path.join(team, 'TASKS.md'), 'utf8');
  assert.ok(tasks.includes(ts.GENERATED));
  assert.match(tasks, /Sprint \*\*S2\*\* · 2026-12-01 → 2026-12-14 · Checkout · 1\/2 tickets done/);
  assert.match(tasks, /## Running\n\n[^\n]+\n[^\n]+\n\| \[SHOP\] CART \| Fix full discount total \| blocked \(cap\) \| review \| 3 of 3 \| F1 \|/);
  assert.match(tasks, /## Waiting on the user\n\n- CART: Round up or down\?/);
  assert.match(tasks, /\| CART-T1 \| Round the discount \| developer \| doing \(F1\) \| S2 \|/);
  assert.doesNotMatch(tasks, /\bEst\b|estimate/i, 'no estimates');
  const issues = fs.readFileSync(path.join(team, 'ISSUES.md'), 'utf8');
  assert.match(issues, /Next ID: I9/);
  assert.ok(issues.indexOf('| I7 |') < issues.indexOf('| I5 |') && issues.indexOf('| I5 |') < issues.indexOf('| I1 |'), 'P1, P3, then untriaged');
  assert.match(issues, /\| I7 \|[^\n]*\| escaped TAX \|/);
  assert.match(issues, /\| I1 \|[^\n]*\| open \| CART \|/);
  assert.deepEqual(ts.driftTeam(team, { commits: [] }), [], 'a board just rendered has no drift');
});

test('noteOutside: a folder, a glob, another ticket of the story and an accept test count as listed', () => {
  const team = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tt-outside-')), '.team');
  made.push(path.dirname(team));
  fs.mkdirSync(path.join(team, 'stories'), { recursive: true });
  const t = (n, files) => ({ id: `CART-T${n}`, title: 'x', owner: 'developer', status: 'doing', files });
  const put = (files) => fs.writeFileSync(ts.storyPath(team, 'CART'), JSON.stringify({ v: 2, key: 'CART', title: 'x', status: 'doing', contract: { scope: 'x', accept: ['checks/cart.js::total'], out: ['y'] }, tickets: [t(1, files), t(2, ['src/b.js'])] }));
  put(['src/cart/', 'lib/*.js:12', 'src/a.js:3-9']);
  const files = ['src/cart/x.js', 'src/cartoon.js', 'src/a.js', 'src/b.js', 'checks/cart.js', 'package-lock.json', '.team/backlog.json'];
  ts.noteOutside(team, 'CART-T1', files);
  assert.deepEqual(load(team, 'CART').tickets[0].outside, ['src/cartoon.js']);
  put([]);
  assert.deepEqual(ts.noteOutside(team, 'CART-T1', files), [], 'a ticket with no files: no opinion (the plan check says so)');
});

test('drop: the user ends a story with nothing to fix; tickets dropped, issues closed, story done and compact', () => {
  const team = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tt-drop-')), '.team');
  made.push(path.dirname(team));
  fs.mkdirSync(path.join(team, 'stories'), { recursive: true });
  fs.writeFileSync(ts.backlogPath(team), JSON.stringify({ v: 2, nextIssue: 4, sprint: { current: null, next: null }, issues: [{ id: 'I3', title: 'Snackbar unseen after dialer', type: 'bug', status: 'open' }] }));
  const s0 = ts.fromIssue(team, 'I3');
  assert.deepEqual([s0.step, s0.next], ['intake', 'intake: the contract; then the debugger, or the owner when the cause is shown']);
  assert.match(ts.spawnBlock(team, 'I3-T1'), /no contract\.accept/, 'no builder before the contract');
  ts.onSpawn(team, { agent: 'technical-team:team-developer', ticket: 'I3-T1' });
  assert.throws(() => ts.dropStory(team, 'I3', 'fixed'), /drop as one of/);
  const out = ts.dropStory(team, 'I3', 'not-a-bug');
  assert.ok(out.includes('I3 done (dropped as not-a-bug)'));
  const s = load(team, 'I3');
  assert.deepEqual([s.status, s.tickets[0].status, s.issues[0].status, 'next' in s, !!s.closed], ['done', 'dropped', 'not-a-bug', false, true]);
  assert.deepEqual(ts.validateStory(s, ts.storyPath(team, 'I3')), []);
  assert.deepEqual(ts.planProblems(s), [], 'a dropped ticket needs no files');
  assert.throws(() => ts.dropStory(team, 'I3', 'wontfix'), /already done/);
  assert.doesNotMatch(fs.readFileSync(path.join(team, 'TASKS.md'), 'utf8'), /\| \[[A-Z-]+\] I3 \|.*\| doing \|/, 'not running any more');
});

test('accept: the user\'s PASS for a not-run gate closes the story and re-renders TASKS.md', () => {
  const team = tmpTeam();
  ts.writeStory(team, story({ status: 'doing', gates: ['code-reviewer', 'qa'], tickets: [tk({ status: 'doing', built: true })],
    verdicts: { 'code-reviewer': { v: 'PASS', round: 0 } } }));
  ts.renderTeam(team);
  assert.match(fs.readFileSync(path.join(team, 'TASKS.md'), 'utf8'), /CART/, 'running before accept');
  assert.deepEqual(ts.acceptGate(team, 'CART', 'qa'), ['CART qa PASS at round 0', 'CART-T1 doing → done', 'CART done']);
  assert.equal(load(team).status, 'done');
  assert.deepEqual(ts.driftTeam(team, { commits: [] }).filter((d) => d.kind === 'view-stale'), [], 'the view matches the board');
});

test('from-issue makes a one-ticket story; close-sprint archives done work (or deletes it) and opens the next sprint', () => {
  const team = tmpTeam({ v: 2, nextIssue: 5, sprint: { current: { id: 'S1' }, next: { id: 'S2' } },
    issues: [{ id: 'I3', title: 'Total wrong', type: 'bug', status: 'open', area: 'CART' }, { id: 'I4', title: 'Dup', type: 'bug', status: 'duplicate' }] });
  const s = ts.fromIssue(team, 'I3');
  assert.deepEqual([s.key, s.tickets[0].id, s.tickets[0].sprint, s.issues[0].ticket], ['I3', 'I3-T1', 'S1', 'I3-T1']);
  assert.deepEqual(s.gates, ['code-reviewer'], 'qa joins when the diff calls it');
  assert.ok(!JSON.parse(fs.readFileSync(ts.backlogPath(team), 'utf8')).issues.some((i) => i.id === 'I3'), 'moved out of the backlog');
  assert.throws(() => ts.fromIssue(team, 'I3'), /not in \.team\/backlog\.json/);
  ts.writeStory(team, story({ tickets: [tk({ status: 'done', closed: '2026-12-07' })] }));
  const r = ts.closeSprint(team);
  assert.deepEqual(r, { sprint: 'S1', closed: 3, archived: true });
  const lines = fs.readFileSync(path.join(team, 'archive', 'S1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.id), ['CART-T1', 'I1', 'I4']);
  assert.equal(lines[0].closed, '2026-12-07');
  assert.equal(lines[0].status, 'done', 'a ticket line keeps its status (done or dropped)');
  assert.ok(!fs.existsSync(ts.storyPath(team, 'CART')) && fs.existsSync(ts.storyPath(team, 'I3')), 'done story gone, open story kept');
  const b = JSON.parse(fs.readFileSync(ts.backlogPath(team), 'utf8'));
  assert.deepEqual([b.sprint.current.id, b.sprint.next, b.issues.length], ['S2', null, 0]);
  ts.writeStory(team, story({ tickets: [tk({ status: 'done' })] }));
  assert.equal(ts.closeSprint(team, { remove: true }).archived, false);
  assert.ok(!fs.existsSync(path.join(team, 'archive', 'S2.jsonl')), '--delete writes no archive');
});

test('from-issue with several issues: one story, one ticket, closed together; all or nothing', () => {
  const team = tmpTeam({ v: 2, nextIssue: 9, sprint: { current: null, next: null }, issues: [
    { id: 'I3', title: 'A title that is exactly eight words long', type: 'bug', status: 'open', area: 'CART', files: ['src/a.js:3'] },
    { id: 'I5', title: 'Other', type: 'bug', status: 'open', files: ['src/a.js:9-12', 'src/b.js'] },
    { id: 'I6', title: 'Dup', type: 'bug', status: 'duplicate' }] });
  assert.throws(() => ts.fromIssue(team, ['I3', 'I9']), /I9 is not in/);
  assert.throws(() => ts.fromIssue(team, ['I3', 'I6']), /I6 is duplicate/);
  assert.ok(!fs.existsSync(ts.storyPath(team, 'I3')), 'nothing written');
  const s = ts.fromIssue(team, ['I3', 'I5']);
  assert.deepEqual([s.key, s.tickets.length, s.tickets[0].files, s.issues.map((i) => i.ticket)], ['I3', 1, ['src/a.js', 'src/b.js'], ['I3-T1', 'I3-T1']]);
  assert.deepEqual(ts.validateStory(s, ts.storyPath(team, 'I3')), []);
  ts.onSpawn(team, { agent: 'technical-team:team-developer', ticket: 'I3-T1' });
  assert.deepEqual(load(team, 'I3').issues.map((i) => i.status), ['in-progress', 'in-progress']);
});

test('from-issue in parallel sessions on one shared .team/: no removal is lost', async () => {
  const n = 8, team = tmpTeam({ v: 2, nextIssue: 99, sprint: { current: null, next: null }, issues: Array.from({ length: n }, (_, k) => ({ id: `I${k + 1}`, title: 'x', type: 'bug', status: 'open' })) });
  const cli = fileURLToPath(new URL('../plugins/team/tools/team-state.mjs', import.meta.url));
  const codes = await Promise.all(Array.from({ length: n }, (_, k) => new Promise((ok) => spawn(process.execPath, [cli, 'from-issue', `I${k + 1}`, team]).on('close', ok))));
  assert.deepEqual(codes, Array(n).fill(0));
  const b = ts.readBoard(team);
  assert.deepEqual([b.backlog.issues.length, b.stories.length], [0, n]);
  assert.deepEqual(fs.readdirSync(team).filter((f) => /lock|tmp/.test(f)), []);
  fs.mkdirSync(path.join(team, '.lock'));
  assert.throws(() => ts.withLock(team, () => 1, { wait: 50 }), /another session is writing/);
  assert.equal(ts.withLock(team, () => 1, { stale: -1 }), 1, 'a dead session does not hold the lock');
});

test('today is the local date', () => {
  const src = `import { today } from ${JSON.stringify(new URL('../plugins/team/tools/team-state.mjs', import.meta.url).href)}; console.log(today(Date.parse('2026-12-23T18:30:00Z')))`;
  const day = (TZ) => execFileSync(process.execPath, ['--input-type=module', '-e', src], { env: { ...process.env, TZ }, encoding: 'utf8' }).trim();
  assert.deepEqual([day('Asia/Ho_Chi_Minh'), day('UTC')], ['2026-12-24', '2026-12-23']);
});

test('report and stalled: done / doing / blocked, sprint progress and signals', () => {
  const team = tmpTeam({ v: 2, nextIssue: 3, sprint: { current: { id: 'S1', end: '2026-12-01' }, next: null }, issues: [{ id: 'I2', title: 'Payment provider may change', type: 'risk', status: 'open' }] });
  ts.writeStory(team, story({ tickets: [tk({ status: 'doing', sprint: 'S1' }), tk({ id: 'CART-T2', status: 'blocked', sprint: 'S1' }), tk({ id: 'CART-T3', status: 'done', sprint: 'S1' })] }));
  const r = ts.report(team, Date.now() + 25 * 3600e3);
  assert.deepEqual([r.doing, r.blocked, r.done, r.sprint.done, r.sprint.total], [['CART-T1'], ['CART-T2'], ['CART-T3'], 1, 3]);
  assert.deepEqual(r.stalled.map((x) => x.ticket), ['CART-T1']);
  assert.equal(r.signals.length, 4, 'blocked, stalled, sprint ended, open risk');
  assert.deepEqual(ts.report(team).stalled, [], 'touched just now');
});

test('drift: views edited by hand, a status that disagrees, a done ticket with a blocker, ids, a committed open issue', () => {
  const team = tmpTeam({ v: 2, nextIssue: 1, sprint: { current: null, next: null }, issues: [{ id: 'I1', title: 'Dup id', type: 'bug', status: 'open' }] });
  const s = story({ findings: [finding()], tickets: [tk({ status: 'done' })] });
  fs.writeFileSync(ts.storyPath(team, 'CART'), JSON.stringify(s));
  fs.writeFileSync(path.join(team, 'TASKS.md'), 'by hand\n');
  const kinds = ts.driftTeam(team, { commits: [{ hash: 'abc1234', subject: 'fix: I1 total' }] }).map((p) => p.kind).sort();
  assert.deepEqual(kinds, ['duplicate-id', 'issue-open-committed', 'issue-open-committed', 'next-id', 'story-status', 'ticket-done-blocker', 'view-stale']);
  assert.deepEqual(ts.driftTeam(tmpTeam(), { commits: [] }).filter((p) => p.kind !== 'view-stale'), []);
});

test('planProblems: files, unknown and self dependencies, cycles, overlap and order in a parallel group', () => {
  const rules = (tickets) => ts.planProblems(story({ tickets })).map((p) => p.rule).sort();
  assert.deepEqual(rules([tk()]), []);
  assert.deepEqual(rules([tk({ files: [] })]), ['files']);
  assert.deepEqual(rules([tk({ depends: ['CART-T1', 'CART-T9'] })]), ['self-dependency', 'unknown-dependency']);
  assert.deepEqual(rules([tk({ depends: ['CART-T2'] }), tk({ id: 'CART-T2', files: ['b'], depends: ['CART-T1'] })]), ['cycle']);
  assert.deepEqual(rules([tk({ group: 'A', files: ['src/'] }), tk({ id: 'CART-T2', group: 'A', files: ['src/cart.js'] })]), ['file-overlap']);
  assert.deepEqual(rules([tk({ group: 'A' }), tk({ id: 'CART-T2', group: 'A', files: ['b'], depends: ['CART-T1'] })]), ['dependency-order']);
});

test('planProblems: an AC of the spec that is in no live ticket is one warning', () => {
  const three = spec('- AC1: a → b\n- AC2: c → d\n- AC3: e → f');
  const got = (tickets, text = three) => ts.planProblems(story({ tickets }), text);
  const one = (detail) => [{ ticket: 'CART', rule: 'uncovered-ac', detail }];
  assert.deepEqual(got([tk({ acs: ['AC1', 'AC2'] }), tk({ id: 'CART-T2', files: ['b'], acs: ['AC3'] })]), []);
  assert.deepEqual(got([tk({ acs: ['AC1', 'AC3'] })]), one('AC2 in no ticket'));
  assert.deepEqual(got([tk({ acs: ['AC1'] })]), one('AC2, AC3 in no ticket'));
  assert.deepEqual(got([tk({ acs: ['AC10'] })], spec('- AC1: a → b')), one('AC1 in no ticket'));
  assert.deepEqual(got([tk()], ''), []);
  assert.deepEqual(ts.planProblems(story()), [], 'no spec');
  assert.deepEqual(got([]), []);
  assert.deepEqual(got([tk({ status: 'dropped' })]), []);
  assert.deepEqual(got([tk({ acs: ['AC1', 'AC2'] }), tk({ id: 'CART-T2', status: 'dropped', acs: ['AC3'] })]), one('AC3 in no ticket'));
  assert.deepEqual(got([tk({ status: 'done', acs: ['AC1'] })]), [], 'a done story is silent');
  assert.deepEqual(got([tk({ acs: ['AC1', 'AC2'] })], three.replace(/\r?\n/g, '\r\n')), one('AC3 in no ticket'));

  const team = tmpTeam();
  ts.writeStory(team, story({ tickets: [tk({ acs: ['AC1'] })] }));
  assert.equal(ts.specText(team, 'CART'), '');
  fs.mkdirSync(path.join(team, 'work'));
  fs.writeFileSync(path.join(team, 'work', 'CART.md'), three);
  assert.equal(ts.specText(team, 'CART'), three);
  const cli = fileURLToPath(new URL('../plugins/team/tools/team-state.mjs', import.meta.url));
  assert.throws(() => execFileSync(process.execPath, [cli, 'check', team], { encoding: 'utf8', stdio: 'pipe' }),
    (e) => /CART\.json: CART uncovered-ac: AC2, AC3 in no ticket/.test(e.stdout));
});

// A git project with a spec of AC1..AC3 and one built ticket holding them all.
const acProject = (tickets = [tk({ status: 'doing', built: true, acs: ['AC1', 'AC2', 'AC3'] })]) => {
  const team = tmpTeam(), root = path.dirname(team);
  const put = (f, x) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), x); };
  execFileSync('git', ['init', '-q'], { cwd: root });
  put('.team/work/CART.md', spec('- AC1: a → b\n- AC2: c → d\n- AC3: e → f'));
  const s = story({ tickets });
  ts.writeStory(team, s);
  return { team, root, put, s, got: (o = s, ticket = null) => ts.untestedAcs(root, o, ts.specText(team, 'CART'), ticket) };
};

test('untestedAcs: a test file carries the ID; other files and other IDs do not count', () => {
  const { team, root, put, got } = acProject();
  assert.deepEqual(got(), ['AC1', 'AC2', 'AC3'], 'git grep finds nothing');
  put('test/cart.test.js', "test('CART-AC1: a', f);\n");
  assert.deepEqual(got(), ['AC2', 'AC3'], 'an untracked test file counts');
  put('test/other.test.js', "test('CART-AC20 MYCART-AC2 XCART_AC3', f);\n");
  put('src/cart.js', '// CART-AC2 CART-AC3\n');
  put('.team/x.test.js', '// CART-AC2\n');
  put('tests/notes.md', 'CART-AC2\n');
  put('tests/notes.txt', 'CART-AC3\n');
  assert.deepEqual(got(), ['AC2', 'AC3']);
  put('lib/cart_test.dart', 'void test_cart_ac2_total() {}\n');
  put('Tests/CartTests.swift', '// Cart-Ac3\n');
  assert.deepEqual(got(), []);
  for (const f of ['a/__tests__/x.js', 'spec/x.rb', 'e2e/x.js', 'integration_test/x.dart', 'x.spec.ts', 'x_spec.rb', 'py/test_x.py', 'src/CartTest.java']) {
    const q = acProject();
    q.put(f, 'CART-AC1 CART-AC2 CART-AC3\n');
    assert.deepEqual(q.got(), [], f);
  }
  assert.deepEqual(ts.untestedAcs(root, story(), '', null), [], 'no spec');
  assert.ok(team);
});

test('untestedAcs: only ACs whose live tickets are all built; contract.accept by hand or by path', () => {
  const two = [tk({ acs: ['AC1', 'AC2'], built: true, status: 'doing' }), tk({ id: 'CART-T2', files: ['b'], acs: ['AC2', 'AC3'] })];
  const { s, got, put } = acProject(two);
  assert.deepEqual(got(), ['AC1'], 'AC2 waits for CART-T2');
  assert.deepEqual(got(s, 'CART-T2'), ['AC1', 'AC2', 'AC3'], 'the ticket handed back counts as built');
  assert.deepEqual(got({ ...s, tickets: [two[0], { ...two[1], status: 'dropped' }] }), ['AC1', 'AC2'], 'a dropped ticket holds nothing back and calls nothing');
  assert.deepEqual(got({ ...s, tickets: [{ ...two[0], built: undefined, status: 'done' }, two[1]] }), ['AC1']);
  const accept = (...a) => got({ ...s, contract: { scope: 'x', accept: a, out: [] } }, 'CART-T2');
  assert.deepEqual(accept('CART-AC3: the email arrives'), ['AC1', 'AC2'], 'a check by hand');
  assert.deepEqual(accept('src/cart.rs::CART-AC1'), ['AC1', 'AC2', 'AC3'], 'a :: entry does not count by itself');
  put('src/cart.rs', 'fn cart_ac1_total() {}\n');
  assert.deepEqual(accept('./src/cart.rs::total'), ['AC2', 'AC3'], 'the accept path is a test file');
});

test('untestedAcs: not a git repo → no opinion', () => {
  const team = tmpTeam();
  const s = story({ tickets: [tk({ built: true, acs: ['AC1'] })] });
  assert.deepEqual(ts.untestedAcs(path.dirname(team), s, spec('- AC1: a → b'), null), []);
});

test('noteUntested: the story\'s `untested`, cleared when a test names the AC, when it is done or dropped; check prints it live', () => {
  const { team, root, put } = acProject();
  assert.deepEqual(ts.noteUntested(team, 'CART', null, root), ['CART AC1, AC2, AC3 in no test (a test carries its ID: CART-AC1)']);
  assert.deepEqual(load(team, 'CART').untested, ['AC1', 'AC2', 'AC3']);
  assert.deepEqual(ts.noteUntested(team, 'CART', null, root), [], 'no change, no write');
  put('test/a.test.js', 'CART-AC1 CART-AC3\n');
  assert.deepEqual(ts.noteUntested(team, 'CART', null, root), ['CART AC2 in no test (a test carries its ID: CART-AC2)']);
  const cli = fileURLToPath(new URL('../plugins/team/tools/team-state.mjs', import.meta.url));
  assert.throws(() => execFileSync(process.execPath, [cli, 'check', team], { encoding: 'utf8', stdio: 'pipe' }),
    (e) => /^CART untested-ac: AC2 in no test \(a test carries its ID: CART-AC2\)$/m.test(e.stdout));
  put('test/b.test.js', 'CART-AC2\n');
  assert.deepEqual(ts.noteUntested(team, 'CART', null, root), []);
  assert.equal(load(team, 'CART').untested, undefined);
  assert.match(ts.validateStory({ ...load(team, 'CART'), untested: 'AC1' }).join('\n'), /untested: a list/);
  const q = acProject();
  ts.noteUntested(q.team, 'CART', null, q.root);
  ts.dropStory(q.team, 'CART', 'wontfix');
  assert.equal(load(q.team, 'CART').untested, undefined);
  assert.deepEqual(ts.noteUntested(q.team, 'CART', null, q.root), [], 'a done story is left alone');
});

test('triggers: each gate and agent fires on its paths and not on look-alikes, tests or docs', () => {
  const t = (f, o) => ts.triggersFrom([f], {}, o);
  const fire = { 'src/auth/login.ts': 'security', 'api/payments/refund.js': 'security', '.env.example': 'security', 'server/upload.ts': 'security',
    'prisma/schema.prisma': 'dba', 'db/migrations/0003_add_tax.sql': 'dba', 'src/models/order.py': 'dba',
    'src/screens/Cart.tsx': 'qa', 'app/api/route.ts': 'qa', 'lib/navigation/router.dart': 'qa', 'src/features/generator/SessionPage.tsx': 'qa', 'src/features/x/ResultView.tsx': 'qa', 'lib/cart/cart_screen.dart': 'qa',
    'Dockerfile': 'devops', '.github/workflows/ci.yml': 'devops', 'src/routes/users.ts': 'writer', 'package.json': 'writer' };
  for (const [f, a] of Object.entries(fire)) { const r = t(f); assert.ok(r.gates.includes(a) || r.suggest.includes(a), `${f} → ${a}`); }
  for (const f of ['src/author.ts', 'src/cart.js', 'src/components/Button.tsx', 'src/components/Preview.tsx', 'src/pageSize.ts', 'test/auth.test.js', 'src/auth/login.test.ts', 'docs/auth.md', '.team/stories/AUTH.json', 'README.md']) {
    assert.deepEqual(t(f), { gates: ['code-reviewer'], suggest: [], why: {} }, `${f} calls nothing`);
  }
  assert.deepEqual(t('src/screens/Cart.tsx', { newFiles: new Set() }).suggest, [], 'designer only for a new screen');
  assert.deepEqual(t('src/screens/Cart.tsx', { newFiles: new Set(['src/screens/Cart.tsx']) }).suggest, ['designer']);
  const cfg = { gates: { always: ['qa'], never: ['dba'], paths: { security: ['src/legacy/**'] } } };
  assert.deepEqual(ts.triggersFrom(['src/legacy/a/b.js', 'prisma/schema.prisma'], cfg).gates, ['code-reviewer', 'security', 'qa']);
  assert.deepEqual(ts.validateConfig(cfg), []);
  assert.match(ts.validateConfig({ gates: { never: ['code-reviewer'], paths: { cto: ['x'] } } }).join('\n'), /code-reviewer always runs[\s\S]*gates\.paths\.cto/);
});

test('applyTriggers: the diff adds gates (not the skipped ones) and suggestions; gates are removed only through skip', () => {
  const team = tmpTeam();
  ts.writeStory(team, story({ skip: ['qa'] }));
  const out = ts.applyTriggers(team, 'CART', ['src/auth/login.ts', 'src/screens/Login.tsx', 'Dockerfile'], new Set());
  assert.deepEqual(out, ['CART gate +security (src/auth/login.ts)', 'CART consider devops (Dockerfile)']);
  const s = load(team);
  assert.deepEqual([s.gates, s.suggest], [['code-reviewer', 'security'], ['devops']]);
  assert.deepEqual(ts.applyTriggers(team, 'CART', ['src/auth/login.ts'], new Set()), [], 'once');
  assert.match(ts.checkWrite(s, { ...s, gates: ['code-reviewer'] }).join('\n'), /gate security removed: only the user/);
  assert.equal(ts.checkWrite(s, { ...s, gates: ['code-reviewer'], skip: ['qa', 'security'] }).join('\n'), '');
  assert.match(ts.validateStory(story({ skip: ['code-reviewer'] })).join('\n'), /never code-reviewer/);
  assert.match(ts.validateStory(story({ contract: { scope: 'x', accept: [] } })).join('\n'), /contract\.accept/);
  assert.deepEqual(ts.validateStory(story({ contract: { scope: 'Full discount totals 0', accept: ['test/cart.test.js::100% off is 0'], out: ['coupons'] } })), []);
});

test('deriveKey: readable, never taken, never a digit suffix', () => {
  const taken = new Set();
  const keys = ['cart-checkout', 'cart-charges', 'cart-chosen', 'store-banner'].map((s) => { const k = ts.deriveKey(s, taken); taken.add(k); return k; });
  assert.deepEqual(keys, ['CART', 'CARTCH', 'CARCHO', 'STOR']);
  assert.equal(ts.deriveKey('cart', taken), null, 'nothing free → no invented key');
  assert.equal(ts.deriveKey('2fa-setup'), 'FA2');
});

const template = (name) => fs.readFileSync(new URL(`../plugins/team/templates/core/${name}.md`, import.meta.url), 'utf8');

test('documents: each template passes its own check', () => {
  for (const [name, kind] of [['STORY', 'story'], ['ARCHITECTURE', 'architecture'], ['DESIGN', 'design']]) assert.deepEqual(ts.docProblems(kind, template(name)), [], name);
});

test('documents: missing, unknown, empty and misplaced sections, ACs, sizes', () => {
  const doc = template('STORY');
  const has = (text, re, kind = 'story') => assert.match(ts.docProblems(kind, text).join('\n'), re);
  assert.deepEqual(ts.docProblems('story', doc.replace(/## Design[\s\S]*?(?=\n## Decisions)/, '## Design\nnone\n\n## Screens\nnone\n')), [], 'a part not needed is one line');
  has(doc.replace('### Goals', '### Open questions'), /Spec: no "Goals"\nSpec: "Open questions" is not in the template/);
  has(`${doc}\n## Round 3 changes\nx\n`, /"Round 3 changes" is not in the template/);
  has(doc.replace(/## Spec[\s\S]*?(?=\n## Design)/, '## Spec\nnone\n'), /Spec: no "Purpose"/);
  has(doc.replace(/(### Risks\n).*/, '$1'), /"Risks" is empty: write none/);
  has(doc.replace(/## Decisions[\s\S]*/, '').replace('## Spec', '## Decisions\nnone\n\n## Spec'), /order is Spec · Design · Screens · Decisions/);
  has(doc.replace(/- AC1:.*/, 'none'), /no acceptance criterion/);
  has(doc.replace(/- AC1:.*/, '- AC1: a → b\n- AC1: c → d'), /AC1 twice/);
  has(doc.replace(/- AC1:.*/, Array.from({ length: 13 }, (_, n) => `- AC${n + 1}: a → b`).join('\n')), /13 acceptance criteria \(max 12\)/);
  has(`${doc}\n${'x'.repeat(301)}\n`, /301 characters/);
  has(template('ARCHITECTURE') + '\n- a rule'.repeat(121), /lines \(max 120\)/, 'architecture');
  assert.deepEqual(ts.docProblems('story', doc.replace('<screen> → <action>', '## Round 3')), [], 'a heading in a block is no section');
});

test('documents: a dead path is told, a route, a package, a placeholder and a block are not', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-'));
  fs.mkdirSync(path.join(d, 'src', 'cart'), { recursive: true });
  fs.writeFileSync(path.join(d, 'src', 'cart', 'view.ts'), '');
  const doc = template('ARCHITECTURE').replace('- <rule new code must follow>', '- `src/cart/view.ts`, `src/cart/view.ts:12`, `src/cart/`, `/users/42.json`, `@acme/ui`, `text/html`, `src/<name>/view.ts`\n- `src/gone/view.ts` and `lib/`');
  assert.deepEqual(ts.docProblems('architecture', doc, d), ['no such file: src/gone/view.ts, lib/']);
  fs.rmSync(d, { recursive: true });
});

test('documents: a done story\'s file goes to archive/ with the next render, never over another; an orphan is drift', () => {
  const team = tmpTeam();
  const put = (f) => { fs.mkdirSync(path.join(team, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(team, f), template('STORY')); };
  const there = (f) => fs.existsSync(path.join(team, f));
  put('work/CART.md'); put('work/GONE.md'); put('archive/CART.md');
  const save = (over) => { fs.mkdirSync(path.join(team, 'stories'), { recursive: true }); fs.writeFileSync(path.join(team, 'stories', 'CART.json'), JSON.stringify(story(over))); ts.renderTeam(team); };
  save({});
  assert.ok(there('work/CART.md'), 'open story: the file stays');
  assert.deepEqual(ts.docsDrift(team).map((x) => [x.file, x.kind]), [['work/GONE.md', 'no-story']]);
  assert.match(ts.driftTeam(team, { commits: [] }).map((x) => `${x.file} ${x.kind}`).join('\n'), /work\/GONE\.md document/);
  save({ status: 'done', tickets: story().tickets.map((t) => ({ ...t, status: 'done' })) });
  assert.ok(!there('work/CART.md') && there('archive/CART.md') && there('archive/CART-2.md'));
  assert.ok(there('work/GONE.md'), 'a file with no story is the user\'s call');
});

const spec = (acs, replaces = 'none') => template('STORY').replace(/- AC1:.*/, acs).replace(/(### Replaces\n).*/, `$1${replaces}`);
test('documents: a finished story takes the ACs it replaces out of the old specs; the last one deletes the file; a dropped story takes nothing', () => {
  const team = tmpTeam(), root = path.dirname(team);
  const put = (f, x) => { fs.mkdirSync(path.join(team, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(team, f), x); };
  const get = (f) => (fs.existsSync(path.join(team, f)) ? fs.readFileSync(path.join(team, f), 'utf8') : null);
  const end = (status) => { put('stories/CART.json', JSON.stringify(story({ status: 'done', tickets: story().tickets.map((t) => ({ ...t, status })) }))); return ts.renderTeam(team); };
  const olds = () => { put('archive/LOGIN.md', spec('- AC1: a → b\n- AC3: c → d,\n  and e\n- AC10: f → g')); put('archive/TAX.md', spec('- AC1: a → b')); put('archive/BILL.md', spec('- AC1: a → b\n- AC2: a → c')); };
  const next = spec('- AC1: x → y', '- LOGIN AC1, AC3: now three tries\n- TAX AC1: gone\n- BILL all: new billing');
  olds(); put('work/CART.md', next);
  assert.deepEqual(ts.docProblems('story', next, root), []);
  end('dropped');
  assert.ok(get('archive/dropped/CART.md') && !get('archive/CART.md') && get('archive/TAX.md') && /AC3/.test(get('archive/LOGIN.md')), 'nothing built: the old specs stay');
  put('work/CART.md', next);
  assert.deepEqual(end('done'), ['archive/LOGIN.md: AC1, AC3 removed (replaced)', 'archive/TAX.md deleted (replaced)', 'archive/BILL.md deleted (replaced)']);
  assert.equal(get('archive/LOGIN.md'), spec('- AC10: f → g'), 'the wrapped line goes too, AC10 is not AC1');
  assert.ok(get('archive/CART.md') && !get('archive/TAX.md') && !get('archive/BILL.md'));
  assert.deepEqual(end('done'), [], 'once');
});

test('documents: a partly dropped story keeps its spec in work/ and deletes nothing until it is settled', () => {
  const team = tmpTeam(), at = (f) => path.join(team, f), there = (f) => fs.existsSync(at(f));
  for (const [f, x] of [['archive/LOGIN.md', spec('- AC1: a → b')], ['work/CART.md', spec('- AC1: x → y', '- LOGIN all: new login')]]) { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), x); }
  ts.writeStory(team, story({ status: 'done', tickets: [tk({ status: 'done' }), tk({ id: 'CART-T2', status: 'dropped' })] }));
  assert.deepEqual(ts.renderTeam(team), []);
  assert.ok(there('work/CART.md') && there('archive/LOGIN.md'));
  assert.deepEqual(ts.docsDrift(team).map((x) => x.kind), ['partly-dropped']);
  assert.throws(() => ts.settleSpec(team, 'NOPE'), /no \.team\/work\/NOPE/);
  assert.deepEqual(ts.settleSpec(team, 'CART'), ['archive/LOGIN.md deleted (replaced)', 'work/CART.md → archive/CART.md']);
  ts.writeStory(team, story()); fs.writeFileSync(at('work/CART.md'), spec('- AC1: x → y'));
  assert.throws(() => ts.settleSpec(team, 'CART'), /not a done story/);
});

test('documents: a Replaces line that is not exact is told and deletes nothing', () => {
  const team = tmpTeam(), root = path.dirname(team);
  fs.mkdirSync(path.join(team, 'archive'), { recursive: true });
  fs.writeFileSync(path.join(team, 'archive', 'LOGIN.md'), spec('- AC1: a → b'));
  const doc = spec('- AC1: x → y', '- LOGIN\n- LOGIN (AC1)\n- LOGIN AC4: x\n- NOPE all: x');
  assert.deepEqual(ts.replacesOf(doc).bad, ['LOGIN', 'LOGIN (AC1)']);
  assert.deepEqual(ts.docProblems('story', doc, root).map((x) => x.replace(/ is not .*/, '')), ['Replaces: "LOGIN"', 'Replaces: "LOGIN (AC1)"', 'Replaces: LOGIN has no AC4', 'Replaces: no .team/archive/NOPE.md']);
});

test('spawnBlock: a part marked recheck stops the build until its date is back', () => {
  const team = tmpTeam();
  ts.writeStory(team, story({ contract: { scope: 'x', accept: ['t::a'], out: ['y'] } }));
  const put = (design) => { fs.mkdirSync(path.join(team, 'work'), { recursive: true }); fs.writeFileSync(path.join(team, 'work', 'CART.md'), template('STORY').replace(/^Approved:.*$/m, `Approved: spec 2026-12-25 · design ${design} · screens none`)); };
  put('recheck'); assert.match(ts.spawnBlock(team, 'CART-T1'), /design recheck/);
  put('2026-12-25'); assert.equal(ts.spawnBlock(team, 'CART-T1'), null);
});

test('noteFolders: a new folder beside the ones the tree shows is noted; a deeper, a known, a drawn or a hidden one is not', () => {
  const team = tmpTeam(), root = path.dirname(team);
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: root, stdio: 'ignore' });
  const put = (f) => { fs.mkdirSync(path.join(root, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(root, f), 'x'); };
  const tree = ['shop/', '├── src/            code', '│   ├── cart/       the cart', '│   └── tax/', '├── packages/', '│   └── <name>/', '└── infra/'].join('\n');
  fs.writeFileSync(path.join(team, 'ARCHITECTURE.md'), template('ARCHITECTURE').replace(/(## Structure\n```\n)[\s\S]*?(\n```)/, `$1${tree}$2`));
  assert.deepEqual(ts.treeFolders(fs.readFileSync(path.join(team, 'ARCHITECTURE.md'), 'utf8'), root), ['src', 'src/cart', 'src/tax', 'packages', 'packages/<name>', 'infra']);
  ts.writeStory(team, story());
  put('src/old/a.js'); git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x');
  const added = ['src/pay/a.js', 'src/pay/ui/b.js', 'src/cart/ui/c.js', 'src/old/b.js', 'packages/x/a.js', 'infra/aws/a.tf', 'web/a.js', '.github/a.yml', 'src/other/a.js'];
  ts.noteFolders(team, 'CART', new Set(added), (f) => !f.includes('other'));
  assert.deepEqual(load(team, 'CART').folders, ['src/pay/', 'web/']);
  put('src/pay/a.js');
  ts.noteFolders(team, 'CART', new Set(['src/cart/b.js']));
  assert.deepEqual(load(team, 'CART').folders, ['src/pay/'], 'another builder keeps what is still there');
  const doc = path.join(team, 'ARCHITECTURE.md');
  fs.writeFileSync(doc, fs.readFileSync(doc, 'utf8').replace('└── tax/', '└── pay/'));
  ts.noteFolders(team, 'CART', new Set());
  assert.equal(load(team, 'CART').folders, undefined, 'drawn: gone');
});

test('migrate: a ≤0.43 workspace (items/, TASKS.md, ISSUES.md) becomes stories + backlog; dry run first; old files to archive/v1', () => {
  const team = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tt-mig-')), '.team');
  made.push(path.dirname(team));
  fs.mkdirSync(path.join(team, 'items'), { recursive: true });
  fs.writeFileSync(path.join(team, 'items', 'cart-discount.json'), JSON.stringify({ v: 1, slug: 'cart-discount', key: 'CART', title: 'Fix full discount total', pipeline: 'fix', tier: 'T1', step: 'review', status: 'running', next: 'Fix F1', round: 1,
    verdicts: { 'code-reviewer': 'FAIL r1' }, findings: [{ id: 'F1', title: 'Off by one', by: 'code-reviewer', severity: 'major', blocking: true, status: 'verified', test: 'test/cart.test.js::full' }],
    tickets: [{ id: 'CART-T1', status: 'doing' }] }));
  fs.writeFileSync(path.join(team, 'TASKS.md'), [
    '# Task board', '', '## Sprints', '', 'Current: **S1** · 2026-12-01 → 2026-12-14 · goal: Checkout · capacity 5d', '',
    '## [CART] cart-discount · CART — Fix full discount total', '',
    '| Ticket | Summary | Owner | Files | Depends on | Est (d) | Agent time | Sprint | ACs |', '|---|---|---|---|---|---|---|---|---|',
    '| CART-T1 | Round the discount to whole cents | developer | src/cart.js | – | 1 | – | S1 | CART-AC1 |',
    '| CART-T2 | Add the full discount test | developer | test/cart.test.js | CART-T1 | 0.5 | – | S1 | – |', '',
    '## Risks', '', '| Risk | Summary | Likelihood | Impact | Owner | Mitigation | Source | Status |', '|---|---|---|---|---|---|---|---|',
    '| R1 | Provider API may change | low | high | pm | pin version | – | open |', ''].join('\n'));
  fs.writeFileSync(path.join(team, 'ISSUES.md'), ['# Issues', '', 'Next ID: I8', '', '| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |', '|---|---|---|---|---|---|---|---|---|',
    '| I5 | Full discount adds a cent | bug | major | P1 | CART | in-progress | user | cart-discount |',
    '| I6 | VAT off | feature/gap | minor | P2 | cart/vat | open | escaped cart-discount | – |',
    '| I7 | Old crash | bug | major | P2 | – | fixed abc1234 | qa | – |', ''].join('\n'));
  fs.writeFileSync(path.join(team, 'STATE.md'), 'x\n');
  fs.mkdirSync(path.join(team, 'reports', 'cart-discount'), { recursive: true });
  const dry = ts.migrateTeam(team);
  assert.ok(fs.existsSync(path.join(team, 'items')) && !fs.existsSync(path.join(team, 'stories')), 'dry run writes nothing');
  assert.deepEqual(dry.stories, [{ key: 'CART', status: 'doing', tickets: 2, issues: 1 }]);
  assert.deepEqual(dry.backlog, { issues: 2, nextIssue: 9, sprint: 'S1' }, 'I6 and risk R1 as I8');
  assert.deepEqual(dry.notes, []);
  ts.migrateTeam(team, { write: true });
  const s = load(team);
  assert.deepEqual(ts.validateStory(s, ts.storyPath(team, 'CART')), []);
  assert.deepEqual(s.tickets.map((t) => [t.id, t.status, t.sprint]), [['CART-T1', 'doing', 'S1'], ['CART-T2', 'todo', 'S1']]);
  assert.deepEqual(s.tickets[1].depends, ['CART-T1']);
  assert.deepEqual([s.issues[0].id, s.issues[0].status, s.issues[0].ticket], ['I5', 'in-progress', 'CART-T1'], 'in progress stays tied to the running ticket, so its close fixes it');
  assert.ok(!('est' in s.tickets[0]), 'no estimates');
  assert.equal(s.findings[0].status, 'fixed', 'verified (≤0.42.1) becomes fixed');
  assert.deepEqual(s.verdicts['code-reviewer'], { v: 'FAIL', round: 1 });
  const b = JSON.parse(fs.readFileSync(ts.backlogPath(team), 'utf8'));
  assert.deepEqual(b.issues.map((i) => [i.id, i.type, i.area ?? null, i.escaped ?? null]), [['I6', 'enhancement', 'CART-VAT', 'CART'], ['I8', 'risk', null, null]], 'old free-word type and lowercase area are mapped');
  assert.deepEqual(['items', 'reports', 'STATE.md', 'TASKS.md', 'ISSUES.md'].map((f) => fs.existsSync(path.join(team, 'archive', 'v1', f))), [true, true, true, true, true]);
  assert.match(fs.readFileSync(path.join(team, 'archive', 'migrated.jsonl'), 'utf8'), /"id":"I7"/);
  assert.match(fs.readFileSync(path.join(team, 'TASKS.md'), 'utf8'), /^# Task board\n\n> Generated/, 'views rendered');
});

test('mergeBacklog: per field by ID, taken off stays off, two different values or one new ID twice stop', () => {
  const i = (id, x = {}) => ({ id, title: id, ...x }), b = (issues, nextIssue = 5) => ({ v: 2, nextIssue, sprint: { current: null, next: null }, issues });
  const base = b([i('I1'), i('I2'), i('I3', { priority: 'P3', area: 'A' })]);
  const m = ts.mergeBacklog(base, b([i('I2'), i('I3', { priority: 'P1', area: 'A' })], 6), b([i('I1'), i('I3', { priority: 'P3', area: 'B' }), i('I6')], 7));
  assert.deepEqual(m.issues, [i('I3', { priority: 'P1', area: 'B' }), i('I6')]); assert.equal(m.nextIssue, 7);
  assert.throws(() => ts.mergeBacklog(base, b([i('I3', { priority: 'P1' })]), b([i('I3', { priority: 'P2' })])), /I3\.priority/);
  assert.throws(() => ts.mergeBacklog(base, b([i('I5')]), b([i('I5', { title: 'other' })])), /I5/);
});
