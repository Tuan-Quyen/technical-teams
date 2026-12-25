// Tests for skills/control-center/scripts/control.mjs: commands with real effects on a real board and real git.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'control-')));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const ct = await import('../plugins/team/skills/control-center/scripts/control.mjs');
const tb = await import('../plugins/team/skills/triage-board/scripts/triage-board.mjs');
const { readBoard } = await import('../plugins/team/tools/team-state.mjs');

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
const issue = (n, x = {}) => ({ id: `I${n}`, title: `Issue ${n}`, type: 'bug', status: 'open', priority: 'P2', severity: 'major', area: `A${n}`, files: [`src/${n}.js`], ...x });
let count = 0;
// A project with one batch per issue, unless they share a file.
function project(issues, { ignored = false } = {}) {
  const dir = path.join(TMP, `p${++count}`), team = path.join(dir, '.team');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true }); fs.mkdirSync(team);
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'src/1.js'), 'one\n');
  if (ignored) fs.writeFileSync(path.join(dir, '.gitignore'), '.team/\n');
  fs.writeFileSync(path.join(team, 'backlog.json'), JSON.stringify({ v: 2, nextIssue: issues.length + 1, sprint: { current: null, next: null }, issues }));
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'init');
  if (issues.length) tb.exec(team, ['plan', '--max', '1']);
  return { dir, team };
}
const page = (team, action, args, more) => ct.dispatch(team, { action, args, ...more }, 'page');
const sure = async (team, action, args) => { const r = await page(team, action, args); assert.equal(r.state, 'confirm'); return page(team, action, args, { confirm: r.token }); };
const checks = (team, c) => { fs.mkdirSync(path.join(team, 'control'), { recursive: true }); fs.writeFileSync(path.join(team, 'control', 'config.json'), JSON.stringify({ checks: c })); };
const batch = (team, id) => tb.loadTriage(team).batches.find((b) => b.id === id);
// What the Main Session does with a handed batch: a worktree and a session, then the board.
function open(team, id) {
  const dir = path.dirname(team), br = `batch-${id.toLowerCase()}`;
  git(dir, 'worktree', 'add', '-q', '-b', br, path.join(TMP, `w${++count}`));
  tb.exec(team, ['running', id, '--session', 'local_x', '--branch', br]);
}
const begin = async (team, id) => { const r = await page(team, 'start', { batch: id }); assert.equal(r.state, 'handed', r.note); open(team, id); return r; };
const state = (team, id) => ct.commands(ct.events(team)).get(id).state;
// What the batch's session does: fix, close the issue in its story, commit.
function work(team, id, n, content = 'fixed\n') {
  const own = tb.worktreeTeam(team, batch(team, id).run.branch), cwd = path.dirname(own);
  fs.writeFileSync(path.join(cwd, `src/${n}.js`), content);
  fs.mkdirSync(path.join(own, 'stories'), { recursive: true });
  const i = { ...issue(n), status: 'fixed', ticket: `I${n}-T1`, closed: '2026-12-24' };
  fs.writeFileSync(path.join(own, 'stories', `I${n}.json`), JSON.stringify({ v: 2, key: `I${n}`, title: `Issue ${n}`, status: 'done', round: 0, gates: ['code-reviewer'], tickets: [{ id: `I${n}-T1`, title: `Issue ${n}`, owner: 'developer', status: 'done' }], issues: [i] }));
  git(cwd, 'add', 'src', `.team/stories/I${n}.json`); git(cwd, 'commit', '-qm', `fix I${n}`);
}

test('start hands over one written brief; it is done only when the board shows the session', async () => {
  const { team } = project([issue(1)]);
  const r = await page(team, 'start', { batch: 'B1' }, { id: 'same-id-1' });
  assert.equal(r.state, 'handed'); assert.match(r.brief.prompt, /^\/technical-team:run batch B1/);
  ct.snapshot(team);
  assert.equal(state(team, 'same-id-1'), 'handed'); assert.equal(batch(team, 'B1').run, undefined, 'not shown as running');
  assert.equal(ct.events(team).some((e) => e.brief), false, 'the brief stays out of the log');
  assert.equal((await page(team, 'start', { batch: 'B1' }, { id: 'same-id-1' })).state, 'handed', 'sent twice');
  assert.equal((await page(team, 'start', { batch: 'B1' })).state, 'failed', 'handed over once');
  open(team, 'B1'); ct.snapshot(team);
  assert.equal(state(team, 'same-id-1'), 'done');
});

test('a handed batch can be dropped and started again', async () => {
  const { team } = project([issue(1)]);
  const r = await page(team, 'start', { batch: 'B1' });
  assert.equal((await page(team, 'reject', { cmd: r.id })).state, 'cancelled');
  assert.equal((await page(team, 'start', { batch: 'B1' })).state, 'handed');
});

test('work hands over an open story of this checkout, once, and is done when the story moves', async () => {
  const { team } = project([issue(1)]);
  fs.mkdirSync(path.join(team, 'stories'));
  const f = path.join(team, 'stories', 'CART.json');
  fs.writeFileSync(f, JSON.stringify({ v: 2, key: 'CART', title: 'Cart', status: 'todo', next: 'build', tickets: [{ id: 'CART-T1', title: 'Add', owner: 'developer', status: 'todo' }] }));
  const r = await page(team, 'work', { story: 'CART' });
  assert.equal(r.state, 'handed'); assert.match(r.brief.resume, /^\/technical-team:run CART.*build/);
  assert.equal((await page(team, 'work', { story: 'CART' })).state, 'failed');
  ct.snapshot(team); assert.equal(state(team, r.id), 'handed');
  const later = new Date(Date.now() + 5000); fs.utimesSync(f, later, later);
  ct.snapshot(team); assert.equal(state(team, r.id), 'done');
  assert.equal((await page(team, 'work', { story: 'NOPE' })).state, 'failed');
});

test('a report puts results and findings on the board; a merge hands over the batch that waited for it', async () => {
  const { dir, team } = project([issue(1), issue(2, { depends: ['I1'] })]);
  await begin(team, 'B1');
  assert.equal((await page(team, 'start', { batch: 'B2' })).state, 'done', 'queued on the board');
  assert.equal(ct.snapshot(team).batches.find((b) => b.id === 'B2').queued, true);
  assert.throws(() => ct.report(team, 'B1', 'still working on B1'), /not over/);
  work(team, 'B1', 1);
  const last = 'Done.\nBATCH B1 DONE batch-b1 abc\nI1 fixed — npm test passes\nNEW bug src/x.js:3 — empty list crashes';
  ct.report(team, 'B1', last); ct.report(team, 'B1', last);
  const s = ct.snapshot(team);
  assert.equal(s.issues.find((i) => i.id === 'I1').note, 'npm test passes');
  assert.equal(s.found.length, 1); assert.equal(s.found[0].text, 'empty list crashes');
  await page(team, 'seen', { key: s.found[0].key });
  assert.equal(ct.snapshot(team).found.length, 0);
  checks(team, 'grep -q fixed src/1.js');
  assert.deepEqual(await ct.freed(team), [], 'still blocked');
  assert.equal((await sure(team, 'merge', { batch: 'B1' })).state, 'done');
  assert.equal(fs.readFileSync(path.join(dir, 'src/1.js'), 'utf8'), 'fixed\n');
  const [next] = await ct.freed(team); assert.equal(next.state, 'handed'); assert.match(next.brief.prompt, /run batch B2/);
  assert.deepEqual(await ct.freed(team), [], 'handed over once');
});

test('red checks and conflicts leave the base branch as it was', async () => {
  const { dir, team } = project([issue(1)]);
  await begin(team, 'B1');
  work(team, 'B1', 1);
  ct.report(team, 'B1', 'BATCH B1 DONE b c\nI1 fixed — ok');
  const head = git(dir, 'rev-parse', 'HEAD');
  checks(team, 'echo broken; exit 1');
  let m = await sure(team, 'merge', { batch: 'B1' });
  assert.equal(m.state, 'failed'); assert.match(m.note, /broken/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head); assert.equal(git(dir, 'status', '--porcelain', '--untracked-files=no'), '');
  fs.writeFileSync(path.join(dir, 'src/1.js'), 'other\n'); git(dir, 'commit', '-qam', 'other');
  m = await sure(team, 'merge', { batch: 'B1' });
  assert.equal(m.state, 'failed'); assert.match(m.note, /src\/1\.js/);
  assert.equal(fs.readFileSync(path.join(dir, 'src/1.js'), 'utf8'), 'other\n');
  assert.equal(batch(team, 'B1').run.state, 'review');
});

test('branches that take neighbouring issues off a tracked backlog merge by ID; changes not committed here survive', async () => {
  const { dir, team } = project([issue(1), issue(2), issue(3)]);
  const file = path.join(team, 'backlog.json'), save = (f, b) => fs.writeFileSync(f, `${JSON.stringify(b, null, 2)}\n`);
  save(file, readBoard(team).backlog); git(dir, 'add', '.team/backlog.json'); git(dir, 'commit', '-qm', 'board');
  for (const n of [1, 2]) {
    await begin(team, `B${n}`); work(team, `B${n}`, n);
    const own = tb.worktreeTeam(team, batch(team, `B${n}`).run.branch), b = JSON.parse(fs.readFileSync(path.join(own, 'backlog.json'), 'utf8'));
    b.issues = b.issues.filter((i) => i.id !== `I${n}`); save(path.join(own, 'backlog.json'), b); git(path.dirname(own), 'commit', '-qam', 'backlog');
    ct.report(team, `B${n}`, `BATCH B${n} DONE b c\nI${n} fixed — ok`);
  }
  tb.exec(team, ['priority', 'I3', 'P1']);
  for (const n of [1, 2]) { const m = await sure(team, 'merge', { batch: `B${n}` }); assert.equal(m.state, 'done', m.note); }
  assert.deepEqual(readBoard(team).backlog.issues.map((i) => [i.id, i.priority]), [['I3', 'P1']]);
  assert.deepEqual(JSON.parse(git(dir, 'show', 'HEAD:.team/backlog.json')).issues.map((i) => i.id), ['I3']);
  assert.equal(ct.events(team).some((e) => e.type === 'error'), false);
});

test('an edit here that clashes with the branch stops the merge before the commit and stays', async () => {
  const { dir, team } = project([issue(1), issue(2)]);
  const file = path.join(team, 'backlog.json'), save = (f, b) => fs.writeFileSync(f, `${JSON.stringify(b, null, 2)}\n`);
  save(file, readBoard(team).backlog); git(dir, 'commit', '-qam', 'board');
  await begin(team, 'B1'); work(team, 'B1', 1);
  const own = tb.worktreeTeam(team, batch(team, 'B1').run.branch), b = JSON.parse(fs.readFileSync(path.join(own, 'backlog.json'), 'utf8'));
  b.issues.find((i) => i.id === 'I2').priority = 'P3'; save(path.join(own, 'backlog.json'), b); git(path.dirname(own), 'commit', '-qam', 'backlog');
  ct.report(team, 'B1', 'BATCH B1 DONE b c\nI1 fixed — ok');
  tb.exec(team, ['priority', 'I2', 'P1']);
  const head = git(dir, 'rev-parse', 'HEAD'), before = fs.readFileSync(file, 'utf8');
  const m = await sure(team, 'merge', { batch: 'B1' });
  assert.equal(m.state, 'failed'); assert.match(m.note, /I2\.priority/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head); assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(batch(team, 'B1').run.state, 'review');
});

test('one command ID sent twice at the same time runs once, also when it is approved twice', async () => {
  const { team } = project([issue(1)]);
  const both = (...a) => Promise.all([page(team, ...a), page(team, ...a)]);
  const r = await both('triage', {}, { id: 'same-id-2' });
  assert.equal(r.filter((x) => x.brief).length, 1);
  assert.equal(ct.events(team).filter((e) => e.id === 'same-id-2' && e.state === 'handed').length, 1);
  const w = await ct.dispatch(team, { action: 'start', args: { batch: 'B1' } }, 'main');
  assert.equal((await both('approve', { cmd: w.id })).filter((x) => x.brief).length, 1);
  assert.equal(state(team, w.id), 'handed');
});

test('the first log and config of a project with a tracked .team/ are ignored by git', async () => {
  for (const first of [(t) => ct.log(t, { kind: 'event' }), (t) => execFileSync('node', ['plugins/team/skills/control-center/scripts/control.mjs', 'checks', 'true', '--team', t])]) {
    const { dir, team } = project([]);
    await first(team);
    assert.equal(git(dir, 'status', '--porcelain', '--untracked-files=all', '--', '.team/control'), '');
  }
});

test('an agent cannot start, merge or approve: it waits for the user', async () => {
  const { team } = project([issue(1)]);
  const r = await ct.dispatch(team, { action: 'start', args: { batch: 'B1' } }, 'main');
  assert.equal(r.state, 'awaiting');
  assert.equal((await ct.dispatch(team, { action: 'approve', args: { cmd: r.id } }, 'main')).state, 'rejected');
  assert.equal((await page(team, 'approve', { cmd: r.id })).state, 'handed');
  assert.equal((await page(team, 'approve', { cmd: r.id })).state, 'failed', 'only once');
});

test('a command whose process died is unknown, never done', () => {
  const { team } = project([issue(1)]);
  ct.log(team, { kind: 'cmd', id: 'dead-one', action: 'merge', args: { batch: 'B1' }, state: 'running', pid: 2 ** 22 + 7 });
  ct.snapshot(team);
  assert.equal(state(team, 'dead-one'), 'unknown');
});

test('a denied, unknown or malformed command does nothing and is in the log', async () => {
  const { team } = project([issue(1)]);
  fs.mkdirSync(path.join(team, 'control')); fs.writeFileSync(path.join(team, 'control', 'config.json'), JSON.stringify({ deny: ['start'] }));
  for (const [a, x] of [['start', { batch: 'B1' }], ['constructor', {}], ['fix', {}], ['status', { issue: 'I1' }], ['add', { title: 'x' }], ['doc', { path: 'README.md', text: 'x' }]]) assert.equal((await page(team, a, x)).state, 'rejected', a);
  assert.equal(ct.events(team).filter((e) => e.state === 'rejected').length, 6);
});

test('one issue is fixed on its own: a batch of one, started like any batch', async () => {
  const { team } = project([issue(1, { files: ['src/1.js'] }), issue(2, { files: ['src/1.js'] }), issue(3)]);
  tb.exec(team, ['plan']);
  assert.equal(batch(team, 'B1').issues.length, 3);
  const r = await page(team, 'fix', { issue: 'I3' });
  assert.equal(r.state, 'handed', r.note); assert.deepEqual(batch(team, r.args.batch).issues, ['I3']);
  assert.match(r.brief.prompt, new RegExp(`run batch ${r.args.batch}`));
  assert.equal((await page(team, 'fix', { issue: 'I3' })).state, 'failed', 'handed over once');
  open(team, r.args.batch); ct.snapshot(team);
  assert.equal(state(team, r.id), 'done');
  assert.equal((await page(team, 'fix', { issue: 'I9' })).state, 'failed');
});

test('triage is handed over once and done when the board was planned again', async () => {
  const { team } = project([issue(1)]);
  const r = await page(team, 'triage', {});
  assert.equal(r.state, 'handed'); assert.match(r.brief.triage, /^\/technical-team:triage .*however few/);
  assert.equal((await page(team, 'triage', {})).state, 'failed');
  ct.snapshot(team); assert.equal(state(team, r.id), 'handed');
  await new Promise((ok) => setTimeout(ok, 5)); tb.exec(team, ['plan']);
  ct.snapshot(team); assert.equal(state(team, r.id), 'done');
});

test('finished batches leave the page with their issues; a check is over by its result; IDs are not reused', async () => {
  const { team } = project([issue(1), issue(2), issue(3, { type: 'check' })]);
  assert.equal((await page(team, 'archive', {})).state, 'failed', 'nothing is over');
  await begin(team, 'B1'); work(team, 'B1', 1); ct.report(team, 'B1', 'BATCH B1 DONE b c\nI1 fixed — ok');
  assert.equal((await page(team, 'archive', { batch: 'B1' })).state, 'failed', 'not merged yet');
  assert.equal((await sure(team, 'merge', { batch: 'B1' })).state, 'done');
  const r = await page(team, 'archive', {});
  assert.equal(r.state, 'done', r.note); assert.deepEqual(r.brief.archive, [{ batch: 'B1', session: 'local_x' }]);
  const s = ct.snapshot(team);
  assert.deepEqual(s.batches.map((b) => b.id), ['B2', 'B3']); assert.equal(s.issues.some((i) => i.id === 'I1'), false);
  await begin(team, 'B3'); ct.report(team, 'B3', 'BATCH B3 DONE b c\nI3 checked — fine');
  assert.equal(readBoard(team).backlog.issues.find((i) => i.id === 'I3').status, 'verified');
  assert.equal((await page(team, 'archive', { batch: 'B3' })).state, 'done');
  tb.exec(team, ['plan']);
  assert.deepEqual(ct.snapshot(team).batches.map((b) => [b.id, ...b.issues]), [['B4', 'I2']]);
});

test('the user moves a status: an issue closes and opens, a ticket takes its issues along', async () => {
  const { team } = project([issue(1)]), one = () => readBoard(team).backlog.issues[0], cart = () => readBoard(team).stories[0].data;
  assert.equal((await page(team, 'status', { issue: 'I1', to: 'wontfix' })).state, 'done'); assert.equal(one().status, 'wontfix');
  assert.equal((await page(team, 'status', { issue: 'I1', to: 'open' })).state, 'done'); assert.equal(one().status, 'open'); assert.equal(one().closed, undefined);
  assert.equal((await page(team, 'status', { issue: 'I1', to: 'fixed' })).state, 'failed', 'fixed is earned');
  fs.mkdirSync(path.join(team, 'stories'));
  fs.writeFileSync(path.join(team, 'stories', 'CART.json'), JSON.stringify({ v: 2, key: 'CART', title: 'Cart', status: 'todo', gates: ['code-reviewer'], tickets: [{ id: 'CART-T1', title: 'Add', owner: 'developer', status: 'todo', files: ['src/cart.js'], acs: ['AC1'] }], issues: [issue(7, { ticket: 'CART-T1' })] }));
  const seen = ct.snapshot(team).stories[0].tickets[0];
  assert.deepEqual([seen.files, seen.acs, seen.issues], [['src/cart.js'], ['AC1'], ['I7']], 'the page can show a ticket in detail');
  assert.equal((await page(team, 'status', { ticket: 'CART-T1', to: 'doing' })).state, 'done');
  assert.deepEqual([cart().status, cart().issues[0].status], ['doing', 'in-progress']);
  assert.match((await sure(team, 'status', { ticket: 'CART-T1', to: 'done' })).risk, /code-reviewer/);
  assert.deepEqual([cart().status, cart().issues[0].status], ['done', 'fixed']);
  await page(team, 'status', { ticket: 'CART-T1', to: 'todo' });
  assert.deepEqual([cart().status, cart().issues[0].status, cart().closed, cart().issues[0].closed], ['todo', 'open', undefined, undefined]);
  assert.equal((await page(team, 'status', { ticket: 'CART-T1', to: 'nope' })).state, 'failed');
});

// The hub: its server and a chat's wait, in processes of their own as in use.
const CLI = path.resolve('plugins/team/skills/control-center/scripts/control.mjs');
const env = { ...process.env, CLAUDE_CODE_REMOTE: '', CLAUDE_CODE_SESSION_ID: 's1' };
const cli = (dir, ...a) => new Promise((ok) => { const p = spawn('node', [CLI, ...a], { cwd: dir, env }); let out = ''; p.stdout.on('data', (x) => { out += x; }); p.stderr.on('data', (x) => { out += x; }); p.on('close', () => ok(out)); });
const until = async (f) => { for (let n = 0; n < 100; n++) { const x = await f(); if (x) return x; await new Promise((r) => setTimeout(r, 50)); } assert.fail('timed out'); };
async function hubOf(dir) {
  const url = (await cli(dir, 'open')).match(/^hub: (\S+)/m)[1], origin = new URL(url).origin;
  const send = (what, body, headers = {}) => fetch(url + what, { method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { url, send, get: async () => (await fetch(`${url}data`)).json(), click: async (c) => (await send('do', c)).json() };
}

test('the hub: a click on the board is done at once; one for Claude ends the wait of the chat and is handed over once', async () => {
  const { dir, team } = project([issue(1, { needs: 'App on :3000', desc: '</script><b>x' }), issue(2)]);
  const hub = await hubOf(dir);
  try {
    assert.equal((await cli(dir, 'open')).match(/^hub: (\S+)/m)[1], hub.url, 'one server per project');
    assert.equal((await hub.get()).main, 'none');
    const done = { id: 'page-0001', action: 'status', args: { issue: 'I2', to: 'wontfix' } };
    assert.equal((await hub.click(done)).state, 'done'); await hub.click(done);
    assert.equal(ct.events(team).filter((e) => e.id === done.id && e.state === 'done').length, 1, 'sent twice, run once');
    const waits = cli(dir, 'wait'); await until(async () => (await hub.get()).main === 'waiting');
    const go = { id: 'page-0002', action: 'start', args: { batch: 'B1' } }, asked = await hub.click(go);
    assert.equal(asked.state, 'confirm'); assert.match(asked.risk, /App on :3000/);
    const said = await hub.click({ ...go, confirm: asked.token });
    assert.equal(said.state, 'handed'); assert.equal(said.brief, undefined, 'the brief is for the chat');
    assert.match(await waits, /"batch": "B1"[^]*technical-team:run batch B1/);
    assert.equal((await hub.get()).main, 'busy');
    // Clicks made while the chat works wait for it; a dropped one is gone.
    await hub.click({ id: 'page-0003', action: 'triage' }); await hub.click({ id: 'page-0004', action: 'reject', args: { cmd: 'page-0003' } });
    await hub.click({ id: 'page-0005', action: 'triage' });
    const next = await cli(dir, 'wait'); assert.match(next, /page-0005/); assert.doesNotMatch(next, /page-0003|page-0002/);
    const first = cli(dir, 'wait'); await until(async () => (await hub.get()).main === 'waiting');
    const second = cli(dir, 'wait', '--minutes', '0.02'); assert.match(await first, /took over/); assert.match(await second, /let go/);
    assert.equal((await hub.get()).main, 'none');
  } finally { await hub.send('stop', {}); }
});

test('the hub answers only its own page: key, host, origin and documents are checked', async () => {
  const { dir, team } = project([issue(1)]);
  const hub = await hubOf(dir), { port, origin, pathname } = new URL(hub.url);
  try {
    const drop1 = { action: 'status', args: { issue: 'I1', to: 'wontfix' } };
    for (const h of [{ origin: 'http://evil.test' }, { origin: 'null' }, { 'content-type': 'text/plain' }]) assert.equal((await hub.send('do', drop1, h)).status, 404, JSON.stringify(h));
    assert.equal((await fetch(`${origin}/data`)).status, 404); assert.equal((await fetch(`${origin}/wrong/data`)).status, 404);
    const rebound = await new Promise((ok) => http.get({ host: '127.0.0.1', port, path: `${pathname}data`, headers: { host: `evil.test:${port}` } }, (r) => { r.resume(); ok(r.statusCode); }));
    assert.equal(rebound, 404); assert.equal((await fetch(`${hub.url}doc?path=../../etc/passwd`)).status, 400);
    assert.equal((await hub.get()).issues[0].status, 'open');
    const again = await fetch(`${hub.url}data`, { headers: { 'if-none-match': (await fetch(`${hub.url}data`)).headers.get('etag') } }); assert.equal(again.status, 304);
    assert.equal(fs.statSync(path.join(team, 'control/server.json')).mode & 0o077, 0);
    assert.equal(git(dir, 'status', '--porcelain', '--untracked-files=all', '--', '.team/control'), '');
  } finally { await hub.send('stop', {}); }
});

test('the hub links the designer\'s page of styles while it exists, at an address without the hub\'s key', async () => {
  const { dir, team } = project([]), hub = await hubOf(dir);
  try {
    assert.equal((await hub.get()).design, null);
    fs.mkdirSync(path.join(team, 'work')); fs.writeFileSync(path.join(team, 'work/design-options.html'), '<title>five</title>');
    const at = await until(async () => (await hub.get()).design), url = new URL(at, hub.url), key = new URL(hub.url).pathname;
    assert.notEqual(at, key); assert.ok((await cli(dir, 'open')).includes(`design: ${url}`));
    const r = await fetch(url); assert.match(await r.text(), /five/);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/); assert.doesNotMatch(r.headers.get('content-security-policy'), /connect-src/);
    assert.equal((await fetch(new URL('data', url))).status, 404, 'nothing else is there');
    fs.rmSync(path.join(team, 'work/design-options.html')); assert.equal((await fetch(url)).status, 404);
  } finally { await hub.send('stop', {}); }
});

test('a cloud session has no hub', async () => {
  const { dir } = project([]);
  assert.match(execFileSync('node', [CLI, 'open'], { cwd: dir, env: { ...env, CLAUDE_CODE_REMOTE: 'true' }, encoding: 'utf8' }), /hub: not here/);
});

test('one ticket of a story is handed over on its own', async () => {
  const { team } = project([]);
  storyFile(team, 'CART');
  assert.equal((await page(team, 'work', { story: 'CART', ticket: 'CART-T9' })).state, 'failed');
  assert.match((await page(team, 'work', { story: 'CART', ticket: 'CART-T1' })).brief.resume, /only ticket CART-T1/);
});

const storyFile = (team, key, x = {}) => { fs.mkdirSync(path.join(team, 'stories'), { recursive: true }); fs.writeFileSync(path.join(team, 'stories', `${key}.json`), JSON.stringify({ v: 2, key, title: key, status: 'todo', next: 'build', tickets: [{ id: `${key}-T1`, title: 'Add', owner: 'developer', status: 'todo' }], ...x })); };

test('a story worked on in a worktree is on the page with its branch; copies of the main board are not', async () => {
  const { dir, team } = project([]);
  storyFile(team, 'OLD'); storyFile(team, 'BOTH'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'stories');
  const w = path.join(TMP, `w${++count}`); git(dir, 'worktree', 'add', '-q', '-b', 'feat', w);
  const own = path.join(w, '.team');
  storyFile(own, 'NEW'); storyFile(own, 'BOTH', { next: 'gates' }); storyFile(team, 'OLD', { next: 'moved here' });
  const see = () => Object.fromEntries(ct.snapshot(team).stories.map((s) => [s.key, [s.next, s.branch]]));
  assert.deepEqual(see(), { OLD: ['moved here', null], BOTH: ['gates', 'feat'], NEW: ['build', 'feat'] });
  assert.match((await page(team, 'work', { story: 'NEW' })).note, /feat/);
  assert.match((await page(team, 'status', { ticket: 'NEW-T1', to: 'doing' })).note, /feat/);
  git(w, 'add', '-A'); git(w, 'commit', '-qm', 'feat'); assert.deepEqual(see().NEW, ['build', 'feat'], 'committed on its branch');
  git(dir, 'checkout', '-q', '--', '.team'); git(dir, 'merge', '-q', '--no-edit', 'feat');
  assert.deepEqual(see(), { OLD: ['build', null], BOTH: ['gates', null], NEW: ['build', null] }, 'merged: the main checkout holds it');
});

test('a worktree whose .team/ is a link or git-ignored', () => {
  const { dir, team } = project([], { ignored: true });
  storyFile(team, 'MAIN');
  const [a, b] = ['link', 'copy'].map((n) => { const w = path.join(TMP, `w${++count}`); git(dir, 'worktree', 'add', '-q', '-b', n, w); return w; });
  fs.rmSync(path.join(a, '.team'), { recursive: true, force: true }); fs.symlinkSync(team, path.join(a, '.team'), 'dir'); storyFile(path.join(b, '.team'), 'OWN');
  assert.deepEqual(ct.snapshot(team).stories.map((s) => [s.key, s.branch]), [['MAIN', null], ['OWN', 'copy']]);
});

test('the page: valid script, nothing loaded from elsewhere, only commands and icons that exist', async () => {
  const html = fs.readFileSync(new URL('../plugins/team/skills/control-center/assets/control.html', import.meta.url), 'utf8');
  const js = html.match(/<script>([^]*)<\/script>/)[1], css = html.match(/<style>([^]*?)<\/style>/)[1];
  assert.doesNotThrow(() => new Function(js));
  assert.doesNotMatch(html, /<(?:script|img|iframe|link)\b[^>]*(?:src|href)=/i); assert.doesNotMatch(css, /@import|url\(/);
  assert.doesNotMatch(html, /\son(?:click|load|error|input|change)=/i, 'handlers are added in the script');
  const uses = (re) => new Set([...js.matchAll(re)].map((m) => m[1]));
  for (const a of uses(/\bcb\([^\n]*?,'[a-z]+','([a-z]+)',\{/g)) assert.ok(a === 'reject' || Object.hasOwn(ct.ACTIONS, a), `command ${a}`);
  const icons = new Set([...js.match(/const IC=\{([^]*?)\};/)[1].matchAll(/^([a-z]+):'/gm)].map((m) => m[1]));
  for (const i of uses(/\bic\('([a-z]+)'\)/g)) assert.ok(icons.has(i), `icon ${i}`);
  assert.match(js, /if\(D\.design\)L\.push/, 'the designer\'s options wait for a pick');
});

test('trim: a long log keeps its last lines and all that is still open; a short one is left alone', () => {
  const { team } = project([issue(1)]);
  const cmd = (id, state) => ct.log(team, { kind: 'cmd', id, action: 'triage', args: {}, state });
  cmd('open-1', 'running'); cmd('open-1', 'handed'); cmd('late-1', 'running'); cmd('over-1', 'running'); cmd('over-1', 'done');
  for (const key of ['new', 'old']) ct.log(team, { kind: 'event', type: 'found', key });
  ct.log(team, { kind: 'event', type: 'seen', key: 'old' });
  for (let n = 0; n < 11; n++) ct.log(team, { kind: 'event', type: 'result', n });
  ct.log(team, { kind: 'cmd', id: 'late-1', state: 'cancelled' });
  assert.equal(ct.trim(team, 10), 0, 'exactly twice: left alone');
  ct.log(team, { kind: 'event', type: 'result', n: 11 });
  assert.equal(ct.trim(team, 10), 7);
  const evs = ct.events(team), cmds = ct.commands(evs);
  assert.deepEqual([...cmds.keys()], ['open-1', 'late-1']);
  assert.equal(cmds.get('late-1').action, 'triage', 'a command is kept whole');
  assert.deepEqual(evs.filter((e) => e.type === 'found' || e.type === 'seen').map((e) => e.key), ['new']);
  assert.equal(evs.at(-1).n, 11);
});

test('while a merge runs its checks the board stays as it is, so a red check is still undone', async () => {
  const { dir, team } = project([issue(1), issue(2)]);
  await begin(team, 'B1'); work(team, 'B1', 1);
  ct.report(team, 'B1', 'BATCH B1 DONE b c\nI1 fixed — ok');
  checks(team, 'touch .git/checking; n=0; while [ ! -e .git/go ] && [ $n -lt 500 ]; do sleep 0.02; n=$((n+1)); done; exit 1');
  const merge = sure(team, 'merge', { batch: 'B1' });
  while (!fs.existsSync(path.join(dir, '.git/checking'))) await new Promise((r) => setTimeout(r, 10));
  const other = await page(team, 'status', { issue: 'I2', to: 'wontfix' });
  assert.equal(other.state, 'failed'); assert.equal(ct.commands(ct.events(team)).has(other.id), false, 'nothing ran, nothing is logged');
  fs.writeFileSync(path.join(dir, '.git/go'), '');
  const m = await merge;
  assert.equal(m.state, 'failed'); assert.match(m.note, /Undone/);
  assert.equal(fs.existsSync(path.join(dir, '.git/MERGE_HEAD')), false); assert.equal(git(dir, 'status', '--porcelain', '--untracked-files=no'), '');
  assert.equal((await page(team, 'status', { issue: 'I2', to: 'wontfix' })).state, 'done', 'free again');
});

test('a queued batch whose needs were confirmed starts when it is unblocked; a need nobody confirmed waits for a click', async () => {
  for (const known of [true, false]) {
    const { team } = project([issue(1), issue(2, { depends: ['I1'], needs: 'staging' })]);
    assert.equal((await sure(team, 'start', { batch: 'B2' })).state, 'done', 'queued');
    if (!known) tb.editIssue(team, 'I2', (i) => { i.needs = 'a phone'; });
    assert.equal((await page(team, 'status', { issue: 'I1', to: 'wontfix' })).state, 'done');
    const out = await ct.freed(team);
    assert.deepEqual(out.map((r) => r.state), known ? ['handed'] : []);
  }
});

test('lines logged by another process while the log is trimmed are kept', async () => {
  const { team } = project([issue(1)]);
  for (let n = 0; n < 300; n++) ct.log(team, { kind: 'event', type: 'result', n });
  const mod = new URL('../plugins/team/skills/control-center/scripts/control.mjs', import.meta.url).href;
  const p = spawn(process.execPath, ['--input-type=module', '-e', `const ct = await import(${JSON.stringify(mod)}); for (let n = 0; n < 200; n++) ct.log(${JSON.stringify(team)}, { kind: 'event', type: 'found', key: 'k' + n });`], { stdio: 'inherit' });
  let over = false; const end = new Promise((r) => p.on('exit', () => { over = true; r(); }));
  while (!over) { ct.trim(team, 5); await new Promise((r) => setTimeout(r, 1)); }
  await end;
  assert.equal(ct.events(team).filter((e) => e.type === 'found').length, 200);
});
