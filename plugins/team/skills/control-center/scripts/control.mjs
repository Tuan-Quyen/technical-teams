#!/usr/bin/env node
// The control center's runtime: runs what the user clicks on the project's page on the board and git, checks that it
// took effect, and keeps the log. The page and the link to the chat are hub.mjs. Work for agents is not started here:
// `start`, `fix`, `work` and `triage` hand the Main Session (the chat the user is in) a ready brief. No model runs here.
//   .team/control/events.jsonl  append-only (`trim` drops the oldest): every command with its states, every batch result and finding. A command's
//                               state is folded from it; nothing else stores it. Local, git-ignored.
//   .team/control/config.json   checks (command run before a merge is committed), deny, lang
// The board stays in .team/stories, backlog.json and triage/board.json: written only through team-state.mjs and triage-board.mjs.
// Usage: node control.mjs <cmd> [--team <.team>]
//   open [--lang vi|en]              the project's page: starts its server when none runs, prints the address
//   wait                             ends when the user clicked something for the chat, and prints it (run in the background)
//   report <B> <file> [--branch <b>] a batch session's last message: its results and findings go on the board
//   do '{"action":…,"args":{…}}'     one command; --asked = the user asked for it in the chat, else it waits for their word
//   checks <command>                 what runs before a merge is committed ('' = nothing), as the user said
//   status | log [<n>]               what runs, what waits for the user | the last events
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, rmdirSync, statSync, readdirSync, realpathSync, renameSync } from 'node:fs';
import { join, dirname, basename, resolve, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as ts from '../../../tools/team-state.mjs';
import * as tb from '../../triage-board/scripts/triage-board.mjs';

const SELF = fileURLToPath(import.meta.url);
const arr = (v) => (Array.isArray(v) ? v : []);
const fail = (m) => { throw new Error(m); };
const hash = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
const clip = (s, n = 400) => { const x = String(s ?? '').trim(); return x.length > n ? `${x.slice(0, n)}…` : x; };

// ---- places ----
const git = (cwd, args) => { try { return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
const root = (team) => dirname(resolve(team));
const dir = (team) => join(team, 'control');
const repo = (team) => git(root(team), ['rev-parse', '--show-toplevel']) || root(team);
// The project's own .team/, also when asked from a batch's worktree.
export function mainTeam(cwd) {
  const first = (git(cwd, ['worktree', 'list', '--porcelain']) || '').split('\n')[0].slice(9);
  const sub = git(cwd, ['rev-parse', '--show-prefix']) || '';
  const own = join(cwd, '.team'), main = first && join(first, sub, '.team');
  return main && existsSync(main) ? main : existsSync(own) ? own : null;
}
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
function writeFile(f, text) { mkdirSync(dirname(f), { recursive: true }); const tmp = `${f}.${process.pid}.tmp`; writeFileSync(tmp, text); renameSync(tmp, f); }
// Made with its ignore file before anything is written there: the config, the log and the page's key stay on this machine.
export function own(team) {
  mkdirSync(dir(team), { recursive: true });
  if (!existsSync(join(dir(team), '.gitignore'))) writeFileSync(join(dir(team), '.gitignore'), '*\n');
  return dir(team);
}
const DEFAULTS = { checks: '', deny: [] };
export const config = (team) => ({ ...DEFAULTS, ...readJson(join(dir(team), 'config.json'), {}) });
const setConfig = (team, patch) => writeFile(join(own(team), 'config.json'), `${JSON.stringify({ ...readJson(join(dir(team), 'config.json'), {}), ...patch }, null, 2)}\n`);
const langOf = (team) => config(team).lang || tb.loadTriage(team)?.lang || 'en';
const say = (team) => (vi, en) => (langOf(team) === 'vi' ? vi : en);

// ---- the log ----
const logFile = (team) => join(dir(team), 'events.jsonl');
export function log(team, e) {
  own(team);
  ts.withLock(team, () => appendFileSync(logFile(team), `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`)); // never while `trim` rewrites the file
}
export function events(team) {
  if (!existsSync(logFile(team))) return [];
  return readFileSync(logFile(team), 'utf8').split('\n').flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } }); // a half-written last line
}
// handed: the Main Session has the brief; it is done when the board shows the work began.
export const OPEN_CMD = ['running', 'awaiting', 'handed'];
export function commands(evs) {
  const m = new Map();
  for (const e of evs) if (e.kind === 'cmd') { const was = m.get(e.id); m.set(e.id, { ...was, ...e, first: was?.first || e.at }); }
  return m;
}
// Run when the hub starts: a log grown past twice `keep` keeps its last `keep` lines, plus every line of a command or of
// a finding that is still open or that those last lines name.
export const trim = (team, keep = 2000) => ts.withLock(team, () => {
  const f = logFile(team), evs = events(team);
  if (evs.length <= 2 * keep) return 0;
  const last = evs.slice(-keep), idOf = (e) => (e.kind === 'cmd' ? e.id : e.type === 'found' || e.type === 'seen' ? e.key : null);
  const seen = new Set(evs.filter((e) => e.type === 'seen').map((e) => e.key));
  const stay = new Set([...last.map(idOf), ...[...commands(evs).values()].filter((c) => OPEN_CMD.includes(c.state)).map((c) => c.id), ...evs.filter((e) => e.type === 'found' && !seen.has(e.key)).map((e) => e.key)].filter(Boolean));
  const left = evs.filter((e, n) => n >= evs.length - keep || stay.has(idOf(e)));
  writeFile(f, `${left.map((e) => JSON.stringify(e)).join('\n')}\n`);
  return evs.length - left.length;
});
// Logs a command's next state only if it is still in the state the caller saw (undefined = never seen), in one step:
// of two callers with one ID, the second gets what the first logged and does nothing.
const enter = (team, e, was) => ts.withLock(team, () => {
  const now = commands(events(team)).get(e.id);
  if (now?.state !== was) return now;
  log(team, e);
  return null;
});
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// One process at a time on `name`; a lock whose process is gone is taken over.
export function claim(team, name) {
  const d = join(dir(team), 'locks', name);
  mkdirSync(dirname(d), { recursive: true });
  for (let n = 0; n < 2; n++) {
    try { mkdirSync(d); writeFileSync(`${d}.pid`, String(process.pid)); return () => { try { rmdirSync(d); } catch { /* gone */ } }; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = Number(readFileSync(`${d}.pid`, { encoding: 'utf8', flag: 'a+' })), age = (() => { try { return Date.now() - statSync(d).mtimeMs; } catch { return 0; } })();
      if (age < 2000 || (pid && alive(pid))) return null;
      try { rmdirSync(d); } catch { /* another process took it over */ }
    }
  }
  return null;
}

// A merge waits for the project's checks: the board stays as it is until then, or a failed merge could not be undone.
const merging = (team) => { const d = join(dir(team), 'locks', 'merge'); try { return existsSync(d) && alive(Number(readFileSync(`${d}.pid`, 'utf8'))); } catch { return false; } };
const MEANWHILE = ['seen', 'work', 'triage', 'merge']; // these write no board file; a second merge says so itself

const run = (cmd, args, opt = {}) => new Promise((ok, no) => {
  execFile(cmd, args, { encoding: 'utf8', timeout: 60000, maxBuffer: 32e6, ...opt }, (e, out, err) => (e ? no(new Error(e.code === 'ENOENT' ? `${cmd}: not found on PATH` : clip(err || out || e.message))) : ok(out + err)));
});
const under = (p, d) => p === d || String(p).startsWith(d + sep);
// ---- docs: Markdown of .team/ and docs/, never a generated view ----
const DOC_SKIP = /^\.team\/(TASKS|ISSUES)\.md$|^\.team\/(control|triage)\//;
export function docs(team) {
  const base = root(team), out = [];
  const walk = (rel, depth) => {
    if (depth > 5 || out.length >= 500) return;
    let list; try { list = readdirSync(join(base, rel), { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') walk(r, depth + 1);
      else if (e.isFile() && /\.md$/i.test(e.name) && !DOC_SKIP.test(r)) out.push({ path: r, at: statSync(join(base, r)).mtime.toISOString() });
    }
  };
  walk('.team', 0); walk('docs', 0);
  for (const f of ['README.md', 'CLAUDE.md']) if (existsSync(join(base, f))) out.push({ path: f, at: statSync(join(base, f)).mtime.toISOString() });
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
function docFile(team, path) {
  if (!docs(team).some((d) => d.path === path)) fail(`${path}: not a document of this project`);
  const f = join(root(team), path);
  if (!under(realpathSync(f), realpathSync(root(team)))) fail(`${path}: outside the project`);
  return f;
}
export const readDoc = (team, path) => { const text = readFileSync(docFile(team, path), 'utf8'); return { path, text }; };

// ---- the board ----
const board = (team, line) => ts.withLock(team, () => tb.exec(team, line));
const batchOf = (team, id) => { const t = tb.loadTriage(team) || fail('no batches yet'); return { t, b: t.batches.find((x) => x.id === id) || fail(`${id}: no such batch`), v: tb.view(team, t).batches.find((x) => x.id === id) }; };
// The .team/ of the project's other worktrees. A linked one is the main board itself.
export function trees(team) {
  const list = (git(root(team), ['worktree', 'list', '--porcelain']) || '').split('\n\n').slice(1), sub = git(root(team), ['rev-parse', '--show-prefix']) || '';
  return list.map((w) => { const at = w.split('\n')[0].slice(9); return { at, there: join(at, sub, basename(resolve(team))), branch: (w.match(/^branch refs\/heads\/(.+)$/m) || [])[1] || basename(at) }; })
    .filter((w) => existsSync(w.there) && realpathSync(w.there) !== realpathSync(team));
}
// The stories another worktree of this project added or changed since it left the main checkout. The rest there are
// only its copies of the main board.
function treeStories(team) {
  const out = [], head = git(root(team), ['rev-parse', 'HEAD']);
  for (const { at, there, branch } of trees(team)) {
    const dirThere = join(there, 'stories');
    if (!existsSync(dirThere)) continue;
    const from = head && git(at, ['merge-base', 'HEAD', head]);
    const names = [from && git(dirThere, ['diff', '--name-only', '--relative', from, '--', '.']), git(dirThere, ['ls-files', '--others', '--', '.'])].join('\n').split('\n');
    for (const { file, data: s } of ts.readBoard(there).stories) if (s && names.includes(basename(file))) out.push({ team: there, batch: null, branch, s });
  }
  return out;
}
// Every story, with the .team/ that holds it: one worked on in a worktree is there.
function stories(team) {
  const at = new Map(ts.readBoard(team).stories.filter((s) => s.data).map((s) => [s.data.key, { team, batch: null, s: s.data }]));
  const batches = arr(tb.loadTriage(team)?.batches), theirs = new Set(batches.map((b) => b.run?.branch));
  for (const x of treeStories(team)) if (!theirs.has(x.branch) && (!at.has(x.s.key) || ts.storyStatus(at.get(x.s.key).s) !== 'done')) at.set(x.s.key, x);
  for (const b of batches) {
    const own = ['running', 'review', 'failed'].includes(b.run?.state) && b.run.branch && tb.worktreeTeam(team, b.run.branch);
    if (own && existsSync(own)) for (const { data: s } of ts.readBoard(own).stories) if (s && arr(s.issues).some((i) => b.issues.includes(i.id))) at.set(s.key, { team: own, batch: b.id, s });
  }
  return at;
}
// The brief is written by triage-board.mjs; the Main Session opens the batch's session with it.
function startBatch(team, id) {
  const T = say(team), { v } = batchOf(team, id);
  if (handed(team, 'start', 'batch', id)) fail(T(`${id} đã giao, đang chờ mở session`, `${id} is handed over already and waits for its session`));
  if (!['ready', 'blocked'].includes(v.state) && !v.retry) fail(T(`${id} đang ở trạng thái ${v.state}, không chạy lại`, `${id} is ${v.state}: not started`));
  const out = board(team, ['run', id]), i = out.findIndex((l) => l.startsWith('['));
  if (i < 0) return { note: T(`${id} sẽ được giao khi hết bị chặn`, `${id} is handed over when nothing blocks it`) };
  const warn = out.slice(0, i).filter((l) => l.startsWith('warning'));
  return { state: 'handed', note: [T(`Đã giao ${id} cho Main Session, chờ mở session`, `The Main Session has ${id}; its session is not open yet`), ...warn].join('. '), brief: JSON.parse(out.slice(i).join('\n'))[0] };
}
// One issue on its own is a batch of one: the same brief, report and merge.
function fixIssue(team, id) {
  const T = say(team), i = tb.issuesOf(team).get(id) || fail(`${id}: no such issue`);
  if (i.story) fail(T(`${id} nằm trong story ${i.story}: làm tiếp story đó`, `${id} is in story ${i.story}: continue that story`));
  if (!tb.loadTriage(team)) board(team, ['plan', '--lang', langOf(team)]);
  const of = () => tb.loadTriage(team).batches.find((b) => b.issues.includes(id)), was = of();
  if (was && handed(team, 'start', 'batch', was.id)) fail(T(`${was.id} đã giao, đang chờ mở session`, `${was.id} is handed over already and waits for its session`));
  if (was?.issues.length !== 1 || was.run?.state === 'merged') board(team, ['move', id, 'new']);
  const batch = of().id;
  return { ...startBatch(team, batch), args: { issue: id, batch } };
}
// The user moves a status by hand: an issue of the backlog is closed or opened, a ticket goes anywhere.
function setStatus(team, { issue, ticket, to }) {
  const T = say(team);
  if (ticket) {
    const x = stories(team).get(ts.storyKeyOf(ticket)) || fail(`${ticket}: no such ticket`);
    if (x.batch || x.branch) fail(T(`${ticket} đang được làm trong ${x.batch || x.branch}`, `${ticket} is worked on in ${x.batch || x.branch}`));
    return { note: ts.withLock(team, () => ts.setTicket(team, ticket, to)).join('. ') };
  }
  const t = tb.loadTriage(team), b = t?.batches.find((x) => x.issues.includes(issue));
  if (to === 'open') {
    if (['running', 'review', 'failed'].includes(b?.run?.state)) fail(T(`${issue} đang nằm trong lượt chạy của ${b.id}`, `${issue} is in the run of ${b.id}`));
    tb.editIssue(team, issue, (i) => { i.status = 'open'; delete i.closed; });
    if (t) board(team, ['render']);
  } else if (!ts.DROP_AS.includes(to)) fail(`to: open, ${ts.DROP_AS.join(', ')}`);
  else if (t) board(team, ['close', issue, to]);
  else tb.editIssue(team, issue, (i) => { i.status = to; i.closed = ts.today(); });
  return { note: `${issue} ${to}` };
}
function statusRisk(team, { ticket, to }) {
  const T = say(team), s = ticket && stories(team).get(ts.storyKeyOf(ticket))?.s;
  if (!s || !['done', 'dropped'].includes(to)) return null;
  if (to === 'dropped') return T(`Bỏ ${ticket} và đóng issue của nó (không sửa).`, `Drops ${ticket} and closes its issues (won't fix).`);
  const left = (arr(s.gates).length ? s.gates : ['code-reviewer']).filter((g) => s.verdicts?.[g]?.v !== 'PASS');
  return left.length ? T(`${ticket} được coi là xong dù chưa qua: ${left.join(', ')}.`, `Counts ${ticket} as done although these did not pass: ${left.join(', ')}.`) : null;
}
function workOn(team, { story: key, ticket }) {
  const T = say(team), x = stories(team).get(key) || fail(`${key}: no such story`);
  if (x.batch || x.branch) fail(T(`${key} đang được làm trong ${x.batch || x.branch}`, `${key} is worked on in ${x.batch || x.branch}`));
  if (ts.storyStatus(x.s) === 'done') fail(T(`${key} đã xong`, `${key} is done`));
  const k = ticket && (arr(x.s.tickets).find((y) => y.id === ticket) || fail(`${ticket}: no such ticket`));
  if (k && ['done', 'dropped'].includes(k.status)) fail(T(`${ticket} đã xong`, `${ticket} is over`));
  if (handed(team, 'work', 'story', key)) fail(T(`${key} đã giao cho Main Session`, `the Main Session has ${key} already`));
  return { state: 'handed', note: T('Đã giao cho Main Session', 'The Main Session has it'), brief: { story: key, ...(ticket ? { ticket } : {}), resume: ticket ? `/technical-team:run ${key}: the user wants only ticket ${ticket} now. Build that one and run the checks; leave the story's other tickets as they are, its gates come when all are built` : `/technical-team:run ${key}: resume this story from its \`step\` and \`next\`${x.s.next ? ` (${clip(x.s.next, 200)})` : ''}` } };
}
// Ranking and grouping are the agents' work; done when the board was planned again.
function triage(team) {
  const T = say(team);
  if (handed(team, 'triage')) fail(T('Main Session đã nhận yêu cầu triage', 'the Main Session has a triage to do already'));
  return { state: 'handed', note: T('Đã giao cho Main Session', 'The Main Session has it'), brief: { triage: '/technical-team:triage (a click on the hub: every step up to `tb plan`, however few the issues)' } };
}
// Finished batches leave the page; their sessions are the app's, so the Main Session archives those.
function archive(team, id) {
  const T = say(team), had = arr(tb.loadTriage(team)?.archive).length;
  board(team, ['archive', ...(id ? [id] : [])]);
  const out = tb.loadTriage(team).archive.slice(had), sessions = out.filter((b) => /^local_/.test(b.session || '')).map((b) => ({ batch: b.id, session: b.session }));
  return { note: T(`Đã dọn ${out.map((b) => b.id).join(', ')} khỏi hub${sessions.length ? `, còn ${sessions.length} session chờ Main Session cất` : ''}`, `${out.map((b) => b.id).join(', ')} off the hub${sessions.length ? `; the Main Session archives ${sessions.length} session(s)` : ''}`), ...(sessions.length ? { brief: { archive: sessions } } : {}) };
}
const handed = (team, action, k, v) => [...commands(events(team)).values()].find((c) => c.state === 'handed' && (c.action === action || (action === 'start' && c.action === 'fix')) && c.args[k] === v);
// What was handed over is done when the board shows it began; a command whose process died is unknown.
export function settle(team) {
  const T = say(team), t = tb.loadTriage(team), all = stories(team);
  for (const c of commands(events(team)).values()) {
    const { at, first, ...e } = c;
    if (c.state === 'running' && !alive(c.pid)) log(team, { ...e, state: 'unknown', note: T('Tiến trình chạy lệnh đã tắt trước khi báo kết quả: kiểm tra trạng thái thật trước khi gửi lại', 'The process that ran it ended before it reported: check the real state before you send it again') });
    if (c.state !== 'handed') continue;
    if (c.action === 'triage') { if (t?.planned > at) log(team, { ...e, state: 'done', note: T(`${t.batches.length} batch`, `${t.batches.length} batches`) }); }
    else if (['start', 'fix'].includes(c.action)) {
      const r = t?.batches.find((b) => b.id === c.args.batch)?.run;
      if (r?.started > at) log(team, { ...e, state: 'done', note: T(`${c.args.batch} chạy trên nhánh ${r.branch || '?'}`, `${c.args.batch} runs on branch ${r.branch || '?'}`) });
      else if (!t?.batches.some((b) => b.id === c.args.batch)) log(team, { ...e, state: 'cancelled', note: T('Batch không còn nữa', 'The batch is gone') });
    } else {
      const x = all.get(c.args.story), f = x && ts.storyPath(x.team, c.args.story);
      if (!x || statSync(f).mtime.toISOString() > at) log(team, { ...e, state: 'done', note: x ? T('Main Session đã bắt đầu, story có thay đổi', 'The Main Session began: the story moved') : T('Story đã được cất', 'The story is archived') });
    }
  }
}

// Merged, checked, then committed: a red check or a conflict leaves the base branch as it was.
async function mergeBatch(team, id) {
  const free = claim(team, 'merge') || fail(say(team)('một lần merge khác đang chạy', 'another merge is running'));
  try { return await mergeNow(team, id); } finally { free(); }
}
async function mergeNow(team, id) {
  const T = say(team), { t, b } = batchOf(team, id), cwd = root(team), br = b.run?.branch;
  if (!['review', 'failed'].includes(b.run?.state)) fail(T(`${id} chưa có gì để merge`, `${id} has nothing to merge`));
  if (!br) fail(`${id} has no branch recorded`);
  const here = git(cwd, ['branch', '--show-current']);
  if (t.base && here !== t.base) fail(T(`thư mục dự án đang ở nhánh ${here}, không phải ${t.base}`, `the project folder is on ${here}, not ${t.base}`));
  const dirty = (git(cwd, ['status', '--porcelain', '--untracked-files=no']) || '').split('\n').filter((l) => l && !/(^|[\s/"])\.team\//.test(l));
  if (dirty.length) fail(T(`còn ${dirty.length} file chưa commit trong thư mục dự án`, `${dirty.length} uncommitted file(s) in the project folder`));
  if (existsSync(resolve(cwd, git(cwd, ['rev-parse', '--git-path', 'MERGE_HEAD'])))) fail(T('một lần merge khác đang dở dang', 'another merge is unfinished'));
  let checked = T('đã nằm sẵn trong nhánh gốc', 'already in the base branch');
  if (git(cwd, ['merge-base', '--is-ancestor', br, 'HEAD']) == null) {
    // The board's shared files are often changed here and not committed, and git refuses to merge over them: set them
    // aside when the branch changes them too, and put this side's changes back, by issue ID, after the merge.
    const names = (...a) => (git(team, ['diff', '--name-only', '--relative', ...a]) || '').split('\n'), theirs = names(`HEAD...${br}`), mine = names('HEAD');
    const aside = new Map(ts.SHARED.filter((f) => theirs.includes(f) && mine.includes(f) && existsSync(join(team, f))).map((f) => [f, readFileSync(join(team, f), 'utf8')]));
    const was = aside.has('backlog.json') ? JSON.parse(git(team, ['show', 'HEAD:./backlog.json'])) : null;
    if (aside.size) git(team, ['checkout', 'HEAD', '--', ...aside.keys()]);
    const back = () => { for (const [f, x] of aside) writeFile(join(team, f), x); };
    const abort = () => { if (git(cwd, ['merge', '--abort']) == null) return T('. KHÔNG hoàn tác được: chạy `git merge --abort`', '. NOT undone: run `git merge --abort`'); back(); return T('. Đã hoàn tác, nhánh gốc giữ nguyên', '. Undone, the base branch is as before'); };
    try { await run('git', ['merge', '--no-ff', '--no-commit', br], { cwd }); } catch (e) {
      if (!git(cwd, ['diff', '--name-only', '--diff-filter=U'])) { back(); fail(e.message); }
      let files; try { files = ts.resolveBacklog(team); } catch (x) { fail(x.message + abort()); }
      if (files.length) fail(T(`xung đột ở ${files.join(', ')}`, `conflict in ${files.join(', ')}`) + abort());
    }
    // Two values for one field are the user's to settle, so that is found out while the merge can still be undone.
    const settled = () => ts.mergeBacklog(was, JSON.parse(aside.get('backlog.json')), ts.readBoard(team).backlog);
    if (was) try { settled(); } catch (e) { fail(T(`thay đổi chưa commit ở đây trái với nhánh ${br}: ${e.message}`, `changes not committed here clash with ${br}: ${e.message}`) + abort()); }
    const cmd = config(team).checks;
    if (cmd) try { await run(process.env.SHELL || '/bin/sh', ['-c', cmd], { cwd, timeout: 20 * 60000 }); checked = T(`\`${cmd}\` đạt`, `\`${cmd}\` passed`); } catch (e) { fail(T(`\`${cmd}\` không đạt: ${clip(e.message.slice(-400))}`, `\`${cmd}\` failed: ${clip(e.message.slice(-400))}`) + abort()); }
    else checked = T('chưa cấu hình lệnh kiểm tra nên chưa kiểm tra gì', 'no check command is set, so nothing was checked');
    try { await run('git', ['commit', '--no-edit'], { cwd }); } catch (e) { fail(e.message + abort()); }
    if (was) try { ts.withLock(team, () => { ts.writeBacklog(team, settled()); ts.renderTeam(team); }); } catch (e) {
      writeFile(join(dir(team), 'backlog.before-merge.json'), aside.get('backlog.json'));
      log(team, { kind: 'event', type: 'error', batch: id, note: `${e.message}; ${T('bản trước merge ở', 'the copy from before the merge is in')} .team/control/backlog.before-merge.json` });
    }
  }
  const out = board(team, ['merged', id]);
  return { note: `${T('Đã merge', 'Merged')} ${br} → ${here} (${git(cwd, ['rev-parse', '--short', 'HEAD'])}); ${checked}. ${out.join('. ')}` };
}

// ---- the commands ----
// risk: what the user confirms before it runs, null = nothing to confirm. ask: from an agent it always waits for the user.
export const ACTIONS = {
  start: { ask: true, risk: async (team, a) => { const { b } = batchOf(team, a.batch), n = tb.needsOf(team, b); return n.length ? say(team)(`Cần có sẵn trước khi chạy: ${n.map((i) => `${i.needs} (${i.id})`).join('; ')}. Đã sẵn sàng chưa?`, `Must be up before it runs: ${n.map((i) => `${i.needs} (${i.id})`).join('; ')}. Is it ready?`) : null; }, run: async (team, a) => startBatch(team, a.batch) },
  fix: { ask: true, check: (a) => !!a.issue || 'issue', risk: async (team, a) => { const n = tb.issuesOf(team).get(a.issue)?.needs; return n ? say(team)(`Cần có sẵn trước khi chạy: ${n}. Đã sẵn sàng chưa?`, `Must be up before it runs: ${n}. Is it ready?`) : null; }, run: async (team, a) => fixIssue(team, a.issue) },
  status: { ask: true, check: (a) => (!!(a.issue || a.ticket) && !!a.to) || 'issue or ticket, to', risk: async (team, a) => statusRisk(team, a), run: async (team, a) => setStatus(team, a) },
  triage: { ask: true, run: async (team) => triage(team) },
  archive: { ask: true, run: async (team, a) => archive(team, a.batch) },
  work: { ask: true, check: (a) => !!a.story || 'story', run: async (team, a) => workOn(team, a) },
  cancel: { ask: true, risk: async (team, a) => (batchOf(team, a.batch).b.run?.state === 'queued' ? null : say(team)(`Bỏ lượt chạy của ${a.batch} khỏi bảng. Nhánh và worktree được giữ; session của nó, nếu còn mở, bạn tự đóng.${a.discard ? ' Các issue đã sửa mà chưa merge sẽ mở lại.' : ''}`, `Takes ${a.batch}'s run off the board. Its branch and worktree are kept; close its session yourself if it is still open.${a.discard ? ' Issues fixed but not merged open again.' : ''}`)),
    run: async (team, a) => ({ note: board(team, ['reset', a.batch, ...(a.discard ? ['--discard'] : [])]).join('. ') }) },
  merge: { ask: true, risk: async (team, a) => { const { t, b, v } = batchOf(team, a.batch), c = config(team).checks, bad = Object.values(b.run?.results || {}).filter((r) => !r.ok).length; return say(team)(`Merge ${b.run?.branch} vào ${t.base} (${v.stat?.commits ?? '?'} commit, ${v.stat?.files ?? '?'} file)${bad ? `, ${bad} issue chưa đạt vẫn mở` : ''}. ${c ? `Chạy \`${c}\` trước khi commit.` : 'Chưa có lệnh kiểm tra nào chạy trước khi commit.'} Không push.`, `Merges ${b.run?.branch} into ${t.base} (${v.stat?.commits ?? '?'} commits, ${v.stat?.files ?? '?'} files)${bad ? `; ${bad} issues that did not pass stay open` : ''}. ${c ? `Runs \`${c}\` before the commit.` : 'No check runs before the commit.'} No push.`); }, run: async (team, a) => mergeBatch(team, a.batch) },
  seen: { run: async (team, a) => { log(team, { kind: 'event', type: 'seen', key: String(a.key) }); return { note: '' }; } },
  // What the running batches did so far, read from their branches.
  sync: { run: async (team) => { for (const b of arr(tb.loadTriage(team)?.batches)) if (b.run?.state === 'running' && b.run.branch) board(team, ['progress', b.id]); return { note: '' }; } },
};

const tokenOf = (action, args, risk) => hash(JSON.stringify([action, args, risk]));
export async function dispatch(team, { id = randomUUID(), action, args = {}, confirm }, actor = 'page') {
  const T = say(team), act = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
  if (!/^[\w-]{6,64}$/.test(id)) return { id, state: 'rejected', note: 'bad id' };
  const known = commands(events(team)).get(id);
  if (known) return known; // sent twice, run once
  if (action === 'approve' || action === 'reject') return decide(team, action, args, confirm, actor);
  const bad = !act ? `${action}: unknown action` : !args || typeof args !== 'object' ? 'args' : act.check && act.check(args) !== true ? `${action}: ${act.check(args)} missing` : null;
  const base = { kind: 'cmd', id, action, args, actor };
  if (bad || arr(config(team).deny).includes(action)) { const e = { ...base, state: 'rejected', note: bad || T(`cấu hình dự án chặn lệnh ${action}`, `the project's config denies ${action}`) }; return enter(team, e) || e; }
  let risk = null;
  try { risk = await act.risk?.(team, args) || null; } catch (e) { const x = { ...base, state: 'failed', note: e.message }; return enter(team, x) || x; }
  const token = risk && tokenOf(action, args, risk);
  if (actor !== 'page' && (act.ask || risk)) { const e = { ...base, state: 'awaiting', risk, token }; return enter(team, e) || e; }
  if (risk && confirm !== token) return { id, action, state: 'confirm', risk, token }; // nothing ran, nothing is logged
  return execute(team, { ...base, ...(risk ? { risk } : {}) });
}
async function decide(team, verb, { cmd }, confirm, actor) {
  const T = say(team), c = commands(events(team)).get(cmd);
  if (actor !== 'page') return { id: cmd, state: 'rejected', note: 'only the user decides' };
  if (!(verb === 'reject' ? ['awaiting', 'handed'] : ['awaiting']).includes(c?.state)) return { id: cmd, state: 'failed', note: T('lệnh này không còn chờ nữa', 'this command does not wait any more') };
  if (verb !== 'approve') return enter(team, { kind: 'cmd', id: cmd, state: 'cancelled', by: actor, note: T('Người dùng bỏ lệnh', 'Dropped by the user') }, c.state) || { ...c, state: 'cancelled' };
  const risk = await ACTIONS[c.action].risk?.(team, c.args).catch((e) => e.message) || null, token = risk && tokenOf(c.action, c.args, risk);
  if (risk && confirm !== token) return { id: cmd, action: c.action, state: 'confirm', risk, token };
  return execute(team, { ...c, by: actor }, c.state);
}
async function execute(team, c, was) {
  const { at, first, token, pid, ...e } = c;
  if (!MEANWHILE.includes(c.action) && merging(team)) return { id: c.id, action: c.action, state: 'failed', note: say(team)('Đang merge một batch: đợi xong rồi bấm lại', 'A batch is being merged: try again when it is over') }; // not logged: an approval still waits
  const done = ({ brief, ...x }) => { log(team, { ...e, ...x }); return { ...e, ...x, brief }; };
  const other = enter(team, { ...e, state: 'running', pid: process.pid, note: '' }, was);
  if (other) return other;
  try { return done({ state: 'done', ...await ACTIONS[c.action].run(team, c.args) }); } catch (x) { return done({ state: 'failed', note: clip(x.message, 1000) }); }
}

// ---- what a batch reports ----
const DONE = (id) => new RegExp(`^\\W*BATCH ${id} DONE\\b`, 'm');
export function readReport(text) {
  const notes = [], found = [];
  for (const l of String(text).split('\n')) {
    const i = l.match(/^[\s*`-]*(I\d+)[\s*`:]+(fixed|checked|failed)\b[\s*`]*[—–:-]*\s*(.*)$/i), n = l.match(/^[\s*`-]*NEW\s+(bug|debt|enhancement|check)\s+(\S+)\s*[—–-]+\s*(.+)$/i);
    if (i) notes.push('--note', `${i[1]}=${/checked/i.test(i[2]) ? 'checked: ' : ''}${i[3]}`);
    if (n) found.push({ sort: n[1].toLowerCase(), file: n[2].replace(/[`*]/g, ''), text: n[3] });
  }
  return { notes, found };
}
// The last message of a batch's session, brought by the Main Session.
export function report(team, id, text, branch) {
  const { b } = batchOf(team, id);
  if (!['running', 'failed', 'review'].includes(b.run?.state)) fail(`${id} is not running`);
  if (!DONE(id).test(text)) fail(`no \`BATCH ${id} DONE\` line: the batch is not over, leave it running`);
  const { notes, found } = readReport(text), out = board(team, ['collect', id, ...(branch ? ['--branch', branch] : []), ...notes]);
  const res = Object.values(batchOf(team, id).b.run.results || {}), had = new Set(events(team).map((e) => e.key));
  log(team, { kind: 'event', type: 'result', batch: id, ok: res.filter((r) => r.ok).length, bad: res.filter((r) => !r.ok).length, note: out.filter((l) => l.startsWith('warning')).join('. ') });
  for (const f of found) { const key = hash(JSON.stringify([id, f])); if (!had.has(key)) log(team, { kind: 'event', type: 'found', batch: id, key, ...f }); }
  return [...out, ...found.map((f) => `new finding ${hash(JSON.stringify([id, f]))}: ${f.sort} ${f.file} — ${f.text}`)];
}

// ---- what the page shows ----
export function snapshot(team) {
  settle(team);
  const t = tb.loadTriage(team), evs = events(team), cmds = commands(evs), c = config(team);
  const v = t ? tb.view(team, t) : { batches: [], issues: [...tb.issuesOf(team).values()].map((i) => ({ ...i, files: arr(i.files), depends: arr(i.depends), batch: null, state: ts.ISSUE_CLOSED.includes(i.status) ? 'done' : 'out' })) };
  const all = [...cmds.values()].sort((a, b) => b.first.localeCompare(a.first));
  const known = new Set(evs.filter((e) => e.type === 'seen').map((e) => e.key));
  return {
    v: 1, project: t?.project || basename(root(team)), lang: langOf(team), base: t?.base || null, branch: git(root(team), ['branch', '--show-current']), planned: !!t,
    checks: c.checks,
    batches: v.batches.map(({ session, ...b }) => b), issues: v.issues,
    stories: [...stories(team).values()].map(({ team: home, batch, branch, s }) => ({ key: s.key, at: statSync(ts.storyPath(home, s.key)).mtime.toISOString(), title: s.title, status: ts.storyStatus(s), step: s.step, next: s.next, round: s.round || 0, batch, branch: branch || null, gates: arr(s.gates), verdicts: s.verdicts || {}, questions: arr(s.questions), scope: s.contract?.scope, accept: arr(s.contract?.accept), findings: arr(s.findings).map(({ id, title, by: g, severity, blocking, status, owner, detail, test }) => ({ id, title, by: g, severity, blocking, status, owner, detail, test })), tickets: arr(s.tickets).map(({ id, title, owner, status, priority, desc, files, depends, acs, sprint }) => ({ id, title, owner, status, priority, desc, files, depends, acs, sprint, issues: arr(s.issues).filter((i) => i.ticket === id).map((i) => i.id) })), issues: arr(s.issues).map((i) => i.id) })),
    commands: [...all.filter((x) => OPEN_CMD.includes(x.state)), ...all.filter((x) => !OPEN_CMD.includes(x.state)).slice(0, 60)],
    events: evs.filter((e) => e.kind === 'event' && e.type !== 'seen').slice(-120).reverse(),
    found: evs.filter((e) => e.type === 'found' && !known.has(e.key)), docs: docs(team),
  };
}
// The user asked for these batches while they were blocked, and nothing blocks them any more.
export async function freed(team) {
  const t = tb.loadTriage(team), out = [];
  if (!t || merging(team)) return out;
  for (const b of tb.view(team, t).batches) {
    if (!b.queued || b.state !== 'ready' || handed(team, 'start', 'batch', b.id)) continue;
    const go = { action: 'start', args: { batch: b.id } }, r = await dispatch(team, go);
    if (r.state !== 'confirm') { out.push(r); continue; }
    // What it needs was confirmed when it was queued. If not (queued in the chat, or the need is new) it stays ready, for the user to run.
    const was = [...commands(events(team)).values()].filter((c) => ['start', 'fix'].includes(c.action) && c.args.batch === b.id).at(-1);
    if (was?.state === 'done' && tb.needsOf(team, batchOf(team, b.id).b).every((i) => was.risk?.includes(i.needs))) out.push(await dispatch(team, { ...go, confirm: r.token }));
  }
  return out;
}

// ---- command line ----
function status(team) {
  const s = snapshot(team);
  return JSON.stringify({ batches: s.batches.map((b) => ({ id: b.id, name: b.name, state: b.state, branch: b.branch, waits: b.waits.map((w) => w.id) })), commands: s.commands.filter((c) => OPEN_CMD.includes(c.state)).map(({ id, action, args, state, note }) => ({ id, action, args, state, note })), stories: s.stories.filter((x) => x.status !== 'done').map((x) => ({ key: x.key, status: x.status, next: x.next, batch: x.batch, branch: x.branch })), found: s.found.length }, null, 1);
}
async function cli(argv) {
  const opt = {}, pos = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--asked') opt.asked = true; else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i]; else pos.push(argv[i]);
  const team = opt.team || mainTeam(process.cwd()) || fail('no .team/ here');
  if (!existsSync(team)) fail(`${team}: not found`);
  const [cmd] = pos;
  if (opt.lang && ['vi', 'en'].includes(opt.lang)) setConfig(team, { lang: opt.lang });
  if (cmd === 'open') return (await import('./hub.mjs')).open(resolve(team));
  if (cmd === 'serve') return (await (await import('./hub.mjs')).serve(resolve(team))).url;
  if (cmd === 'wait') { const x = await (await import('./hub.mjs')).wait(resolve(team), opt.minutes ? { minutes: Number(opt.minutes) } : {}); process.stdout.write(`${x}\n`, () => process.exit(0)); return null; }
  if (cmd === 'report') return report(team, pos[1], readFileSync(pos[2] || fail('report <B> <file>'), 'utf8'), opt.branch).join('\n');
  if (cmd === 'checks') { setConfig(team, { checks: pos[1] ?? fail("checks '<command>'") }); return `checks: ${pos[1] || 'none'}`; }
  if (cmd === 'do') { const r = await dispatch(team, JSON.parse(pos[1] || fail("do '<json>'")), opt.asked ? 'page' : 'main'); if (['failed', 'rejected'].includes(r.state)) process.exitCode = 1; return JSON.stringify({ id: r.id, action: r.action, state: r.state, note: r.note || r.risk || '', ...(r.state === 'confirm' ? { confirm: r.token } : {}), ...(r.brief ? { brief: r.brief } : {}) }); }
  if (cmd === 'status') return status(team);
  if (cmd === 'log') return events(team).slice(-(Number(pos[1]) || 30)).map((e) => JSON.stringify(e)).join('\n');
  return fail('commands: open wait report do checks status log');
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(SELF)) cli(process.argv.slice(2)).then((x) => { if (x) console.log(x); }, (e) => { console.error(e.message); process.exit(1); });
