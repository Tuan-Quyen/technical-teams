#!/usr/bin/env node
// The technical team's board. JSON is the source of truth, one file per story:
//   .team/stories/<KEY>.json  a story (epic): its run state (step, next, round, gates, verdicts, findings, questions,
//                             decisions), its tickets[] and the issues[] that belong to it
//   .team/backlog.json        nextIssue, the sprint, issues with no story (escaped bugs, risks)
//   .team/archive/<S>.jsonl   one line per ticket / issue closed, finding left unfixed, in sprint <S> (written at sprint close)
//   .team/work/<KEY>.md       the story's document; moved to archive/ when the story is done (every render)
//   .team/TASKS.md, ISSUES.md views generated from the JSON; nobody edits them
// Statuses are the hooks' (hooks/guard.mjs): a spawn, a Handoff or a gate's verdict moves them. A write by an
// agent that changes a status is refused (checkWrite). Used by the hook, the orchestrator's shell and the tests:
//   node tools/team-state.mjs render [<.team>]            → rewrite TASKS.md and ISSUES.md
//   node tools/team-state.mjs check [<.team>]             → schema + plan rules of every story and the backlog (exit 1)
//   node tools/team-state.mjs report [<.team>] [--json]   → standup: done / doing / blocked / stalled, sprint progress, signals
//   node tools/team-state.mjs drift [<.team>] [--json]    → board vs its views and git (exit 1 on drift)
//   node tools/team-state.mjs from-issue <I<n>…> [<.team>]  → a one-ticket story for issues with no story (several: they share a file)
//   node tools/team-state.mjs close-sprint [<.team>] [--delete] → archive (or delete) closed work, next sprint current
//   node tools/team-state.mjs accept <KEY> <gate> [<.team>] → the user accepts a gate's `PASS (not run: …)` as PASS
//   node tools/team-state.mjs drop <KEY> <not-a-bug|wontfix|duplicate|verified> [<.team>] → the user ends a story with nothing to fix
//   node tools/team-state.mjs merge-backlog [<.team>]     → during a git merge: backlog.json merged by issue ID, the views rendered, all staged
//   node tools/team-state.mjs migrate [<.team>] [--write] → items/ + TASKS.md + ISSUES.md (≤0.43) to stories/ + backlog
//   node tools/team-state.mjs triggers [--diff] [<file...>] [--team <.team>] → which gates and agents the files call for
//   node tools/team-state.mjs docs [<.team>]              → the hand-written documents: sections, sizes, dead paths (exit 1)
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync, rmdirSync, appendFileSync } from 'node:fs';
import { join, basename, dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROUND_CAP = 3;
export const KEY_RE = /^[A-Z][A-Z0-9]{1,5}$/;
export const AREA_RE = /^[A-Z][A-Z0-9-]{0,23}$/;
export const FINDING_ID_RE = /^F[1-9][0-9]*$/;
export const ISSUE_ID_RE = /^I[1-9][0-9]*$/;
export const TICKET_STATUSES = ['todo', 'doing', 'blocked', 'done', 'dropped'];
// A story ends without a fix (no bug, won't fix, a duplicate, checked and fine) only on the user's word: `team-state.mjs drop`.
export const DROP_AS = ['not-a-bug', 'wontfix', 'duplicate', 'verified'];
// in-progress and fixed are the hooks' (a ticket starts or is done); the rest are qa's triage calls.
export const ISSUE_STATUSES = ['new', 'open', 'needs-info', 'in-progress', 'fixed', 'duplicate', 'not-a-bug', 'wontfix', 'verified'];
export const ISSUE_AGENT_STATUSES = ['new', 'open', 'needs-info', 'duplicate', 'not-a-bug', 'wontfix'];
export const ISSUE_CLOSED = ['fixed', 'duplicate', 'not-a-bug', 'wontfix', 'verified'];
// check = nothing to build: a live check or an audit. It has no story and no gate; the batch that looked at all of its `accept` closes it as `verified`.
export const ISSUE_TYPES = ['bug', 'enhancement', 'debt', 'risk', 'check'];
export const SEVERITIES = ['blocker', 'critical', 'major', 'minor', 'trivial'];
export const PRIORITIES = ['P1', 'P2', 'P3'];
export const BUILDERS = ['developer', 'dba', 'devops'];
export const GATES = ['code-reviewer', 'security', 'dba', 'qa'];
export const FINDING_SEVERITIES = ['blocker', 'critical', 'major', 'minor'];
// open → fixed, or fixed → reopened → fixed …; open → challenged (the fixer's evidence, once) → rejected or back to open.
export const FINDING_STATUSES = ['open', 'fixed', 'reopened', 'challenged', 'deferred', 'rejected'];
export const FINDING_CLOSED = ['fixed', 'deferred', 'rejected'];
export const LIMITS = { titleWords: 8, title: 60, desc: 25, next: 30, detail: 40, notes: 5, line: 300, story: 20000, scope: 40 };
export const STALL_HOURS = 24;
export const SCAN_DAYS = 90;

const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const str = (v) => typeof v === 'string';
const arr = (v) => (Array.isArray(v) ? v : []);
// The user's date, not UTC's: a ticket closed at 01:00 in Hanoi closes today.
export const today = (now = Date.now()) => { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const cell = (s, n = 80) => String(s ?? '–').replace(/\|/g, '/').replace(/\s+/g, ' ').trim().slice(0, n) || '–';
const role = (agentType) => String(agentType || '').replace(/^technical-team:team-/, '');

// A short key for IDs, readable as the slug, never one taken; null when none is free (never a digit suffix):
// first word (4, then 6 letters), then fewer letters of it plus the rest (cart-charges → CARTCH, cart-chosen → CARCHO).
export const deriveKey = (slug, taken = new Set()) => {
  const [first = '', ...rest] = String(slug).split('-').map((w) => w.replace(/[^a-z0-9]/gi, '')).filter(Boolean);
  const tail = rest.join('');
  const tries = [first.slice(0, 4), first.slice(0, 6)];
  for (let i = Math.min(4, first.length); i >= 1 && tail; i--) tries.push(first.slice(0, i) + tail.slice(0, 6 - i));
  return tries.map((k) => k.toUpperCase().replace(/^([0-9]+)(.*)$/, '$2$1').slice(0, 6)).find((k) => KEY_RE.test(k) && !taken.has(k)) || null;
};

export const label = (story) => `[${AREA_RE.test(story.area || '') ? story.area : story.key}] ${story.key}`;
export const openBlocking = (story) => arr(story.findings).filter((f) => f.blocking && !FINDING_CLOSED.includes(f.status));
export const isCapped = (story) => (story.round || 0) >= ROUND_CAP && openBlocking(story).length > 0;
export const storyKeyOf = (ticketId) => (String(ticketId).match(/^([A-Z][A-Z0-9]{1,5})-T\d+$/) || [])[1] || null;
// A story's status is derived from its tickets: any blocked → blocked, all done or dropped → done, any doing → doing, else todo.
export const storyStatus = (s) => {
  const t = arr(s.tickets).map((x) => x.status);
  if (!t.length) return 'todo';
  if (t.includes('blocked')) return 'blocked';
  if (t.every((x) => x === 'done' || x === 'dropped')) return 'done';
  return t.includes('doing') || t.includes('done') ? 'doing' : 'todo';
};

// ---- schema ----
function titleOk(req, v, at) { req(str(v) && v.length <= LIMITS.title && words(v) <= LIMITS.titleWords, `${at}title: ≤${LIMITS.titleWords} words, ≤${LIMITS.title} chars`); }
function descOk(req, v, at) { req(v == null || (str(v) && words(v) <= LIMITS.desc), `${at}desc: ≤${LIMITS.desc} words`); }

export function validateIssue(i, at = '') {
  const e = [];
  const req = (c, m) => { if (!c) e.push(`${at}${m}`); };
  if (!i || typeof i !== 'object') return [`${at}must be an object`];
  req(str(i.id) && ISSUE_ID_RE.test(i.id), 'id: I<n>');
  titleOk(req, i.title, ''); descOk(req, i.desc, '');
  req(ISSUE_TYPES.includes(i.type), `type: one of ${ISSUE_TYPES.join(', ')}`);
  req(i.severity == null || SEVERITIES.includes(i.severity), `severity: one of ${SEVERITIES.join(', ')}`);
  req(i.priority == null || PRIORITIES.includes(i.priority), `priority: one of ${PRIORITIES.join(', ')}`);
  req(i.area == null || (str(i.area) && AREA_RE.test(i.area)), 'area: capitals (CART, USER-AUTH)');
  req(ISSUE_STATUSES.includes(i.status), `status: one of ${ISSUE_STATUSES.join(', ')}`);
  req(i.source == null || (str(i.source) && words(i.source) <= 8), 'source: ≤8 words');
  req(i.ticket == null || storyKeyOf(i.ticket), 'ticket: <KEY>-T<n>');
  for (const k of ['files', 'depends']) req(i[k] == null || (Array.isArray(i[k]) && i[k].every((x) => str(x) && (k === 'files' ? x.trim() : ISSUE_ID_RE.test(x) && x !== i.id))), `${k}: a list of ${k === 'files' ? 'paths' : 'other issue IDs'}`);
  req(i.accept == null || (str(i.accept) && words(i.accept) <= LIMITS.desc), `accept: ≤${LIMITS.desc} words`);
  req(i.needs == null || (str(i.needs) && words(i.needs) <= LIMITS.desc), `needs: ≤${LIMITS.desc} words`);
  for (const k of ['seen', 'hurts']) req(i[k] == null || (str(i[k]) && words(i[k]) <= LIMITS.desc), `${k}: ≤${LIMITS.desc} words`);
  req(i.escaped == null || KEY_RE.test(i.escaped), 'escaped: the closed story key it escaped from');
  return e;
}

export function validateStory(s, file = '') {
  const e = [];
  const req = (c, m) => { if (!c) e.push(m); };
  if (!s || typeof s !== 'object' || Array.isArray(s)) return ['story must be a JSON object'];
  req(s.v === 2, 'v must be 2');
  req(str(s.key) && KEY_RE.test(s.key), 'key: 2-6 capitals or digits, first a capital (CART, I7)');
  if (file && str(s.key)) req(basename(file, '.json') === s.key, `file name must be ${s.key}.json`);
  titleOk(req, s.title, ''); descOk(req, s.desc, '');
  req(s.area == null || (str(s.area) && AREA_RE.test(s.area)), 'area: capitals (CART, USER-AUTH)');
  req(['todo', 'doing', 'blocked', 'done'].includes(s.status), 'status: todo, doing, blocked or done (derived from the tickets)');
  req(s.step == null || (str(s.step) && s.step.length <= 40), 'step: short name of the current step');
  req(s.next == null || (str(s.next) && words(s.next) <= LIMITS.next), `next: ≤${LIMITS.next} words`);
  req(Number.isInteger(s.round ?? 0) && (s.round ?? 0) >= 0, 'round: a whole number from 0');
  req(s.gates == null || (Array.isArray(s.gates) && s.gates.every((g) => GATES.includes(g))), `gates: a list of ${GATES.join(', ')}`);
  req(s.skip == null || (Array.isArray(s.skip) && s.skip.every((g) => GATES.includes(g) && g !== 'code-reviewer')), 'skip: gates the user turned off (-qa); never code-reviewer');
  req(s.suggest == null || (Array.isArray(s.suggest) && s.suggest.every((a) => TRIGGER_AGENTS.includes(a))), `suggest: a list of ${TRIGGER_AGENTS.join(', ')}`);
  if (s.contract != null) {
    const c = s.contract;
    req(typeof c === 'object' && !Array.isArray(c), 'contract: {scope, accept, out}');
    req(str(c?.scope) && words(c.scope) <= LIMITS.scope, `contract.scope: ≤${LIMITS.scope} words`);
    req(Array.isArray(c?.accept) && c.accept.length > 0 && c.accept.every((a) => str(a) && words(a) <= 25), 'contract.accept: the acceptance tests (path::name or a check, ≤25 words each), at least one');
    req(c?.out == null || (Array.isArray(c.out) && c.out.every((a) => str(a) && words(a) <= 15)), 'contract.out: what is out of scope (≤15 words each)');
  }
  req(s.verdicts == null || (typeof s.verdicts === 'object' && !Array.isArray(s.verdicts)), 'verdicts: {gate: {v, round}}');
  req(s.folders == null || (Array.isArray(s.folders) && s.folders.every(str)), 'folders: a list of paths');
  for (const k of ['questions', 'decisions', 'notes', 'findings', 'tickets', 'issues']) req(s[k] == null || Array.isArray(s[k]), `${k}: an array`);
  req(arr(s.decisions).every((d) => d?.skip == null || (d.skip === 'design-options' && d.by === 'user' && str(d.text) && d.text.trim())), 'decisions: skip is "design-options", by "user", with their words in text');
  req(arr(s.notes).length <= LIMITS.notes, `notes: ≤${LIMITS.notes}`);
  const fids = new Set();
  for (const [n, f] of arr(s.findings).entries()) {
    const at = `findings[${n}]${f?.id ? ` ${f.id}` : ''}: `;
    if (!f || typeof f !== 'object') { e.push(`${at}must be an object`); continue; }
    req(str(f.id) && FINDING_ID_RE.test(f.id) && !fids.has(f.id), `${at}id F<n>, unique in the story`); fids.add(f.id);
    titleOk(req, f.title, at);
    req(GATES.includes(f.by), `${at}by one of ${GATES.join(', ')}`);
    req(FINDING_SEVERITIES.includes(f.severity), `${at}severity one of ${FINDING_SEVERITIES.join(', ')}`);
    req(typeof f.blocking === 'boolean', `${at}blocking true or false`);
    req(FINDING_STATUSES.includes(f.status), `${at}status one of ${FINDING_STATUSES.join(', ')}`);
    req(!f.blocking || (str(f.test) && f.test.trim().length >= 3), `${at}a blocking finding needs test (failing test path::name or a repro command)`);
    req(f.owner == null || storyKeyOf(f.owner) === s.key, `${at}owner: a ticket of this story`);
    req(f.detail == null || (str(f.detail) && words(f.detail) <= LIMITS.detail), `${at}detail ≤${LIMITS.detail} words`);
    req(f.status !== 'challenged' || (str(f.challenge) && f.challenge.trim()), `${at}a challenged finding needs challenge (the fixer's evidence)`);
  }
  const tids = new Set();
  for (const [n, t] of arr(s.tickets).entries()) {
    const at = `tickets[${n}]${t?.id ? ` ${t.id}` : ''}: `;
    if (!t || typeof t !== 'object') { e.push(`${at}must be an object`); continue; }
    req(str(t.id) && storyKeyOf(t.id) === s.key && !tids.has(t.id), `${at}id ${s.key}-T<n>, unique`); tids.add(t.id);
    titleOk(req, t.title, at); descOk(req, t.desc, at);
    req(BUILDERS.includes(t.owner), `${at}owner one of ${BUILDERS.join(', ')}`);
    req(TICKET_STATUSES.includes(t.status), `${at}status one of ${TICKET_STATUSES.join(', ')}`);
    req(t.priority == null || PRIORITIES.includes(t.priority), `${at}priority one of ${PRIORITIES.join(', ')}`);
    for (const k of ['files', 'depends', 'acs', 'outside']) req(t[k] == null || (Array.isArray(t[k]) && t[k].every(str)), `${at}${k}: a list of strings`);
  }
  for (const [n, i] of arr(s.issues).entries()) e.push(...validateIssue(i, `issues[${n}]${i?.id ? ` ${i.id}` : ''}: `));
  req(JSON.stringify(s).length <= LIMITS.story, `story over ${LIMITS.story} chars: split it, close findings, drop detail`);
  return e;
}

export function validateBacklog(b) {
  const e = [];
  const req = (c, m) => { if (!c) e.push(m); };
  if (!b || typeof b !== 'object' || Array.isArray(b)) return ['backlog must be a JSON object'];
  req(b.v === 2, 'v must be 2');
  req(Number.isInteger(b.nextIssue) && b.nextIssue >= 1, 'nextIssue: the next I<n> number');
  const sp = (x, k) => req(x == null || (typeof x === 'object' && /^S[1-9][0-9]*$/.test(x.id || '') && (x.start == null || /^\d{4}-\d\d-\d\d$/.test(x.start)) && (x.end == null || /^\d{4}-\d\d-\d\d$/.test(x.end))), `sprint.${k}: {id: S<n>, goal, start, end (YYYY-MM-DD)}`);
  req(b.sprint == null || typeof b.sprint === 'object', 'sprint: {current, next}');
  sp(b.sprint?.current, 'current'); sp(b.sprint?.next, 'next');
  req(Array.isArray(b.issues), 'issues: an array');
  for (const [n, i] of arr(b.issues).entries()) e.push(...validateIssue(i, `issues[${n}]${i?.id ? ` ${i.id}` : ''}: `));
  return e;
}

// The story's spec, work/<KEY>.md; '' when there is none.
export const specText = (team, key) => { const f = join(team, 'work', `${key}.md`); return existsSync(f) ? readFileSync(f, 'utf8') : ''; };

// Plan rules on a story's tickets (warnings): files, dependencies that exist, no cycle, no file overlap in a parallel group, every AC of
// the spec (`spec`, '' = none) in a ticket that is not dropped.
export function planProblems(s, spec = '') {
  const out = [];
  const add = (id, rule, detail) => out.push({ ticket: id, rule, detail });
  const byId = new Map(arr(s.tickets).map((t) => [t.id, t]));
  for (const t of byId.values()) {
    if (!['done', 'dropped'].includes(t.status) && !arr(t.files).length) add(t.id, 'files', 'no files');
    for (const d of arr(t.depends)) {
      if (d === t.id) add(t.id, 'self-dependency', 'depends on itself');
      else if (!byId.has(d) && storyKeyOf(d) === s.key) add(t.id, 'unknown-dependency', `"${d}" is not a ticket of ${s.key}`);
    }
  }
  const state = new Map();
  const visit = (id, path) => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'open') { add(id, 'cycle', `dependency cycle: ${[...path, id].join(' -> ')}`); return; }
    state.set(id, 'open');
    for (const d of arr(byId.get(id).depends)) if (d !== id && byId.has(d)) visit(d, [...path, id]);
    state.set(id, 'done');
  };
  for (const id of byId.keys()) visit(id, []);
  const groups = new Map();
  for (const t of byId.values()) if (t.group && !['done', 'dropped'].includes(t.status)) (groups.get(t.group) || groups.set(t.group, []).get(t.group)).push(t);
  for (const g of groups.values()) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
    const [x, y] = [g[i], g[j]];
    if (arr(x.depends).includes(y.id) || arr(y.depends).includes(x.id)) add(`${x.id}, ${y.id}`, 'dependency-order', 'a ticket and its dependency are in one parallel group');
    for (const p of arr(x.files).map((f) => f.toLowerCase())) for (const q of arr(y.files).map((f) => f.toLowerCase())) {
      if (p === q || p.startsWith(`${q.replace(/\/$/, '')}/`) || q.startsWith(`${p.replace(/\/$/, '')}/`)) add(`${x.id}, ${y.id}`, 'file-overlap', `${p} and ${q} overlap in one parallel group`);
    }
  }
  const live = [...byId.values()].filter((t) => t.status !== 'dropped');
  if (live.length && storyStatus(s) !== 'done') {
    const held = new Set(live.flatMap((t) => arr(t.acs)));
    const missed = [...new Set(acLines(spec).map((a) => a.id))].filter((id) => !held.has(id));
    if (missed.length) add(s.key, 'uncovered-ac', `${missed.join(', ')} in no ticket`);
  }
  return out;
}

// A blocking finding points at code and says what goes wrong. Checked when it is written, so a board written before stays valid.
const FILE_LINE_RE = /\S:\d+/;
const SCENARIO_WORDS = 4;

// ---- the write rule: statuses are the hooks' ----
// `before` / `after`: the file's JSON before and after an agent's write (before null = a new file). Returns refusals.
// The bar for an issue nobody asked for (run-kit workspace.md § The bar): what code can check of it. A risk is the plan's, not work.
export function barProblems(i) {
  if (/^user\b/i.test(i?.source || '') || i?.type === 'risk') return [];
  const e = [], no = (m) => e.push(`${i?.id} is below the bar: ${m}`);
  if (['debt', 'enhancement'].includes(i?.type)) no(`${i.type} is recorded only when the user asked for it (source: user…)`);
  if (i?.severity === 'trivial') no('trivial, so not worth an issue');
  if (!i?.hurts) no('no `hurts` (who, using the app as intended today, gets what wrong)');
  if (i?.type !== 'check' && !i?.seen) no('no `seen` (the failing test, command or steps that showed it; read in the code is not seen)');
  return e;
}
// known: every issue ID on the board, so an issue that only moves between files is not a new one. Left out = no bar.
export function checkWrite(before, after, known = null) {
  const e = [];
  const prev = (list) => new Map(arr(list).map((x) => [x?.id, x]));
  if (after && before && after.status !== before.status) e.push(`story status ${before.status} → ${after.status}: derived from the tickets by the hook`);
  if (after && !before && after.key && after.status !== 'todo') e.push('a new story starts with status todo');
  for (const k of ['verdicts', 'closed']) if (after && JSON.stringify(after[k] ?? null) !== JSON.stringify(before?.[k] ?? null)) e.push(`story ${k}: written by the hook`);
  if (after && (after.round || 0) !== (before?.round || 0)) e.push(`story round ${before?.round || 0} → ${after.round || 0}: the hook counts fix batches`);
  const bf = prev(before?.findings);
  for (const f of arr(after?.findings)) {
    if (!f?.blocking || bf.get(f.id)?.blocking) continue;
    if (!FILE_LINE_RE.test(f.file || '')) e.push(`${f.id}: a blocking finding needs file (path:line)`);
    if (words(f.detail) < SCENARIO_WORDS) e.push(`${f.id}: a blocking finding needs detail (the input or state, and the wrong result)`);
  }
  for (const g of arr(before?.gates)) if (after && !arr(after.gates).includes(g) && !arr(after.skip).includes(g)) e.push(`gate ${g} removed: only the user turns a gate off (-${g} → skip)`);
  const bt = prev(before?.tickets);
  for (const t of arr(after?.tickets)) {
    const o = bt.get(t?.id);
    if (!o && t?.status !== 'todo') e.push(`${t?.id}: a new ticket starts todo`);
    if (o && o.status !== t.status) e.push(`${t.id} status ${o.status} → ${t.status}: the hook moves tickets (spawn, Handoff, gate verdict)`);
    for (const k of ['closed', 'built']) if (o && (o[k] ?? null) !== (t[k] ?? null)) e.push(`${t.id} ${k}: written by the hook`);
  }
  const at = new Set(arr(after?.tickets).map((t) => t?.id));
  for (const t of bt.values()) if (!at.has(t.id) && t.status !== 'todo') e.push(`${t.id} is ${t.status}: only a todo ticket can be removed`);
  const bi = prev(before?.issues);
  for (const i of arr(after?.issues)) {
    const o = bi.get(i?.id);
    if (!o && known && !known.has(i?.id)) e.push(...barProblems(i));
    if (!o && !['new', 'open', 'needs-info'].includes(i?.status)) e.push(`${i?.id}: a new or moved issue starts new, open or needs-info`);
    if (o && o.status !== i.status && !(ISSUE_AGENT_STATUSES.includes(i.status) && o.status !== 'in-progress')) e.push(`${i.id} status ${o.status} → ${i.status}: in-progress and fixed are the hook's`);
    if (o && (o.closed ?? null) !== (i.closed ?? null)) e.push(`${i.id} closed: written by the hook`);
  }
  const ai = new Set(arr(after?.issues).map((i) => i?.id));
  for (const i of bi.values()) if (!ai.has(i.id) && i.status === 'in-progress') e.push(`${i.id} is in-progress: it stays with its story until fixed`);
  return e;
}

// ---- triggers: which gates and agents a set of files calls for (before the brief: planned files; after the build: the diff) ----
// Gates join the story's `gates`; the rest are suggestions for the orchestrator. Tests and the team's own files call nothing.
export const TRIGGER_AGENTS = ['security', 'dba', 'qa', 'devops', 'writer', 'designer'];
// A screen named by its file, outside a screens/ folder: `SessionPage.tsx`, `cart_screen.dart` (case matters: not Preview.tsx).
const SCREEN_FILE = /([a-z0-9](Screen|Page|View)|(^|[\/_-])(screen|page|view))\.(tsx|jsx|vue|svelte|dart|swift|kt)$/;
const either = (...res) => ({ test: (f) => res.some((re) => re.test(f)) });
export const TRIGGERS = {
  security: /(^|[\/_.-])(auth(?!or)|oauth|login|logout|signin|signup|session|token|jwt|password|passwd|secret|credential|crypto|encrypt|permission|role|acl|rbac|payment|billing|checkout|stripe|paypal|refund|payout|webhook|upload|sanitiz|cors|csrf)|(^|\/)\.env/i,
  dba: /(^|\/)(migrations?|schema|prisma|db|database|models?|entities|repositor(y|ies)|seeds?)(\/|\.|$)|\.sql$/i,
  qa: either(/(^|\/)(screens?|pages?|views?|routes?|navigation|navigators?|controllers?|handlers?|api|graphql|integrations?)\//i, SCREEN_FILE),
  devops: /(^|\/)(Dockerfile|docker-compose[^/]*|\.github\/workflows\/|\.gitlab-ci|\.circleci\/|Jenkinsfile|k8s\/|helm\/|terraform\/|deploy|Procfile|fly\.toml|vercel\.json|netlify\.toml)/i,
  writer: /(^|\/)(openapi|swagger)[^/]*$|(^|\/)(routes?|api)\/|(^|\/)(package\.json|pyproject\.toml|Cargo\.toml|go\.mod)$|(^|\/)(cli|bin|commands?)\//i,
  designer: either(/(^|\/)(screens?|pages?|views?)\//i, SCREEN_FILE),
};
const IGNORED = /(^|\/)(\.team|node_modules|dist|build|coverage|\.git)\/|(^|\/)(tests?|__tests__|spec|e2e)\/|\.(test|spec)\.[a-z]+$|\.(md|txt|lock)$/i;
const glob = (g) => new RegExp(`^${String(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0000').replace(/\*\*/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '(.*/)?').replace(/\u0001/g, '.*')}$`);
// Project config `.team/team.json`: {"gates": {"always": ["qa"], "never": ["dba"], "paths": {"security": ["src/legacy/**"]}}}.
export function readConfig(team) { return (team && readJson(join(team, 'team.json'))) || {}; }
export function validateConfig(c) {
  const e = [];
  const g = c?.gates || {};
  for (const k of ['always', 'never']) if (g[k] != null && !(Array.isArray(g[k]) && g[k].every((x) => GATES.includes(x)))) e.push(`gates.${k}: a list of ${GATES.join(', ')}`);
  if (arr(g.never).includes('code-reviewer')) e.push('gates.never: code-reviewer always runs');
  for (const [a, ps] of Object.entries(g.paths || {})) if (!TRIGGER_AGENTS.includes(a) || !Array.isArray(ps) || !ps.every(str)) e.push(`gates.paths.${a}: one of ${TRIGGER_AGENTS.join(', ')} → a list of globs`);
  return e;
}
// files: repo-relative paths. Returns {gates, suggest, why}: gates for the story (code-reviewer always), agents to consider, the file behind each.
export function triggersFrom(files, config = {}, { newFiles = null } = {}) {
  const g = config.gates || {};
  const why = {};
  const hit = (a, f) => { if (!why[a]) why[a] = f; };
  for (const f0 of arr(files)) {
    const f = String(f0).replace(/\\/g, '/').replace(/^\.\//, '');
    for (const [a, ps] of Object.entries(g.paths || {})) if (arr(ps).some((p) => glob(p).test(f))) hit(a, f);
    if (IGNORED.test(f)) continue;
    for (const [a, re] of Object.entries(TRIGGERS)) {
      if (a === 'designer' && newFiles && !newFiles.has(f0)) continue; // a new screen, not an edit
      if (re.test(f)) hit(a, f);
    }
  }
  for (const a of arr(g.always)) hit(a, 'team.json always');
  for (const a of arr(g.never)) delete why[a];
  const gates = ['code-reviewer', ...GATES.filter((x) => x !== 'code-reviewer' && why[x])];
  const suggest = TRIGGER_AGENTS.filter((a) => why[a] && !GATES.includes(a));
  return { gates, suggest, why };
}
// The diff of the working tree against HEAD, untracked files included (new = untracked or added).
export function changedFiles(cwd) {
  const git = (args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
  try {
    // --relative: paths from cwd and only its subtree (a project inside a monorepo sees its own diff).
    const changed = git(['diff', '--name-only', '--relative', 'HEAD']);
    const added = git(['diff', '--name-only', '--relative', '--diff-filter=A', 'HEAD']);
    const untracked = git(['ls-files', '--others', '--exclude-standard']);
    return { files: [...new Set([...changed, ...untracked])], added: new Set([...added, ...untracked]) };
  } catch { return { files: [], added: new Set() }; }
}
// After a builder's Handoff: the diff's gates join the story's (minus `skip`), its other agents go to `suggest`.
export function applyTriggers(team, key, files, added) {
  const s = loadStory(team, key);
  if (!s || !arr(files).length) return [];
  const t = triggersFrom(files, readConfig(team), { newFiles: added });
  const out = [];
  const gates = new Set(arr(s.gates).length ? s.gates : ['code-reviewer']);
  for (const g of t.gates) if (!gates.has(g) && !arr(s.skip).includes(g)) { gates.add(g); out.push(`${s.key} gate +${g} (${t.why[g]})`); }
  const suggest = new Set(arr(s.suggest));
  for (const a of t.suggest) if (!suggest.has(a)) { suggest.add(a); out.push(`${s.key} consider ${a} (${t.why[a]})`); }
  if (!out.length) return [];
  s.gates = GATES.filter((g) => gates.has(g));
  if (suggest.size) s.suggest = TRIGGER_AGENTS.filter((a) => suggest.has(a));
  writeStory(team, s);
  return out;
}

const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|bun\.lockb|go\.sum)$/;
// The files a builder changed that no ticket of its story lists → the ticket's `outside`, for the orchestrator to settle before the gates.
// `touched(file)`: did this builder change it (the tree is shared with the user and with other agents)? Tests and docs are left out.
// A file noted before stays while it is still changed and unlisted, whoever hands back next.
export function noteOutside(team, ticket, files, touched = () => true) {
  const s = loadStory(team, storyKeyOf(ticket));
  const t = s && arr(s.tickets).find((x) => x.id === ticket);
  if (!t || !arr(t.files).length) return [];
  const norm = (f) => String(f).replace(/\\/g, '/').replace(/^\.\//, '').replace(/:\d+(-\d+)?$/, '').replace(/\/+$/, '');
  const listed = [...arr(s.tickets).flatMap((x) => arr(x.files)), ...arr(s.contract?.accept).map((a) => a.split('::')[0])].map(norm).filter(Boolean);
  const inside = (f) => listed.some((p) => f === p || f.startsWith(`${p}/`) || (/[*?]/.test(p) && glob(p).test(f)));
  const noted = arr(t.outside);
  const out = arr(files).map(norm).filter((f) => !IGNORED.test(f) && !LOCKFILE.test(f) && !inside(f) && (noted.includes(f) || touched(f))).slice(0, 10);
  if (JSON.stringify(out) === JSON.stringify(arr(t.outside))) return [];
  if (out.length) t.outside = out; else delete t.outside;
  writeStory(team, s);
  return out.length ? [`${ticket} changed outside its files: ${out.join(', ')}`] : [];
}

// The folders ARCHITECTURE.md's Structure draws, as paths from the project root ([] = no file or no tree).
export function treeFolders(text, root = null) {
  const sec = String(text).replace(/\r\n/g, '\n').match(/^## Structure\s*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m)?.[1] || '';
  const rows = (sec.match(/```[^\n]*\n([\s\S]*?)```/)?.[1] || '').split('\n')
    .map((l) => l.match(/^([\s│├└─|+`-]*)([^\s│├└─#]+)\/(?=\s|$)/)).filter(Boolean).map(([, pad, name]) => ({ at: Math.round(pad.length / 4), name: name.replace(/^\.\//, '') }));
  // One first line above the rest is the project itself, unless it is a folder in it.
  const top = rows.filter((r) => r.at === 0), up = top.length === 1 && rows.length > 1 && rows[0].at === 0 && !(root && existsSync(join(root, top[0].name))) ? 1 : 0;
  const path = [], out = [];
  for (const r of rows.slice(up)) { path.length = Math.max(0, Math.min(path.length, r.at - up)); path.push(r.name); out.push(path.join('/')); }
  return out;
}
// Folders this builder added that the tree does not show, where it shows their neighbours → the story's `folders`: one line for ARCHITECTURE.md.
export function noteFolders(team, key, added, touched = () => true) {
  const s = loadStory(team, key), doc = join(team, 'ARCHITECTURE.md'), root = dirname(resolve(team));
  if (!s || !existsSync(doc)) return [];
  const tree = treeFolders(readFileSync(doc, 'utf8'), root).map((x) => x.split('/'));
  const any = (x) => /[<*…]/.test(x), fits = (t, p) => p.every((x, n) => any(t[n]) || t[n] === x);
  const known = (dir) => { try { return !!execFileSync('git', ['ls-tree', '-d', 'HEAD', '--', dir], { cwd: root, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return true; } };
  const out = new Set();
  // What another builder's hand-back noted stays until it is drawn or gone.
  const seen = arr(s.folders).filter((x) => existsSync(join(root, x))).map((x) => `${x}x`);
  for (const f of [...seen, ...[...(added || [])].filter((x) => !IGNORED.test(x) && touched(x))]) {
    const dirs = String(f).split('/').slice(0, -1);
    const n = dirs.findIndex((_, i) => !tree.some((t) => t.length > i && fits(t, dirs.slice(0, i + 1))));
    if (n < 0 || dirs[n].startsWith('.')) continue;
    if (tree.some((t) => t.length > n && fits(t, dirs.slice(0, n)))) out.add(dirs.slice(0, n + 1).join('/'));
  }
  const found = [...out].filter((x) => !known(x)).map((x) => `${x}/`).slice(0, 10);
  if (JSON.stringify(found) === JSON.stringify(arr(s.folders))) return [];
  if (found.length) s.folders = found; else delete s.folders;
  writeStory(team, s);
  return found.length ? [`${key} new folders not in ARCHITECTURE.md: ${found.join(', ')}`] : [];
}

// ---- files ----
export const storyPath = (team, key) => join(team, 'stories', `${key}.json`);
export const backlogPath = (team) => join(team, 'backlog.json');
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
// Written aside, then renamed: another session never reads half a file.
const writeJson = (f, o) => { mkdirSync(dirname(f), { recursive: true }); const tmp = `${f}.${process.pid}.tmp`; writeFileSync(tmp, `${JSON.stringify(o, null, 2)}\n`); renameSync(tmp, f); };
// Read-change-write of backlog.json, one process at a time: worktrees may share one git-ignored .team/ (triage batches).
let held = false;
export function withLock(team, fn, { wait = 10000, stale = 30000 } = {}) {
  if (held) return fn();
  const lock = join(team, '.lock'), end = Date.now() + wait;
  for (;;) {
    try { mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age = 0;
      try { age = Date.now() - statSync(lock).mtimeMs; } catch { continue; }
      if (age > stale) { try { rmdirSync(lock); } catch { /* another process took it */ } continue; }
      if (Date.now() > end) throw new Error(`${lock}: another session is writing the board, try again`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  held = true;
  try { return fn(); } finally { held = false; try { rmdirSync(lock); } catch { /* already gone */ } }
}
export const emptyBacklog = () => ({ v: 2, nextIssue: 1, sprint: { current: null, next: null }, issues: [] });

// Two branches that both take issues off the backlog conflict line by line, never by ID. Per field: the side that changed
// it wins; an issue one side took off stays off (its story holds it now); two different new values are for a person.
export function mergeBacklog(base, ours, theirs) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), clash = [];
  const pick = (b, o, t, at) => { if (same(o, t) || same(t, b)) return o; if (same(o, b)) return t; clash.push(at); return o; };
  const by = (x) => new Map(arr(x?.issues).map((i) => [i.id, i])), B = by(base), O = by(ours), T = by(theirs);
  const issues = [...new Set([...O.keys(), ...T.keys()])].flatMap((id) => {
    const [b, o, t] = [B.get(id), O.get(id), T.get(id)];
    if (b && (!o || !t)) return [];
    if (!b && o && t && !same(o, t)) { clash.push(`${id} (two new issues with one ID)`); return [o]; }
    if (!o || !t) return [o || t];
    return [Object.fromEntries([...new Set([...Object.keys(o), ...Object.keys(t)])].map((k) => [k, pick(b?.[k], o[k], t[k], `${id}.${k}`)]).filter(([, v]) => v !== undefined))];
  });
  const sprint = pick(base?.sprint, ours.sprint, theirs.sprint, 'sprint');
  if (clash.length) throw new Error(`backlog.json: both sides changed ${clash.join(', ')}`);
  return { ...theirs, ...ours, nextIssue: Math.max(ours.nextIssue || 1, theirs.nextIssue || 1), sprint, issues };
}
export const SHARED = ['backlog.json', 'TASKS.md', 'ISSUES.md'];
// In a merge stopped by conflicts: settle the shared board files, leave every other file to the caller. Returns those left.
export function resolveBacklog(team) {
  const git = (...a) => execFileSync('git', a, { cwd: team, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const open = () => git('diff', '--name-only', '--diff-filter=U', '--relative').split('\n').filter(Boolean), mine = open().filter((f) => SHARED.includes(f));
  if (mine.length) {
    withLock(team, () => {
      if (mine.includes('backlog.json')) {
        const side = (n) => { try { return JSON.parse(git('show', `:${n}:./backlog.json`)); } catch { return null; } };
        const o = side(2), t = side(3);
        if (!o || !t) throw new Error('backlog.json: one side has no readable copy');
        const m = mergeBacklog(side(1), o, t), e = validateBacklog(m);
        if (e.length) throw new Error(`backlog.json after the merge: ${e.join('; ')}`);
        writeBacklog(team, m);
      }
      renderTeam(team);
    });
    git('add', '--', ...mine);
  }
  return git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
}
export function readBoard(team) {
  const dir = join(team, 'stories');
  const stories = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => {
    const file = join(dir, f);
    return { file, data: readJson(file), mtime: statSync(file).mtimeMs };
  }) : [];
  return { team, stories, backlog: readJson(backlogPath(team)) };
}
export const writeStory = (team, s) => { s.status = storyStatus(s); writeJson(storyPath(team, s.key), s); };
export const writeBacklog = (team, b) => writeJson(backlogPath(team), b);
export const allIssues = (board) => [
  ...board.stories.flatMap((x) => arr(x.data?.issues).map((i) => ({ ...i, story: x.data.key }))),
  ...arr(board.backlog?.issues).map((i) => ({ ...i, story: null })),
];

// ---- views ----
const SEV = Object.fromEntries(SEVERITIES.map((s, i) => [s, i]));
const PRI = Object.fromEntries(PRIORITIES.map((p, i) => [p, i]));
export const GENERATED = '> Generated from `.team/stories/*.json` and `.team/backlog.json` by the plugin — do not edit; the hooks move statuses.';

export function sprintProgress(board) {
  const cur = board.backlog?.sprint?.current;
  if (!cur) return null;
  const ts = board.stories.flatMap((x) => arr(x.data?.tickets)).filter((t) => t.sprint === cur.id && t.status !== 'dropped');
  return { ...cur, done: ts.filter((t) => t.status === 'done').length, total: ts.length };
}

export function renderTasks(board) {
  const sp = sprintProgress(board);
  const stories = board.stories.map((x) => x.data).filter(Boolean).sort((a, b) => a.key.localeCompare(b.key));
  const open = stories.filter((s) => s.status !== 'done');
  const L = ['# Task board', '', GENERATED, ''];
  L.push(sp ? `Sprint **${sp.id}**${sp.start ? ` · ${sp.start} → ${sp.end || '?'}` : ''}${sp.goal ? ` · ${cell(sp.goal, 120)}` : ''} · ${sp.done}/${sp.total} tickets done` : 'Sprint: none open', '');
  L.push('## Running', '', '| Story | Title | Status | Step | Round | Open blockers | Next |', '|---|---|---|---|---|---|---|');
  for (const s of open) L.push(`| ${label(s)} | ${cell(s.title, 60)} | ${isCapped(s) ? 'blocked (cap)' : s.status} | ${cell(s.step, 40)} | ${s.round || 0} of ${ROUND_CAP} | ${openBlocking(s).map((f) => f.id).join(' ') || '–'} | ${cell(s.next, 200)} |`);
  if (!open.length) L.push('| – | | | | | | nothing open |');
  const qs = open.flatMap((s) => arr(s.questions).map((q) => `- ${s.key}: ${cell(q.q ?? q, 200)}${q.options ? ` (${cell(q.options, 80)})` : ''}`));
  if (qs.length) L.push('', '## Waiting on the user', '', ...qs);
  // Done stories stay on the board until the sprint closes (then the archive has them).
  for (const s of stories) {
    L.push('', `## ${label(s)} — ${cell(s.title, 60)} · ${s.status}`, '', '| Ticket | Title | Owner | Status | Sprint | Depends on | Files |', '|---|---|---|---|---|---|---|');
    for (const t of arr(s.tickets)) {
      const fs = openBlocking(s).filter((f) => f.owner === t.id).map((f) => f.id);
      L.push(`| ${t.id} | ${cell(t.title, 60)} | ${t.owner} | ${t.status}${fs.length ? ` (${fs.join(' ')})` : ''} | ${t.sprint || '–'} | ${arr(t.depends).join(' ') || '–'} | ${cell(arr(t.files).join(' '), 120)} |`);
    }
    if (!arr(s.tickets).length) L.push('| – | no tickets | | | | | |');
  }
  return `${L.join('\n')}\n`;
}

export function renderIssues(board) {
  const rows = allIssues(board).sort((a, b) => (PRI[a.priority] ?? 9) - (PRI[b.priority] ?? 9) || (SEV[a.severity] ?? 9) - (SEV[b.severity] ?? 9) || Number(a.id.slice(1)) - Number(b.id.slice(1)));
  const L = ['# Issues', '', GENERATED, '', `Next ID: I${board.backlog?.nextIssue ?? 1}`, ''];
  L.push('| ID | Title | Type | Severity | Priority | Area | Status | Story | Source |', '|---|---|---|---|---|---|---|---|---|');
  for (const i of rows) L.push(`| ${i.id} | ${cell(i.title, 60)} | ${i.type} | ${i.severity || '–'} | ${i.priority || '–'} | ${i.area || '–'} | ${i.status} | ${i.story || (i.escaped ? `escaped ${i.escaped}` : '–')} | ${cell(i.source, 60)} |`);
  if (!rows.length) L.push('| – | none | | | | | | | |');
  return `${L.join('\n')}\n`;
}

export function renderTeam(team) {
  const board = readBoard(team);
  const lines = archiveDone(team, board);
  writeFileSync(join(team, 'TASKS.md'), renderTasks(board));
  writeFileSync(join(team, 'ISSUES.md'), renderIssues(board));
  return lines;
}

// ---- events (the hooks call these; each returns the lines to tell the session) ----
function loadStory(team, key) { const f = storyPath(team, key); const s = existsSync(f) ? readJson(f) : null; return s && validateStory(s).length === 0 ? s : null; }

// A done ticket drops its drafts; its issues in progress become fixed. Every ticket done → the story drops its run state,
// except the findings nobody fixed (rejected, deferred, non-blocking): later reviews read them and do not report them again.
function closeTicket(s, t, now) {
  t.status = 'done'; t.closed = today(now); delete t.desc; delete t.built; delete t.outside;
  for (const i of arr(s.issues)) if (i.ticket === t.id && i.status === 'in-progress') { i.status = 'fixed'; i.closed = today(now); delete i.desc; }
}
const unfixed = (s) => arr(s.findings).filter((f) => f.status !== 'fixed' && (!f.blocking || FINDING_CLOSED.includes(f.status)));
function compactStory(s, now) {
  if (storyStatus(s) !== 'done') return;
  const left = unfixed(s);
  if (left.length) s.findings = left; else delete s.findings;
  for (const k of ['round', 'step', 'next', 'questions', 'verdicts', 'notes', 'desc', 'folders']) delete s[k];
  s.closed = today(now);
}

// The user's call that there is nothing to fix (debugger found no bug, a duplicate, won't fix): open tickets dropped,
// open issues closed as `as`, the story closed. Run only on the user's word.
export function dropStory(team, key, as, now = Date.now()) {
  if (!DROP_AS.includes(as)) throw new Error(`drop as one of ${DROP_AS.join(', ')}`);
  const s = loadStory(team, key);
  if (!s) throw new Error(`.team/stories/${key}.json: not found or invalid`);
  if (storyStatus(s) === 'done') throw new Error(`${key} is already done`);
  const out = [];
  for (const t of arr(s.tickets)) if (t.status !== 'done') { out.push(`${t.id} ${t.status} → dropped`); t.status = 'dropped'; t.closed = today(now); delete t.desc; delete t.built; delete t.outside; }
  for (const i of arr(s.issues)) if (!ISSUE_CLOSED.includes(i.status)) { out.push(`${i.id} ${i.status} → ${as}`); i.status = as; i.closed = today(now); delete i.desc; }
  compactStory(s, now); writeStory(team, s); renderTeam(team);
  out.push(`${key} done (dropped as ${as})`);
  return out;
}

// The same for one issue of a story; its ticket is dropped with the last open issue it was for.
export function dropIssue(team, id, as, now = Date.now()) {
  if (!DROP_AS.includes(as)) throw new Error(`drop as one of ${DROP_AS.join(', ')}`);
  const s = readBoard(team).stories.map((x) => x.data).find((x) => arr(x?.issues).some((i) => i.id === id && !ISSUE_CLOSED.includes(i.status)));
  if (!s) throw new Error(`${id} is not an open issue of a story`);
  const i = s.issues.find((x) => x.id === id), t = arr(s.tickets).find((x) => x.id === i.ticket);
  i.status = as; i.closed = today(now); delete i.desc;
  if (t && !['done', 'dropped'].includes(t.status) && s.issues.every((x) => x.ticket !== t.id || ISSUE_CLOSED.includes(x.status))) { t.status = 'dropped'; t.closed = today(now); delete t.desc; delete t.built; delete t.outside; }
  compactStory(s, now); writeStory(team, s); renderTeam(team);
}

// A new UI is seen before it is built: a page of working samples, then the user's pick (DESIGN.md, whose write archives the page).
const UI_FILE = either(/\.(tsx|jsx|vue|svelte|astro|css|scss|sass|less|a?xaml|storyboard|xib|qml|razor)$/i, /^(?!.*mail).*\.html?$/i, /(^|\/)main\.dart$/, SCREEN_FILE,
  /(^|\/)(screens?|components?|widgets?|renderer|ui|styles?)(\/[^.]*$|$)/i, /(^|\/)(screens?|pages?|views?|components?|widgets?|renderer|ui)\/.*\.(m?js|ts|dart|swift|kt)$/i);
const uiPath = (f) => { const x = String(f).replace(/\\/g, '/').replace(/^\.\//, '').replace(/:\d+(-\d+)?$/, ''); return !IGNORED.test(x) && UI_FILE.test(x) ? x.replace(/\/+$/, '') : null; };
// null = go: no UI file in the ticket, the user skipped it, the page was picked from, or the project has a UI already: any UI file in the
// repo, but in a `new` pipeline a UI ticket that is done (its first files may be a scaffold nobody chose).
function uiBlock(team, s, t) {
  if (t.status !== 'todo' || !arr(t.files).some(uiPath)) return null;
  const stories = readBoard(team).stories.map((x) => x.data).filter(Boolean);
  if (stories.some((x) => arr(x.decisions).some((d) => d?.skip === 'design-options' && d.by === 'user'))) return null;
  if (stories.some((x) => arr(x.tickets).some((y) => y.status === 'done' && arr(y.files).some(uiPath)))) return null;
  const old = join(team, 'archive'), stem = OPTIONS_PAGE.replace('.html', '');
  const page = existsSync(old) && readdirSync(old).some((f) => f.startsWith(stem) && f.endsWith('.html') && /<(script|button|input|select|a)\b|:(hover|active|checked)/i.test(readFileSync(join(old, f), 'utf8')));
  if (page && existsSync(join(team, 'DESIGN.md'))) return null;
  if (s.pipeline !== 'new') try {
    const files = execFileSync('git', ['-c', 'core.quotePath=false', 'ls-files', '--cached', '--others', '--exclude-standard'], { cwd: dirname(resolve(team)), encoding: 'utf8', timeout: 5000, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n');
    if (files.some((f) => !/(^|\/)docs?\//i.test(f) && uiPath(f))) return null;
  } catch { return null; } // no git: no opinion
  return `${t.id} builds a new UI nobody has seen: designer makes .team/work/${OPTIONS_PAGE} (three working samples: things to press, not a wireframe), the user picks, DESIGN.md is written from the pick; then spawn the builder. The user says to skip it → a line in the story's \`decisions\`: {"date", "by": "user", "text": "<their words>", "skip": "design-options"}`;
}

// Before a builder's spawn: its story needs a contract (the acceptance tests the build must pass). null = go.
export function spawnBlock(team, ticket) {
  const key = storyKeyOf(ticket);
  if (!key) return null;
  const f = storyPath(team, key);
  if (!existsSync(f)) return `${ticket}: no .team/stories/${key}.json — create the story and its ticket (status todo) before a builder's spawn`;
  const raw = readJson(f);
  const errs = raw ? validateStory(raw, f) : ['not valid JSON'];
  if (errs.length) return `.team/stories/${key}.json is invalid (${errs.slice(0, 3).join('; ')}): fix it before a builder's spawn`;
  const s = raw;
  const t = arr(s.tickets).find((x) => x.id === ticket);
  if (!t) return `${ticket}: not a ticket of .team/stories/${key}.json — add it there (status todo) before a builder's spawn`;
  if (t.status === 'dropped') return `${ticket} was dropped by the user: open a new issue (and story) for new work`;
  if (storyStatus(s) === 'done') return null;
  if (!arr(s.contract?.accept).length) return `.team/stories/${key}.json has no contract.accept: write the contract (scope; accept = the behaviour the user sees, checked by a test; out) before a builder's spawn`;
  if (!arr(s.contract?.out).length) return `.team/stories/${key}.json has no contract.out: name at least one thing near the request that will not be done before a builder's spawn`;
  const doc = join(team, 'work', `${key}.md`), again = existsSync(doc) && readFileSync(doc, 'utf8').match(/^Approved:.*\brecheck\b.*$/m);
  if (again) return `.team/work/${key}.md says "${again[0]}": the spec changed after that part was approved. Settle it with the user (fix the part, or keep it), put its date back, then spawn the builder`;
  return uiBlock(team, s, t);
}

// The user moves a ticket by hand; its issues follow. Reopened work needs its gates again. Run only on the user's word.
export function setTicket(team, id, to, now = Date.now()) {
  if (!TICKET_STATUSES.includes(to)) throw new Error(`status one of ${TICKET_STATUSES.join(', ')}`);
  const s = loadStory(team, storyKeyOf(id)), t = s && arr(s.tickets).find((x) => x.id === id);
  if (!t) throw new Error(`${id}: no such ticket, or its story is invalid`);
  if (t.status === to) return [`${id} is ${to} already`];
  const out = [`${id} ${t.status} → ${to}`], over = ['done', 'dropped'];
  const issues = arr(s.issues).filter((i) => i.ticket === id), set = (i, status) => { if (i.status !== status) { out.push(`${i.id} ${i.status} → ${status}`); i.status = status; } };
  if (over.includes(to)) {
    for (const i of issues) if (!ISSUE_CLOSED.includes(i.status)) { set(i, to === 'done' ? 'fixed' : 'wontfix'); i.closed = today(now); delete i.desc; }
    t.status = to; t.closed = today(now); delete t.desc; delete t.built; delete t.outside;
  } else {
    if (over.includes(t.status)) { delete s.verdicts; delete s.closed; delete t.closed; for (const i of issues) delete i.closed; }
    for (const i of issues) set(i, to === 'todo' ? 'open' : 'in-progress');
    t.status = to; delete t.built;
  }
  compactStory(s, now); writeStory(team, s); renderTeam(team);
  return out;
}

// Spawn of a builder (developer, dba, devops) for a ticket → doing; its issues → in-progress.
export function onSpawn(team, { agent, ticket }) {
  const r = role(agent);
  const key = storyKeyOf(ticket);
  if (!BUILDERS.includes(r) || !key) return [];
  const s = loadStory(team, key);
  const t = s && arr(s.tickets).find((x) => x.id === ticket);
  if (!t) return [`${ticket}: not a ticket of .team/stories/${key}.json — create it there (status todo) before the spawn`];
  const out = [];
  if (t.status === 'dropped') return [];
  if (t.status !== 'doing') { out.push(`${t.id} ${t.status} → doing`); t.status = 'doing'; delete t.closed; }
  t.built = false;
  for (const i of arr(s.issues)) if (i.ticket === t.id && ['new', 'open', 'needs-info'].includes(i.status)) { i.status = 'in-progress'; out.push(`${i.id} → in-progress`); }
  writeStory(team, s);
  return out;
}

const gatesOf = (s) => (arr(s.gates).length ? s.gates : ['code-reviewer']);
// Every required gate's last verdict PASS and no open blocker → built tickets done, and the story with them.
const gatesPassed = (s) => gatesOf(s).every((g) => s.verdicts?.[g]?.v === 'PASS' && (g !== 'code-reviewer' || s.verdicts[g].round === (s.round || 0))) && !openBlocking(s).length;
function closePassed(s, now) {
  const out = [];
  if (gatesPassed(s)) {
    for (const x of arr(s.tickets)) if (x.status === 'doing' && x.built) { closeTicket(s, x, now); out.push(`${x.id} doing → done`); }
    if (storyStatus(s) === 'done') { compactStory(s, now); out.push(`${s.key} done`); }
  }
  return out;
}
// After the orchestrator writes findings: a conceded challenge (`rejected`) can clear the last blocker after the gate's PASS.
export const closeCleared = (team, key, now = Date.now()) => withLock(team, () => {
  const s = loadStory(team, key);
  if (!s || storyStatus(s) === 'done') return [];
  const out = closePassed(s, now);
  if (out.length) writeStory(team, s);
  return out;
});

// A specialist's Handoff: a builder's `Status: blocked` → blocked, `done` → built, and the first `done` after a FAIL at
// this round is a new fix batch (round + 1; the batch's other builders add nothing); a gate's `Verdict:` → the story's
// verdicts at its round; FAIL → done tickets with an open blocking finding (or the brief's ticket) back to doing;
// `PASS (not run: …)` → NOT-RUN with its checks: it replaces a FAIL and closes nothing until the user accepts it;
// every required gate's last verdict PASS (code-reviewer's at this round: it reviews each fix batch's diff) and no
// open blocker → built tickets done.
export function onHandoff(team, { agent, ticket, story, status, verdict, checks, session }, now = Date.now()) {
  const r = role(agent);
  const key = story || storyKeyOf(ticket);
  const s = key && loadStory(team, key);
  if (!s) return [];
  if (storyStatus(s) === 'done' && verdict !== 'FAIL') return []; // a closed story only reopens on a FAIL
  const out = [];
  const t = ticket && arr(s.tickets).find((x) => x.id === ticket);
  // With a ticket dba builds: its own word never passes the dba gate, which another run gives.
  if (r === 'dba' && t) verdict = undefined;
  if (BUILDERS.includes(r) && t && status === 'done') {
    const round = s.round || 0;
    if (Object.values(s.verdicts || {}).some((x) => x.v === 'FAIL' && x.round === round)) {
      s.round = round + 1;
      out.push(`${s.key} round ${s.round} of ${ROUND_CAP}`);
    } else if (s.verdicts?.['code-reviewer']?.round === round) delete s.verdicts['code-reviewer']; // built after its PASS: that diff is unreviewed
  }
  if (BUILDERS.includes(r) && t) {
    if (status === 'blocked' && t.status === 'doing') { t.status = 'blocked'; out.push(`${t.id} doing → blocked`); }
    if (status === 'done' && t.status === 'doing') t.built = true;
    if (status === 'needs-input' && t.built === false) delete t.built; // handed back, not built: the next review notes it
  }
  if (GATES.includes(r) && verdict === 'NOT-RUN') {
    s.verdicts = { ...(s.verdicts || {}), [r]: { v: verdict, round: s.round || 0, checks: String(checks || '').slice(0, 200) || 'not named', ...(session ? { session } : {}) } };
    out.push(`${s.key} ${r} PASS, not run: ${s.verdicts[r].checks}`);
  }
  if (GATES.includes(r) && (verdict === 'PASS' || verdict === 'FAIL')) {
    s.verdicts = { ...(s.verdicts || {}), [r]: { v: verdict, round: s.round || 0 } };
    // The tickets this PASS saw handed back but not built: driftTeam tells them. A ticket handed back later is not in it: nobody reviewed it.
    const unbuilt = r === 'code-reviewer' && verdict === 'PASS' ? arr(s.tickets).filter((x) => x.status === 'doing' && x.built == null).map((x) => x.id) : [];
    if (unbuilt.length) s.verdicts[r].unbuilt = unbuilt;
    out.push(`${s.key} ${r} ${verdict} at round ${s.round || 0}`);
    if (verdict === 'FAIL') {
      const owners = new Set(openBlocking(s).map((f) => f.owner).filter(Boolean));
      if (t) owners.add(t.id);
      for (const x of arr(s.tickets)) if (owners.has(x.id) && x.status === 'done') { x.status = 'doing'; delete x.closed; out.push(`${x.id} done → doing`); }
      for (const x of arr(s.tickets)) if (owners.has(x.id)) x.built = false;
    }
  }
  out.push(...closePassed(s, now));
  writeStory(team, s);
  return out;
}

// The user accepts a gate's `PASS (not run: …)` as PASS: the same event as the gate's Handoff, then the views.
export function acceptGate(team, key, gate, now = Date.now()) {
  return withLock(team, () => {
    const out = onHandoff(team, { agent: `technical-team:team-${gate}`, story: key, status: 'done', verdict: 'PASS' }, now);
    if (out.length) out.push(...renderTeam(team));
    return out;
  });
}

// Stories whose tickets were all started and that are still open, each with why. `ask` = only checks not run are left: the user's call.
export function unclosed(board) {
  const out = [];
  for (const { data: s } of board.stories) {
    const live = arr(s?.tickets).filter((t) => t.status !== 'dropped');
    if (!live.length || storyStatus(s) === 'done' || live.some((t) => t.status === 'todo')) continue;
    if (!Object.keys(s.verdicts || {}).length && live.some((t) => t.status === 'doing' && t.built === false)) continue; // its first build still runs
    const why = [], notRun = [], round = s.round || 0;
    for (const t of live) {
      if (t.status === 'blocked') why.push(`${t.id} blocked`);
      else if (t.status === 'doing' && (t.built == null || (t.built === false && gatesPassed(s)))) why.push(`${t.id}: no builder handed it back \`done\` since it was last sent to build`);
    }
    if (openBlocking(s).length) why.push(`open ${openBlocking(s).map((f) => f.id).join(' ')}`);
    for (const g of gatesOf(s)) {
      const v = s.verdicts?.[g];
      if (!v) why.push(`${g} has not run`);
      else if (v.v === 'FAIL') why.push(`${g} FAIL at round ${v.round}`);
      else if (g === 'code-reviewer' && v.round !== round) why.push(`${g} has not seen round ${round}`);
      else if (v.v === 'NOT-RUN') notRun.push({ gate: g, checks: v.checks, session: v.session, asked: !!v.asked });
    }
    out.push({ story: s.key, ask: !why.length && notRun.length > 0, notRun, why: [...why, ...notRun.map((n) => `${n.gate} did not run: ${n.checks}`)] });
  }
  return out;
}
export const unclosedText = (u) => `${u.story} built, not closed: ${u.why.join(' · ')}${u.ask ? ` → ask the user: accept (${u.notRun.map((n) => `\`team-state.mjs accept ${u.story} ${n.gate}\``).join(', ')}), run the rest, or keep it open` : ''}`;
// At the end of a turn: the checks not run that this session has not been told to ask about yet; told once.
export function askNotRun(team, session, opt) {
  const due = () => unclosed(readBoard(team)).filter((u) => u.ask && u.notRun.some((n) => !n.asked && n.session === session));
  if (!session || !due().length) return [];
  return withLock(team, () => due().map((u) => {
    const s = loadStory(team, u.story);
    for (const n of u.notRun) s.verdicts[n.gate].asked = true;
    writeStory(team, s);
    return unclosedText(u);
  }), opt);
}

// ---- reports ----
export function stalled(board, now = Date.now()) {
  return board.stories.flatMap((x) => arr(x.data?.tickets).filter((t) => t.status === 'doing' && now - x.mtime > STALL_HOURS * 3600e3)
    .map((t) => ({ ticket: t.id, hours: Math.floor((now - x.mtime) / 3600e3) })));
}

export function report(team, now = Date.now()) {
  const board = readBoard(team);
  const ts = board.stories.flatMap((x) => arr(x.data?.tickets));
  const by = (st) => ts.filter((t) => t.status === st).map((t) => t.id);
  const sp = sprintProgress(board);
  const st = stalled(board, now);
  const p1 = allIssues(board).filter((i) => i.priority === 'P1' && !ISSUE_CLOSED.includes(i.status)).map((i) => i.id);
  const risks = allIssues(board).filter((i) => i.type === 'risk' && !ISSUE_CLOSED.includes(i.status)).map((i) => i.id);
  const signals = [];
  if (by('blocked').length) signals.push(`blocked: ${by('blocked').join(' ')}`);
  if (st.length) signals.push(`stalled: ${st.map((x) => `${x.ticket} ${x.hours}h`).join(' ')}`);
  if (sp?.end && Date.parse(sp.end) + 86400000 <= now) signals.push(`sprint ${sp.id} ended ${sp.end}`);
  if (risks.length) signals.push(`open risks: ${risks.join(' ')}`);
  return { sprint: sp, done: by('done'), doing: by('doing'), blocked: by('blocked'), todo: by('todo'), stalled: st, p1, risks, signals, unclosed: unclosed(board).map(unclosedText) };
}

// Where the board disagrees with its views, its own rules or git, now. Read-only.
export function driftTeam(team, { commits } = {}) {
  const out = [];
  const add = (file, kind, text) => out.push({ file, kind, text });
  const board = readBoard(team);
  // One line a document; `docs` lists them all.
  const docs = docsDrift(team, board);
  for (const f of new Set(docs.map((d) => d.file))) { const ps = docs.filter((d) => d.file === f); add(f, 'document', `${ps[0].text}${ps.length > 1 ? ` (+${ps.length - 1}: team-state.mjs docs)` : ''}`); }
  if (!board.stories.length && !board.backlog) return out;
  for (const [f, render] of [['TASKS.md', renderTasks], ['ISSUES.md', renderIssues]]) {
    const p = join(team, f);
    if (existsSync(p) && readFileSync(p, 'utf8').replace(/\r\n/g, '\n') !== render(board)) add(f, 'view-stale', `${f} differs from the view of the JSON (edited by hand, or written around the hook)`);
  }
  const ids = new Map();
  for (const x of board.stories) {
    const s = x.data;
    const f = `stories/${basename(x.file)}`;
    if (!s) { add(f, 'invalid-json', 'not valid JSON'); continue; }
    for (const m of validateStory(s, x.file)) add(f, 'schema', m);
    if (s.status !== storyStatus(s)) add(f, 'story-status', `${s.key} ${s.status}, its tickets say ${storyStatus(s)}`);
    for (const t of arr(s.tickets)) {
      const fs = openBlocking(s).filter((g) => g.owner === t.id).map((g) => g.id);
      if (t.status === 'done' && fs.length) add(f, 'ticket-done-blocker', `${t.id} done with open ${fs.join(' ')}`);
      // `built: false` = its builder still runs.
      if (t.status === 'doing' && t.built == null && gatesPassed(s) && arr(s.verdicts['code-reviewer']?.unbuilt).includes(t.id)) add(f, 'ticket-not-built', `${t.id} still doing though every gate passed: its builder never handed back \`done\` (a \`needs-input\` leaves it open). Settle what it asked; then its \`done\` and a new review close it, or the user sets it done`);
    }
  }
  if (board.backlog) for (const m of validateBacklog(board.backlog)) add('backlog.json', 'schema', m);
  for (const i of allIssues(board)) { if (ids.has(i.id)) add(i.story ? `stories/${i.story}.json` : 'backlog.json', 'duplicate-id', `${i.id} also in ${ids.get(i.id) || 'backlog'}`); ids.set(i.id, i.story); }
  const max = Math.max(0, ...allIssues(board).map((i) => Number(i.id.slice(1)) || 0));
  if (board.backlog && board.backlog.nextIssue <= max) add('backlog.json', 'next-id', `nextIssue ${board.backlog.nextIssue} ≤ I${max}`);
  const log = commits ?? (() => {
    try {
      return execFileSync('git', ['log', `--since=${SCAN_DAYS}.days`, '--format=%h%x09%s', '-n', '2000'], { cwd: dirname(team), encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })
        .split('\n').filter(Boolean).map((l) => { const [hash, ...s] = l.split('\t'); return { hash, subject: s.join('\t') }; });
    } catch { return null; }
  })();
  for (const i of allIssues(board)) {
    if (!ISSUE_CLOSED.includes(i.status) && i.status !== 'in-progress') {
      const hit = (log || []).find((c) => new RegExp(`(^|[^A-Za-z0-9-])${i.id}(?![0-9A-Za-z-])`).test(c.subject));
      if (hit) add('ISSUES.md', 'issue-open-committed', `${i.id} ${i.status}, commit ${hit.hash} names it`);
    }
  }
  return out;
}

// ---- commands ----
// Several issues → one story and one ticket named after the first: one build, one round of gates, closed together.
export const fromIssue = (team, ids) => withLock(team, () => takeIssues(team, ids));
function takeIssues(team, ids) {
  const list = [...new Set([ids].flat())], id = list[0];
  const b = readJson(backlogPath(team));
  const own = list.map((x) => {
    const i = b && arr(b.issues).find((y) => y.id === x);
    if (!i) throw new Error(`${x} is not in .team/backlog.json (an issue of a story is fixed in its story)`);
    if (ISSUE_CLOSED.includes(i.status)) throw new Error(`${x} is ${i.status}`);
    if (i.type === 'check') throw new Error(`${x} is a check: nothing to build, so no story. Run the check and report it; a defect it finds is a new issue`);
    return i;
  });
  const i = own[0], more = own.length - 1;
  const title = more ? `${cut(i.title, LIMITS.titleWords - 2).slice(0, LIMITS.title - 9).trim()} +${more} more` : i.title;
  if (!KEY_RE.test(id)) throw new Error(`${id} cannot be a story key`);
  if (existsSync(storyPath(team, id))) throw new Error(`stories/${id}.json exists`);
  const t = { id: `${id}-T1`, title, owner: 'developer', status: 'todo', files: [...new Set(own.flatMap((x) => arr(x.files)).map((f) => f.replace(/:\d+(-\d+)?$/, '')))] };
  if (b.sprint?.current) t.sprint = b.sprint.current.id;
  const s = { v: 2, key: id, title, area: i.area, status: 'todo', step: 'intake', next: 'intake: the contract; then the debugger, or the owner when the cause is shown', round: 0, gates: ['code-reviewer'], tickets: [t], issues: own.map((x) => ({ ...x, ticket: t.id })) };
  if (!s.area) delete s.area;
  b.issues = b.issues.filter((x) => !list.includes(x.id));
  writeStory(team, s); writeBacklog(team, b); renderTeam(team);
  return s;
}

export const closeSprint = (team, opt) => withLock(team, () => endSprint(team, opt));
function endSprint(team, { remove = false, now = Date.now() } = {}) {
  const board = readBoard(team);
  const b = board.backlog || emptyBacklog();
  const id = b.sprint?.current?.id || `closed-${today(now)}`;
  const lines = [];
  archiveDone(team, board);
  for (const x of board.stories) {
    const s = x.data;
    if (!s || storyStatus(s) !== 'done') continue;
    for (const t of arr(s.tickets)) lines.push({ id: t.id, story: s.key, title: t.title, status: t.status, priority: t.priority, closed: t.closed });
    for (const i of arr(s.issues)) lines.push({ id: i.id, story: s.key, title: i.title, type: i.type, priority: i.priority, status: i.status, closed: i.closed });
    for (const f of arr(s.findings)) lines.push({ id: `${s.key}#${f.id}`, story: s.key, title: f.title, type: 'finding', severity: f.severity, status: f.status, file: f.file });
    unlinkSync(x.file);
  }
  const keep = [];
  for (const i of arr(b.issues)) (ISSUE_CLOSED.includes(i.status) ? lines.push({ id: i.id, title: i.title, type: i.type, priority: i.priority, status: i.status, closed: i.closed }) : keep.push(i));
  b.issues = keep;
  if (!remove && lines.length) {
    mkdirSync(join(team, 'archive'), { recursive: true });
    appendFileSync(join(team, 'archive', `${id}.jsonl`), lines.map((l) => JSON.stringify(Object.fromEntries(Object.entries(l).filter(([, v]) => v != null)))).join('\n') + '\n');
  }
  b.sprint = { current: b.sprint?.next || null, next: null };
  writeBacklog(team, b); renderTeam(team);
  return { sprint: id, closed: lines.length, archived: !remove };
}

// ---- the hand-written documents: work/<KEY>.md, ARCHITECTURE.md, DESIGN.md (templates/core/) ----
const PARTS = {
  story: { Spec: ['Purpose', 'Goals', 'Acceptance criteria', 'Out of scope', 'Replaces', 'Risks', 'Assumptions'], Design: ['Approach', 'Contracts', 'Data'], Screens: ['Flow', 'Layout', 'States'], Decisions: [] },
  architecture: { 'Tech stack': [], Structure: [], 'Design pattern': [], Conventions: [], Commands: [], Decisions: [] },
  design: { Style: [], Foundations: [], Components: [], Layout: [], Motion: [], Patterns: [], Wording: [], Accessibility: [], Decisions: [] },
};
const DOC_LINES = { story: 250, architecture: 120, design: 150 };
export const MAX_ACS = 12;
export const OPTIONS_PAGE = 'design-options.html';
// Which document a path is: {team, kind, name}, or null.
export function docOf(file) {
  const m = String(file).replace(/\\/g, '/').match(/^((?:.*\/)?\.team)\/(work\/([^/]+)\.md|ARCHITECTURE\.md|DESIGN\.md)$/);
  return m && { team: m[1], name: m[2], kind: m[3] ? 'story' : m[2] === 'DESIGN.md' ? 'design' : 'architecture' };
}
// "Spec, Goals" in order: what is missing, not in the template, or out of place.
function order(have, want, at) {
  const p = want.filter((x) => !have.includes(x)).map((x) => `${at}no "${x}"`);
  p.push(...have.filter((x) => !want.includes(x)).map((x) => `${at}"${x}" is not in the template: put it where it belongs`));
  p.push(...have.filter((x, n) => have.indexOf(x) !== n).map((x) => `${at}"${x}" twice`));
  const known = [...new Set(have.filter((x) => want.includes(x)))];
  if (!p.length && known.some((x, n) => x !== want[n])) p.push(`${at}order is ${want.join(' · ')}`);
  return p;
}
// A backticked path: has a folder, and a file extension or a closing slash; not a URL, a route, a package or a placeholder.
const PATH_RE = /`((?:[\w.()[\]-]+\/)+[\w.()[\]-]*)(?::[\w.-]+)?`/g;
const isPath = (x) => x.endsWith('/') || /\.[a-z][a-z0-9]{0,7}$/i.test(x);
export function docProblems(kind, text, root = null) {
  const parts = PARTS[kind], p = [], lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const heads = [];
  let fence = false, dead = new Set(), acs = [];
  lines.forEach((l, n) => {
    const open = fence;
    if (/^\s*```/.test(l)) fence = !fence;
    const h = !open && !fence && l.match(/^(#{2,3}) +(.+?)\s*$/);
    if (h) heads.push({ level: h[1].length, name: h[2], text: [] });
    else heads.at(-1)?.text.push(l);
    if (l.length > LIMITS.line) p.push(`line ${n + 1}: ${l.length} characters (max ${LIMITS.line})`);
    if (open || fence) return;
    const ac = l.match(/^\s*[-*] +(AC\d+)\b/);
    if (ac && heads.at(-1)?.name === 'Acceptance criteria') acs.push(ac[1]);
    if (root && kind !== 'story') for (const [, x] of l.matchAll(PATH_RE)) if (isPath(x) && !existsSync(join(root, x))) dead.add(x);
  });
  if (fence) p.push('a ``` block is not closed');
  const tops = heads.filter((h) => h.level === 2);
  p.push(...order(tops.map((h) => h.name), Object.keys(parts), ''));
  const filled = (h) => h.text.some((l) => l.trim());
  for (const [i, h] of heads.entries()) {
    if (h.level !== 2) { if (!filled(h)) p.push(`"${h.name}" is empty: write none`); continue; }
    const end = heads.findIndex((x, n) => n > i && x.level === 2);
    const subs = heads.slice(i + 1, end < 0 ? undefined : end).map((x) => x.name);
    if (!filled(h) && !subs.length) p.push(`"${h.name}" is empty: write none`);
    // Design and Screens a story does not need are one line: none.
    if (parts[h.name]?.length && !(!subs.length && h.name !== 'Spec' && /^none\b/i.test(h.text.join('\n').trim()))) p.push(...order(subs, parts[h.name], `${h.name}: `));
  }
  if (kind === 'story') {
    if (tops.some((h) => h.name === 'Spec') && !acs.length) p.push('no acceptance criterion (`- AC1: <condition>, <action> → <visible result>`)');
    if (acs.length > MAX_ACS) p.push(`${acs.length} acceptance criteria (max ${MAX_ACS}): split the story`);
    for (const x of new Set(acs.filter((y, n) => acs.indexOf(y) !== n))) p.push(`${x} twice`);
  }
  if (kind === 'story') {
    const r = replacesOf(text);
    for (const l of r.bad) p.push(`Replaces: "${l}" is not \`- <KEY> AC2, AC3: <why>\` or \`- <KEY> all: <why>\``);
    if (root) for (const x of r.list) {
      const old = join(root, '.team', 'archive', `${x.key}.md`);
      if (!existsSync(old)) { p.push(`Replaces: no .team/archive/${x.key}.md${existsSync(join(root, '.team', 'work', `${x.key}.md`)) ? ' (its story is open: change that spec instead)' : ''}`); continue; }
      const has = acLines(readFileSync(old, 'utf8')), gone = arr(x.acs).filter((a) => !has.some((h) => h.id === a));
      if (gone.length) p.push(`Replaces: ${x.key} has no ${gone.join(', ')}`);
    }
  }
  const size = lines.length - (lines.at(-1) === '' ? 1 : 0);
  if (size > DOC_LINES[kind]) p.push(`${size} lines (max ${DOC_LINES[kind]}): keep what new code must follow`);
  if (dead.size) p.push(`no such file: ${[...dead].join(', ')}`);
  return p;
}
// The ACs of a spec, each with the lines it takes (a wrapped AC goes on in indented lines).
function acLines(text) {
  const out = [];
  let on = false, cur = null;
  String(text).split('\n').forEach((l, n) => {
    if (/^#{2,3} /.test(l)) { on = /^### +Acceptance criteria\s*$/.test(l); cur = null; return; }
    const m = on && l.match(/^\s*[-*] +(AC\d+)\b/);
    if (m) out.push(cur = { id: m[1], from: n, to: n });
    else if (cur && /^\s+\S/.test(l)) cur.to = n; else cur = null;
  });
  return out;
}
// `### Replaces` of a spec: what it takes over from the specs in archive/. Only the exact forms count, for the hook deletes by them.
export function replacesOf(text) {
  const list = [], bad = [];
  let on = false;
  for (const l of String(text).replace(/\r\n/g, '\n').split('\n')) {
    if (/^#{2,3} /.test(l)) { on = /^### +Replaces\s*$/.test(l); continue; }
    const item = on && l.match(/^\s*[-*] +(.+?)\s*$/)?.[1];
    if (!item || /^(none\b|<)/i.test(item)) continue;
    const m = item.match(/^([A-Z][A-Z0-9]{1,5}(?:-\d+)?) (all|AC\d+(?:, ?AC\d+)*)(?::.*)?$/);
    if (m) list.push({ key: m[1], acs: m[2] === 'all' ? null : m[2].split(/, ?/) }); else bad.push(item);
  }
  return { list, bad };
}
// A finished story takes the ACs it replaced out of the old spec; a spec with no AC left is deleted: archive/ holds what the product does now.
function applyReplaces(team, file) {
  const out = [];
  for (const { key, acs } of replacesOf(readFileSync(file, 'utf8')).list) {
    const old = join(team, 'archive', `${key}.md`);
    if (!existsSync(old)) continue;
    const lines = readFileSync(old, 'utf8').replace(/\r\n/g, '\n').split('\n'), has = acLines(lines.join('\n'));
    const go = has.filter((x) => !acs || acs.includes(x.id));
    if (!acs || (go.length && go.length === has.length)) { unlinkSync(old); out.push(`archive/${key}.md deleted (replaced)`); continue; }
    if (!go.length) continue;
    writeFileSync(old, lines.filter((_, n) => !go.some((x) => n >= x.from && n <= x.to)).join('\n'));
    out.push(`archive/${key}.md: ${go.map((x) => x.id).join(', ')} removed (replaced)`);
  }
  return out;
}
// Every hand-written document of the project, as drift lines; plus a story's file with no story.
export function docsDrift(team, board = readBoard(team)) {
  const out = [], root = dirname(resolve(team)), keys = new Set(board.stories.map((x) => basename(x.file, '.json')));
  const work = existsSync(join(team, 'work')) ? readdirSync(join(team, 'work')).filter((f) => f.endsWith('.md')) : [];
  for (const f of ['ARCHITECTURE.md', 'DESIGN.md', ...work.map((x) => `work/${x}`)]) {
    if (!existsSync(join(team, f))) continue;
    out.push(...docProblems(docOf(`.team/${f}`).kind, readFileSync(join(team, f), 'utf8'), root).map((text) => ({ file: f, kind: 'document', text })));
    if (f.startsWith('work/') && board.stories.some((x) => x.data && basename(x.file, '.json') === basename(f, '.md') && partly(x.data))) out.push({ file: f, kind: 'partly-dropped', text: `some tickets were dropped: take what was not built out of its ACs and Replaces, then team-state.mjs settle ${basename(f, '.md')}` });
    if (f.startsWith('work/') && !keys.has(basename(f, '.md'))) out.push({ file: f, kind: 'no-story', text: `no .team/stories/${basename(f, '.md')}.json: its story is gone, archive or delete the file on the user's word` });
  }
  return out;
}
// Into .team/archive/, never over a file already there.
function toArchive(team, file, sub = '') {
  const from = join(team, 'work', file), [, stem, ext] = file.match(/^(.*)(\.[^.]+)$/);
  if (!existsSync(from)) return null;
  const dir = join(team, 'archive', sub);
  mkdirSync(dir, { recursive: true });
  let to = file;
  for (let n = 2; existsSync(join(dir, to)); n++) to = `${stem}-${n}${ext}`;
  renameSync(from, join(dir, to));
  return to;
}
// A done story's file leaves work/; every render does it, so no agent has to remember. Built → archive/, after it took over what it replaces;
// dropped with nothing built → archive/dropped/, and the old specs stay. Partly dropped → it waits in work/ (docsDrift says so): its ACs and
// Replaces may name work nobody did, and only a person can tell. `settle` files it once they are right.
const partly = (s) => storyStatus(s) === 'done' && ['done', 'dropped'].every((st) => arr(s.tickets).some((t) => t.status === st));
export function settleSpec(team, key) {
  const f = `${key}.md`, x = readBoard(team).stories.find((y) => basename(y.file, '.json') === key);
  if (!KEY_RE.test(key) || !existsSync(join(team, 'work', f))) throw new Error(`no .team/work/${key}.md`);
  if (x && !(x.data && partly(x.data))) throw new Error(`${key} is not a done story with dropped tickets: the hook files its spec`);
  const out = applyReplaces(team, join(team, 'work', f));
  return [...out, `work/${f} → archive/${toArchive(team, f)}`];
}
export function archiveDone(team, board = readBoard(team)) {
  const out = [];
  for (const x of board.stories) {
    const f = `${basename(x.file, '.json')}.md`;
    if (!x.data || storyStatus(x.data) !== 'done' || !existsSync(join(team, 'work', f))) continue;
    if (partly(x.data)) continue;
    const built = arr(x.data.tickets).some((t) => t.status === 'done');
    if (built) out.push(...applyReplaces(team, join(team, 'work', f)));
    toArchive(team, f, built ? '' : 'dropped');
  }
  return out;
}
export const archiveOptions = (team) => toArchive(team, OPTIONS_PAGE);

// ---- migrate a ≤0.43 workspace (items/*.json, TASKS.md, ISSUES.md, STATE.md) to stories/ + backlog.json ----
const tables = (md) => {
  const out = [];
  let cur = null, h2 = null;
  for (const l of String(md).replace(/\r\n/g, '\n').split('\n')) {
    const h = l.match(/^##\s+(.*)$/);
    if (h) { h2 = h[1]; cur = null; continue; }
    if (!/^\s*\|/.test(l)) { cur = null; continue; }
    const cells = l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replace(/`/g, ''));
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    if (!cur) { cur = { h2, head: cells.map((c) => c.toLowerCase()), rows: [] }; out.push(cur); } else cur.rows.push(Object.fromEntries(cur.head.map((k, i) => [k, cells[i] ?? ''])));
  }
  return out;
};
const cut = (s, n) => String(s || '').replace(/[`<>]/g, '').trim().split(/\s+/).filter(Boolean).slice(0, n).join(' ');
const list = (v) => String(v || '').split(/[,\s]+/).map((x) => x.trim()).filter((x) => x && !/^[–-]$/.test(x));
const firstWord = (s) => (String(s || '').toLowerCase().match(/^[a-z-]+/) || [''])[0];
// ≤0.43 rows used free words: `feature/gap`, `tech-debt`, lowercase areas such as `auth/guide`.
const OLD_TYPES = { feature: 'enhancement', gap: 'enhancement', improvement: 'enhancement', ux: 'enhancement', 'tech-debt': 'debt', chore: 'debt', risk: 'risk' };
const oldType = (s) => { const w = firstWord(s); return ISSUE_TYPES.includes(w) ? w : OLD_TYPES[w] || 'bug'; };
const oldArea = (s) => { const a = String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24); return AREA_RE.test(a) ? a : undefined; };
const OLD_BY = { qa: 'qa', 'code-reviewer': 'code-reviewer', security: 'security', dba: 'dba' };

export function migrateTeam(team, { write = false, now = Date.now() } = {}) {
  const notes = [];
  const read = (f) => (existsSync(join(team, f)) ? readFileSync(join(team, f), 'utf8') : '');
  const items = existsSync(join(team, 'items')) ? readdirSync(join(team, 'items')).filter((f) => f.endsWith('.json')).map((f) => readJson(join(team, 'items', f))).filter(Boolean) : [];
  const stories = new Map();
  const slugToKey = new Map();
  for (const it of items) {
    if (!KEY_RE.test(it.key || '')) { notes.push(`${it.slug}: no valid key, skipped`); continue; }
    slugToKey.set(it.slug, it.key);
    const s = { v: 2, key: it.key, title: cut(it.title, LIMITS.titleWords) || it.key, status: 'todo', step: it.step ? String(it.step).slice(0, 40) : undefined, next: it.next ? cut(it.next, LIMITS.next) : undefined,
      round: Number.isInteger(it.round) ? it.round : 0, gates: [], verdicts: {}, findings: [], questions: arr(it.questions), decisions: arr(it.decisions), notes: arr(it.notes).slice(0, LIMITS.notes), tickets: [], issues: [] };
    if (AREA_RE.test(it.area || '')) s.area = it.area;
    for (const [g, v] of Object.entries(it.verdicts || {})) {
      const gate = OLD_BY[g] || g;
      if (!GATES.includes(gate)) continue;
      const m = String(v).match(/(PASS|FAIL)[^\d]*(?:r(\d+))?/i);
      if (m) { s.verdicts[gate] = { v: m[1].toUpperCase(), round: Number(m[2] ?? s.round) }; s.gates.push(gate); }
    }
    if (!s.gates.length) s.gates = ['code-reviewer'];
    for (const f of arr(it.findings)) {
      const x = { id: f.id, title: cut(f.title, LIMITS.titleWords), by: f.by, severity: f.severity, blocking: !!f.blocking, status: f.status === 'verified' ? 'fixed' : f.status, test: f.test, owner: f.owner };
      for (const k of ['detail', 'challenge', 'reopened', 'file']) if (f[k] != null) x[k] = f[k];
      if (!x.owner || storyKeyOf(x.owner) !== s.key) delete x.owner;
      s.findings.push(x);
    }
    s._live = new Map(arr(it.tickets).map((t) => [t.id, t.status]));
    s._done = it.status === 'done';
    for (const k of ['step', 'next']) if (s[k] === undefined) delete s[k];
    stories.set(s.key, s);
  }
  const tasks = read('TASKS.md');
  let sprint = null;
  const cm = tasks.match(/^Current:\s*\*\*S(\d+)\*\*\s*·\s*(\d{4}-\d\d-\d\d)\s*→\s*(\d{4}-\d\d-\d\d)(?:\s*·\s*goal:\s*([^·\n]*))?/m);
  if (cm) sprint = { id: `S${cm[1]}`, start: cm[2], end: cm[3], ...(cm[4] && cm[4].trim() ? { goal: cut(cm[4], 20) } : {}) };
  const closedKeys = new Set();
  const cl = tasks.split(/^##\s+Closed items\b.*$/m)[1]?.split(/^##\s/m)[0] || '';
  for (const m of cl.matchAll(/\b([A-Z][A-Z0-9]{1,5})\b/g)) closedKeys.add(m[1]);
  const risks = [];
  for (const t of tables(tasks)) {
    if (/^risks\b/i.test(t.h2 || '')) { for (const r of t.rows) if (['open', 'watching'].includes(firstWord(r.status))) risks.push(r); continue; }
    if (!t.head.includes('ticket')) continue;
    const key = (String(t.h2 || '').match(/·\s*([A-Z][A-Z0-9]{1,5})\b/) || [])[1];
    if (!key || (closedKeys.has(key) && !stories.has(key))) continue;
    let s = stories.get(key);
    if (!s) {
      const title = String(t.h2).split(/\s+—\s+/)[1];
      s = { v: 2, key, title: cut(title, LIMITS.titleWords) || key, status: 'todo', round: 0, gates: ['code-reviewer'], tickets: [], issues: [], _live: new Map(), _done: false };
      stories.set(key, s);
    }
    for (const r of t.rows) {
      if (storyKeyOf(r.ticket) !== key) continue;
      const words8 = cut(r.summary, LIMITS.titleWords);
      const tk = { id: r.ticket, title: words8 || r.ticket, owner: BUILDERS.includes((r.owner || '').toLowerCase()) ? r.owner.toLowerCase() : 'developer', status: s._done ? 'done' : (s._live.get(r.ticket) || 'todo'), files: list(r.files) };
      const rest = String(r.summary || '').trim().split(/\s+/).slice(LIMITS.titleWords).join(' ');
      if (rest) tk.desc = cut(rest, LIMITS.desc);
      const deps = list(r['depends on']).filter((x) => storyKeyOf(x));
      if (deps.length) tk.depends = deps;
      const acs = list(r.acs).filter((x) => /-AC\d+$/.test(x));
      if (acs.length) tk.acs = acs;
      if (/^S\d+$/.test(r.sprint || '')) tk.sprint = r.sprint;
      s.tickets.push(tk);
    }
  }
  // An item with no TASKS.md section still needs a ticket: one, from its title.
  for (const s of stories.values()) {
    if (!s.tickets.length) {
      const st = s._done ? 'done' : (s.findings.length || s.step ? 'doing' : 'todo');
      s.tickets.push({ id: `${s.key}-T1`, title: s.title, owner: 'developer', status: st, files: [] });
    }
  }
  const backlog = emptyBacklog();
  backlog.sprint.current = sprint;
  const iss = read('ISSUES.md');
  const nm = iss.match(/^Next ID:\s*I(\d+)/m);
  let maxId = 0;
  const archived = [];
  for (const t of tables(iss)) {
    if (!t.head.includes('status') || !t.head.includes('id')) continue;
    for (const r of t.rows) {
      if (!ISSUE_ID_RE.test(r.id || '')) continue;
      maxId = Math.max(maxId, Number(r.id.slice(1)));
      const st = firstWord(r.status);
      const i = { id: r.id, title: cut(r.title, LIMITS.titleWords) || r.id, type: oldType(r.type), status: ISSUE_STATUSES.includes(st) ? st : 'open' };
      if (SEVERITIES.includes(firstWord(r.severity))) i.severity = firstWord(r.severity);
      if (PRIORITIES.includes((r.priority || '').trim())) i.priority = r.priority.trim();
      const area = oldArea(r.area);
      if (area) i.area = area;
      if (r.source && !/^[–-]$/.test(r.source.trim())) i.source = cut(r.source, 8);
      const esc = String(r.source || '').match(/escaped\s+([a-z0-9][a-z0-9-]*)/);
      if (esc) { const k = slugToKey.get(esc[1]) || deriveKey(esc[1]); if (k) i.escaped = k; }
      if (ISSUE_CLOSED.includes(i.status)) { archived.push(i); continue; }
      const key = slugToKey.get((r.item || '').trim());
      const s = key && stories.get(key);
      // In progress belongs to a running ticket: kept in its open story (tied to its one doing or open ticket, else reopened so
      // no ticket's close leaves it in progress), reopened in the backlog.
      if (s && !s._done) {
        const open = arr(s.tickets).filter((t) => t.status !== 'done'), doing = open.filter((t) => t.status === 'doing');
        const t = doing.length === 1 ? doing[0] : open.length === 1 ? open[0] : null;
        if (i.status === 'in-progress') { if (t) i.ticket = t.id; else i.status = 'open'; }
        s.issues.push(i);
      }
      else backlog.issues.push(i.status === 'in-progress' ? { ...i, status: 'open' } : i);
    }
  }
  for (const r of risks) {
    maxId += 1;
    backlog.issues.push({ id: `I${maxId}`, title: cut(r.risk && !/^R\d+$/.test(r.risk) ? r.risk : (r.description || r.title || r.risk), LIMITS.titleWords) || `Risk ${r.risk}`, type: 'risk', status: 'open', source: cut(`risk ${r.risk || ''} TASKS.md`, 8) });
  }
  backlog.nextIssue = Math.max(nm ? Number(nm[1]) : 1, maxId + 1);
  const out = [];
  for (const s of stories.values()) {
    delete s._live; delete s._done;
    s.status = storyStatus(s);
    if (s.status === 'done') compactStory(s, now);
    const errs = validateStory(s);
    if (errs.length) { notes.push(`${s.key}: ${errs.slice(0, 3).join('; ')}${errs.length > 3 ? ` (+${errs.length - 3})` : ''} — fix it by hand after --write`); }
    out.push(s);
  }
  if (write) {
    for (const s of out) writeJson(storyPath(team, s.key), s);
    writeBacklog(team, backlog);
    const old = join(team, 'archive', 'v1');
    mkdirSync(old, { recursive: true });
    for (const f of ['items', 'reports', 'STATE.md', 'TASKS.md', 'ISSUES.md']) if (existsSync(join(team, f))) renameSync(join(team, f), join(old, f));
    if (archived.length) appendFileSync(join(team, 'archive', 'migrated.jsonl'), archived.map((i) => JSON.stringify(i)).join('\n') + '\n');
    renderTeam(team);
  }
  return { stories: out.map((s) => ({ key: s.key, status: s.status, tickets: s.tickets.length, issues: s.issues.length })), backlog: { issues: backlog.issues.length, nextIssue: backlog.nextIssue, sprint: backlog.sprint.current?.id || null }, archived: archived.length, notes };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...rest] = process.argv.slice(2);
  const pos = rest.filter((x) => !x.startsWith('--'));
  const json = rest.includes('--json');
  const team = (i = 0) => pos[i] || '.team';
  try {
    if (cmd === 'render') renderTeam(team());
    else if (cmd === 'check') {
      const b = readBoard(team());
      const lines = [];
      for (const x of b.stories) {
        if (!x.data) { lines.push(`${x.file}: not valid JSON`); continue; }
        lines.push(...validateStory(x.data, x.file).map((m) => `${x.file}: ${m}`), ...planProblems(x.data, specText(team(), x.data.key)).map((p) => `${x.file}: ${p.ticket} ${p.rule}: ${p.detail}`));
      }
      if (b.backlog) lines.push(...validateBacklog(b.backlog).map((m) => `backlog.json: ${m}`));
      lines.push(...validateConfig(readConfig(team())).map((m) => `team.json: ${m}`));
      console.log(lines.join('\n') || 'board ok');
      process.exit(lines.length ? 1 : 0);
    } else if (cmd === 'report') {
      const r = report(team());
      if (json) console.log(JSON.stringify(r, null, 2));
      else {
        console.log(`${r.sprint ? `Sprint ${r.sprint.id}: ${r.sprint.done}/${r.sprint.total} tickets done` : 'No sprint open'} · done ${r.done.length} · doing ${r.doing.join(' ') || '–'} · blocked ${r.blocked.join(' ') || '–'} · todo ${r.todo.length}`);
        for (const u of r.unclosed) console.log(u);
        console.log(r.signals.length ? `signals: ${r.signals.join(' · ')}` : 'signals: none');
      }
    } else if (cmd === 'drift') {
      const ps = driftTeam(team());
      console.log(json ? JSON.stringify(ps, null, 2) : ps.length ? ps.map((p) => `${p.file} ${p.kind} — ${p.text}`).join('\n') : 'board in sync');
      process.exit(ps.length ? 1 : 0);
    } else if (cmd === 'from-issue') {
      const ids = pos.filter((x) => /^I\d+$/.test(x)), dirs = pos.filter((x) => !ids.includes(x));
      if (!ids.length || dirs.length > 1) throw new Error('usage: from-issue <I<n>…> [.team]');
      const s = fromIssue(dirs[0] || '.team', ids);
      console.log(`stories/${s.key}.json: ${s.tickets[0].id} todo${ids.length > 1 ? ` (${s.issues.map((x) => x.id).join(' ')})` : ''}`);
    } else if (cmd === 'accept') {
      const [key, gate] = pos;
      if (!KEY_RE.test(key || '') || !GATES.includes(gate)) throw new Error(`usage: accept <KEY> <${GATES.join('|')}>`);
      console.log(acceptGate(team(2), key, gate).join('\n') || 'no change');
    } else if (cmd === 'drop') {
      const [key, as] = pos;
      if (!KEY_RE.test(key || '')) throw new Error(`usage: drop <KEY> <${DROP_AS.join('|')}>`);
      console.log(dropStory(team(2), key, as).join('\n'));
    } else if (cmd === 'close-sprint') {
      console.log(JSON.stringify(closeSprint(team(), { remove: rest.includes('--delete') })));
    } else if (cmd === 'merge-backlog') {
      const left = resolveBacklog(team());
      console.log(left.length ? `still in conflict: ${left.join(' ')}` : 'no conflict left: run the checks, then commit');
      process.exit(left.length ? 1 : 0);
    } else if (cmd === 'migrate') {
      console.log(JSON.stringify({ wrote: rest.includes('--write'), ...migrateTeam(team(), { write: rest.includes('--write') }) }, null, 2));
    } else if (cmd === 'triggers') {
      const ti = rest.indexOf('--team');
      const tdir = ti >= 0 ? rest[ti + 1] : '.team';
      const files = pos.filter((f) => f !== tdir);
      const d = rest.includes('--diff') ? changedFiles(process.cwd()) : { files, added: null };
      const r = triggersFrom(d.files, readConfig(tdir), { newFiles: d.added });
      console.log(json ? JSON.stringify(r, null, 2) : `gates: ${r.gates.join(' ')}\nconsider: ${r.suggest.join(' ') || '–'}\n${Object.entries(r.why).map(([a, f]) => `  ${a} ← ${f}`).join('\n')}`);
    } else if (cmd === 'settle') {
      console.log(settleSpec(team(1), pos[0] || '').join('\n'));
    } else if (cmd === 'docs') {
      const ps = docsDrift(team());
      console.log(ps.map((p) => `${p.file} — ${p.text}`).join('\n') || 'documents ok');
      process.exit(ps.length ? 1 : 0);
    } else {
      console.error('usage: team-state.mjs render | check | report [--json] | drift [--json] | from-issue <I<n>…> | accept <KEY> <gate> | drop <KEY> <not-a-bug|wontfix|duplicate|verified> | close-sprint [--delete] | merge-backlog | migrate [--write] [<.team>] | docs [<.team>] | settle <KEY> [<.team>] | triggers [--diff] [<file...>]');
      process.exit(2);
    }
  } catch (x) { console.error(String(x.message || x)); process.exit(1); }
}
