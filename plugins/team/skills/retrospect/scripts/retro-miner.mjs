#!/usr/bin/env node
// Retrospect miner for the technical team (skill `retrospect`): scans the local Claude Code transcripts (CLI and desktop
// both write ~/.claude/projects/<project>/<session>.jsonl, subagents under <session>/subagents/, workflow agents under
// subagents/workflows/wf_*/) and turns them into counts and signals with evidence (file:line @time + a redacted snippet).
// Every signal is a keyword heuristic: open it with --show before citing it. Read-only, local only: no network,
// writes only to --out.
//   node retro-miner.mjs [--days 14] [--out <dir>] [--project <substr>] [--exclude-project <substr>]...
//                       [--exclude-session <id>] [--root <projects dir>] [--plugin technical-team] [--plugin-root <dir>]
//                       [--include-dev] [--include-probes] [--since <ISO>] [--all-versions] [--now <ISO>]
// Only sessions on the plugin version being audited count (older versions are not this plugin any more): a session
// whose cache path shows the current version, or one with no released version (a --plugin-dir run) that started on or
// after the version's start (--since, else the plugin.json install time). The previous digest next to --out
// (.team/retrospect/<date>/evidence/) gives the "last retro" column, so each version is compared with the one before.
//   node retro-miner.mjs --show <project>/<session>.jsonl:L<n> [--radius 4]   → the context of one evidence item
// → <out>/digest.md (short, for the retrospector) and <out>/digest.json (everything).
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdirSync, rmSync, rmdirSync } from 'node:fs';
import { join, dirname, relative, sep, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { driftTeam } from '../../../tools/team-state.mjs';

export const DAYS = { min: 7, max: 30, def: 14 };
export const MIN_SESSIONS_FOR_UNUSED = 5;
export const PROBE_COST = 50_000; // a session under this many cost-tokens, with ≤1 agent run and no command, is a probe
export const LONG_PROMPT = 1500; // chars: a long prompt written from scratch
export const LARGE_PASTE = 4000; // chars: a paste
const PLUGIN_SRC_RE = /plugins\/team\/(agents|commands|skills|workflows|hooks|tools|templates)\/|plugins\/team\/\.claude-plugin\//;
const SCRATCH_RE = /scratchpad/i;
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SNIP = 200;
const LIST = 15; // rows per list in digest.md; digest.json has all

// Cost-equivalent tokens, in units of one uncached input token (cache write 1.25×, cache read 0.1×, output 5×).
export const costTokens = (u = {}) => Math.round((u.input_tokens || 0) + 1.25 * (u.cache_creation_input_tokens || 0)
  + 0.1 * (u.cache_read_input_tokens || 0) + 5 * (u.output_tokens || 0));
const contextTokens = (u = {}) => (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);

const SECRET_RE = /(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[abp]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._~+/-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+|\b(?:password|passwd|pwd|secret|token|api[_-]?key)\b\s*["']?\s*[:=]\s*["']?[^\s"',;]+)/gi;
export const redact = (s) => String(s ?? '').replace(SECRET_RE, '[REDACTED]');
const snip = (s, n = SNIP) => redact(String(s ?? '').replace(/\s+/g, ' ').trim()).slice(0, n);

// Guard messages from hooks/guard.mjs, keyed by rule.
const GUARD_RULES = [
  ['handoff-missing', /end with your Handoff block/],
  ['no-commit', /specialists never commit or push/],
  ['board-view', /is generated from \.team\/stories\//],
  ['board-write', /technical-team: \S+\.json (refused:|would not be valid JSON)/],
  ['board-shell', /the board \(\.team\/stories\/.* is written with Write or Edit/],
  ['builder-spawn', /before a builder's spawn|the spec changed after that part was approved|was dropped by the user: open a new issue/],
  ['no-proceed', /nothing is built before the user has seen it|the user has not seen this yet/],
  ['temp-patch', /TEMP-PATCH left in the working tree/],
];
// A refusal in a tool result: with the harness's hook prefix, or the guard's own text alone.
const REFUSED_RE = /hook (error|blocking)|^technical-team: /i;
const guardRule = (text) => (GUARD_RULES.find(([, re]) => re.test(text)) || [])[0];
const STATUSES = ['done', 'blocked', 'needs-input'];

// Work type of a prompt (English and Vietnamese keywords; first match wins).
export const WORK_TYPES = [
  ['fix', /\b(bug|fix|error|crash|fail(s|ed|ing)?|broken|regression)\b|lỗi|sửa|hỏng|không chạy/i],
  ['test', /\b(tests?|coverage|e2e)\b|kiểm thử/i],
  ['review', /\b(review|audit|retro)\b|đánh giá|kiểm tra lại/i],
  ['infra', /\b(deploy|ci|cd|docker|k8s|kubernetes|pipeline|release|infra)\b|triển khai/i],
  ['docs', /\b(readme|docs?|changelog|runbook)\b|tài liệu/i],
  ['feature', /\b(add|implement|build|create|feature|support)\b|thêm|tạo|tính năng|làm (một|1|cho)/i],
  ['question', /\?\s*$|^(what|why|how|which|can|does|is)\b|^(tại sao|làm sao|có nên|cái gì|là gì)/i],
];
export const workType = (t) => (WORK_TYPES.find(([, re]) => re.test(t)) || ['other'])[0];
// A prompt right after a team run that pushes back on it.
export const CORRECTION_RE = /^(no\b|nope|wrong|not (what|right|correct)|that'?s not|still\b|again\b|undo|revert|why did you|you (forgot|missed|broke))|\b(doesn'?t work|didn'?t work|not working|still (fails?|broken|wrong))\b|^(không|ko|sai|chưa|vẫn)\b|không đúng|sai rồi|làm lại|sửa lại|vẫn (lỗi|sai|chưa)|chưa đúng|chưa được/i;
const TEST_RE = /\b(test|tests|vitest|jest|pytest|mocha|playwright|go test|cargo test|dotnet test|npm t)\b/i;

export function parseArgs(argv) {
  const o = { days: DAYS.def, notes: [], excludeProjects: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; const v = () => argv[++i];
    if (a === '--days') o.days = Number(v());
    else if (/^\d+$/.test(a)) o.days = Number(a);
    else if (a === '--out') o.out = v();
    else if (a === '--project') o.project = v();
    else if (a === '--exclude-project') o.excludeProjects.push(v());
    else if (a === '--exclude-session') o.excludeSession = v();
    else if (a === '--root') o.root = v();
    else if (a === '--plugin') o.plugin = v();
    else if (a === '--plugin-root') o.pluginRoot = v();
    else if (a === '--include-dev') o.includeDev = true;
    else if (a === '--include-probes') o.includeProbes = true;
    else if (a === '--now') o.now = v();
    else if (a === '--since') o.since = v();
    else if (a === '--all-versions') o.allVersions = true;
    else if (a === '--show') o.show = v();
    else if (a.startsWith('--show=')) o.show = a.slice(7);
    else if (a === '--radius') o.radius = Number(v());
  }
  if (!Number.isFinite(o.days)) o.days = DAYS.def;
  const d = Math.min(DAYS.max, Math.max(DAYS.min, Math.round(o.days)));
  if (d !== o.days) o.notes.push(`--days ${o.days} clamped to ${d} (range ${DAYS.min}–${DAYS.max})`);
  o.days = d;
  if (o.excludeSession && o.excludeSession.includes('${')) delete o.excludeSession; // unsubstituted placeholder
  return o;
}

// What the plugin ships, with each definition's description and size (to compare triggers and prompt length).
export function inventory(root = PLUGIN_ROOT) {
  const words = (f) => { try { return readFileSync(f, 'utf8').split(/\s+/).filter(Boolean).length; } catch { return 0; } };
  const desc = (f) => { try { return (readFileSync(f, 'utf8').match(/^description:\s*"?(.+?)"?\s*$/m) || [])[1] || ''; } catch { return ''; } };
  const md = (d) => (existsSync(join(root, d)) ? readdirSync(join(root, d)).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort() : []);
  const agents = md('agents');
  const preloaded = new Set();
  for (const a of agents) {
    const m = readFileSync(join(root, 'agents', `${a}.md`), 'utf8').match(/^skills:\s*\[(.*)\]/m);
    if (m) for (const s of m[1].split(',')) preloaded.add(s.trim().replace(/["']/g, '').split(':').pop());
  }
  const allSkills = existsSync(join(root, 'skills')) ? readdirSync(join(root, 'skills')).sort() : [];
  const workflows = existsSync(join(root, 'workflows')) ? readdirSync(join(root, 'workflows')).filter((f) => f.endsWith('.js')).map((f) => `team-${f.slice(0, -3)}`).sort() : [];
  const definitions = [
    ...agents.map((n) => ({ kind: 'agent', name: n, file: `agents/${n}.md` })),
    ...md('commands').map((n) => ({ kind: 'command', name: n, file: `commands/${n}.md` })),
    ...allSkills.map((n) => ({ kind: 'skill', name: n, file: `skills/${n}/SKILL.md` })),
    ...workflows.map((n) => ({ kind: 'workflow', name: n, file: `workflows/${n.slice(5)}.js` })),
  ].map((x) => ({ ...x, words: words(join(root, x.file)), description: x.kind === 'workflow' ? '' : desc(join(root, x.file)) }));
  let version = null;
  try { version = JSON.parse(readFileSync(join(root, '.claude-plugin', 'plugin.json'), 'utf8')).version; } catch { /* none */ }
  return { root, agents, commands: md('commands'), skills: allSkills.filter((s) => !preloaded.has(s)), preloadedSkills: [...preloaded], workflows, version, definitions };
}

// Agent runs only (agent-*.jsonl); workflow journals and other files are not runs.
const walkAgents = (dir, out = []) => {
  let ents; try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const f = join(dir, e.name);
    if (e.isDirectory()) walkAgents(f, out); else if (/^agent-.*\.jsonl$/.test(e.name)) out.push(f);
  }
  return out;
};
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (typeof b === 'string' ? b : b?.text ?? (typeof b?.content === 'string' ? b.content : textOf(b?.content)) ?? '')).join('\n') : '');
const tsOk = (ts, cutoff) => !ts || Date.parse(ts) >= cutoff;

function* lines(file) {
  let text; try { text = readFileSync(file, 'utf8'); } catch { return; }
  let n = 0;
  for (const l of text.split('\n')) {
    n++;
    if (!l || l.startsWith('{"type":"api-request')) continue; // request mirrors duplicate the real entries
    let o; try { o = JSON.parse(l); } catch { continue; }
    yield [n, o, l];
  }
}

// A shell command's stable key ("npm run test", "git status"): the first real command, its leading plain words only.
export function normBash(cmd) {
  const first = String(cmd || '').split('\n')[0];
  if (/<<|^\s*(for|while|if|do)\b/.test(first)) return null;
  const c = first.split(/&&|\|\||;|\|/).map((s) => s.trim()).find((s) => s && !/^(cd|set|export|\$env:)\b/i.test(s)) || '';
  const t = c.split(/\s+/).filter(Boolean);
  if (!t.length || !/^[A-Za-z][\w.-]*$/.test(t[0]) || /^(cat|ls|head|tail|grep|rg|sed|awk|echo|find|pwd|wc|type|dir|mkdir|rm|cp|mv|sleep|Get-Content|Get-ChildItem|Select-String)$/i.test(t[0])) return null;
  const words = [t[0]];
  for (const w of t.slice(1)) { if (words.length >= 3 || !/^[a-z][\w:.-]*$/.test(w)) break; words.push(w); }
  return words.join(' ');
}

// A prompt's key for "the same instruction again": lowercase, no digits, paths, quotes or punctuation; first 80 chars.
export const promptKey = (t) => String(t).toLowerCase().replace(/[`'"][^`'"]*[`'"]/g, ' ').replace(/\S*[\\/]\S*/g, ' ')
  .replace(/[\d_]+/g, ' ').replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const opening = (t) => promptKey(t).split(' ').slice(0, 4).join(' ');

// Time actually spent: gaps over 5 minutes (a resumed agent, a wait for the user) do not count.
const activeSeconds = (times) => Math.round(times.reduce((x, t, i) => x + (i ? Math.min(300e3, Math.max(0, t - times[i - 1])) : 0), 0) / 1000);

export function collect(opts = {}) {
  const now = opts.now ? Date.parse(opts.now) : Date.now();
  const days = opts.days ?? DAYS.def;
  const cutoff = now - days * 864e5;
  const root = opts.root || join(homedir(), '.claude', 'projects');
  const plugin = opts.plugin || 'technical-team';
  const P = `${plugin}:`;
  const inv = inventory(opts.pluginRoot || PLUGIN_ROOT);
  const esc = plugin.replace(/[-]/g, '\\-');
  const re = {
    version: new RegExp(`${esc}[\\\\/]+(\\d+\\.\\d+\\.\\d+)[\\\\/]`),
    // --plugin-dir: a working copy, no version in the path.
    dev: /plugins[\\/]+team[\\/]+(agents|commands|skills|workflows|hooks|tools|templates)[\\/]/,
  };
  // When the audited version started: --since, else when its plugin.json was written (install or version bump).
  let versionSince = opts.since ? Date.parse(opts.since) : NaN;
  let versionSinceSource = opts.since ? '--since' : 'plugin.json mtime';
  if (!Number.isFinite(versionSince)) { try { versionSince = statSync(join(inv.root, '.claude-plugin', 'plugin.json')).mtimeMs; } catch { versionSince = cutoff; versionSinceSource = 'window start'; } }
  const ev = (file, n, ts, text) => ({ ref: `${relative(root, file).split(sep).join('/')}:L${n}`, ts: ts || null, snippet: snip(text) });
  const ctx = { cutoff, P, re, ev, inv };

  const scannedList = [];
  for (const proj of (existsSync(root) ? readdirSync(root, { withFileTypes: true }) : []).filter((d) => d.isDirectory())) {
    const lname = proj.name.toLowerCase();
    if (opts.project && !lname.includes(opts.project.toLowerCase())) continue;
    if ((opts.excludeProjects || []).some((x) => lname.includes(x.toLowerCase()))) continue;
    const pdir = join(root, proj.name);
    for (const f of readdirSync(pdir).filter((x) => x.endsWith('.jsonl'))) {
      const id = f.slice(0, -6);
      if (id === opts.excludeSession) continue;
      const file = join(pdir, f);
      const subs = walkAgents(join(pdir, id, 'subagents'));
      const mtime = Math.max(statSync(file).mtimeMs, ...subs.map((s) => statSync(s).mtimeMs));
      if (mtime < cutoff) continue;
      scannedList.push(scanSession({ project: proj.name, id, file, subs, ...ctx }));
    }
  }
  // A copied or moved project keeps its transcripts: count one session once (same first entry).
  const seen = new Set();
  const unique = scannedList.filter((s) => !(s.firstUuid && seen.has(s.firstUuid)) && (seen.add(s.firstUuid), true));
  const dev = unique.filter((s) => s.dev && !opts.includeDev);
  const kept = unique.filter((s) => !s.dev || opts.includeDev);
  const probes = kept.filter((s) => s.probe && !opts.includeProbes);
  const work = kept.filter((s) => !(s.probe && !opts.includeProbes));
  // Only the audited version: a released older version → out; no released version (dev, unknown) → by start time.
  const released = (s) => s.pluginVersions.filter((v) => v !== 'dev');
  const onCurrent = (s) => opts.allVersions || (released(s).length ? released(s).includes(inv.version) : Date.parse(s.start || 0) >= versionSince);
  const older = work.filter((s) => !onCurrent(s));
  const current = work.filter(onCurrent);
  // A session on a version above the audited root is not older: say so, never drop it silently.
  const verNum = (v) => v.split('.').map(Number).reduce((a, x) => a * 1000 + (x || 0), 0);
  const newer = inv.version ? older.filter((s) => released(s).some((v) => verNum(v) > verNum(inv.version))) : [];
  if (newer.length) {
    const top = [...new Set(newer.flatMap(released))].sort((a, b) => verNum(b) - verNum(a))[0];
    (opts.notes ||= []).push(`${newer.length} sessions ran ${top}, newer than --plugin-root ${inv.version}: rerun with --plugin-root at the ${top} cache path`);
  }
  const used = current.filter((s) => s.usesPlugin);
  // A forked or resumed session repeats its parent's prompts: count each (time, text) once.
  const seenPrompt = new Set();
  let dupPrompts = 0;
  for (const s of current) s.prompts = s.prompts.filter((p) => { const k = `${p.ts}|${p.text.slice(0, 200)}`; if (seenPrompt.has(k)) { dupPrompts++; return false; } seenPrompt.add(k); return true; });
  const meta = { generated: new Date(now).toISOString(), days, from: new Date(cutoff).toISOString(), root: '~/.claude/projects', plugin, pluginVersion: inv.version, pluginRoot: inv.root,
    scanned: scannedList.length, copiesMerged: scannedList.length - unique.length, devSessionsExcluded: dev.length, probeSessionsExcluded: probes.length, olderVersionSessionsExcluded: older.length,
    versionSince: new Date(versionSince).toISOString(), versionSinceSource, allVersions: !!opts.allVersions, workSessions: current.length,
    pluginSessions: used.length, duplicatePrompts: dupPrompts, notes: opts.notes || [] };
  const sg = signals(used, inv, P, current);
  // Board drift now, per project the plugin sessions ran in (a snapshot at mining time, not at each session's end).
  const board = [];
  for (const cwd of new Set(used.map((s) => s.cwd).filter(Boolean))) {
    const team = join(cwd, '.team');
    if (!existsSync(join(team, 'items')) && !existsSync(join(team, 'TASKS.md'))) continue;
    try { board.push({ project: cwd.split(/[\\/]/).slice(-2).join('/'), problems: driftTeam(team) }); } catch { /* unreadable: skip */ }
  }
  sg.board = board;
  sg.metrics.boardDrift = board.reduce((x, b) => x + b.problems.length, 0);
  return { meta, inventory: inv, sessions: used, signals: sg, previous: opts.previous || null,
    excluded: { dev: dev.map((s) => s.ref), probes: probes.map((s) => s.ref), olderVersions: older.map((s) => s.ref) } };
}

// A write to the team workspace: an item JSON (its last full state, and the turn touched it), and the issues in it or in
// backlog.json marked `escaped: <KEY>` (a bug in code a closed story changed).
// ≤0.43 wrote .team/items/<slug>.json; 0.44 writes one story per file, .team/stories/<KEY>.json (same role here).
const ITEM_FILE_RE = /\/\.team\/(?:items\/([a-z0-9][a-z0-9-]{0,47})|stories\/([A-Z][A-Z0-9]{1,5}))\.json$/;
const ESCAPED_RE = /"escaped"\s*:\s*"([A-Z][A-Z0-9]{1,5})"/g;
// The issue a mark belongs to: the nearest `id` before it in the written text; none there → the write itself, still counted.
function escapesIn(s, i, e) {
  for (const text of i.content != null ? [String(i.content)] : (i.edits || [i]).map((x) => String(x.new_string ?? ''))) {
    for (const m of text.matchAll(ESCAPED_RE)) s.escapes.push({ id: [...text.slice(0, m.index).matchAll(/"id"\s*:\s*"(I\d+)"/g)].pop()?.[1] || e.ref, from: m[1], ...e });
  }
}
// The orchestrator also writes items from the shell (a heredoc, a python one-off): the turn touched the item,
// a heredoc gives its full text, other edits leave its state unknown. Each is counted (bashItemWrites): such a
// write skips the post-write hook (0.44+ refuses shell writes to the board; a count above 0 there is drift).
const BASH_ITEM_RE = /\.team\/(?:items\/([a-z0-9][a-z0-9-]{0,47})|stories\/([A-Z][A-Z0-9]{1,5}))\.json/g;
const HEREDOC_ITEM_RE = /(?:cat|tee)\s*>\s*\S*\.team\/items\/([a-z0-9][a-z0-9-]{0,47})\.json\s*<<-?\s*['"]?(\w+)['"]?\n([\s\S]*?)\n\2\b/g;
const WRITES_RE = /(>\s*\S*\.team\/(?:items|stories)\/|json\.dump|writeFileSync|sed -i|\bmv\b|\bcp\b)/;
function bashItemWrite(s, cmd, lt, e) {
  if (!/\.team\/(items|stories)\//.test(cmd) || !WRITES_RE.test(cmd)) return;
  for (const m of cmd.matchAll(BASH_ITEM_RE)) lt?.items.add(m[1] || m[2]);
  s.bashItemWrites.push(e);
  for (const m of cmd.matchAll(HEREDOC_ITEM_RE)) {
    s.itemText.set(m[1], m[3]);
    try { s.itemStates.set(m[1], { ...JSON.parse(m[3]), ts: e.ts }); } catch { /* not JSON */ }
  }
}

function teamWrite(s, fp, i, lt, e) {
  if (/\/\.team\/(stories\/[^/]+|backlog)\.json$/.test(fp)) escapesIn(s, i, e);
  const m0 = fp.match(ITEM_FILE_RE);
  const m = m0 && [m0[0], m0[1] || m0[2]];
  if (m) {
    lt?.items.add(m[1]);
    // A Write gives the whole item; an Edit is replayed on the last text known for it (no text yet → skipped).
    let text = typeof i.content === 'string' ? i.content : s.itemText.get(m[1]);
    if (text != null && typeof i.content !== 'string') {
      for (const x of i.edits || [i]) {
        if (typeof x.old_string !== 'string' || !text.includes(x.old_string)) { text = null; break; }
        text = x.replace_all ? text.split(x.old_string).join(x.new_string ?? '') : text.replace(x.old_string, () => x.new_string ?? '');
      }
    }
    if (text == null) return;
    s.itemText.set(m[1], text);
    try { s.itemStates.set(m[1], { ...JSON.parse(text), ts: e.ts }); } catch { /* invalid JSON mid-edit */ }
  }
}

function scanSession({ project, id, file, subs, cutoff, P, re, ev, inv }) {
  const s = { project, id, ref: `${project}/${id}.jsonl`, cwd: null, start: null, end: null, entrypoint: null, ccVersion: null,
    pluginVersions: new Set(), usesPlugin: false, dev: false, probe: false, commands: [], spawns: [], workflows: [], skills: [], leadEdits: [], otherAgents: [],
    bash: [], prompts: [], corrections: [], interrupts: [], compactions: [], apiErrors: [], hookErrors: [], guard: [], leadContextMax: 0, leadCost: 0, agents: [],
    codeChanged: false, tested: false, reviewed: false, turns: [], itemStates: new Map(), itemText: new Map(), escapes: [], bashItemWrites: [] };
  let turn = null;
  // Per user turn: the orchestrator's cost and time, and the items it touched (tokensPerItem counts the lead too).
  let lt = { cost: 0, times: [], items: new Set() };
  const endTurn = () => { if (lt.cost || lt.items.size) s.turns.push({ ...lt, items: [...lt.items] }); lt = { cost: 0, times: [], items: new Set() }; }; // the current user prompt and the team pieces that ran in its turn
  const teamUse = (actor) => { if (turn) { turn.p.withTeam = true; turn.actor = actor; } };
  for (const [n, o, raw] of lines(file)) {
    const ts = o.timestamp;
    const vm = raw.match(re.version); if (vm) s.pluginVersions.add(vm[1]); else if (re.dev.test(raw)) s.pluginVersions.add('dev');
    if (!tsOk(ts, cutoff)) continue;
    if (ts) { s.start ??= ts; s.end = ts; }
    s.firstUuid ??= o.uuid || null; s.cwd ??= o.cwd || null; s.entrypoint ??= o.entrypoint || null; s.ccVersion ??= o.version || null;
    const c = o.message?.content;
    if (o.type === 'assistant') {
      const u = o.message?.usage;
      if (u) { s.leadContextMax = Math.max(s.leadContextMax, contextTokens(u)); s.leadCost += costTokens(u); lt.cost += costTokens(u); }
      if (ts) lt.times.push(Date.parse(ts));
      if (o.isApiErrorMessage || o.apiError) s.apiErrors.push(ev(file, n, ts, textOf(c)));
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type !== 'tool_use') continue;
        const i = b.input || {};
        if (b.name === 'Agent' || b.name === 'Task') {
          const t = String(i.subagent_type || 'general-purpose');
          (t.startsWith(P) ? s.spawns : s.otherAgents).push({ type: t, model: i.model || null, briefChars: String(i.prompt || '').length, ...ev(file, n, ts, i.description || i.prompt) });
          if (t.startsWith(P)) {
            teamUse(`agent:${t.slice(P.length)}`);
            if (/team-(developer|dba|devops)$/.test(t)) s.codeChanged = true;
            if (/team-(code-reviewer|qa|security)$/.test(t)) s.reviewed = true;
          }
        } else if (b.name === 'Workflow' && String(i.name || '').startsWith(P)) {
          s.workflows.push({ name: i.name.slice(P.length), ...ev(file, n, ts, i.name) });
          teamUse(`workflow:${i.name.slice(P.length)}`);
          if (/build-loop|review|release/.test(i.name)) { s.reviewed = true; s.tested = true; }
        } else if (b.name === 'Skill' && String(i.skill || '').startsWith(P)) {
          // The flow invokes commands with the Skill tool too (`retrospect` is both: the orchestrator runs the command).
          const name = i.skill.slice(P.length), command = inv.commands.includes(name);
          if (command) s.commands.push({ name, ...ev(file, n, ts, i.args || i.skill) });
          else s.skills.push({ name, who: 'orchestrator', ...ev(file, n, ts, i.skill) });
          teamUse(`${command ? 'command' : 'skill'}:${name}`);
        } else if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(b.name)) {
          const fp = String(i.file_path || i.notebook_path || '').replace(/\\/g, '/');
          if (PLUGIN_SRC_RE.test(fp)) s.editsPlugin = true;
          teamWrite(s, fp, i, lt, ev(file, n, ts, `${b.name} ${fp}`));
          if (fp && !fp.includes('/.team/') && !fp.includes('/.claude/')) {
            s.leadEdits.push({ file: fp.split('/').slice(-2).join('/'), ...ev(file, n, ts, `${b.name} ${fp}`) });
            if (!/\.(md|txt|json)$/i.test(fp)) s.codeChanged = true;
          }
        } else if (/^(Bash|PowerShell)$/.test(b.name)) {
          const k = normBash(i.command); if (k) s.bash.push({ key: k, who: 'orchestrator', ...ev(file, n, ts, i.command) });
          if (TEST_RE.test(String(i.command || ''))) s.tested = true;
          bashItemWrite(s, String(i.command || ''), lt, ev(file, n, ts, i.command));
        }
      }
    } else if (o.type === 'user') {
      if (typeof c === 'string' || (Array.isArray(c) && c.every((b) => b.type === 'text'))) {
        const t = textOf(c);
        const cm = t.match(new RegExp(`<command-name>/${P}([\\w-]+)</command-name>`));
        if (cm) {
          const args = t.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] || '';
          s.commands.push({ name: cm[1], ...ev(file, n, ts, args || cm[0]) });
          const p = { text: redact(args).slice(0, 500), len: args.length, type: workType(args || cm[1]), withTeam: true, ...ev(file, n, ts, `/${cm[1]} ${args}`) };
          s.prompts.push(p); turn = { p, actor: `command:${cm[1]}` }; endTurn();
        } else if (/\[Request interrupted by user/.test(t)) s.interrupts.push(ev(file, n, ts, t));
        else if (!o.isMeta && !o.isCompactSummary && !/^\s*</.test(t) && t.trim()) {
          // A team piece ran in the previous turn and this prompt pushes back → a correction of that piece.
          if (turn?.actor && CORRECTION_RE.test(t.trim())) s.corrections.push({ actor: turn.actor, ...ev(file, n, ts, t) });
          const p = { text: redact(t).slice(0, 500), len: t.length, type: workType(t), withTeam: false, handoffPaste: /###\s*Handoff|^\s*-\s*Status:\s*\w+/im.test(t), ...ev(file, n, ts, t) };
          s.prompts.push(p); turn = { p, actor: null }; endTurn();
        }
      }
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type !== 'tool_result') continue;
        const t = textOf(b.content);
        if (REFUSED_RE.test(t.slice(0, 120))) { const r = guardRule(t); if (r) s.guard.push({ rule: r, who: 'orchestrator', ...ev(file, n, ts, t) }); }
      }
    } else if (o.type === 'attachment' && /hook_blocking_error|hook_error/.test(o.attachment?.type || '')) {
      const t = JSON.stringify(o.attachment); const r = guardRule(t);
      if (r) s.guard.push({ rule: r, who: 'orchestrator', ...ev(file, n, ts, t) });
    } else if (o.type === 'system') {
      if (o.subtype === 'compact_boundary') s.compactions.push(ev(file, n, ts, 'compaction'));
      for (const e of o.hookErrors || []) s.hookErrors.push(ev(file, n, ts, e));
    }
  }
  endTurn();
  // An agent run with no entry inside the window (an older run of a resumed session) does not count.
  for (const f of subs) { const a = scanAgent(f, s, { cutoff, P, re, ev }); if (a.ref) s.agents.push(a); }
  s.usesPlugin = s.commands.length + s.spawns.length + s.workflows.length + s.skills.length > 0 || s.agents.some((a) => a.type?.startsWith(P));
  const cost = s.leadCost + s.agents.reduce((x, a) => x + a.cost, 0);
  // A probe: tiny, or run from a scratchpad (test sessions the user or an agent set up to try the plugin).
  s.scratch = SCRATCH_RE.test(project) || SCRATCH_RE.test(s.cwd || '');
  s.probe = s.scratch || (s.usesPlugin && (cost < PROBE_COST && s.agents.length <= 1 && !s.commands.length && !s.workflows.length));
  // Plugin development: the cwd is the plugin repo, or the session edited the plugin's own source (the repo may be gone).
  try { s.dev = s.editsPlugin || (!!s.cwd && existsSync(join(s.cwd, 'plugins', 'team', '.claude-plugin', 'plugin.json'))); } catch { s.dev = s.editsPlugin; }
  s.pluginVersions = [...s.pluginVersions].sort();
  return s;
}

function scanAgent(file, s, { cutoff, P, re, ev }) {
  let meta = {};
  try { meta = JSON.parse(readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch { /* none */ }
  const wf = file.split(sep).find((p) => p.startsWith('wf_')) || null;
  const a = { type: meta.agentType || null, model: meta.model || null, workflow: wf, description: snip(meta.description || ''), ref: null,
    start: null, end: null, cost: 0, item: null, files: new Set(), toolCalls: 0, toolErrors: [], denials: [], setups: [], retest: false, status: null, statusRaw: null, next: null, lastText: '', statusRef: null, structured: null };
  const names = new Map();
  const times = [];
  // handoff-missing counts once per run: a pre-handback deny, the subagent-stop block after it and stop blocks on
  // replies after a delivered report are one miss. A new message to the agent (a resume) starts the next run.
  let attempt = 0, missedAt = -1;
  const guard = (r, ev1) => {
    if (r === 'handoff-missing') { if (missedAt === attempt) return; missedAt = attempt; }
    s.guard.push({ rule: r, who: a.type || 'agent', ...ev1 });
  };
  for (const [n, o, raw] of lines(file)) {
    const ts = o.timestamp;
    const vm = raw.match(re.version); if (vm) s.pluginVersions.add(vm[1]); else if (re.dev.test(raw)) s.pluginVersions.add('dev');
    if (!tsOk(ts, cutoff)) continue;
    a.ref ??= ev(file, n, ts, '').ref;
    if (ts) { a.start ??= ts; a.end = ts; times.push(Date.parse(ts)); }
    const c = o.message?.content;
    if (o.type === 'assistant') {
      a.model ??= o.message?.model || null;
      a.cost += costTokens(o.message?.usage);
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type === 'text' && b.text?.trim()) { a.lastText = b.text; a.statusRef = ev(file, n, ts, ''); }
        if (b.type !== 'tool_use') continue;
        a.toolCalls++; names.set(b.id, b.name);
        const i = b.input || {};
        if (b.name === 'SubagentHandback') { a.lastText = String(i.message || ''); a.statusRef = ev(file, n, ts, ''); }
        // Workflow agents return structured output: its `handoff` text and `status` field are the report.
        if (b.name === 'StructuredOutput') { a.structured = i.status || null; a.lastText = String(i.handoff || JSON.stringify(i)); a.statusRef = ev(file, n, ts, ''); }
        if (b.name === 'Skill' && String(i.skill || '').startsWith(P)) s.skills.push({ name: i.skill.slice(P.length), who: a.type || 'agent', ...ev(file, n, ts, i.skill) });
        if (isSetup(b.name, i)) a.setups.push(ev(file, n, ts, `${b.name} ${JSON.stringify(i).slice(0, 200)}`));
        if (/^(Bash|PowerShell)$/.test(b.name)) {
          const k = normBash(i.command); if (k) s.bash.push({ key: k, who: a.type || 'agent', ...ev(file, n, ts, i.command) });
          if (TEST_RE.test(String(i.command || ''))) s.tested = true;
        }
        if (/^(Edit|Write|MultiEdit)$/.test(b.name) && !/\.(md|txt|json)$/i.test(String(i.file_path || '')) && !String(i.file_path || '').replace(/\\/g, '/').includes('/.team/')) { s.codeChanged = true; a.files.add(String(i.file_path).replace(/\\/g, '/')); }
        if (/^(Edit|Write|MultiEdit)$/.test(b.name)) teamWrite(s, String(i.file_path || '').replace(/\\/g, '/'), i, null, ev(file, n, ts, `${b.name} ${i.file_path}`));
      }
    } else if (o.type === 'user') {
      if (!a.toolCalls && /QA mode:\s*retest/i.test(textOf(c))) a.retest = true;
      // The brief's `Item: <slug>` line ties the run to its item.
      if (!a.item && !a.toolCalls) {
        const b = textOf(c);
        a.item = (b.match(/\bItem:\s*`?([a-z0-9][a-z0-9-]{0,47})\b/) || b.match(/\bStory:\s*`?([A-Z][A-Z0-9]{1,5})\b/) || b.match(/\bTicket:\s*`?([A-Z][A-Z0-9]{1,5})-T\d+\b/) || [])[1] || null;
      }
      if (!o.isMeta && (typeof c === 'string' || (Array.isArray(c) && c.length && c.every((b) => b.type === 'text')))) attempt++;
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type !== 'tool_result') continue;
        const t = textOf(b.content); const tool = names.get(b.tool_use_id) || '?';
        const r = REFUSED_RE.test(t.slice(0, 120)) ? guardRule(t) : null;
        if (r) guard(r, ev(file, n, ts, t));
        else if (o.toolDenialKind || /permission (request )?(denied|aborted)|was denied/i.test(t.slice(0, 160))) a.denials.push({ tool, ...ev(file, n, ts, t) });
        else if (b.is_error) a.toolErrors.push({ tool, ...ev(file, n, ts, t) });
      }
    } else if (o.type === 'attachment' && /hook_blocking_error|hook_error/.test(o.attachment?.type || '')) {
      const r = guardRule(JSON.stringify(o.attachment));
      if (r) guard(r, ev(file, n, ts, JSON.stringify(o.attachment)));
    }
  }
  const t = a.lastText.trim();
  const m = [...t.matchAll(/-\s*Status:\s*([\w-]+)/gi)].pop();
  a.statusRaw = m ? m[1].toLowerCase() : null;
  a.status = a.statusRaw && STATUSES.includes(a.statusRaw) ? a.statusRaw
    : a.statusRaw ? 'non-standard'
      : a.structured && STATUSES.includes(a.structured) ? a.structured
        : a.structured ? 'structured' : !t ? 'none' : /^[{[]/.test(t) ? 'structured' : 'missing';
  // The role a Next line hands to; an ID there (`CART-T3`) is a ticket, not a role.
  const next = ([...t.matchAll(/-\s*Next:\s*`?([\w-]+)/gi)].pop() || [])[1]?.toLowerCase() || null;
  a.next = next && /^[a-z-]+$/.test(next) ? next : null;
  a.statusSnippet = snip(t.slice(-SNIP));
  a.durationS = activeSeconds(times);
  a.files = [...a.files];
  delete a.lastText;
  return a;
}

// A sign-in, OTP or storage wipe done by a tool call (reading a file named login.* is not one).
const SETUP_RE = /\b(sign[ _-]?in|log[ _-]?in|otp|verification code|clearState["']?:\s*true|pm clear|simctl (erase|uninstall)|clear_?(app_?)?(data|storage)|localStorage\.clear|clearCookies)\b/i;
const READ_CMD_RE = /^\s*(cat|head|tail|less|grep|rg|ugrep|sed -n|ls|find|git|wc|echo)\b/;
function isSetup(name, i) {
  if (/^(Bash|PowerShell)$/.test(name)) return !READ_CMD_RE.test(String(i.command || '')) && SETUP_RE.test(String(i.command || ''));
  return /^mcp__/.test(name) && SETUP_RE.test(JSON.stringify(i));
}
const short = (t, P) => String(t || '?').replace(P, '');
const bump = (m, k, by = 1) => m.set(k, (m.get(k) || 0) + by);
const group = (arr, key) => { const m = new Map(); for (const x of arr) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
const top = (arr, n = 3) => arr.slice(-n);
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const sessionOf = (ref) => String(ref || '').split(':L')[0].replace(/\/subagents\/.*$/, '').replace(/\.jsonl$/, '');

// Per item (the brief's `Item:` line ties an agent run; a lead turn that wrote items/<slug>.json ties the lead's
// cost of that turn, split between the items it wrote). Minutes = active lead time + each run's active time
// (parallel runs add up). Findings come from the last full write of the item JSON in the window.
export const ESCAPE_DAYS = 14;
export function itemMetrics(sessions, P) {
  const items = new Map();
  const get = (slug, s) => {
    if (!items.has(slug)) items.set(slug, { slug, sessions: new Set(), versions: new Set(), leadCost: 0, agentCost: 0, seconds: 0, runs: 0, files: new Set(), state: null, end: null });
    const it = items.get(slug); it.sessions.add(s.ref); for (const v of s.pluginVersions) it.versions.add(v); return it;
  };
  const escapes = [];
  for (const s of sessions) {
    for (const t of s.turns) {
      if (!t.items.length) continue;
      for (const slug of t.items) { const it = get(slug, s); it.leadCost += t.cost / t.items.length; it.seconds += activeSeconds(t.times) / t.items.length; }
    }
    for (const a of s.agents) {
      if (!a.item || !a.type?.startsWith(P)) continue;
      const it = get(a.item, s);
      it.agentCost += a.cost; it.seconds += a.durationS; it.runs++;
      for (const f of a.files) it.files.add(f);
      if (a.end && (!it.end || a.end > it.end)) it.end = a.end;
    }
    for (const [slug, st] of s.itemStates) { const it = get(slug, s); if (!it.state || (st.ts || '') >= (it.state.ts || '')) it.state = st; }
    escapes.push(...s.escapes);
  }
  const list = [...items.values()].map((it) => ({ ...it, sessions: [...it.sessions], versions: [...it.versions].sort(), files: [...it.files],
    cost: Math.round(it.leadCost + it.agentCost), leadCost: Math.round(it.leadCost), agentCost: Math.round(it.agentCost), minutes: +(it.seconds / 60).toFixed(1),
    pipeline: it.state?.pipeline || null, tier: it.state?.tier || null, status: it.state?.status || null }));
  const findings = list.flatMap((it) => it.state?.findings || []);
  const blockingByGate = {};
  for (const f of findings.filter((x) => x.blocking)) blockingByGate[f.by] = (blockingByGate[f.by] || 0) + 1;
  // Hard escapes: issues marked `escaped: <KEY>` (one per project and issue ID). Secondary (inference): a fix item
  // whose files overlap an item that ended ≤14 days before it started.
  const hard = [...new Map(escapes.map((e) => [`${sessionOf(e.ref).split('/')[0]}|${e.id}`, e])).values()];
  const byFile = [];
  for (const fx of list.filter((x) => x.pipeline === 'fix' && x.files.length)) {
    const start = Math.min(...[fx.state?.ts, fx.end].filter(Boolean).map(Date.parse));
    for (const o of list) {
      if (o === fx || !o.end || !o.files.length) continue;
      const gap = start - Date.parse(o.end);
      if (gap > 0 && gap <= ESCAPE_DAYS * 864e5 && o.files.some((f) => fx.files.includes(f))) { byFile.push({ fix: fx.slug, from: o.slug }); break; }
    }
  }
  const median = (xs) => { const a = [...xs].sort((x, y) => x - y); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : 0; };
  const byVersion = [...group(list, (x) => x.versions.join(' ') || '?')].map(([version, xs]) => ({ version, items: xs.length,
    sessions: new Set(xs.flatMap((x) => x.sessions)).size, medianCost: Math.round(median(xs.map((x) => x.cost))), medianMinutes: +median(xs.map((x) => x.minutes)).toFixed(1) }));
  return {
    list, byVersion, escapes: hard, escapesByFile: byFile,
    metrics: {
      items: list.length,
      itemsWithState: list.filter((x) => x.state).length,
      bashItemWrites: sessions.reduce((x, s) => x + s.bashItemWrites.length, 0),
      tokensPerItem: Math.round(median(list.map((x) => x.cost))),
      minutesPerItem: +median(list.map((x) => x.minutes)).toFixed(1),
      blockingQa: blockingByGate.qa || 0, blockingReview: blockingByGate['code-reviewer'] || 0, blockingSecurity: blockingByGate.security || 0, blockingDba: blockingByGate.dba || 0,
      reopenRatePct: pct(findings.filter((f) => (f.reopened || 0) > 0).length, findings.length),
      escapedBugs: hard.length,
      escapedBugsByFile: byFile.length,
    },
  };
}

export function signals(sessions, inv, P, work = sessions) {
  const out = [];
  // `all` = every occurrence behind the signal (evidence shows only the last 3).
  const add = (x, all = x.evidence) => out.push({ sessions: new Set(all.map((e) => sessionOf(e.ref))).size, total: all.length, ...x });
  const agents = sessions.flatMap((s) => s.agents.filter((a) => a.type?.startsWith(P)).map((a) => ({ ...a, session: s.ref })));
  const validNext = new Set(['user', 'orchestrator', 'none', 'lead', ...inv.agents, ...inv.agents.map((x) => x.replace(/^team-/, ''))]);

  // Usage and unused components.
  const use = { agents: new Map(), commands: new Map(), skills: new Map(), workflows: new Map() };
  const evid = new Map();
  const note = (k, e) => { if (!evid.has(k)) evid.set(k, []); evid.get(k).push(e); };
  for (const s of sessions) {
    for (const x of s.commands) { bump(use.commands, x.name); note(`command:${x.name}`, x); }
    for (const x of s.skills) { bump(use.skills, x.name); note(`skill:${x.name}`, x); }
    for (const x of s.workflows) { bump(use.workflows, x.name); note(`workflow:${x.name}`, x); }
  }
  for (const a of agents) { bump(use.agents, short(a.type, P)); note(`agent:${short(a.type, P)}`, { ref: a.ref, ts: a.start, snippet: a.description }); }
  const usage = Object.fromEntries(Object.entries(use).map(([k, m]) => [k, Object.fromEntries([...m].sort((x, y) => y[1] - x[1]))]));
  const neverUsed = [];
  for (const [kind, list] of [['agents', inv.agents], ['commands', inv.commands], ['skills', inv.skills], ['workflows', inv.workflows]]) {
    const one = kind.slice(0, -1);
    const unused = list.filter((name) => !use[kind].get(name) && !(kind === 'agents' && name === 'team-orchestrator'));
    neverUsed.push(...unused.map((n) => `${kind}/${n}`));
    if (unused.length && sessions.length >= MIN_SESSIONS_FOR_UNUSED) out.push({ id: `unused-${kind}`, kind: 'unused', component: unused.map((n) => `${kind}/${n}`).join(', '), action: 'remove|merge|edit-description', summary: `${unused.length} ${kind} never used in ${sessions.length} plugin sessions: ${unused.join(', ')}`, metric: { unused, sessions: sessions.length }, sessions: 0, total: 0, evidence: [] });
    const unknown = [...use[kind]].filter(([name]) => !list.includes(name));
    if (unknown.length) add({ id: `unknown-${kind}`, kind: 'unknown', component: kind, action: 'discount-evidence|docs', summary: `${kind} used but not shipped in ${inv.version || 'this version'} (older version, renamed or removed): ${unknown.map(([n, k]) => `${n} ${k}×`).join(', ')}`, metric: Object.fromEntries(unknown), evidence: unknown.slice(0, 3).map(([n]) => (evid.get(`${one}:${n}`) || []).at(-1)).filter(Boolean) });
  }

  // Work inventory: every prompt of the work sessions (plugin or not), by type, with or without the team.
  const prompts = work.flatMap((s) => s.prompts.map((p) => ({ ...p, session: s.ref })));
  const inventoryRows = [...group(prompts, (p) => p.type)].map(([type, list]) => ({ type, prompts: list.length, withTeam: list.filter((p) => p.withTeam).length, sessions: new Set(list.map((p) => p.session)).size, example: list.at(-1) })).sort((x, y) => y.prompts - x.prompts);
  for (const r of inventoryRows.filter((r) => r.type !== 'question' && r.type !== 'other' && r.prompts - r.withTeam >= 3)) {
    const hand = prompts.filter((p) => p.type === r.type && !p.withTeam);
    add({ id: `by-hand-${r.type}`, kind: 'work-by-hand', component: 'commands|agents', action: 'edit-description|add', summary: `${r.prompts - r.withTeam} of ${r.prompts} "${r.type}" prompts ran without the team`, metric: r, evidence: top(hand) }, hand);
  }

  // Corrections right after a team piece ran, by actor.
  const corrections = work.flatMap((s) => s.corrections);
  for (const [actor, list] of group(corrections, (c) => c.actor)) if (list.length >= 2) add({ id: `corrections-${actor.replace(/\W+/g, '-')}`, kind: 'correction', component: actor.replace(/^agent:/, 'agents/').replace(/^command:/, 'commands/').replace(/^workflow:/, 'workflows/').replace(/^skill:/, 'skills/'), action: 'edit', summary: `${list.length} corrections right after ${actor}`, metric: { count: list.length }, evidence: top(list) }, list);

  // The same instruction in ≥3 sessions; the same opening in ≥3 sessions; long prompts; pastes and pasted handoffs.
  const plain = prompts.filter((p) => p.len && p.len < LONG_PROMPT && !p.withTeam);
  for (const [k, list] of [...group(plain, (p) => promptKey(p.text))].filter(([k, l]) => k.length >= 12 && new Set(l.map((p) => p.session)).size >= 3).slice(0, 5)) {
    add({ id: `repeated-${k.slice(0, 24).replace(/\W+/g, '-')}`, kind: 'repeated-instruction', component: 'skills|agents|CLAUDE.md', action: 'add-rule|edit', summary: `the same instruction in ${new Set(list.map((p) => p.session)).size} sessions: "${snip(k, 60)}"`, metric: { count: list.length }, evidence: top(list) }, list);
  }
  for (const [k, list] of [...group(plain, (p) => opening(p.text))].filter(([k, l]) => k.split(' ').length === 4 && l.length >= 4 && new Set(l.map((p) => p.session)).size >= 3).slice(0, 5)) {
    add({ id: `opening-${k.replace(/\W+/g, '-').slice(0, 24)}`, kind: 'similar-opening', component: 'commands', action: 'add-command|edit', summary: `${list.length} prompts open with "${k}" in ${new Set(list.map((p) => p.session)).size} sessions`, metric: { count: list.length }, evidence: top(list) }, list);
  }
  const long = prompts.filter((p) => p.len >= LONG_PROMPT && p.len < LARGE_PASTE && !p.handoffPaste);
  if (long.length >= 3) add({ id: 'long-prompts', kind: 'long-prompt', component: 'commands|skills', action: 'add-command|add-reference', summary: `${long.length} long prompts (${LONG_PROMPT}+ chars) written from scratch`, metric: { count: long.length }, evidence: top(long) }, long);
  const pastes = prompts.filter((p) => p.handoffPaste || p.len >= LARGE_PASTE);
  if (pastes.length) add({ id: 'manual-handoffs', kind: 'manual-handoff', component: 'agents/team-orchestrator|workflows', action: 'edit', summary: `${pastes.filter((p) => p.handoffPaste).length} pasted Handoff blocks, ${pastes.filter((p) => !p.handoffPaste).length} large pastes`, metric: { count: pastes.length }, evidence: top(pastes) }, pastes);

  // Cost and time per agent type; per-agent signals only for the agents this version ships.
  const byType = group(agents, (a) => short(a.type, P));
  const shipped = [...byType].filter(([type]) => inv.agents.includes(type));
  const totalCost = agents.reduce((x, a) => x + a.cost, 0) || 1;
  const cost = [...byType].map(([type, list]) => ({ type, calls: list.length, models: [...new Set(list.map((a) => a.model).filter(Boolean))], costTokens: list.reduce((x, a) => x + a.cost, 0), share: Math.round(100 * list.reduce((x, a) => x + a.cost, 0) / totalCost), avgCost: Math.round(list.reduce((x, a) => x + a.cost, 0) / list.length), avgDurationS: Math.round(list.reduce((x, a) => x + a.durationS, 0) / list.length), avgToolCalls: Math.round(list.reduce((x, a) => x + a.toolCalls, 0) / list.length) })).sort((x, y) => y.costTokens - x.costTokens);
  for (const c of cost.filter((c) => c.share >= 30 && c.calls >= 3 && inv.agents.includes(c.type))) {
    add({ id: `cost-${c.type}`, kind: 'cost', component: `agents/${c.type}`, action: 'edit|model', summary: `${c.type}: ${c.share}% of specialist cost (${c.calls} calls, avg ${c.avgCost} cost-tokens, ${c.avgDurationS}s, models ${c.models.join(', ')})`, metric: c, evidence: top(byType.get(c.type).sort((x, y) => x.cost - y.cost).map((a) => ({ ref: a.ref, ts: a.start, snippet: `${a.cost} cost-tokens · ${a.description}` }))) });
  }

  // Sub-agent health per shipped type: handoff status, non-standard Status, Next naming no agent, tool errors, denials.
  const health = shipped.map(([type, list]) => ({ type, runs: list.length,
    ...Object.fromEntries(['done', 'blocked', 'needs-input', 'missing', 'non-standard', 'structured', 'none'].map((st) => [st, list.filter((a) => a.status === st).length])),
    invalidNext: list.filter((a) => a.next && !validNext.has(a.next)).length, toolErrors: list.reduce((x, a) => x + a.toolErrors.length, 0), denials: list.reduce((x, a) => x + a.denials.length, 0) }));
  for (const [type, list] of shipped) {
    for (const st of ['blocked', 'needs-input', 'missing', 'non-standard']) {
      const hit = list.filter((a) => a.status === st);
      if (hit.length >= 2 || (hit.length && (st === 'non-standard' || hit.length / list.length >= 0.25))) add({ id: `handoff-${st}-${type}`, kind: 'handoff', component: `agents/${type}`, action: 'edit', summary: `${type}: ${hit.length}/${list.length} runs ended ${st}${st === 'non-standard' ? ` (${[...new Set(hit.map((a) => a.statusRaw))].join(', ')})` : ''}`, metric: { count: hit.length, of: list.length }, evidence: top(hit.map((a) => ({ ...(a.statusRef || { ref: a.ref }), snippet: a.statusSnippet }))) });
    }
    const bad = list.filter((a) => a.next && !validNext.has(a.next));
    if (bad.length) add({ id: `invalid-next-${type}`, kind: 'handoff', component: `agents/${type}`, action: 'edit', summary: `${type}: Next names no agent (${[...new Set(bad.map((a) => a.next))].join(', ')}) in ${bad.length} runs`, metric: { count: bad.length }, evidence: top(bad.map((a) => ({ ...(a.statusRef || { ref: a.ref }), snippet: a.statusSnippet }))) });
    for (const [kind, key] of [['tool-errors', 'toolErrors'], ['denials', 'denials']]) {
      const all = list.flatMap((a) => a[key]);
      if (all.length < 3) continue;
      const tools = new Map(); for (const e of all) bump(tools, e.tool);
      add({ id: `${kind}-${type}`, kind, component: `agents/${type}`, action: kind === 'denials' ? 'disallowedTools|prompt' : 'prompt|skill', summary: `${type}: ${all.length} ${kind} in ${list.length} runs (${[...tools].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([t, k]) => `${t} ${k}`).join(', ')})`, metric: { count: all.length, runs: list.length }, evidence: top(all) }, all);
    }
  }

  // Brief size per role: the `prompt` the main session wrote when it spawned a specialist.
  const spawns = sessions.flatMap((s) => s.spawns);
  const briefStats = (list) => ({ briefs: list.length, avgChars: list.length ? Math.round(list.reduce((x, b) => x + b.briefChars, 0) / list.length) : 0, maxChars: Math.max(0, ...list.map((b) => b.briefChars)) });
  const briefChars = { all: briefStats(spawns), byRole: [...group(spawns, (b) => short(b.type, P))].map(([type, list]) => ({ type, ...briefStats(list) })).sort((x, y) => y.avgChars - x.avgChars) };

  // Repeated setup per qa run: sign-ins, OTPs and storage wipes; a retest that signs in more than once rebuilt what it should reuse.
  const qaRuns = agents.filter((a) => short(a.type, P) === 'team-qa');
  const resetup = qaRuns.filter((a) => a.retest && a.setups.length > 1);
  if (resetup.length) add({ id: 'qa-repeated-setup', kind: 'repeated-setup', component: 'agents/team-qa|skills/test-process', action: 'edit', summary: `${resetup.length} qa retests signed in or wiped storage more than once (${resetup.map((a) => a.setups.length).join(', ')} setups)`, metric: { count: resetup.length, of: qaRuns.filter((a) => a.retest).length }, evidence: top(resetup.flatMap((a) => a.setups)) }, resetup.flatMap((a) => a.setups));

  // Guard hook firings.
  for (const [k, list] of group(sessions.flatMap((s) => s.guard), (g) => `${g.rule}|${short(g.who, P)}`)) {
    const [rule, who] = k.split('|');
    add({ id: `guard-${rule}-${who}`, kind: 'guard', component: `hooks/guard.mjs (${rule}) · agents/${who}`, action: list.length >= 3 ? 'edit-prompt' : 'watch', summary: `guard ${rule} fired ${list.length}× for ${who}`, metric: { count: list.length }, evidence: top(list) }, list);
  }
  const hookErr = sessions.flatMap((s) => s.hookErrors);
  if (hookErr.length) add({ id: 'hook-errors', kind: 'hook-error', component: 'hooks', action: 'check', summary: `${hookErr.length} hook errors (any hook, not only this plugin's)`, metric: { count: hookErr.length }, evidence: top(hookErr) }, hookErr);

  // Re-spawns of one type in a session (fix rounds, retries).
  for (const s of sessions) for (const [t, list] of group(s.spawns, (x) => x.type)) if (list.length >= 4) add({ id: `respawn-${short(t, P)}-${s.id.slice(0, 8)}`, kind: 'respawn', component: `agents/${short(t, P)}`, action: 'brief|qa-loop', summary: `${short(t, P)} spawned ${list.length}× directly in one session`, metric: { count: list.length }, evidence: top(list) }, list);

  // The orchestrator doing a specialist's work; agents from outside the team.
  const edits = sessions.flatMap((s) => s.leadEdits);
  if (edits.length >= 3) add({ id: 'orchestrator-edits', kind: 'orchestrator-work', component: 'agents/team-orchestrator', action: 'edit|add-agent', summary: `the main session edited ${edits.length} non-.team files itself in plugin sessions (${[...new Set(edits.map((e) => e.file))].slice(0, 4).join(', ')})`, metric: { count: edits.length }, evidence: top(edits) }, edits);
  for (const [t, list] of group(sessions.flatMap((s) => s.otherAgents), (x) => x.type)) if (list.length >= 2) add({ id: `other-agent-${t}`, kind: 'roster-gap', component: 'agents', action: 'add-agent|edit-orchestrator', summary: `${t} (not a team agent) spawned ${list.length}× in plugin sessions`, metric: { count: list.length }, evidence: top(list) }, list);

  // Skipped steps: plugin sessions that changed code without a test run or without a review.
  const changed = sessions.filter((s) => s.codeChanged);
  const skipped = changed.filter((s) => !s.tested || !s.reviewed);
  if (changed.length && pct(skipped.length, changed.length) > 30) add({ id: 'skipped-steps', kind: 'skipped-step', component: 'skills/run-kit|commands', action: 'edit', summary: `${skipped.length}/${changed.length} code-changing plugin sessions without tests (${skipped.filter((s) => !s.tested).length}) or review (${skipped.filter((s) => !s.reviewed).length})`, metric: { count: skipped.length, of: changed.length }, evidence: top(skipped.map((s) => ({ ref: s.ref, ts: s.start, snippet: `tested ${s.tested} · reviewed ${s.reviewed}` }))) });

  // Repeated shell commands (candidate hook or tool).
  for (const [k, list] of [...group(sessions.flatMap((s) => s.bash), (b) => b.key)].sort((x, y) => y[1].length - x[1].length).slice(0, 6)) {
    const ss = new Set(list.map((b) => sessionOf(b.ref)));
    if (list.length >= 5 && ss.size >= 2) add({ id: `bash-${k.replace(/\W+/g, '-')}`, kind: 'repeated-command', component: 'hooks|tools|skills', action: 'add-tool|add-hook', summary: `\`${k}\` run ${list.length}× in ${ss.size} sessions by ${[...new Set(list.map((b) => short(b.who, P)))].slice(0, 4).join(', ')}`, metric: { count: list.length }, evidence: top(list) }, list);
  }

  // Interrupts, compactions, API errors, plugin versions.
  const intr = sessions.flatMap((s) => s.interrupts);
  if (intr.length >= 2) add({ id: 'interrupts', kind: 'friction', component: 'commands|agents/team-orchestrator', action: 'review', summary: `user interrupted ${intr.length}× in plugin sessions`, metric: { count: intr.length }, evidence: top(intr) }, intr);
  const comp = sessions.flatMap((s) => s.compactions);
  if (comp.length) add({ id: 'compactions', kind: 'context', component: 'agents/team-orchestrator|skills/run-kit', action: 'shrink-context', summary: `${comp.length} compactions in ${sessions.filter((s) => s.compactions.length).length} plugin sessions`, metric: { count: comp.length }, evidence: top(comp) }, comp);
  const api = sessions.flatMap((s) => s.apiErrors);
  if (api.length) add({ id: 'api-errors', kind: 'environment', component: '-', action: 'none', summary: `${api.length} API errors (limits, network): not a plugin defect`, metric: { count: api.length }, evidence: top(api) }, api);
  const released = (s) => s.pluginVersions.filter((v) => v !== 'dev');
  const devRuns = sessions.filter((s) => s.pluginVersions.includes('dev') && !released(s).length);
  const unknownVer = sessions.filter((s) => !s.pluginVersions.length);

  const items = itemMetrics(sessions, P);
  // Adoption since the plugin's first use in the window, and the follow-up metrics (same command, re-measure later).
  const first = sessions.map((s) => s.start).filter(Boolean).sort()[0] || null;
  const since = first ? prompts.filter((p) => p.ts && p.ts >= first) : [];
  const handoffRuns = agents.filter((a) => inv.agents.includes(short(a.type, P)));
  const adoption = { firstUse: first, prompts: since.length, withTeam: since.filter((p) => p.withTeam).length, sessions: new Set(since.map((p) => p.session)).size, pluginSessions: sessions.length };
  const metrics = {
    promptsWithTeamPct: pct(adoption.withTeam, adoption.prompts),
    correctionsPerAgentRun: handoffRuns.length ? +(corrections.filter((c) => c.actor.startsWith('agent:')).length / handoffRuns.length).toFixed(2) : 0,
    longPrompts: long.length,
    neverUsed: neverUsed.length,
    skippedStepPct: pct(skipped.length, changed.length),
    handoffCompliancePct: pct(handoffRuns.filter((a) => STATUSES.includes(a.status)).length, handoffRuns.length),
    invalidNext: handoffRuns.filter((a) => a.next && !validNext.has(a.next)).length,
    qaSetupsPerRun: qaRuns.length ? +(qaRuns.reduce((x, a) => x + a.setups.length, 0) / qaRuns.length).toFixed(2) : 0,
    toolErrorsPerRun: handoffRuns.length ? +(handoffRuns.reduce((x, a) => x + a.toolErrors.length, 0) / handoffRuns.length).toFixed(2) : 0,
    briefCharsAvg: briefChars.all.avgChars,
    leadContextMax: Math.max(0, ...sessions.map((s) => s.leadContextMax)),
    compactions: comp.length,
    ...items.metrics,
  };
  const versions = { current: inv.version, released: sessions.length - devRuns.length - unknownVer.length, dev: devRuns.length, unknown: unknownVer.length };
  return { items: { list: items.list, byVersion: items.byVersion, escapes: items.escapes, escapesByFile: items.escapesByFile }, usage, neverUsed, inventory: inventoryRows.map(({ example, ...r }) => ({ ...r, example: example ? { ref: example.ref, snippet: example.snippet } : null })), health, cost, briefChars, adoption, metrics, versions, list: out };
}

export function renderDigest(d) {
  const { meta, signals: sg, sessions, inventory: inv } = d;
  const L = [];
  const shown = (n, m) => (m > n ? ` (showing ${n} of ${m}; digest.json has all)` : '');
  L.push(`# Retrospect digest — ${meta.plugin} ${meta.pluginVersion || ''}`, '');
  L.push(`Window: last ${meta.days} days (${meta.from.slice(0, 10)} → ${meta.generated.slice(0, 10)}) · transcripts scanned ${meta.scanned} · work sessions ${meta.workSessions} · plugin sessions ${meta.pluginSessions}`);
  L.push(`Excluded: plugin-repo sessions ${meta.devSessionsExcluded} · probe sessions ${meta.probeSessionsExcluded} (run from a scratchpad, or < ${PROBE_COST} cost-tokens with ≤1 agent run and no command) · copied sessions ${meta.copiesMerged} · duplicate prompts ${meta.duplicatePrompts}`);
  L.push(meta.allVersions ? `Versions: all (--all-versions)` : `Version: ${sg.versions.current} only, since ${meta.versionSince.slice(0, 10)} (${meta.versionSinceSource}) · older-version sessions excluded ${meta.olderVersionSessionsExcluded} · kept: released ${sg.versions.released}, working copy ${sg.versions.dev}, unknown ${sg.versions.unknown}`);
  for (const n of meta.notes) L.push(`Note: ${n}`);
  if (meta.pluginSessions < 10) L.push(`Note: fewer than 10 plugin sessions — every conclusion is low confidence.`);
  L.push('', 'Every count is a keyword heuristic: `node retro-miner.mjs --show <ref>` before citing it. Refs are `<project>/<session>.jsonl:L<line>` under ~/.claude/projects. Cost-tokens = input + 1.25×cache write + 0.1×cache read + 5×output.', '');

  // An empty sample compares with nothing: no Δ against zeros.
  const prev = meta.pluginSessions ? d.previous : null;
  if (!meta.pluginSessions) L.push(`No plugin sessions on ${meta.pluginVersion} in the window: nothing to audit or compare yet.`, '');
  L.push(`## Follow-up metrics${prev ? ` — vs last retro ${prev.date} (${prev.version})` : ' — no earlier retro next to --out'}`, '', prev ? '| Metric | Last | Now | Δ |' : '| Metric | Now |', prev ? '|---|---|---|---|' : '|---|---|');
  for (const [k, v] of Object.entries(sg.metrics)) {
    const was = prev?.metrics?.[k];
    L.push(prev ? `| ${k} | ${was ?? '–'} | ${v} | ${typeof was === 'number' ? +(v - was).toFixed(2) : '–'} |` : `| ${k} | ${v} |`);
  }
  L.push('', `Items: ${sg.items.list.length} (tokensPerItem and minutesPerItem are medians; cost = orchestrator turns that wrote the item + runs whose brief names it) · escapedBugs = issues marked \`escaped: <KEY>\` on the board; escapedBugsByFile is an inference (a fix item touching files of an item closed ≤${ESCAPE_DAYS} days before) · boardDrift = \`team-state.mjs drift\` problems in each project's .team/ at mining time`);
  if (sg.items.byVersion.length) {
    L.push('', '| Plugin version(s) | Items | Sessions | Median cost-tokens | Median minutes |', '|---|---|---|---|---|');
    for (const v of sg.items.byVersion) L.push(`| ${v.version} | ${v.items} | ${v.sessions} | ${v.medianCost} | ${v.medianMinutes} |`);
  }
  for (const b of sg.board || []) L.push('', `Board ${b.project}: ${b.problems.length ? b.problems.map((p) => `${p.file}:${p.line} ${p.kind} — ${p.text}`).join('; ') : 'in sync'}`);
  for (const e of sg.items.escapesByFile) L.push(`- escape (inference): fix ${e.fix} touches files of ${e.from}`);
  L.push('', `Adoption: first use ${sg.adoption.firstUse?.slice(0, 10) || '–'} · ${sg.adoption.withTeam}/${sg.adoption.prompts} prompts in ${sg.adoption.sessions} sessions used the team since then`, '');

  L.push('## Work inventory (all work sessions)', '', '| Type | Prompts | With team | Sessions | Example |', '|---|---|---|---|---|');
  for (const r of sg.inventory) L.push(`| ${r.type} | ${r.prompts} | ${r.withTeam} | ${r.sessions} | ${r.example ? `\`${r.example.ref}\` ${r.example.snippet.slice(0, 80).replace(/\|/g, '/')}` : ''} |`);

  L.push('', `## Sessions${shown(LIST, sessions.length)}`, '', '| Session | Start | Entry | Plugin ver | Commands | Agent runs | Orch. ctx max | Orch. cost-tokens |', '|---|---|---|---|---|---|---|---|');
  for (const s of sessions.slice(-LIST)) L.push(`| ${s.ref} | ${(s.start || '').slice(0, 16)} | ${s.entrypoint || ''} | ${s.pluginVersions.join(' ') || '?'} | ${s.commands.map((c) => c.name).join(' ') || '-'} | ${s.agents.length} | ${s.leadContextMax} | ${s.leadCost} |`);

  L.push('', '## Usage', '');
  for (const [k, m] of Object.entries(sg.usage)) L.push(`- ${k}: ${Object.entries(m).map(([n, c]) => `${n} ${c}`).join(', ') || 'none'}`);
  L.push(`- never used: ${sg.neverUsed.join(', ') || 'none'}`);

  L.push('', '## Sub-agent health (agents this version ships)', '', '| Agent | Runs | done | blocked | needs-input | missing | non-standard | structured/none | invalid Next | tool errors | denials |', '|---|---|---|---|---|---|---|---|---|---|---|');
  for (const h of sg.health) L.push(`| ${h.type} | ${h.runs} | ${h.done} | ${h.blocked} | ${h['needs-input']} | ${h.missing} | ${h['non-standard']} | ${h.structured + h.none} | ${h.invalidNext} | ${h.toolErrors} | ${h.denials} |`);

  L.push('', '## Cost per specialist', '', '| Agent | Calls | Models | Share | Avg cost-tokens | Avg s | Avg tool calls |', '|---|---|---|---|---|---|---|');
  for (const c of sg.cost) L.push(`| ${c.type} | ${c.calls} | ${c.models.join(' ')} | ${c.share}% | ${c.avgCost} | ${c.avgDurationS} | ${c.avgToolCalls} |`);

  L.push('', `## Brief size per specialist (all: ${sg.briefChars.all.briefs} briefs, avg ${sg.briefChars.all.avgChars}, max ${sg.briefChars.all.maxChars} chars)`, '', '| Agent | Briefs | Avg chars | Max chars |', '|---|---|---|---|');
  for (const b of sg.briefChars.byRole) L.push(`| ${b.type} | ${b.briefs} | ${b.avgChars} | ${b.maxChars} |`);

  L.push('', '## Definitions', '', inv.definitions.map((x) => `${x.file} ${x.words}w`).join(' · '));

  L.push('', `## Signals (${sg.list.length})`, '');
  const order = ['correction', 'work-by-hand', 'repeated-instruction', 'similar-opening', 'long-prompt', 'manual-handoff', 'skipped-step', 'guard', 'handoff', 'denials', 'tool-errors', 'respawn', 'orchestrator-work', 'roster-gap', 'repeated-command', 'cost', 'context', 'friction', 'unused', 'unknown', 'version', 'hook-error', 'environment'];
  for (const x of [...sg.list].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))) {
    L.push(`### ${x.id} — ${x.kind}`, `- ${x.summary}`, `- Component: ${x.component} · suggested action: ${x.action} · sessions: ${x.sessions}${x.total > x.evidence.length ? ` · showing ${x.evidence.length} of ${x.total}` : ''}`);
    for (const e of x.evidence) L.push(`  - \`${e.ref}\`${e.ts ? ` @${e.ts.slice(0, 16)}` : ''}${e.snippet ? ` — ${e.snippet.replace(/\|/g, '/')}` : ''}`);
  }
  return L.join('\n') + '\n';
}

// The context of one evidence item: ±radius entries around the line, one summarized line each, redacted.
export function show(ref, { root = join(homedir(), '.claude', 'projects'), radius = 4 } = {}) {
  const m = String(ref).match(/^(.+\.jsonl):L(\d+)$/);
  if (!m) return `not a ref: ${ref} (want <project>/<session>.jsonl:L<n>)`;
  const file = resolve(root, m[1]);
  if (!file.startsWith(resolve(root))) return `outside ${root}: ${ref}`;
  let text; try { text = readFileSync(file, 'utf8').split('\n'); } catch { return `cannot read ${m[1]}`; }
  const at = Number(m[2]);
  const out = [];
  for (let n = Math.max(1, at - radius); n <= Math.min(text.length, at + radius); n++) {
    let o; try { o = JSON.parse(text[n - 1]); } catch { continue; }
    const c = o.message?.content;
    const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.map((b) => (b.type === 'tool_use' ? `[${b.name}] ${JSON.stringify(b.input)}` : b.type === 'tool_result' ? `[result${b.is_error ? ' error' : ''}] ${textOf(b.content)}` : b.type === 'thinking' ? '' : b.text || '')) : [o.attachment ? `[${o.attachment.type}] ${JSON.stringify(o.attachment)}` : o.subtype || ''];
    const body = snip(parts.filter(Boolean).join(' · '), 400);
    if (body) out.push(`${n === at ? '▶' : ' '} L${n} ${o.type}${o.timestamp ? ` @${o.timestamp.slice(0, 16)}` : ''}: ${body}`);
  }
  return out.join('\n');
}

// The latest earlier digest beside this run: <retrospect dir>/<date>/evidence/digest.json, other than <out> itself.
export function previousDigest(out) {
  const dir = resolve(out);
  if (!/[\\/]evidence$/.test(dir)) return null;
  const retro = dirname(dirname(dir));
  let best = null;
  for (const d of (existsSync(retro) ? readdirSync(retro, { withFileTypes: true }) : []).filter((e) => e.isDirectory())) {
    const f = join(retro, d.name, 'evidence', 'digest.json');
    if (resolve(dirname(f)) === dir || !existsSync(f)) continue;
    try {
      const j = JSON.parse(readFileSync(f, 'utf8'));
      const at = j.meta?.generated || '';
      if (!best || at > best.generated) best = { generated: at, date: d.name, version: j.meta?.pluginVersion || '?', metrics: j.signals?.metrics || {} };
    } catch { /* unreadable: skip */ }
  }
  // A second run on the same day: what the first one was compared with, its folder is gone by now.
  if (!best) try { best = JSON.parse(readFileSync(join(dir, 'digest.json'), 'utf8')).previous || null; } catch { /* first run */ }
  return best;
}
// The digest just written holds the last one's metrics, so the earlier ones go; the drafts and changes.md the user picked stay.
export function pruneDigests(out) {
  const dir = resolve(out), gone = [];
  if (!/[\\/]evidence$/.test(dir)) return gone;
  const retro = dirname(dirname(dir));
  for (const d of readdirSync(retro, { withFileTypes: true })) {
    const day = join(retro, d.name), old = join(day, 'evidence');
    if (!d.isDirectory() || !/^\d{4}-\d\d-\d\d$/.test(d.name) || old === dir || !existsSync(old)) continue;
    for (const f of ['digest.json', 'digest.md']) rmSync(join(old, f), { force: true });
    for (const x of [old, day]) try { rmdirSync(x); } catch { /* holds something else: keep */ }
    gone.push(d.name);
  }
  return gone;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase();
if (isMain) {
  const o = parseArgs(process.argv.slice(2));
  if (o.show) { console.log(show(o.show, { root: o.root, radius: Number.isFinite(o.radius) ? o.radius : 4 })); process.exit(0); }
  const out = o.out || join(tmpdir(), `${o.plugin || 'technical-team'}-retrospect`);
  const d = collect({ ...o, previous: previousDigest(out) });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'digest.json'), JSON.stringify(d, null, 1));
  writeFileSync(join(out, 'digest.md'), renderDigest(d));
  if (d.meta.pluginSessions) pruneDigests(out);
  console.log(`${d.meta.pluginSessions} plugin sessions (${d.meta.scanned} scanned, last ${d.meta.days} days), ${d.signals.list.length} signals → ${join(out, 'digest.md')}`);
}
