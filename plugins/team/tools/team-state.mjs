#!/usr/bin/env node
// Item state for the technical team: `.team/items/<slug>.json` is the one source of truth for an open item
// (step, next action, QA-Fix round, findings, verdicts, questions). `.team/STATE.md` is a view generated from it.
// Used by hooks/guard.mjs (validate on write, regenerate the view) and by the orchestrator from the shell:
//   node tools/team-state.mjs check <item.json>       → exit 1 with the errors
//   node tools/team-state.mjs render [<.team dir>]    → rewrite STATE.md from items/*.json
//   node tools/team-state.mjs words <file...>         → word count, longest line, revision headings
//   node tools/team-state.mjs migrate [<.team dir>] [--write] → move a 0.31/0.32 STATE.md + findings.md to items/ (dry run by default)
//   node tools/team-state.mjs audit [<.team dir>] [--json] → what TASKS.md, ISSUES.md and STATE.md still show of closed work,
//   node tools/team-state.mjs drift [<.team dir>] [--json] → board vs items/*.json and git (exit 1 on drift)
//   node tools/team-state.mjs tickets [<.team dir>]    → the ticket check on TASKS.md (ids, owner, deps, cycles, group overlap)
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROUND_CAP = 3;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const KEY_RE = /^[A-Z][A-Z0-9]{1,5}$/;
// The item's module for people (CART, STORE, USER-AUTH); default: the slug's first word.
export const AREA_RE = /^[A-Z][A-Z0-9-]{0,23}$/;
export const FINDING_ID_RE = /^F[1-9][0-9]*$/;
export const PIPELINES = ['feature', 'fix', 'review', 'test', 'infra', 'release', 'new', 'direct'];
export const TIERS = ['T0', 'T1', 'T2'];
export const ITEM_STATUSES = ['running', 'waiting-for-user', 'blocked', 'paused', 'done'];
export const SEVERITIES = ['blocker', 'critical', 'major', 'minor'];
export const BY = ['qa', 'code-reviewer', 'security', 'dba'];
// open → fixed, or fixed → reopened → fixed …; open → challenged (the fixer's evidence, once) → rejected
// (the finder concedes or the arbiter refutes) or back to open (upheld); deferred / rejected otherwise only by the orchestrator.
export const FINDING_STATUSES = ['open', 'fixed', 'reopened', 'challenged', 'deferred', 'rejected'];
// `fixed` is closed: the next gate re-checks it and returns it `failing` → `reopened`.
export const CLOSED = ['fixed', 'deferred', 'rejected'];
// Live ticket status of an item with tickets on TASKS.md (the board holds the plan only).
export const TICKET_STATUSES = ['todo', 'doing', 'blocked', 'done'];
export const TICKET_ROLES = ['developer', 'dba', 'devops'];
export const LIMITS = { title: 60, titleWords: 8, next: 30, detail: 40, notes: 5, line: 300, specWords: 4000 };

// A short key for IDs, readable as the slug, never one taken; null when none is free (never a digit suffix):
// first word (4, then 6 letters), then fewer letters of it plus the rest (cart-charges → CARTCH, cart-chosen → CARCHO).
export const deriveKey = (slug, taken = new Set()) => {
  const [first = '', ...rest] = String(slug).split('-').map((w) => w.replace(/[^a-z0-9]/gi, '')).filter(Boolean);
  const tail = rest.join('');
  const tries = [first.slice(0, 4), first.slice(0, 6)];
  for (let i = Math.min(4, first.length); i >= 1 && tail; i--) tries.push(first.slice(0, i) + tail.slice(0, 6 - i));
  // A leading digit moves to the end: 2fa-setup → FA2.
  return tries.map((k) => k.toUpperCase().replace(/^([0-9]+)(.*)$/, '$2$1').slice(0, 6)).find((k) => KEY_RE.test(k) && !taken.has(k)) || null;
};

// The name people read in STATE.md, TASKS.md headings and reports: [AREA] [FEATURE] (cart-checkout → [CART] [CHECKOUT]).
export const itemLabel = (item) => {
  const parts = String(item.slug || '').toUpperCase().split('-').filter(Boolean);
  const area = AREA_RE.test(item.area || '') ? item.area : parts[0] || '?';
  const feature = (parts[0] === area ? parts.slice(1) : parts).join('-');
  return feature ? `[${area}] [${feature}]` : `[${area}]`;
};

const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const str = (v) => typeof v === 'string';

// A finding still to fix or re-check: blocking, not closed.
export const openBlocking = (item) => (item.findings || []).filter((f) => f.blocking && !CLOSED.includes(f.status));
// At the cap with blockers left: nothing more runs until the user decides (run-kit qa-loop § Past the cap).
export const isBlocked = (item) => item.round >= ROUND_CAP && openBlocking(item).length > 0;

export function validateItem(item, file = '') {
  const e = [];
  const req = (cond, msg) => { if (!cond) e.push(msg); };
  if (!item || typeof item !== 'object' || Array.isArray(item)) return ['item must be a JSON object'];
  req(item.v === 1, 'v must be 1');
  req(str(item.slug) && SLUG_RE.test(item.slug), 'slug: kebab-case, ≤48 chars');
  if (file && str(item.slug)) req(basename(file, '.json') === item.slug, `file name must be ${item.slug}.json`);
  req(str(item.key) && KEY_RE.test(item.key), 'key: 2-6 capitals or digits, first a capital (e.g. CART)');
  req(item.area == null || (str(item.area) && AREA_RE.test(item.area)), 'area: the module in capitals, e.g. CART or USER-AUTH (default: the first word of the slug)');
  req(str(item.title) && item.title.length <= LIMITS.title && words(item.title) <= LIMITS.titleWords, `title: ≤${LIMITS.titleWords} words and ≤${LIMITS.title} chars (verb + object)`);
  req(PIPELINES.includes(item.pipeline), `pipeline: one of ${PIPELINES.join(', ')}`);
  req(TIERS.includes(item.tier), `tier: one of ${TIERS.join(', ')}`);
  req(str(item.step) && item.step.length <= 40, 'step: short name of the current step');
  req(ITEM_STATUSES.includes(item.status), `status: one of ${ITEM_STATUSES.join(', ')}`);
  req(str(item.next) && words(item.next) <= LIMITS.next, `next: the next action, ≤${LIMITS.next} words`);
  req(Number.isInteger(item.round) && item.round >= 0, 'round: QA-Fix round, a whole number from 0');
  req(Array.isArray(item.findings), 'findings: an array ([] when none)');
  const ids = new Set();
  for (const [i, f] of (Array.isArray(item.findings) ? item.findings : []).entries()) {
    const at = `findings[${i}]${f && f.id ? ` ${f.id}` : ''}`;
    if (!f || typeof f !== 'object') { e.push(`${at}: must be an object`); continue; }
    req(str(f.id) && FINDING_ID_RE.test(f.id) && !ids.has(f.id), `${at}: id F<n>, unique within the item`);
    ids.add(f.id);
    req(str(f.title) && f.title.length <= LIMITS.title && words(f.title) <= LIMITS.titleWords, `${at}: title ≤${LIMITS.titleWords} words, ≤${LIMITS.title} chars`);
    req(BY.includes(f.by), `${at}: by one of ${BY.join(', ')}`);
    req(SEVERITIES.includes(f.severity), `${at}: severity one of ${SEVERITIES.join(', ')}`);
    req(typeof f.blocking === 'boolean', `${at}: blocking true or false`);
    req(FINDING_STATUSES.includes(f.status), `${at}: status one of ${FINDING_STATUSES.join(', ')}`);
    req(!f.blocking || (str(f.test) && f.test.trim().length >= 3), `${at}: a blocking finding needs test (failing test path::name or a repro command)`);
    req(Number.isInteger(f.reopened ?? 0) && (f.reopened ?? 0) >= 0, `${at}: reopened a whole number`);
    req(f.detail == null || (str(f.detail) && words(f.detail) <= LIMITS.detail), `${at}: detail ≤${LIMITS.detail} words`);
    req(f.challenge == null || (str(f.challenge) && words(f.challenge) <= LIMITS.detail), `${at}: challenge ≤${LIMITS.detail} words`);
    req(f.status !== 'challenged' || (str(f.challenge) && f.challenge.trim().length > 0), `${at}: a challenged finding needs challenge (the fixer's evidence)`);
  }
  for (const k of ['verdicts', 'questions', 'decisions', 'notes', 'files']) {
    if (item[k] != null) req(k === 'verdicts' ? typeof item[k] === 'object' && !Array.isArray(item[k]) : Array.isArray(item[k]), `${k}: wrong type`);
  }
  if (item.tickets != null) {
    if (!Array.isArray(item.tickets)) e.push('tickets: an array of {id, status}');
    else for (const [i, t] of item.tickets.entries()) {
      req(t && str(t.id) && new RegExp(`^${str(item.key) ? item.key : '[A-Z0-9]+'}-T[1-9][0-9]*$`).test(t.id), `tickets[${i}]: id <KEY>-T<n> with the item's key`);
      req(t && TICKET_STATUSES.includes(t.status), `tickets[${i}]: status one of ${TICKET_STATUSES.join(', ')}`);
    }
  }
  req(!item.notes || item.notes.length <= LIMITS.notes, `notes: ≤${LIMITS.notes} lines`);
  const raw = JSON.stringify(item);
  for (const k of ['cap', 'approvals', 'maxRounds', 'extraRounds', 'history']) req(!(k in item), `${k}: not part of an item (the cap is code; history is git)`);
  req(raw.length <= 12000, 'item over 12,000 chars: close findings, drop detail, move notes to the spec');
  return e;
}

const cell = (s, n = 80) => String(s ?? '–').replace(/\|/g, '/').replace(/\s+/g, ' ').trim().slice(0, n) || '–';

export function renderState(items) {
  // Sorted by label, so the items of one area sit together.
  const open = items.filter((i) => i.status !== 'done').map((i) => [itemLabel(i), i]).sort((a, b) => a[0].localeCompare(b[0]) || a[1].slug.localeCompare(b[1].slug));
  const out = [
    '# Team state',
    '',
    '> Generated from `.team/items/*.json` by the plugin — do not edit; write the item JSON instead. Resume: continue each item at **Next**.',
    '',
    '| Item | Key | Slug | Pipeline · tier | Step | Status | Round | Open blockers | Next |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const [label, i] of open) {
    const ob = openBlocking(i).map((f) => f.id).join(' ') || '–';
    out.push(`| ${cell(label, 60)} | ${i.key} | ${i.slug} | ${i.pipeline} · ${i.tier} | ${cell(i.step, 40)} | ${isBlocked(i) ? 'blocked (cap)' : i.status} | ${i.round} of ${ROUND_CAP} | ${ob} | ${cell(i.next, 200)} |`);
  }
  if (!open.length) out.push('| – | | | | | | | | nothing open |');
  // Live ticket status: in the item, never on TASKS.md (pm's plan). Finding IDs ride on their owner ticket.
  const tk = open.filter(([, i]) => Array.isArray(i.tickets) && i.tickets.length).map(([label, i]) => {
    const fs = (id) => openBlocking(i).filter((f) => f.owner === id).map((f) => f.id);
    return `- ${label}: ${i.tickets.map((t) => `${t.id} ${t.status}${fs(t.id).length ? ` (${fs(t.id).join(' ')})` : ''}`).join(' · ')}`;
  });
  if (tk.length) out.push('', '## Tickets', '', ...tk);
  const qs = open.flatMap(([label, i]) => (i.questions || []).map((q) => `- ${label}: ${cell(q.q, 200)}${q.options ? ` (${cell(q.options, 80)})` : ''}`));
  if (qs.length) out.push('', '## Waiting on the user', '', ...qs);
  const notes = open.flatMap(([label, i]) => (i.notes || []).map((n) => `- ${label}: ${cell(n, 200)}`));
  if (notes.length) out.push('', '## Notes', '', ...notes);
  return `${out.join('\n')}\n`;
}

export function readItems(teamDir) {
  const dir = join(teamDir, 'items');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => {
    try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return null; }
  }).filter((i) => i && validateItem(i).length === 0);
}

export const renderTeam = (teamDir) => writeFileSync(join(teamDir, 'STATE.md'), renderState(readItems(teamDir)));

// Spec rules, checked at compaction.
export function specProblems(text, file = '') {
  const p = [];
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  let fence = false;
  lines.forEach((l, n) => {
    if (/^\s*```/.test(l)) fence = !fence;
    if (!fence && /^#{1,6}\s.*\b(revision|revised|round\s*\d+|r\d+\s*(changes|update))\b/i.test(l)) p.push(`line ${n + 1}: a revision heading — rewrite the section in place and log the decision under "## Decision log"`);
    if (l.length > LIMITS.line) p.push(`line ${n + 1}: ${l.length} chars (max ${LIMITS.line}) — split it or point to file:symbol`);
  });
  const w = words(text);
  if (w > LIMITS.specWords) p.push(`${w} words (max ${LIMITS.specWords} per file) — split the item or compact it`);
  return file && p.length ? p.map((x) => `${file}: ${x}`) : p;
}

export function stats(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  return { words: words(text), maxLine: Math.max(0, ...lines.map((l) => l.length)), revisionHeadings: lines.filter((l) => /^#{1,6}\s.*\b(revision|revised|round\s*\d+)\b/i.test(l)).length };
}

// ---- board audit: what the views still show of work that is closed (run at an item's close, a resume and a standup) ----
export const ISSUE_CLOSED = ['fixed', 'duplicate', 'not-a-bug', 'wontfix'];
export const STALE_DAYS = 14;
const BOARD_SECTIONS = /^(sprints|risks|status report|closed items|decision log)\b/i;
const mdRows = (text) => String(text).replace(/\r\n/g, '\n').split('\n').map((l, i) => [l, i + 1]);
const rowCells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replace(/`/g, ''));

// ---- ticket check: the plan rules on TASKS.md, run by the post-write hook on every save (warns, never blocks) ----
// Pure: TASKS.md text in, [{ticket, rule, detail}] out. Tickets are rows of a `## … <slug> · <KEY> — …` section's table;
// a `### <KEY>-M<n>` heading starts a milestone; `Parallel groups: A ∥ B; C` lists the tickets that run together.
// `key` limits the check to one item's section.
export function checkTickets(text, { key } = {}) {
  const issues = [];
  const add = (ticket, rule, detail) => issues.push({ ticket, rule, detail });
  const sections = [];
  let sec = null;
  let ms = 1;
  let head = null;
  for (const [l] of mdRows(text)) {
    const h2 = l.match(/^##\s+(.*)$/);
    if (h2) {
      const m = !BOARD_SECTIONS.test(h2[1]) && h2[1].match(/·\s*([A-Z][A-Z0-9]{1,5})\b/);
      sec = m ? { key: m[1], tickets: [], groups: [] } : null;
      if (sec) sections.push(sec);
      ms = 1; head = null;
      continue;
    }
    if (!sec) continue;
    const h3 = l.match(/^###\s+[A-Z][A-Z0-9]{1,5}-M(\d+)\b/);
    if (h3) { ms = Number(h3[1]); head = null; continue; }
    const pg = l.match(/^Parallel groups:\s*(.*)$/i);
    if (pg) {
      for (const g of pg[1].split(/[;\n]/)) {
        const ids = g.split(/∥|\|\|/).map((x) => (x.match(/\b[A-Z][A-Z0-9]{1,5}-T\d+\b/) || [])[0]).filter(Boolean);
        if (ids.length > 1) sec.groups.push(ids);
      }
      continue;
    }
    if (!/^\s*\|/.test(l)) { head = null; continue; }
    const c = rowCells(l);
    if (!head) { head = c.map((x) => x.toLowerCase()); continue; }
    if (c.every((x) => /^:?-+:?$/.test(x)) || !head.includes('ticket')) continue;
    const r = Object.fromEntries(head.map((k, i) => [k, c[i] ?? '']));
    const list = (v) => String(v || '').split(/[,\s]+/).map((x) => x.trim()).filter((x) => x && x !== '–' && x !== '-');
    sec.tickets.push({ id: r.ticket, owner: (r.owner || '').toLowerCase(), files: list(r.files), deps: list(r['depends on']).filter((x) => /-T\d+$/.test(x)),
      est: r['est (d)'], acs: list(r.acs), ms });
  }
  for (const s of sections.filter((x) => !key || x.key === key)) {
    const byId = new Map();
    for (const t of s.tickets) {
      if (!new RegExp(`^${s.key}-T[1-9][0-9]*$`).test(t.id)) add(t.id, 'id-format', `ticket id must be ${s.key}-T<n>`);
      if (byId.has(t.id)) add(t.id, 'unique-id', 'id used by more than one ticket');
      else byId.set(t.id, t);
      if (!TICKET_ROLES.includes(t.owner)) add(t.id, 'role', `owner "${t.owner}" is not ${TICKET_ROLES.join(', ')}`);
      if (!t.files.length) add(t.id, 'files', 'no files');
      if (!t.acs.length) add(t.id, 'acs', 'no acceptance criteria');
      const d = Number(t.est);
      if (!(d > 0) || !Number.isInteger(d * 2)) add(t.id, 'estimate', `Est (d) "${t.est}" is not a number of days above 0 in 0.5-day steps`);
      else if (d > 2) add(t.id, 'estimate-split', `Est (d) ${d} is over 2: split the ticket`);
    }
    for (const t of s.tickets) {
      for (const d of t.deps) {
        const dep = byId.get(d);
        if (d === t.id) add(t.id, 'self-dependency', 'depends on itself');
        else if (!dep) add(t.id, 'unknown-dependency', `"${d}" is not a ticket of ${s.key}`);
        else if (dep.ms > t.ms) add(t.id, 'dependency-order', `${d} is in a later milestone (M${dep.ms} > M${t.ms})`);
      }
    }
    const state = new Map();
    const visit = (id, path) => {
      if (state.get(id) === 'done') return;
      if (state.get(id) === 'open') { add(id, 'cycle', `dependency cycle: ${[...path, id].join(' -> ')}`); return; }
      state.set(id, 'open');
      for (const d of byId.get(id).deps) if (d !== id && byId.has(d)) visit(d, [...path, id]);
      state.set(id, 'done');
    };
    for (const id of byId.keys()) visit(id, []);
    for (const g of s.groups) {
      for (const id of g) if (!byId.has(id)) add(id, 'unknown-ticket', 'in Parallel groups but not in the table');
      const ts = g.map((id) => byId.get(id)).filter(Boolean);
      for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
        const [x, y] = [ts[i], ts[j]];
        if (x.deps.includes(y.id) || y.deps.includes(x.id)) add(`${x.id}, ${y.id}`, 'dependency-order', 'a ticket and its dependency are in one parallel group');
        for (const p of x.files.map((f) => f.toLowerCase())) for (const q of y.files.map((f) => f.toLowerCase())) {
          if (p === q || p.startsWith(`${q.replace(/\/$/, '')}/`) || q.startsWith(`${p.replace(/\/$/, '')}/`)) add(`${x.id}, ${y.id}`, 'file-overlap', `${p} and ${q} overlap in one parallel group`);
        }
      }
    }
  }
  return issues;
}

// ---- deterministic close (hooks): an item set done closes its tickets and issue rows; a commit subject naming an
// open issue (`fix(cart): … (I3)`, word boundary) sets that row `fixed <hash>`. Reopen = qa sets it back to `open`.
// IDs are never reused, so a commit naming one comes after the row was made. A commit without the ID is not seen.
export const SCAN_DAYS = 90;
export const LAST_SCAN = '.last-commit';
const firstWord = (s) => (String(s || '').toLowerCase().match(/^[a-z-]+/) || [''])[0];

// Rewrite the Status cell of the ISSUES.md rows `pick(row)` names; returns [{id, line}] changed. Writes only on a change.
function setIssues(teamDir, pick) {
  const f = join(teamDir, 'ISSUES.md');
  if (!existsSync(f)) return [];
  const lines = readFileSync(f, 'utf8').split('\n');
  const done = [];
  let head = null;
  lines.forEach((l, i) => {
    if (!/^\s*\|/.test(l)) { head = null; return; }
    const c = rowCells(l);
    if (!head) { head = c.map((x) => x.toLowerCase()); return; }
    const si = head.indexOf('status');
    if (si < 0 || c.every((x) => /^:?-+:?$/.test(x))) return;
    const r = Object.fromEntries(head.map((k, j) => [k, c[j] ?? '']));
    if (!/^I\d+$/.test(r.id || '') || ISSUE_CLOSED.includes(firstWord(r.status))) return;
    const to = pick(r);
    if (!to) return;
    const raw = l.trim().replace(/^\||\|$/g, '').split('|');
    raw[si] = ` ${to} `;
    lines[i] = `|${raw.join('|')}|`;
    done.push({ id: r.id, line: i + 1, to });
  });
  if (done.length) writeFileSync(f, lines.join('\n'));
  return done;
}

// An item set done: every ticket `done` in the item, every open ISSUES.md row whose Item is the slug `fixed`.
export function closeItem(teamDir, slug) {
  const out = [];
  const f = join(teamDir, 'items', `${slug}.json`);
  try {
    const item = JSON.parse(readFileSync(f, 'utf8'));
    if (Array.isArray(item.tickets) && item.tickets.some((t) => t && t.status !== 'done')) {
      item.tickets = item.tickets.map((t) => ({ ...t, status: 'done' }));
      writeFileSync(f, `${JSON.stringify(item, null, 2)}\n`);
      out.push(`${item.tickets.map((t) => t.id).join(' ')} done`);
    }
  } catch { /* unreadable item: nothing to close */ }
  for (const d of setIssues(teamDir, (r) => ((r.item || '').trim() === slug ? 'fixed' : ''))) out.push(`${d.id} closed by item ${slug}`);
  return out;
}

// Commits → open issue rows they name (not rows of an open item: its own close handles them).
export function closeByCommits(teamDir, commits) {
  const live = new Set(readItems(teamDir).filter((i) => i.status !== 'done').map((i) => i.slug));
  return setIssues(teamDir, (r) => {
    if (live.has((r.item || '').trim())) return '';
    const hit = commits.find((c) => new RegExp(`\\b${r.id}\\b`).test(c.subject));
    return hit ? `fixed ${hit.hash}` : '';
  }).map((d) => `${d.id} closed by ${d.to.split(' ')[1]}`);
}

// Commits since the last scan (hash kept in .team/.last-commit; first scan: the last SCAN_DAYS days), oldest first.
export function newCommits(teamDir, { now = Date.now() } = {}) {
  const git = (args) => execFileSync('git', args, { cwd: dirname(teamDir), encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const mark = join(teamDir, LAST_SCAN);
    const last = existsSync(mark) ? readFileSync(mark, 'utf8').trim() : '';
    const range = last && /^[0-9a-f]{7,40}$/.test(last) ? [`${last}..HEAD`] : [`--since=${new Date(now - SCAN_DAYS * 86400000).toISOString()}`];
    const commits = git(['log', ...range, '--format=%h%x09%s', '-n', '1000']).split('\n').filter(Boolean)
      .map((l) => { const [hash, ...s] = l.split('\t'); return { hash, subject: s.join('\t') }; }).reverse();
    return { commits, head: git(['rev-parse', 'HEAD']).trim() };
  } catch { return { commits: [], head: '' }; } // not a repo, no HEAD, unknown hash → no opinion
}

export function scanCommits(teamDir, opts) {
  const { commits, head } = newCommits(teamDir, opts);
  const out = commits.length ? closeByCommits(teamDir, commits) : [];
  if (head) writeFileSync(join(teamDir, LAST_SCAN), `${head}\n`);
  return out;
}

// Each problem: { file, line, kind, text, owner, fix }. Read-only; the owners clean up (standup tidy).
export function auditTeam(teamDir, { now = Date.now() } = {}) {
  const out = [];
  const add = (file, line, kind, text, owner, fix) => out.push({ file, line, kind, text, owner, fix });
  const items = readItems(teamDir);
  // A `done` item whose JSON is still there was cut off mid-close: it is closed for the board, not open.
  const live = items.filter((i) => i.status !== 'done');
  const open = new Set(live.map((i) => i.slug));
  const openKeys = new Set(live.map((i) => i.key));
  const at = (f) => join(teamDir, f);

  const statePath = at('STATE.md');
  if (existsSync(statePath) && !readFileSync(statePath, 'utf8').includes('Generated from `.team/items')) {
    add('STATE.md', 1, 'legacy-state', 'hand-written STATE.md from an older version; its rows are not current', 'orchestrator', 'team-state.mjs migrate .team, then --write on the user\'s OK');
  }
  for (const i of items) {
    const f = at(join('items', `${i.slug}.json`));
    const days = Math.floor((now - statSync(f).mtimeMs) / 86400000);
    if (i.status === 'done') add(`items/${i.slug}.json`, 1, 'unclosed-item', `${itemLabel(i)} done but never closed`, 'orchestrator', 'finish its close (orchestrator §6)');
    else if (days >= STALE_DAYS) add(`items/${i.slug}.json`, 1, 'stale-item', `${itemLabel(i)} ${i.status}, untouched ${days} days`, 'user', 'resume it, or close it on the user\'s word');
  }

  const closedRefs = new Set();
  const riskRows = [];
  const tasksPath = at('TASKS.md');
  if (existsSync(tasksPath)) {
    const rows = mdRows(readFileSync(tasksPath, 'utf8'));
    let risks = false;
    let closedList = false;
    let riskHead = null;
    for (const [l, n] of rows) {
      const h = l.match(/^##\s+(.*)$/);
      if (h) {
        risks = /^risks\b/i.test(h[1]);
        closedList = /^closed items\b/i.test(h[1]);
        riskHead = null;
        if (BOARD_SECTIONS.test(h[1])) continue;
        const m = h[1].match(/(?:^|\s)([a-z0-9][a-z0-9-]{0,47})\s*·\s*([A-Z][A-Z0-9]{1,5})\b/);
        if (m && !open.has(m[1]) && !openKeys.has(m[2])) {
          closedRefs.add(m[1]); closedRefs.add(m[2]);
          add('TASKS.md', n, 'closed-section', `section of closed item ${m[1]} · ${m[2]}`, 'pm', 'one line under Closed items');
        }
        continue;
      }
      // A Closed items line keeps its item known as closed after its section is gone: the slug and key at its head.
      const ci = closedList && l.match(/^\s*[-*]\s+(.*)$/);
      if (ci) {
        const head = ci[1].split(/\s+—\s+|:|\s+·\s+Done\b/)[0];
        const slug = head.match(/^`?([a-z0-9][a-z0-9-]{0,47})\b/);
        const key = head.match(/\b([A-Z][A-Z0-9]{1,5})\b/);
        if (slug && !open.has(slug[1])) closedRefs.add(slug[1]);
        if (key && !openKeys.has(key[1])) closedRefs.add(key[1]);
        continue;
      }
      const s = l.match(/^Current:\s*\*\*S(\d+)\*\*\s*·\s*(\d{4}-\d\d-\d\d)\s*→\s*(\d{4}-\d\d-\d\d)/);
      if (s && Date.parse(s[3]) + 86400000 <= now) add('TASKS.md', n, 'sprint-ended', `sprint S${s[1]} ended ${s[3]} and is still current`, 'pm', 'standup close');
      if (risks && /^\s*\|/.test(l)) {
        const c = rowCells(l);
        if (!riskHead) { riskHead = c.map((x) => x.toLowerCase()); continue; }
        if (c.every((x) => /^:?-+:?$/.test(x))) continue;
        const r = Object.fromEntries(riskHead.map((k, i) => [k, c[i] ?? '']));
        // The status is the cell's first word: `open (ISSUES I24)` is open.
        riskRows.push({ line: n, id: r.risk, status: ((r.status || '').toLowerCase().match(/^[a-z-]+/) || [''])[0], source: r.source || '–', row: c.join(' ') });
      }
    }
  }
  // A risk still open that names a closed item anywhere in its row: its slug, key, a ticket of it, or `<slug>#F<n>`.
  for (const r of riskRows) {
    const refs = r.row.match(/[A-Za-z0-9-]+/g) || [];
    const finding = /([a-z0-9][a-z0-9-]*)#F\d+/.exec(r.row);
    const closedSrc = refs.some((x) => closedRefs.has(x) || closedRefs.has(x.replace(/-T\d+$/, ''))) || (finding && !open.has(finding[1]));
    // Source `project …` is a risk pm kept on purpose after its item closed (standup tidy).
    if (['open', 'watching'].includes(r.status) && closedSrc && !/^project\b/i.test(r.source)) add('TASKS.md', r.line, 'orphan-risk', `${r.id} ${r.status}, names a closed item (source: ${r.source})`, 'pm', 'close it, or qa carries it into ISSUES.md');
  }

  const links = new Map();
  const issuesPath = at('ISSUES.md');
  if (existsSync(issuesPath)) {
    let head = null;
    for (const [l, n] of mdRows(readFileSync(issuesPath, 'utf8'))) {
      if (!/^\s*\|/.test(l)) { head = null; continue; }
      const c = rowCells(l);
      if (!head) { head = c.map((x) => x.toLowerCase()); continue; }
      if (c.every((x) => /^:?-+:?$/.test(x)) || !head.includes('status')) continue;
      const r = Object.fromEntries(head.map((k, i) => [k, c[i] ?? '']));
      const st = firstWord(r.status);
      const it = (r.item || '').trim();
      if (!/^I\d+$/.test(r.id || '')) continue;
      if (ISSUE_CLOSED.includes(st)) add('ISSUES.md', n, 'closed-issue', `${r.id} ${st}`, 'qa', 'remove the row (git keeps it)');
      else if (SLUG_RE.test(it) && !open.has(it)) {
        if (st === 'in-progress') add('ISSUES.md', n, 'orphan-issue', `${r.id} in-progress, item ${it} is closed`, 'qa', 'fixed with evidence from git and the code, else open');
        else (links.get(it) || links.set(it, []).get(it)).push([r.id, n]);
      }
    }
  }
  for (const [it, ids] of links) add('ISSUES.md', ids[0][1], 'stale-link', `${ids.length} row(s) still name closed item ${it}: ${ids.map((x) => x[0]).join(' ')}`, 'qa', 'Item –');
  // The spec line rule holds for the owners' rows too (the template's `>` guidance lines are the plugin's, not theirs).
  for (const [f, owner] of [['TASKS.md', 'pm'], ['ISSUES.md', 'qa']]) {
    if (!existsSync(at(f))) continue;
    for (const [l, n] of mdRows(readFileSync(at(f), 'utf8'))) if (l.length > LIMITS.line && !/^\s*>/.test(l)) add(f, n, 'long-line', `${l.length} chars (max ${LIMITS.line})`, owner, 'shorten the cell or point to file:symbol');
  }
  return out;
}

// Board drift: where the board's status disagrees with the item JSON or git, as it stands now (not what a hook printed).
// Read-only. Each problem: { file, line, kind, text }. Used by retro-miner (boardDrift) and the outcome-board-sync eval.
//   state-stale            STATE.md is not the view of items/*.json (hook missed a write, or a hand edit)
//   tickets-mismatch       an open item's `tickets` and its TASKS.md section list different ticket IDs
//   ticket-done-blocker    a ticket `done` while it owns an open blocking finding
//   unclosed-item          an item set `done` whose close was cut off (its JSON is still in items/)
//   issue-open-committed   an open ISSUES.md row whose ID a commit subject names (git says fixed, the board says open)
//   issue-unknown-hash     a row `fixed <hash>` whose hash is not a commit of this repo
//   orphan-issue           a row `in-progress` whose item is not open
export function driftTeam(teamDir, { commits, hasCommit } = {}) {
  const out = [];
  const add = (file, line, kind, text) => out.push({ file, line, kind, text });
  const at = (f) => join(teamDir, f);
  const items = readItems(teamDir);
  const live = items.filter((i) => i.status !== 'done');
  const open = new Set(live.map((i) => i.slug));

  if (existsSync(at('STATE.md')) && readFileSync(at('STATE.md'), 'utf8').replace(/\r\n/g, '\n') !== renderState(items)) add('STATE.md', 1, 'state-stale', 'STATE.md differs from the view of items/*.json');
  for (const i of items.filter((x) => x.status === 'done')) add(`items/${i.slug}.json`, 1, 'unclosed-item', `${i.slug} done but its close was cut off`);

  // Ticket IDs per item key, from TASKS.md sections.
  const planned = new Map();
  if (existsSync(at('TASKS.md'))) {
    let key = null;
    for (const [l] of mdRows(readFileSync(at('TASKS.md'), 'utf8'))) {
      const h = l.match(/^##\s+(.*)$/);
      if (h) { key = BOARD_SECTIONS.test(h[1]) ? null : (h[1].match(/·\s*([A-Z][A-Z0-9]{1,5})\b/) || [])[1] || null; if (key && !planned.has(key)) planned.set(key, new Set()); continue; }
      const t = key && /^\s*\|/.test(l) && rowCells(l)[0].match(new RegExp(`^${key}-T\\d+$`));
      if (t) planned.get(key).add(t[0]);
    }
  }
  for (const i of live) {
    const own = Array.isArray(i.tickets) ? i.tickets : null;
    if (own && planned.has(i.key)) {
      const a = new Set(own.map((t) => t.id));
      const b = planned.get(i.key);
      const onlyItem = [...a].filter((x) => !b.has(x));
      const onlyBoard = [...b].filter((x) => !a.has(x));
      if (onlyItem.length || onlyBoard.length) add(`items/${i.slug}.json`, 1, 'tickets-mismatch', `${i.key}: item only ${onlyItem.join(' ') || '–'}; TASKS.md only ${onlyBoard.join(' ') || '–'}`);
    }
    for (const t of own || []) {
      const fs = openBlocking(i).filter((f) => f.owner === t.id).map((f) => f.id);
      if (t.status === 'done' && fs.length) add(`items/${i.slug}.json`, 1, 'ticket-done-blocker', `${t.id} done with open ${fs.join(' ')}`);
    }
  }

  if (existsSync(at('ISSUES.md'))) {
    const log = commits ?? (() => {
      try {
        return execFileSync('git', ['log', `--since=${SCAN_DAYS}.days`, '--format=%h%x09%s', '-n', '2000'], { cwd: dirname(teamDir), encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })
          .split('\n').filter(Boolean).map((l) => { const [hash, ...s] = l.split('\t'); return { hash, subject: s.join('\t') }; });
      } catch { return null; } // not a repo: no opinion on git
    })();
    const known = hasCommit ?? ((h) => {
      try { execFileSync('git', ['cat-file', '-e', `${h}^{commit}`], { cwd: dirname(teamDir), timeout: 5000, stdio: 'ignore' }); return true; } catch { return log === null; }
    });
    let head = null;
    for (const [l, n] of mdRows(readFileSync(at('ISSUES.md'), 'utf8'))) {
      if (!/^\s*\|/.test(l)) { head = null; continue; }
      const c = rowCells(l);
      if (!head) { head = c.map((x) => x.toLowerCase()); continue; }
      if (c.every((x) => /^:?-+:?$/.test(x)) || !head.includes('status')) continue;
      const r = Object.fromEntries(head.map((k, j) => [k, c[j] ?? '']));
      if (!/^I\d+$/.test(r.id || '')) continue;
      const st = firstWord(r.status);
      const it = (r.item || '').trim();
      const hash = st === 'fixed' && (r.status.match(/\b([0-9a-f]{7,40})\b/) || [])[1];
      if (hash && !known(hash)) add('ISSUES.md', n, 'issue-unknown-hash', `${r.id} fixed ${hash}: no such commit`);
      if (ISSUE_CLOSED.includes(st)) continue;
      if (st === 'in-progress' && !open.has(it)) add('ISSUES.md', n, 'orphan-issue', `${r.id} in-progress, item ${it || '–'} is not open`);
      const hit = !open.has(it) && (log || []).find((x) => new RegExp(`\\b${r.id}\\b`).test(x.subject));
      if (hit) add('ISSUES.md', n, 'issue-open-committed', `${r.id} ${st}, commit ${hit.hash} names it`);
    }
  }
  return out;
}

// ---- one-time move of a 0.31/0.32 workspace (hand-written STATE.md + reports/<slug>/findings.md) to items/ ----
const tables = (md) => {
  const out = [];
  let cur = null;
  for (const l of String(md).replace(/\r\n/g, '\n').split('\n')) {
    if (!/^\s*\|/.test(l)) { cur = null; continue; }
    const cells = l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    if (!cur) { cur = { head: cells.map((c) => c.toLowerCase()), rows: [] }; out.push(cur); } else cur.rows.push(Object.fromEntries(cur.head.map((h, i) => [h, cells[i] ?? ''])));
  }
  return out;
};
const cut = (s, n) => String(s || '').replace(/`/g, '').trim().split(/\s+/).filter(Boolean).slice(0, n).join(' ');
const OLD_BY = { QA: 'qa', CODE_REVIEW: 'code-reviewer', SECURITY: 'security', DBA: 'dba' };
const OLD_STATUS = { OPEN: 'open', IN_PROGRESS: 'open', FIXED_PENDING_RETEST: 'fixed', VERIFIED: 'fixed', REOPENED: 'reopened', DEFERRED: 'deferred', REJECTED: 'rejected' };

// Items written before 0.42.2: a finding `verified` is now `fixed` (a passing re-check leaves it fixed).
function upgradeItems(teamDir, write) {
  const dir = join(teamDir, 'items');
  const notes = [];
  if (!existsSync(dir)) return notes;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
    let item;
    try { item = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { continue; }
    const ids = (item.findings || []).filter((x) => x.status === 'verified').map((x) => { x.status = 'fixed'; return x.id; });
    if (!ids.length) continue;
    notes.push(`${item.slug || f}: ${ids.join(', ')} verified → fixed`);
    if (write) writeFileSync(join(dir, f), `${JSON.stringify(item, null, 2)}\n`);
  }
  return notes;
}

export function migrateTeam(teamDir, { write = false } = {}) {
  const upgraded = upgradeItems(teamDir, write);
  if (write && upgraded.length) renderTeam(teamDir);
  const statePath = join(teamDir, 'STATE.md');
  if (!existsSync(statePath)) return { items: [], notes: upgraded.length ? upgraded : ['no STATE.md'] };
  const md = readFileSync(statePath, 'utf8');
  const ts = tables(md);
  const active = ts.find((t) => t.head.includes('slug') && t.head.includes('next step'));
  const qafix = ts.find((t) => t.head.includes('slug') && t.head.includes('fix rounds'));
  const slugs = [...new Set([...(active?.rows || []), ...(qafix?.rows || [])].map((r) => r.slug).filter((s) => SLUG_RE.test(s || '')))];
  const items = [];
  const notes = [...upgraded];
  // Keys must not collide: explicit ones are reserved first, then deriveKey. None free → no key is invented: the item
  // is skipped with a note to add a Key column.
  const used = new Set([...(active?.rows || []), ...(qafix?.rows || [])].map((r) => r.key).filter((k) => KEY_RE.test(k || '')));
  for (const slug of slugs) {
    const a = active?.rows.find((r) => r.slug === slug) || {};
    const q = qafix?.rows.find((r) => r.slug === slug) || {};
    const fPath = join(teamDir, 'reports', slug, 'findings.md');
    let tracker = [];
    if (existsSync(fPath)) {
      const m = readFileSync(fPath, 'utf8').match(/```json\s*\n([\s\S]*?)\n```/);
      try { tracker = m ? JSON.parse(m[1]) : []; } catch { notes.push(`${slug}: findings.md tracker JSON unreadable; findings not moved`); }
    }
    const findings = tracker.map((e) => {
      const blocking = e.leadBlocking === false ? false : !!(e.blocking || e.leadBlocking === true);
      const reopened = (e.history || []).filter((h) => h.event === 'reopened').length;
      return { id: `F${Number(String(e.id).split('-B')[1]) || 0}`, title: cut(e.title, LIMITS.titleWords).slice(0, LIMITS.title) || 'Migrated finding',
        by: OLD_BY[e.origin] || 'qa', severity: SEVERITIES.includes(e.severity) ? e.severity : e.severity === 'trivial' ? 'minor' : 'major', blocking,
        status: OLD_STATUS[e.status] || 'open', test: cut(e.test || e.evidence, 25) || `re-check ${e.sourceId || e.id}`, file: e.file || '', reopened, detail: cut(`was ${e.id}${e.requirement ? ` · ${e.requirement}` : ''}`, LIMITS.detail) };
    }).filter((f) => f.id !== 'F0');
    const pipeline = PIPELINES.includes((a.pipeline || '').toLowerCase()) ? a.pipeline.toLowerCase() : 'direct';
    const status = ITEM_STATUSES.includes((a.status || '').toLowerCase()) ? a.status.toLowerCase() : 'paused';
    const item = {
      v: 1, slug, key: KEY_RE.test(a.key || q.key || '') ? (a.key || q.key) : deriveKey(slug, used),
      title: cut(slug.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()), LIMITS.titleWords).slice(0, LIMITS.title),
      pipeline, tier: pipeline === 'new' ? 'T2' : 'T1', step: cut(a.step, 6).slice(0, 40) || 'resume', status,
      next: cut(a['next step'], LIMITS.next) || 'Resume from the migrated state', round: Number.parseInt(q['fix rounds'], 10) || 0,
      findings, notes: [`migrated from 0.32 STATE.md${existsSync(fPath) ? ' and findings.md' : ''}`],
    };
    if (!item.key) { notes.push(`${slug}: not migrated: every key from its slug is taken; add a Key column (2-6 capitals) to STATE.md`); continue; }
    used.add(item.key);
    const errs = validateItem(item);
    if (errs.length) { notes.push(`${slug}: not migrated: ${errs.join('; ')}`); continue; }
    items.push(item);
    if (write) {
      mkdirSync(join(teamDir, 'items'), { recursive: true });
      writeFileSync(join(teamDir, 'items', `${slug}.json`), `${JSON.stringify(item, null, 2)}\n`);
      if (existsSync(fPath)) { mkdirSync(join(teamDir, 'archive', slug), { recursive: true }); renameSync(fPath, join(teamDir, 'archive', slug, 'findings-0.32.md')); }
    }
  }
  if (write && items.length) {
    mkdirSync(join(teamDir, 'archive'), { recursive: true });
    writeFileSync(join(teamDir, 'archive', 'STATE-0.32.md'), md);
    renderTeam(teamDir);
  }
  return { items, notes };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'check') {
    let bad = 0;
    for (const f of rest) {
      let errs;
      try { errs = validateItem(JSON.parse(readFileSync(f, 'utf8')), f); } catch (x) { errs = [`not valid JSON: ${x.message}`]; }
      for (const m of errs) console.error(`${f}: ${m}`);
      bad += errs.length;
    }
    process.exit(bad ? 1 : 0);
  } else if (cmd === 'render') {
    renderTeam(rest[0] || '.team');
  } else if (cmd === 'migrate') {
    const r = migrateTeam(rest.find((x) => !x.startsWith('--')) || '.team', { write: rest.includes('--write') });
    console.log(JSON.stringify({ wrote: rest.includes('--write'), items: r.items.map((i) => ({ slug: i.slug, round: i.round, findings: i.findings.length })), notes: r.notes }, null, 2));
  } else if (cmd === 'words') {
    for (const f of rest) console.log(JSON.stringify({ file: f, ...stats(readFileSync(f, 'utf8')) }));
  } else if (cmd === 'tickets') {
    const f = join(rest[0] || '.team', 'TASKS.md');
    const ps = existsSync(f) ? checkTickets(readFileSync(f, 'utf8')) : [];
    console.log(ps.length ? ps.map((p) => `${p.ticket} ${p.rule}: ${p.detail}`).join('\n') : 'tickets ok');
    process.exit(ps.length ? 1 : 0);
  } else if (cmd === 'drift') {
    const ps = driftTeam(rest.find((x) => !x.startsWith('--')) || '.team');
    if (rest.includes('--json')) console.log(JSON.stringify(ps, null, 2));
    else console.log(ps.length ? ps.map((p) => `${p.file}:${p.line} ${p.kind} — ${p.text}`).join('\n') : 'board in sync');
    process.exit(ps.length ? 1 : 0);
  } else if (cmd === 'audit') {
    const ps = auditTeam(rest.find((x) => !x.startsWith('--')) || '.team');
    if (rest.includes('--json')) console.log(JSON.stringify(ps, null, 2));
    else console.log(ps.length ? ps.map((p) => `${p.file}:${p.line} ${p.kind} — ${p.text} → ${p.owner}: ${p.fix}`).join('\n') : 'board clean');
  } else {
    console.error('usage: team-state.mjs check <item.json...> | render [<.team dir>] | words <file...> | migrate [<.team dir>] [--write] | audit [<.team dir>] [--json] | drift [<.team dir>] [--json] | tickets [<.team dir>]');
    process.exit(2);
  }
}
