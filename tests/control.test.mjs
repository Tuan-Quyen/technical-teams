// Tests for skills/control-center/scripts/control.mjs: commands with real effects on a real board and real git.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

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
  await ct.render(team);
  const args = { batch: 'B1' }, confirm = BAKED(team).risks[`merge${JSON.stringify(args)}`].token;
  const out = await ct.apply(team, JSON.stringify({ id: 'merge-01', action: 'merge', args, confirm }));
  assert.match(out[0], /merge B1: done/);
  assert.equal(fs.readFileSync(path.join(dir, 'src/1.js'), 'utf8'), 'fixed\n');
  assert.match(out.join('\n'), /start B2: handed[^]*run batch B2/);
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

test('the first page and config of a project with a tracked .team/ are ignored by git', async () => {
  for (const first of [(t) => ct.render(t), (t) => execFileSync('node', ['plugins/team/skills/control-center/scripts/control.mjs', 'checks', 'true', '--team', t])]) {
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
  assert.equal(r.state, 'handed'); assert.equal(r.brief.triage, '/technical-team:triage');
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

const BAKED = (team) => JSON.parse(fs.readFileSync(path.join(team, 'control/index.html'), 'utf8').match(/const BAKED=(\{.*\}),art=/)[1]);
test('the artifact page holds its project; a comment\'s commands run once, and a risk not confirmed waits', async () => {
  const { team } = project([issue(1, { needs: 'App on :3000', desc: '</script><b>x' }), issue(2)]);
  const file = path.join(TMP, 'c.txt'), send = (...c) => { fs.writeFileSync(file, `Đóng I2\n/technical-team:control apply\n${c.map((x) => JSON.stringify(x)).join('\n')}`); return ct.apply(team, fs.readFileSync(file, 'utf8')); };
  assert.match(await ct.render(team), /artifact: none yet/);
  const html = fs.readFileSync(path.join(team, 'control/index.html'), 'utf8');
  assert.equal(html.split('</script>').length, 2, 'data cannot end the script');
  const risk = BAKED(team).risks['start{"batch":"B1"}'];
  assert.match(risk.risk, /App on :3000/);
  const p = { id: 'page-0001', action: 'status', args: { issue: 'I2', to: 'wontfix' } };
  assert.match((await send(p))[0], /status I2: done/); await send(p);
  assert.equal(ct.events(team).filter((e) => e.id === p.id && e.state === 'done').length, 1);
  assert.match((await send({ id: 'page-0002', action: 'start', args: { batch: 'B1' } }))[0], /start B1: awaiting/);
  await ct.render(team);
  const wait = BAKED(team).commands.find((c) => c.id === 'page-0002');
  assert.match((await send({ id: 'page-0003', action: 'approve', args: { cmd: wait.id }, confirm: 'old' }))[0], /awaiting/);
  assert.match((await send({ id: 'page-0004', action: 'approve', args: { cmd: wait.id }, confirm: wait.token }))[0], /start B1: handed/);
  await assert.rejects(ct.apply(team, 'just words'), /no command/);
});

test('a click is sent from an element still on the page, although the page redraws first', async () => {
  const html = fs.readFileSync(new URL('../plugins/team/skills/control-center/assets/control.html', import.meta.url), 'utf8');
  const code = html.match(/async function post\([^]*?(?=\n\/\/ ---- commands:)/)[0];
  const button = { isConnected: true, closest: () => true }, view = { isConnected: true }, sent = [];
  const link = { canSendToClaude: async () => 'available', anchorFor: async (el) => { if (!el.isConnected) throw { code: 'invalid' }; return el; }, sendToClaude: async (m) => { sent.push(m); return { threadId: 'x' }; } };
  const env = {
    $: () => view, D: { risks: {} }, busy: new Map(), draw: () => { button.isConnected = false; }, what: (c) => c.action, kb: (a, x) => a + JSON.stringify(x),
    t: (v) => v, toast: () => {}, cm: null, thread: null, sent: [], claude: { use: async () => link }, document: { activeElement: button },
    crypto: { getRandomValues: (a) => crypto.getRandomValues(a) }, // as on plain http: no randomUUID
  };
  const order = new Function(...Object.keys(env), `${code}\nreturn order`)(...Object.values(env));
  assert.deepEqual(await order([['fix', { issue: 'I2' }]]), { state: 'sent' });
  assert.equal(sent[0].anchor, view);
  assert.match(JSON.parse(sent[0].text.split('\n').at(-1)).id, /^[\w-]{6,64}$/, 'an ID the script takes');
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

test('the page is owed by the session that changed the board, until it is made; never by a batch session or with the hub off', async () => {
  const { dir, team } = project([issue(1)]);
  ct.mark(dir, 's1');
  assert.deepEqual(ct.owed(dir, 's1'), { team, page: null }); assert.equal(ct.owed(dir, 's2'), null); assert.equal(ct.owed(dir, ''), null);
  await ct.render(team); assert.equal(ct.owed(dir, 's1'), null);
  await begin(team, 'B1');
  const w = path.dirname(tb.worktreeTeam(team, batch(team, 'B1').run.branch));
  ct.mark(w, 's3'); assert.equal(ct.owed(w, 's3'), null);
  ct.mark(dir, 's1');
  const cli = (...a) => execFileSync('node', [path.resolve('plugins/team/skills/control-center/scripts/control.mjs'), ...a], { cwd: dir, encoding: 'utf8' });
  cli('hub', 'off'); assert.equal(ct.owed(dir, 's1'), null); assert.match(cli('page'), /hub: off/);
  ct.mark(dir, 's1'); cli('hub', 'on'); assert.equal(ct.owed(dir, 's1'), null, 'nothing was marked while off');
});
