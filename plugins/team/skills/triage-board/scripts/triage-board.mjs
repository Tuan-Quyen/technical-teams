#!/usr/bin/env node
// The triage board: groups the ranked issues of .team/backlog.json into batches that can run in parallel, keeps each
// batch's run state, and renders the report (HTML page + markdown summary). No model writes HTML or a table.
//   .team/triage/board.json  batches and their run state (local, git-ignored); issue data stays in the backlog / stories
//   .team/triage/index.html  the page, rendered from assets/board.html after every command that changes the board
// Usage: node triage-board.mjs <cmd> [args] [--team <.team>]
//   plan [--max 6] [--lang vi|en] [--project <name>] [--base <branch>]   (re)group the open issues; running batches are kept
//   summary | render                         the markdown report | the page
//   name <B> <words…> | move <I…> <B|new> | priority <I> <P> | close <I> <wontfix|not-a-bug|duplicate|verified>
//   run <B…|all>                             the brief of one session per batch (blocked ones are queued)
//   running <B> --session <id> [--branch <b>]
//   collect <B> [--branch <b>] [--note "I5=<words>"]…   read each issue's result from the stories on the batch's branch
//   progress <B> [--branch <b>]              the same while it runs: which issues passed, which one is worked on
//   merged <B> [--squashed]                  the branch is in the base: sync the backlog, unblock the next batches
//   reset <B> [--discard]                    forget a run that is dead; --discard: its work is thrown away, its issues reopen
//   archive [<B…>]                          batches that are over leave the board (none named: all of them); their IDs are not reused
//   apply "<line>"…                          several of the lines above, edits first, as the page sends them
//   published <url or slug>                  remember where the page is hosted
//   pull <main .team>                        in a batch's worktree: give it the triaged backlog
import { readFileSync, writeFileSync, existsSync, mkdirSync, symlinkSync, realpathSync, unlinkSync, renameSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { readBoard, writeBacklog, renderTeam, validateBacklog, withLock, writeStory, dropIssue, today, ISSUE_CLOSED, DROP_AS, PRIORITIES, SEVERITIES, storyStatus } from '../../../tools/team-state.mjs';

const SELF = fileURLToPath(import.meta.url);
const TEMPLATE = join(dirname(SELF), '..', 'assets', 'board.html');
export const MAX_BATCH = 6;
const ACTIVE = ['running', 'review', 'failed'];
const arr = (v) => (Array.isArray(v) ? v : []);
// Something of the batch did not pass: it may run again, in its own session.
export const retryable = (run) => run?.state === 'failed' || (run?.state === 'review' && Object.values(run.results || {}).some((r) => !r.ok));
const uniq = (a) => [...new Set(a)];
const num = (id) => Number(String(id).replace(/\D/g, '')) || 0;
const at = (list, v) => { const i = list.indexOf(v); return i < 0 ? 9 : i; };
const rank = (a, b) => at(PRIORITIES, a.priority) - at(PRIORITIES, b.priority) || at(SEVERITIES, a.severity) - at(SEVERITIES, b.severity) || num(a.id) - num(b.id);
const fail = (m) => { throw new Error(m); };

// ---- files ----
const boardPath = (team) => join(team, 'triage', 'board.json');
export const pagePath = (team) => join(team, 'triage', 'index.html');
export function loadTriage(team) { return existsSync(boardPath(team)) ? JSON.parse(readFileSync(boardPath(team), 'utf8')) : null; }
const need = (team) => loadTriage(team) || fail('no .team/triage/board.json: run `plan` first');
function save(team, t) {
  t.updated = new Date().toISOString();
  mkdirSync(join(team, 'triage'), { recursive: true });
  writeFileSync(join(team, 'triage', '.gitignore'), '*\n');
  const tmp = `${boardPath(team)}.${process.pid}.tmp`; // aside, then renamed: the control center reads it at any time
  writeFileSync(tmp, `${JSON.stringify(t, null, 2)}\n`); renameSync(tmp, boardPath(team));
  writeFileSync(pagePath(team), renderPage(team, t));
}
const git = (team, args) => { try { return execFileSync('git', args, { cwd: dirname(resolve(team)), encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };

// Every issue of the project by ID; `story` = the story that holds it.
export function issuesOf(team) {
  const b = readBoard(team);
  const m = new Map();
  for (const i of arr(b.backlog?.issues)) m.set(i.id, { ...i, story: null });
  for (const s of b.stories) for (const i of arr(s.data?.issues)) m.set(i.id, { ...i, story: s.data.key });
  return m;
}

// ---- grouping ----
const cleanPath = (f) => String(f).trim().replace(/^\.\//, '').replace(/:\d+(-\d+)?$/, '').replace(/\/$/, '').toLowerCase();
const overlap = (a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
// One story is never split either: two branches would write its file.
const shareFile = (x, y) => (!!x.story && x.story === y.story) || arr(x.files).some((p) => arr(y.files).some((q) => overlap(cleanPath(p), cleanPath(q))));

// Issues that touch the same file are never split; then units are packed by area, small leftovers together, and batches
// that wait on each other are merged. Returns lists of issues, each in the order to work on them.
export function group(issues, max = MAX_BATCH) {
  const units = [];
  for (const i of [...issues].sort(rank)) {
    const hit = units.filter((u) => u.some((x) => shareFile(x, i)));
    const merged = [...hit.flat(), i].sort(rank);
    for (const u of hit) units.splice(units.indexOf(u), 1);
    units.push(merged);
  }
  units.sort((a, b) => rank(a[0], b[0]));
  const pack = (list, key) => {
    const out = [];
    for (const u of list) {
      const b = out.find((x) => key(x) === key(u) && x.length + u.length <= max);
      if (b) b.push(...u); else out.push([...u]);
    }
    return out;
  };
  const byArea = pack(units, (u) => u[0].area || '');
  let batches = [...byArea.filter((b) => b.length > 2), ...pack(byArea.filter((b) => b.length <= 2), () => '')];
  for (;;) {
    const of = new Map(batches.flatMap((b, n) => b.map((i) => [i.id, n])));
    const next = batches.map((b, n) => new Set(b.flatMap((i) => arr(i.depends)).map((d) => of.get(d)).filter((x) => x != null && x !== n)));
    const reach = (from) => { const seen = new Set(); const go = (n) => next[n].forEach((x) => { if (!seen.has(x)) { seen.add(x); go(x); } }); go(from); return seen; };
    const all = batches.map((_, n) => reach(n));
    const a = all.findIndex((r, n) => r.has(n));
    if (a < 0) break;
    const ring = batches.map((_, n) => n).filter((n) => n === a || (all[a].has(n) && all[n].has(a)));
    batches = [...batches.filter((_, n) => !ring.includes(n)), ring.flatMap((n) => batches[n])];
  }
  return batches.map(inOrder).sort((a, b) => rank([...a].sort(rank)[0], [...b].sort(rank)[0]));
}
// Dependencies first, then rank.
function inOrder(list) {
  const left = [...list].sort(rank);
  const out = [];
  while (left.length) {
    const n = left.findIndex((i) => !arr(i.depends).some((d) => left.some((x) => x.id === d && x.id !== i.id)));
    out.push(...left.splice(Math.max(n, 0), 1));
  }
  return out;
}

// Issues of a batch that one story can hold: the same command (fix or feature) and the same file, not just the same folder.
// An issue joins an earlier group only when all it waits for is in that group or before it.
export function storyGroups(list) {
  const out = [], at = new Map();
  for (const i of inOrder(list)) {
    const files = arr(i.files).map(cleanPath), from = Math.max(0, ...arr(i.depends).map((d) => at.get(d) ?? 0));
    let n = i.story ? out.findIndex((g) => g[0].story === i.story) : i.type === 'check' ? -1 : out.findIndex((g, k) => k >= from && !g[0].story && g[0].type !== 'check' && g.length < MAX_BATCH && (g[0].type === 'bug') === (i.type === 'bug') && g.some((x) => arr(x.files).some((f) => files.includes(cleanPath(f)))));
    if (n < 0) n = out.push([]) - 1;
    out[n].push(i); at.set(i.id, n);
  }
  return out;
}

const plannable = (i) => ['new', 'open'].includes(i.status) && i.type !== 'risk' && !i.story;
const lastId = (t) => Math.max(0, ...[...arr(t?.batches), ...arr(t?.archive)].map((b) => num(b.id)));
export function plan(team, { max = MAX_BATCH, lang, project, base } = {}) {
  const board = readBoard(team);
  if (!board.backlog) fail('no .team/backlog.json');
  const errs = validateBacklog(board.backlog);
  if (errs.length) fail(`backlog.json is invalid, fix it first:\n- ${errs.slice(0, 10).join('\n- ')}`);
  const all = issuesOf(team);
  const old = loadTriage(team);
  const kept = arr(old?.batches).filter((b) => ACTIVE.includes(b.run?.state));
  const taken = new Set(kept.flatMap((b) => b.issues));
  // Left unfinished by a merged batch: in a story already, still to be run.
  const resume = arr(old?.resume).filter((id) => all.has(id) && !ISSUE_CLOSED.includes(all.get(id).status));
  const open = [...all.values()].filter((i) => (plannable(i) || resume.includes(i.id)) && !taken.has(i.id));
  const unknown = open.flatMap((i) => arr(i.depends).filter((d) => !all.has(d)).map((d) => `${i.id} depends on ${d}, which is not on the board (counted as done)`));
  let n = lastId(old);
  if (!kept.length && !old?.archive) n = 0;
  const fresh = group(open, max).map((list) => ({ id: `B${++n}`, name: uniq(list.map((i) => i.area).filter(Boolean)).slice(0, 3).join(' + ') || 'GENERAL', issues: list.map((i) => i.id) }));
  // The user's queued runs carry over; a group that now holds an issue they did not ask for is asked again.
  const asked = new Set(arr(old?.batches).filter((b) => b.run?.state === 'queued').flatMap((b) => b.issues));
  for (const b of fresh) {
    const n = b.issues.filter((id) => asked.has(id)).length;
    if (n && n === b.issues.length) b.run = { state: 'queued' };
    else if (n) unknown.push(`${b.id} mixes queued issues with others, so it is not queued any more: ask the user to run it again`);
  }
  const t = { v: 1, project: project || old?.project || basename(dirname(resolve(team))), lang: lang || old?.lang || 'en', base: base || git(team, ['branch', '--show-current']) || old?.base || null, ...(old?.page ? { page: old.page } : {}), ...(resume.length ? { resume } : {}), ...(old?.archive ? { archive: old.archive } : {}), planned: new Date().toISOString(), batches: [...kept, ...fresh] };
  t.titles = Object.fromEntries(t.batches.flatMap((b) => b.issues).map((id) => [id, all.get(id)?.title || old?.titles?.[id] || id]));
  save(team, t);
  return { t, notes: unknown };
}

// ---- what the board shows ----
export function view(team, t = need(team)) {
  const all = issuesOf(team);
  const batchOf = new Map(t.batches.flatMap((b) => b.issues.map((id) => [id, b])));
  const isClosed = (id) => !all.has(id) || ISSUE_CLOSED.includes(all.get(id).status);
  // Fixed on a branch is not fixed for the others: a dependency counts once its batch is merged.
  const met = (id) => isClosed(id) && !ACTIVE.includes(batchOf.get(id)?.run?.state);
  // A batch that started before this one and is not merged holds its files.
  const busy = t.batches.filter((b) => ACTIVE.includes(b.run?.state)).flatMap((b) => b.issues).filter((id) => all.has(id));
  const batches = t.batches.map((b) => {
    const st = b.run?.state;
    const left = b.issues.filter((id) => !isClosed(id));
    const waits = uniq(left.flatMap((id) => arr(all.get(id)?.depends)).filter((d) => !b.issues.includes(d) && !met(d)))
      .map((id) => ({ id, batch: batchOf.get(id)?.id || null }));
    if (!ACTIVE.includes(st)) for (const id of busy) if (!waits.some((w) => w.id === id) && left.some((x) => shareFile(all.get(x), all.get(id)))) waits.push({ id, batch: batchOf.get(id).id, file: true });
    const state = ACTIVE.includes(st) ? st : !left.length || st === 'merged' ? 'done' : waits.length ? 'blocked' : 'ready';
    return { id: b.id, name: b.name, issues: b.issues, waits, queued: st === 'queued', session: b.run?.session, branch: b.run?.branch, started: b.run?.started, ended: b.run?.ended, results: b.run?.results, stat: b.run?.stat, retry: retryable(b.run), state };
  });
  const byId = new Map(batches.map((b) => [b.id, b]));
  const row = (i, b) => {
    const r = b?.results?.[i.id];
    const st = !b ? (ISSUE_CLOSED.includes(i.status) ? 'done' : 'out')
      : DROP_AS.includes(i.status) ? 'done' // closed without a fix: nothing of it waits for a merge
        : b.state === 'running' ? (r?.ok ? 'review' : 'running')
        : ['review', 'failed'].includes(b.state) ? (r?.ok ? 'review' : 'failed')
          : isClosed(i.id) ? 'done' : b.state === 'blocked' ? 'blocked' : 'ready';
    return { id: i.id, title: i.title, desc: i.desc, accept: i.accept, needs: i.needs, type: i.type, severity: i.severity, priority: i.priority, area: i.area, files: arr(i.files), depends: arr(i.depends), source: i.source, status: i.status, story: i.story, batch: b?.id || null, state: st, note: r?.note, live: r?.live, commits: r?.commits };
  };
  const put = new Set(arr(t.archive).flatMap((b) => b.issues)); // archived: off the board once closed
  const issues = [
    ...t.batches.flatMap((b) => b.issues.map((id) => row(all.get(id) || { id, title: t.titles?.[id] || id, status: 'fixed' }, byId.get(b.id)))),
    ...[...all.values()].filter((i) => !batchOf.has(i.id) && !(put.has(i.id) && ISSUE_CLOSED.includes(i.status))).sort(rank).map((i) => row(i, null)),
  ];
  return { project: t.project, lang: t.lang, base: t.base, updated: t.updated, batches: batches.map(({ results, ...b }) => b), issues };
}

export function renderPage(team, t = need(team)) {
  const v = view(team, t);
  const data = JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const title = `${v.project} triage`.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return readFileSync(TEMPLATE, 'utf8').replace(/\r\n/g, '\n').replaceAll('__LANG__', v.lang === 'vi' ? 'vi' : 'en').replaceAll('__TITLE__', () => title).replace('"__DATA__"', () => data);
}

const TXT = {
  vi: { open: 'issue đang mở', batches: 'batch', ready: 'Chạy được ngay', blocked: 'Bị chặn', running: 'Đang chạy', review: 'Chờ merge', failed: 'Có lỗi', done: 'Xong', file: 'chung file', res: 'Kết quả', passed: 'đạt', bad: 'chưa đạt', head: '| Batch | Trạng thái | Kết quả | Issue | Chờ |', out: 'Ngoài batch', queued: 'đã xếp hàng', more: 'khác', none: 'nhánh không có kết quả' },
  en: { open: 'open issues', batches: 'batches', ready: 'Ready', blocked: 'Blocked', running: 'Running', review: 'To merge', failed: 'Failed', done: 'Done', file: 'same file', res: 'Results', passed: 'passed', bad: 'not passed', head: '| Batch | State | Result | Issues | Waits for |', out: 'Not in a batch', queued: 'queued', more: 'more', none: 'no result on the branch' },
};
export function summary(team, t = need(team)) {
  const v = view(team, t);
  const x = TXT[v.lang] || TXT.en;
  const open = v.issues.filter((i) => !ISSUE_CLOSED.includes(i.status));
  const cell = (s) => String(s ?? '').replace(/\|/g, '/');
  const by = PRIORITIES.map((p) => `${p} ${open.filter((i) => i.priority === p).length}`).join(' · ');
  const L = [`**${v.project}** · ${open.length} ${x.open} (${by}) · ${v.batches.length} ${x.batches}`, ''];
  const top = open.filter((i) => ['P1', 'P2'].includes(i.priority)).sort(rank);
  for (const i of top.slice(0, 8)) L.push(`- **${i.priority}** ${i.id} (${cell(i.title)}) · ${i.severity || '–'} · ${i.area || '–'}${i.batch ? ` · ${i.batch}` : ''}`);
  if (top.length > 8) L.push(`- +${top.length - 8} ${x.more}`);
  const tally = (b) => {
    if (['ready', 'blocked'].includes(b.state)) return '–';
    const is = v.issues.filter((i) => i.batch === b.id), n = (...s) => is.filter((i) => s.includes(i.state)).length;
    return `${n('review', 'done')}/${is.length} ${x.passed}${n('failed') ? `, ${n('failed')} ${x.bad}` : ''}`;
  };
  L.push('', x.head, '|---|---|---|---|---|');
  for (const b of v.batches) L.push(`| ${b.id} ${cell(b.name)} | ${x[b.state]}${b.queued ? ` (${x.queued})` : ''} | ${tally(b)} | ${b.issues.join(' ')} | ${b.waits.map((w) => (w.batch ? `${w.id} (${w.batch}${w.file ? `, ${x.file}` : ''})` : w.id)).join(', ') || '–'} |`);
  const word = { review: x.passed, failed: x.bad };
  const told = v.issues.filter((i) => word[i.state]);
  if (told.length) L.push('', `${x.res}:`, ...told.map((i) => `- ${i.id} ${word[i.state]}${i.note ? `: ${cell(i.note)}` : ''}${i.commits ? ` (${i.commits.map((c) => c.h).join(', ')})` : ''}`));
  const out = open.filter((i) => !i.batch);
  if (out.length) L.push('', `${x.out}: ${out.map((i) => `${i.id} (${i.story ? `story ${i.story}` : i.type === 'risk' ? 'risk' : i.status})`).join(', ')}`);
  return L.join('\n');
}

// ---- edits ----
const batch = (t, id) => t.batches.find((b) => b.id === id) || fail(`${id}: no such batch`);
const idle = (b) => (ACTIVE.includes(b.run?.state) ? fail(`${b.id} is ${b.run.state}: not changed`) : b);
export const editIssue = (team, id, fn) => withLock(team, () => changeIssue(team, id, fn));
function changeIssue(team, id, fn) {
  const b = readBoard(team).backlog;
  const i = arr(b?.issues).find((x) => x.id === id) || fail(`${id} is not in backlog.json (an issue of a story is changed there)`);
  fn(i);
  const errs = validateBacklog(b);
  if (errs.length) fail(errs.join('; '));
  writeBacklog(team, b); renderTeam(team);
}
const prune = (t) => { t.batches = t.batches.filter((b) => b.issues.length); return t; };
function move(team, t, id, to) {
  const from = t.batches.find((b) => b.issues.includes(id));
  if (from) idle(from);
  const all = issuesOf(team);
  if (!all.has(id) || !plannable(all.get(id))) fail(`${id} is not an open backlog issue`);
  let dest;
  if (to === 'new') { dest = { id: `B${lastId(t) + 1}`, name: all.get(id).area || 'GENERAL', issues: [] }; t.batches.push(dest); }
  else dest = idle(batch(t, to));
  if (dest === from) return [`${id} is already in ${to}`];
  if (from) from.issues = from.issues.filter((x) => x !== id);
  dest.issues = inOrder([...dest.issues, id].map((x) => all.get(x) || { id: x })).map((i) => i.id);
  if (dest.run?.state === 'merged') delete dest.run;
  t.titles[id] = all.get(id).title;
  const clash = t.batches.filter((b) => b !== dest).flatMap((b) => b.issues).filter((x) => all.has(x) && shareFile(all.get(x), all.get(id)));
  return [`${id} → ${dest.id}`, ...(clash.length ? [`warning: ${id} shares a file with ${clash.join(', ')} in another batch: do not run them at the same time`] : [])];
}

// Batches that are over leave the board; their IDs are not used again.
function archive(team, t, ids) {
  const v = view(team, t), open = new Set(v.issues.filter((i) => i.state !== 'done').map((i) => i.batch));
  const over = v.batches.filter((b) => b.state === 'done' && !open.has(b.id)).map((b) => b.id);
  for (const id of ids) { batch(t, id); if (!over.includes(id)) fail(`${id} is not over: not archived`); }
  const go = ids.length ? ids : over;
  if (!go.length) fail('no batch is over');
  t.archive = [...arr(t.archive), ...t.batches.filter((b) => go.includes(b.id)).map((b) => ({ id: b.id, name: b.name, issues: b.issues, session: b.run?.session, branch: b.run?.branch, at: new Date().toISOString() }))];
  t.batches = t.batches.filter((b) => !go.includes(b.id));
  return [`archived ${go.join(' ')}`];
}

// ---- running ----
const slug = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/, '');
// What must be up before these issues can be worked on (an app running, a sign-in, a device), from triage.
export function needsOf(team, b, ids = b.issues) {
  const all = issuesOf(team);
  return ids.map((id) => all.get(id)).filter((i) => i?.needs && !ISSUE_CLOSED.includes(i.status));
}
export function brief(team, t, b) {
  const all = issuesOf(team);
  const main = realpathSync(team);
  // Passed on the branch = still open here until the merge: a retry leaves it out.
  const past = b.run?.results || {};
  const ids = b.issues.filter((id) => all.has(id) && !ISSUE_CLOSED.includes(all.get(id).status) && !past[id]?.ok);
  // A retry: with a tracked .team/ only the batch's branch, or its worktree, has the stories it opened.
  const begun = b.run?.branch ? branchStories(team, t, b) : new Map();
  const groups = storyGroups(ids.map((id) => ({ ...all.get(id), story: begun.get(id)?.key || all.get(id).story })));
  const sub = git(team, ['rev-parse', '--show-prefix']);
  const again = b.run?.session && retryable(b.run);
  const checks = groups.flat().filter((i) => i.type === 'check'), needs = needsOf(team, b, ids);
  return {
    batch: b.id, ...(again ? { send_to: b.run.session } : {}), title: `${b.id} · ${b.name}`.slice(0, 59), name: `batch-${b.id.toLowerCase()}`, branch_name: `batch-${b.id.toLowerCase()}-${slug(b.name)}`.replace(/-+$/, ''), source_branch: t.base, use_worktree: true,
    prompt: [`/technical-team:run batch ${b.id} · ${b.name}: ${groups.map((g) => g.map((i) => i.id).join(' + ')).join(', ')}`, '',
      `First${sub ? `, in \`${sub.replace(/\/$/, '')}\` of this worktree` : ', in this worktree'}: \`node "${SELF}" pull "${main}"\` (the triaged backlog; it may not be committed yet).`,
      `In this order: ${groups.map((g) => g.map((i) => `${i.id} ${i.type} (${i.title})`).join(' + ')).join(' · ')}. Details in \`.team/backlog.json\`.`,
      ...(groups.some((g) => g.length > 1) ? ['Joined by `+` = they change the same file: one story, one ticket, one round of gates (`from-issue` with all of them).'] : []),
      ...(groups.some((g) => g[0].story) ? [`Already in a story, left unfinished by an earlier run: ${groups.filter((g) => g[0].story).map((g) => `${g.map((i) => i.id).join(' + ')} → \`.team/stories/${g[0].story}.json\``).join(', ')}. Resume that story from its \`step\` and \`next\`; no \`from-issue\`, no new story.`] : []),
      ...(needs.length ? [`Before any other work, look whether what they need is there (${needs.map((x) => `${x.id}: ${x.needs}`).join('; ')}). This worktree has no git-ignored files (\`.env\`, builds): an app that needs them runs from \`${dirname(main)}\`, never copy a secret here. That folder has the code without your change: a check can use it, a fix cannot be proved there, so ask the user how to run this branch, or report that part as not run. Something is missing → do the issues that do not need it, then ask the user once for all of it.`] : []),
      ...(checks.length ? [`${checks.map((i) => i.id).join(', ')}: a check, nothing to build → no story, no commit: brief qa in \`QA mode: check\` and report its result. \`checked\` closes it: only when all of its \`accept\` was exercised, whatever came out; a defect it shows is a \`NEW bug\` line. The main point not reached → \`failed — not run: <what, why>\`. A smaller part not reached → \`checked — <result>; not reached: <what>\`, no new check.`] : []),
      ...(checks.length < ids.length ? ['Open every other story with `team-state.mjs from-issue` before any other agent: only an issue in a story is closed by the gates.'] : []),
      'One story failing never stops the next. Commit on this branch after each story, the ID of every issue it fixes in the subject (the user\'s go on the batch covers it): its code, and its `.team/stories/<KEY>.json` when `.team/` is tracked; never `backlog.json`, `TASKS.md`, `ISSUES.md` or a `.team` link. A doc that describes what you changed and is now wrong belongs to the change. No push, no merge.',
      'End your turn only when there is nothing left to do but wait: each end wakes the session that started you. Where the agent tool can run in the foreground, use that, so the turn waits for the agents.',
      'A question for the user: ask it here, once; do not send it to the session that started you.',
      `\`pull\` warns about the base branch → fix that before any work: \`git switch -c <branch> ${t.base}\` when this session has not committed here yet, else stop and say so. Commits of your own from an earlier run of this batch are expected: carry on.`,
      `Only when every story is through, end with a message that has the line \`BATCH ${b.id} DONE <branch> <last commit>\` on its own (a turn that ends earlier, e.g. waiting for an agent, never has that line). Then one line per issue, \`I<n> fixed | checked (a check only) | failed — <the check you ran and its result, or the reason; ≤25 words>\`. Then, only for a bug outside these issues that you saw happen and that hurts someone using the app today, \`NEW bug <file:line> — <who gets what wrong; how you saw it>\`; a security hole or data loss you could not try: the same line, saying so. Nothing else you noticed, no debt, no ideas, nothing only read in the code; none is the normal answer. Never write it in the backlog.`].join('\n'),
    background: `Batch ${b.id} of the ${t.project} triage. Other batches run in parallel in their own worktrees and touch other files; stay inside the files these issues need. The session that started you merges and updates the board.`,
  };
}
function start(team, t, ids) {
  const v = view(team, t);
  const list = ids.includes('all') ? v.batches.filter((b) => ['ready', 'blocked'].includes(b.state)) : ids.map((id) => v.batches.find((b) => b.id === id) || fail(`${id}: no such batch`));
  const briefs = [], lines = [], all = issuesOf(team);
  for (const x of list) {
    const b = batch(t, x.id);
    // Never run, yet an issue has a story no earlier run left: somebody works on it (`fix I<n>`), a second session would too.
    const taken = x.state !== 'ready' || b.run?.session ? [] : b.issues.map((id) => all.get(id)).filter((i) => i?.story && !ISSUE_CLOSED.includes(i.status) && !arr(t.resume).includes(i.id));
    if (taken.length) lines.push(`${b.id} not started: ${taken.map((i) => `${i.id} (story ${i.story})`).join(', ')} already in work outside this batch. Finish it there and \`plan\` again, or \`reset ${b.id}\` to let the batch resume it`);
    else if (x.state === 'ready' || retryable(b.run)) { briefs.push(brief(team, t, b)); for (const i of needsOf(team, b)) lines.push(`${b.id} needs first (${i.id}): ${i.needs}`); }
    else if (x.state === 'blocked') { b.run = { state: 'queued' }; lines.push(`${b.id} queued: waits for ${x.waits.map((w) => w.id).join(', ')}`); }
    else lines.push(`${b.id} is ${x.state}: not started`);
  }
  const dirty = (git(team, ['status', '--porcelain', '--untracked-files=no']) || '').split('\n').filter((l) => l && !/(^|[\s/"])\.team\//.test(l));
  if (briefs.length && dirty.length) lines.push(`warning: ${dirty.length} uncommitted file(s) outside .team/ are not in the batches' worktrees`);
  return [...lines, ...(briefs.length ? [JSON.stringify(briefs, null, 2)] : [])];
}
// What the batch did, from git: the commits that name an issue or write its story, and the size of the diff.
function gitWork(team, t, b, home) {
  const br = b.run.branch;
  const log = br && t.base ? git(team, ['log', '--reverse', '--no-merges', '--name-only', '--format=%x01%h%x02%s', `${t.base}..${br}`]) : null;
  if (log == null) return { by: {}, stat: null };
  const by = {}, all = log.split('\x01').filter(Boolean).map((c) => { const [head, ...files] = c.split('\n'); const [h, s] = head.split('\x02'); return { h, s, files }; });
  for (const c of all) for (const i of b.issues) if (new RegExp(`\\b${i}\\b`).test(c.s) || c.files.some((f) => f.endsWith(`stories/${home.get(i)?.key || i}.json`))) (by[i] ||= []).push({ h: c.h, s: c.s.slice(0, 100) });
  const rows = (git(team, ['diff', '--numstat', `${t.base}...${br}`]) || '').split('\n').map((l) => l.split('\t')).filter((x) => x[2] && !/(^|\/)\.team\//.test(x[2]));
  const sum = (k) => rows.reduce((n, x) => n + (Number(x[k]) || 0), 0);
  return { by, stat: { commits: all.length, files: rows.length, add: sum(0), del: sum(1) } };
}
// issue → the story that holds it on the batch's branch: a story the branch changed, or one named after an issue of the batch.
function storiesOn(team, t, b) {
  const br = b.run.branch, dir = `./${basename(resolve(team))}/stories`, home = new Map();
  if (!br) return home;
  const changed = (t.base && git(team, ['diff', '--name-only', '--diff-filter=d', `${t.base}...${br}`, '--', dir]) || '').split('\n').filter((f) => f.endsWith('.json')).map((f) => basename(f, '.json'));
  for (const key of uniq([...b.issues, ...changed])) {
    let s = null;
    try { s = JSON.parse(git(team, ['show', `${br}:${dir}/${key}.json`])); } catch { /* not on the branch */ }
    for (const i of arr(s?.issues)) if (b.issues.includes(i.id)) home.set(i.id, s);
  }
  return home;
}
// The .team/ of the worktree where the batch's session works.
export function worktreeTeam(team, branch) {
  const w = (git(team, ['worktree', 'list', '--porcelain']) || '').split('\n\n').find((x) => x.split('\n').includes(`branch refs/heads/${branch}`));
  return w ? join(w.split('\n')[0].slice(9), git(team, ['rev-parse', '--show-prefix']) || '', basename(resolve(team))) : null;
}
// The same, with what the session has not committed yet.
function branchStories(team, t, b) {
  const own = worktreeTeam(team, b.run.branch), home = storiesOn(team, t, b);
  if (own && existsSync(own)) for (const s of readBoard(own).stories) for (const i of arr(s.data?.issues)) if (b.issues.includes(i.id)) home.set(i.id, s.data);
  return home;
}
// Each issue's result. `live` = the batch still runs: what is committed counts as passed, the rest shows where it is.
function readResults(team, t, b, notes, live) {
  // A check has no gate to close it: `checked: …`, all it asks for was looked at, does.
  for (const [i, x] of issuesOf(team)) if (!live && b.issues.includes(i) && x.type === 'check' && !x.story && !ISSUE_CLOSED.includes(x.status) && /^checked\b/i.test(notes[i] || '')) editIssue(team, i, (y) => { y.status = 'verified'; y.closed = today(); });
  const all = issuesOf(team), home = storiesOn(team, t, b), { by, stat } = gitWork(team, t, b, home);
  const own = live && b.run.branch ? worktreeTeam(team, b.run.branch) : null;
  const working = own ? new Map(readBoard(own).stories.flatMap((s) => arr(s.data?.issues).map((i) => [i.id, s.data]))) : new Map();
  const out = {};
  for (const i of b.issues) {
    const s = home.get(i);
    // Closed here without a fix: the branch does not know it.
    const x = DROP_AS.includes(all.get(i)?.status) ? all.get(i) : arr(s?.issues).find((y) => y.id === i) || all.get(i);
    const ok = !!x && ISSUE_CLOSED.includes(x.status), now = working.get(i);
    const was = b.run.results?.[i];
    const said = (notes[i] || '').replace(/^(checked|fixed|failed)\s*[:—–-]\s*/i, '');
    const note = said || (ok ? (was?.ok && was.note) || (DROP_AS.includes(x.status) ? x.status : '') : live ? now?.next : s ? `story ${s.status}${s.next ? `: ${s.next}` : ''}` : (TXT[t.lang] || TXT.en).none);
    out[i] = { ok, ...(live && !ok ? { live: now ? storyStatus(now) : 'todo' } : {}), ...(note ? { note: note.slice(0, 300) } : {}), ...(by[i] ? { commits: by[i] } : {}) };
  }
  b.run.results = out;
  if (stat) b.run.stat = stat;
  return Object.entries(out).map(([i, r]) => `${i} ${r.ok ? 'ok' : r.live || 'open'}${r.note ? ` — ${r.note}` : ''}${r.commits ? ` (${r.commits.map((c) => c.h).join(' ')})` : ''}`);
}
function collect(team, t, id, branch, notes, live = false) {
  const b = batch(t, id);
  if (!ACTIVE.includes(b.run?.state)) fail(`${id} was not running`);
  if (live && b.run.state !== 'running') fail(`${id} is ${b.run.state}: nothing is running`);
  if (branch) b.run.branch = branch;
  const lines = readResults(team, t, b, notes, live);
  const got = Object.values(b.run.results), good = got.filter((r) => r.ok).length;
  if (live) return [`${id} running: ${good}/${b.issues.length} closed`, ...lines];
  Object.assign(b.run, { state: got.some((r) => r.ok) ? 'review' : 'failed', ended: new Date().toISOString() });
  if (b.run.branch && t.base) {
    const n = b.run.stat?.commits;
    lines.push(n == null ? `warning: branch ${b.run.branch} not found` : `${n} commit(s) on ${b.run.branch}`);
    const home = storiesOn(team, t, b), board = issuesOf(team);
    if (n === 0 && b.issues.some((i) => b.run.results[i].ok && !DROP_AS.includes(board.get(i)?.status))) lines.push('warning: issues are closed but the branch has no commit');
    const loose = b.issues.filter((i) => b.run.results[i].commits && !b.run.results[i].ok && !home.has(i) && !board.get(i)?.story);
    if (loose.length) lines.push(`warning: ${loose.join(' ')} has commits but is in no story, so no gate closed it: ask that session to run it as \`from-issue\` before you merge`);
  }
  if (settle(team, b)) return [`${id} done: nothing to merge`, ...lines];
  return [`${id} ${b.run.state}: ${good}/${b.issues.length} closed`, ...lines];
}
// Only checks, no commit: there is nothing to merge, so the batch is over.
function settle(team, b) {
  const all = issuesOf(team), over = (i) => !all.has(i) || DROP_AS.includes(all.get(i).status);
  if (['review', 'failed'].includes(b.run?.state) && b.run.stat?.commits === 0 && b.issues.every(over)) { b.run.state = 'merged'; return true; }
  return false;
}
// An issue that now has its story (merged from a batch's branch) leaves the backlog.
const sync = (team) => withLock(team, () => dropMoved(team));
function dropMoved(team) {
  const b = readBoard(team);
  if (!b.backlog) return [];
  const inStory = new Set(b.stories.flatMap((s) => arr(s.data?.issues).map((i) => i.id)));
  const gone = b.backlog.issues.filter((i) => inStory.has(i.id)).map((i) => i.id);
  // Closed by the user while its story was still on the branch: closed there too.
  const open = new Set(b.stories.flatMap((s) => arr(s.data?.issues).filter((i) => !ISSUE_CLOSED.includes(i.status)).map((i) => i.id)));
  for (const i of b.backlog.issues) if (open.has(i.id) && DROP_AS.includes(i.status)) dropIssue(team, i.id, i.status);
  if (gone.length) { b.backlog.issues = b.backlog.issues.filter((i) => !inStory.has(i.id)); writeBacklog(team, b.backlog); }
  renderTeam(team);
  return gone;
}
// Unfinished issues whose story was begun are not in the backlog any more: `plan` keeps them by this list.
const keepBegun = (t, all, ids) => { t.resume = uniq([...arr(t.resume), ...ids.filter((i) => all.get(i)?.story && !ISSUE_CLOSED.includes(all.get(i).status))]); };
// A shared (git-ignored) .team/ says `fixed` before the code is merged: only the run record knows it is not.
function reset(team, t, id, discard) {
  const b = batch(t, id), all = issuesOf(team);
  const fixed = b.issues.filter((i) => all.get(i)?.status === 'fixed');
  if (!ACTIVE.includes(b.run?.state) || (!fixed.length && !discard)) {
    delete b.run;
    keepBegun(t, all, b.issues);
    return [`${id} reset`];
  }
  if (b.run.branch && git(team, ['merge-base', '--is-ancestor', b.run.branch, 'HEAD']) != null && b.run.stat?.commits) fail(`${b.run.branch} is merged here: use \`merged ${id}\``);
  if (!discard) fail(`${id}: ${fixed.join(' ')} fixed but not merged. Merge the branch (\`merged ${id}\`), or \`reset ${id} --discard\` to throw the work away and reopen them`);
  const back = withLock(team, () => {
    const board = readBoard(team), out = [];
    for (const { file, data: s } of board.stories) {
      const mine = arr(s?.issues).filter((i) => b.issues.includes(i.id) && !DROP_AS.includes(i.status));
      if (!mine.length) continue;
      for (const { ticket, closed, ...i } of mine) { board.backlog.issues = [...board.backlog.issues.filter((x) => x.id !== i.id), { ...i, status: 'open' }]; out.push(i.id); }
      s.issues = s.issues.filter((i) => !mine.includes(i));
      if (s.issues.length) writeStory(team, s); else unlinkSync(file);
    }
    writeBacklog(team, board.backlog); renderTeam(team);
    return out;
  });
  delete b.run;
  return [`${id} reset${back.length ? `; open again: ${back.join(' ')}` : ''}`];
}
function merged(team, t, id, squashed) {
  const b = batch(t, id);
  if (!['review', 'failed'].includes(b.run?.state)) fail(`${id} is not waiting for a merge (collect it first)`);
  if (!squashed) {
    if (!b.run.branch) fail(`${id} has no branch recorded: collect ${id} --branch <name>`);
    if (git(team, ['merge-base', '--is-ancestor', b.run.branch, 'HEAD']) == null) fail(`${b.run.branch} is not merged into the current branch (a squash merge: add --squashed)`);
  }
  const before = new Set(view(team, t).batches.filter((x) => x.state === 'ready').map((x) => x.id));
  const gone = sync(team);
  b.run.state = 'merged';
  // What did not pass goes on in a batch of its own: this one is done, and an issue already in a story is not in the backlog any more.
  const all = issuesOf(team);
  const left = b.issues.filter((i) => all.has(i) && !ISSUE_CLOSED.includes(all.get(i).status));
  let rest;
  if (left.length) {
    rest = { id: `B${lastId(t) + 1}`, name: b.name, issues: left };
    b.issues = b.issues.filter((i) => !left.includes(i));
    for (const i of left) delete b.run.results?.[i];
    t.batches.push(rest);
    keepBegun(t, all, left);
  }
  const v = view(team, t);
  const out = [`${id} merged${gone.length ? `; off the backlog: ${gone.join(' ')}` : ''}`];
  if (rest) out.push(`not passed: ${left.join(' ')} → ${rest.id}, a new batch (\`run ${rest.id}\`)`);
  const next = v.batches.filter((x) => x.state === 'ready' && !before.has(x.id) && x.id !== rest?.id);
  if (next.length) out.push(`now ready: ${next.map((x) => `${x.id}${x.queued ? ' (queued by the user: run it now)' : ''}`).join(', ')}`);
  return out;
}

// A session started from a card may get a worktree cut from another branch than the board's base.
function baseWarning(main, own) {
  const base = loadTriage(main)?.base;
  if (!base) return [];
  if (git(own, ['merge-base', '--is-ancestor', base, 'HEAD']) == null) return [`warning: this worktree is not based on ${base}, the board's base branch`];
  const n = Number(git(own, ['rev-list', '--count', `${base}..HEAD`]));
  return n ? [`warning: ${n} commit(s) here are not in ${base}: fine on a retry, else the worktree was cut from another branch`] : [];
}
export function pull(main, own) {
  if (!existsSync(join(main, 'backlog.json'))) fail(`${main}: no backlog.json`);
  const warn = baseWarning(main, own);
  if (!existsSync(own)) { symlinkSync(realpathSync(main), own, 'dir'); return [...warn, `${own} → ${main} (shared board: never commit the link)`]; }
  if (realpathSync(main) === realpathSync(own)) return [...warn, 'this folder already uses that board'];
  writeFileSync(join(own, 'backlog.json'), readFileSync(join(main, 'backlog.json')));
  const gone = sync(own);
  return [...warn, `backlog copied from ${main}${gone.length ? ` (already in a story here: ${gone.join(' ')})` : ''}; leave it out of the commits`];
}

// ---- commands ----
const EDITS = ['name', 'move', 'priority', 'close', 'reset'];
export function exec(team, argv, part = false) {
  const pos = [], opt = { note: {} };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (['--squashed', '--discard'].includes(a)) opt[a.slice(2)] = true;
    else if (a === '--note') { const [, k, w] = String(argv[++i]).match(/^(I\d+)=([\s\S]*)$/) || fail('--note I5=<words>'); opt.note[k] = w; }
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? fail(`${a}: value missing`);
    else pos.push(a);
  }
  const [cmd] = argv;
  if (cmd === 'plan') {
    const max = opt.max ? Number(opt.max) : MAX_BATCH;
    if (!Number.isInteger(max) || max < 1) fail('--max: a whole number from 1');
    if (opt.lang && !TXT[opt.lang]) fail('--lang: vi or en');
    const { t, notes } = plan(team, { ...opt, max });
    return [...notes.map((n) => `warning: ${n}`), summary(team, t), '', `page: ${pagePath(team)}`];
  }
  if (cmd === 'pull') return pull(pos[0] || fail('pull <main .team>'), team);
  const t = need(team);
  if (cmd === 'summary') return [summary(team, t)];
  if (cmd === 'apply') {
    const lines = pos.map((l) => l.trim().split(/\s+/));
    for (const l of lines) if (![...EDITS, 'run'].includes(l[0])) fail(`apply: "${l.join(' ')}" is not ${[...EDITS, 'run'].join(', ')}`);
    const runs = uniq(lines.filter((l) => l[0] === 'run').flatMap((l) => l.slice(1)));
    // `move … new` may create the batch that `run` names; otherwise an unknown one stops here, before any edit.
    if (!lines.some((l) => l[0] === 'move' && l.at(-1) === 'new')) for (const id of runs) if (id !== 'all') batch(t, id);
    // A batch the edits emptied goes away only after the last one: a later line may move an issue into it.
    const out = lines.filter((l) => l[0] !== 'run').flatMap((l) => exec(team, l, true));
    const now = prune(need(team));
    save(team, now);
    const gone = runs.filter((id) => t.batches.some((b) => b.id === id) && !now.batches.some((b) => b.id === id)), left = runs.filter((id) => !gone.includes(id));
    if (gone.length) out.push(`${gone.join(' ')} emptied by the moves: not started`);
    return left.length ? [...out, ...exec(team, ['run', ...left])] : out;
  }
  let out;
  if (cmd === 'render') out = [`page: ${pagePath(team)}`];
  else if (cmd === 'published') { t.page = pos[0] || fail('published <url or slug>'); out = [`page at ${t.page}`]; }
  else if (cmd === 'name') { batch(t, pos[0]).name = pos.slice(1).join(' ').slice(0, 40) || fail('name <B> <words>'); out = [`${pos[0]}: ${batch(t, pos[0]).name}`]; }
  else if (cmd === 'move') {
    if (pos.length < 2) fail('move <I…> <B|new>');
    // Several issues to `new` share one new batch.
    let to = pos.at(-1);
    out = pos.slice(0, -1).flatMap((id) => { const r = move(team, t, id, to); if (to === 'new') to = t.batches.find((b) => b.issues.includes(id)).id; return r; });
  }
  else if (cmd === 'priority') { if (!PRIORITIES.includes(pos[1])) fail(`priority <I> <${PRIORITIES.join('|')}>`); editIssue(team, pos[0], (i) => { i.priority = pos[1]; }); out = [`${pos[0]} ${pos[1]}`]; }
  else if (cmd === 'close') {
    if (!DROP_AS.includes(pos[1])) fail(`close <I> <${DROP_AS.join('|')}>`);
    const b = t.batches.find((x) => x.issues.includes(pos[0]));
    if (b?.run?.state === 'running') fail(`${b.id} is running: not changed`);
    editIssue(team, pos[0], (i) => { i.status = pos[1]; i.closed = today(); });
    if (b?.run?.results?.[pos[0]]) b.run.results[pos[0]] = { ok: true, note: (pos[1] === 'verified' && b.run.results[pos[0]].note) || pos[1] }; // what was checked stays readable
    if (b) settle(team, b);
    out = [`${pos[0]} ${pos[1]}`];
  }
  else if (cmd === 'archive') out = archive(team, t, pos);
  else if (cmd === 'reset') out = reset(team, t, pos[0], opt.discard);
  else if (cmd === 'run') out = start(team, t, pos.length ? pos : fail('run <B…|all>'));
  else if (cmd === 'running') {
    const b = batch(t, pos[0]);
    if (ACTIVE.includes(b.run?.state) && !retryable(b.run)) fail(`${b.id} is already ${b.run.state}`);
    b.run = { state: 'running', session: opt.session || fail('--session <id>'), ...(opt.branch || b.run?.branch ? { branch: opt.branch || b.run.branch } : {}), started: new Date().toISOString(),
      // a retry keeps what already passed
      ...(b.run?.results ? { results: Object.fromEntries(Object.entries(b.run.results).filter(([, r]) => r.ok)) } : {}) };
    out = [`${b.id} running in ${opt.session}`];
  }
  else if (cmd === 'collect') out = collect(team, t, pos[0], opt.branch, opt.note);
  else if (cmd === 'progress') out = collect(team, t, pos[0], opt.branch, opt.note, true);
  else if (cmd === 'merged') out = merged(team, t, pos[0], opt.squashed);
  else fail(`unknown command ${cmd || ''}: plan summary render name move priority close run running progress collect merged archive reset apply published pull`);
  save(team, part ? t : prune(t));
  return out;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(SELF)) {
  const argv = process.argv.slice(2);
  const k = argv.indexOf('--team');
  const team = k >= 0 ? argv.splice(k, 2)[1] : '.team';
  try { console.log(exec(team, argv).join('\n')); } catch (x) { console.error(String(x.message || x)); process.exit(1); }
}
