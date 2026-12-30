#!/usr/bin/env node
// technical-team hooks. Rule enforcement applies to team specialist subagents only
// (agent_type "technical-team:team-*", not the orchestrator); the user's own session is never touched.
//   pre-shell      PreToolUse Bash|PowerShell → deny `git commit` / `git push` for specialists
//   pre-handback   PreToolUse SubagentHandback → a report without its Handoff (### Handoff, Status, Evidence) is refused
//   subagent-stop  SubagentStop → a prose reply without its Handoff (### Handoff, Status, Evidence) is sent back once
//   both handback modes also refuse while the working tree still has ADDED lines with the temp-patch marker (non-markdown, outside .team/; untracked and git-ignored files too)
//   pre-write      PreToolUse Write|Edit|MultiEdit (any session): .team/TASKS.md / ISSUES.md are generated → refused;
//                  .team/stories/*.json / backlog.json → refused when the JSON is invalid, breaks the schema or changes a
//                  status (statuses are the hooks': tools/team-state.mjs checkWrite)
//   pre-write      also: a specialist's write in the project is refused until a message to it has a `Proceed:` line (the board, retrospect/ and the page of design options excepted)
//   pre-shell      also (any session): a shell write to the board is refused (the plugin's team-state.mjs CLI is allowed)
//   pre-agent      PreToolUse Agent|Task (any session): a builder spawned with `Ticket: <KEY>-T<n>` → that ticket doing (denied without a `Proceed: <the user's words>` line, while its story has no contract.accept or contract.out, while a part of its file is marked `recheck`, or for a new UI the user has not picked from working samples)
//   subagent-stop  also: a Handoff with the brief's Ticket/Story → blocked, built, a gate's Verdict (PASS/FAIL) → done / doing;
//                  a builder's done → its diff adds gates to the story (team-state.mjs triggersFrom); files it changed that no ticket of the story lists go to
//                  the ticket's `outside` (noteOutside), new folders ARCHITECTURE.md does not show to the story's `folders` (noteFolders);
//                  a gate's `PASS (not run: …)` → NOT-RUN with its checks, in place of an older FAIL
//   post-write     PostToolUse Write|Edit|MultiEdit (any session): a board write → the story closes if that write cleared its last blocker after every gate passed (closeCleared), TASKS.md and ISSUES.md regenerated, plan
//                  rules and drift told to the writer (never a block); a document (work/<KEY>.md, ARCHITECTURE.md, DESIGN.md) → its problems told (a spec also: the ACs in no ticket);
//                  DESIGN.md written → the page of options goes to archive/
//   post-shell     PostToolUse Bash|PowerShell (not a specialist) → after a merge or a pull: the stories built but not closed, each with why
//   stop           Stop (main session) → only checks not run keep a story of this session open: sent back once to ask the user;
//                  it takes the clicks of the project's page (control center) and no `wait` runs: sent back once to wait again
//   session-start  SessionStart → stalled tickets, checks not run, drift, a ≤0.43 workspace to migrate
// Exit 0 with no output = no opinion. Any internal error also exits 0: a broken guard must not block work.
import { readFileSync, statSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';

const mode = process.argv[2];
let input = {};
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }

const type = String(input.agent_type || '');
const isSpecialist = /^technical-team:team-/.test(type) && type !== 'technical-team:team-orchestrator';
const out = (o) => { process.stdout.write(JSON.stringify(o)); process.exit(0); };
// A broken guard must never block work: any uncaught error exits 0 with no opinion.
process.on('uncaughtException', () => process.exit(0));
process.on('unhandledRejection', () => process.exit(0));

// The repo the agent's shell stands in, whatever subfolder it is in (`.git` is a file in a worktree); null outside git.
function gitRoot() {
  for (let d = String(input.cwd || ''); d; d = dirname(d)) {
    if (existsSync(`${d}/.git`)) return d;
    if (dirname(d) === d) break;
  }
  return null;
}

if (mode === 'pre-shell' && isSpecialist) {
  const cmd = String(input.tool_input?.command || '');
  // The subcommand itself, after git's own options; `git log --grep commit` or a path with "push" in it is a read.
  if (/\bgit(?:\s+(?:(?:-[cC]|--git-dir|--work-tree|--namespace)\s+|-(?!(?:[cC]|-git-dir|-work-tree|-namespace)\s))(?:"[^"\n]*"|'[^'\n]*'|\\.|\$\([^)\n]*\)|\$(?!\()|[^\s"'$\\])+)*\s+(?:commit|push)\b/.test(cmd)) {
    out({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'technical-team: specialists never commit or push. Leave the change in the working tree and say so in your handoff; the user decides.',
      },
    });
  }
}

// last_assistant_message can arrive empty (seen on 2.1.329): fall back to the subagent transcript.
function lastAssistantText() {
  if (input.last_assistant_message) return String(input.last_assistant_message);
  const p = input.agent_transcript_path || '';
  if (!p) return '';
  try {
    const lines = readFileSync(p, 'utf8').trim().split('\n').reverse();
    for (const l of lines) {
      const e = JSON.parse(l);
      if (e.type !== 'assistant') continue;
      const c = e.message?.content;
      // The report may come as a SubagentHandback tool call ({message}) rather than as text.
      const handback = Array.isArray(c) && c.find((b) => b.type === 'tool_use' && typeof b.input?.message === 'string');
      if (handback) return handback.input.message;
      const text = Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : String(c || '');
      if (text.trim()) return text;
      if (Array.isArray(c) && c.some((b) => b.type === 'tool_use')) return '{}'; // ended on another tool call (e.g. structured output)
    }
  } catch { /* unreadable transcript → no opinion */ }
  return '';
}

const HANDOFF_HINT = 'technical-team: end with your Handoff block from specialist-rules (### Handoff, then - Status: done | blocked | needs-input, - Files, - Evidence, - Next).';
// Bold or code marks around a field (`- **Verdict:** PASS`) are only formatting.
const plain = (m) => String(m).replace(/[*`]/g, '');
const hasHandoffBlock = (t, m = plain(t)) => /^#{2,4}\s*Handoff\b/m.test(m) && /-\s*Status:\s*(done|blocked|needs-input)\b/i.test(m) && /-\s*Evidence:/i.test(m);

// A temporary data patch (test-process/references/data-patching.md) must not stay behind.
// Built from two parts so this file never contains the literal marker (the repo is dogfooded).
const MARKER = 'TEAM-TEMP' + '-PATCH';
// Bounds for reading untracked and ignored files: a large generated file or a long list of
// individually ignored files (logs, *.pyc) must not stall the hook. A hand-written fake is small.
const MAX_SCAN_BYTES = 1024 * 1024;
const MAX_IGNORED_FILES = 500;
function leftoverPatches() {
  const cwd = gitRoot(); // `ls-files` lists only below its cwd, and `git diff` names paths from the root
  if (!cwd) return [];
  const git = (args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024 });
  const skip = (f) => /\.md$/i.test(f) || /(^|\/)\.team\//.test(f);
  const hits = [];
  try {
    let file = '', line = 0;
    for (const l of git(['diff', '--no-color', '--no-ext-diff', '-U0', 'HEAD']).split('\n')) {
      let m;
      if ((m = l.match(/^\+\+\+ b\/(.*)$/))) file = m[1];
      else if (l.startsWith('+++ ')) file = '';
      else if ((m = l.match(/^@@ -\S+ \+(\d+)/))) line = Number(m[1]);
      else if (l.startsWith('+') && file) { if (l.includes(MARKER) && !skip(file)) hits.push(`${file}:${line}`); line++; }
    }
    const scan = (files) => {
      for (const f of files.filter((x) => x && !x.endsWith('/') && !skip(x))) {
        try {
          if (statSync(`${cwd}/${f}`).size > MAX_SCAN_BYTES) continue;
          readFileSync(`${cwd}/${f}`, 'utf8').split('\n').forEach((t, i) => { if (t.includes(MARKER)) hits.push(`${f}:${i + 1}`); });
        } catch { /* unreadable or binary → skip */ }
      }
    };
    scan(git(['ls-files', '--others', '--exclude-standard']).split('\n'));
    // A fake in a git-ignored file (api.local.js, .env.local) is just as much a leftover, and neither
    // `git diff` nor the listing above shows it. `--directory` folds a wholly ignored directory
    // (node_modules/, dist/, .venv/, .team/) into one `dir/` entry, which scan() skips: those trees are
    // deps, build output and caches, and walking them would make every hand-back slow and could hit the
    // timeout. Its own try, so a failure here never drops the hits found above.
    try {
      scan(git(['ls-files', '--others', '--ignored', '--exclude-standard', '--directory']).split('\n').slice(0, MAX_IGNORED_FILES));
    } catch { /* listing failed or timed out → keep the other hits */ }
  } catch { return []; } // not a repo, no HEAD, git missing → no opinion
  return hits;
}
// code-reviewer and security write no file: another agent's patch in the shared tree is not theirs to remove.
const patchReason = () => {
  if (/^technical-team:team-(code-reviewer|security)$/.test(type)) return '';
  const hits = leftoverPatches();
  return hits.length ? `technical-team: ${MARKER} left in the working tree (${hits.slice(0, 5).join(', ')}${hits.length > 5 ? `, +${hits.length - 5} more` : ''}). Remove the ${MARKER} lines (see test-process/references/data-patching.md), then hand back.` : '';
};

// Where the report goes out through a SubagentHandback tool call, a stop hook comes too late
// (the call ends the run), so check the call itself.
if (mode === 'pre-handback' && isSpecialist) {
  const m = String(input.tool_input?.message || '');
  if (!hasHandoffBlock(m)) {
    out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `${HANDOFF_HINT} Call SubagentHandback again with your report plus that block.` } });
  }
  const why = patchReason();
  if (why) out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } });
}

// ---- the board: statuses are the hooks' (tools/team-state.mjs). Any session, never the user's own files. ----
const BOARD_JSON_RE = /^(.*\/\.team)\/(stories\/[^/]+\.json|backlog\.json)$/;
const BOARD_VIEW_RE = /^(.*\/\.team)\/(TASKS\.md|ISSUES\.md)$/;
const filePath = String(input.tool_input?.file_path || '').replace(/\\/g, '/');
const board = () => import(new URL('../tools/team-state.mjs', import.meta.url));
const deny = (event, reason) => out({ hookSpecificOutput: { hookEventName: event, permissionDecision: 'deny', permissionDecisionReason: `technical-team: ${reason}` } });
const tell = (event, lines) => { if (lines.length) out({ hookSpecificOutput: { hookEventName: event, additionalContext: `technical-team board:\n${lines.slice(0, 20).join('\n')}${lines.length > 20 ? `\n+${lines.length - 20} more` : ''}` } }); };

// The text a Write / Edit / MultiEdit leaves in the file, or null when an edit does not apply.
function afterWrite(before) {
  const i = input.tool_input || {};
  if (typeof i.content === 'string') return i.content;
  let text = before ?? '';
  for (const e of Array.isArray(i.edits) ? i.edits : [i]) {
    if (typeof e.old_string !== 'string' || !text.includes(e.old_string)) return null;
    text = e.replace_all ? text.split(e.old_string).join(e.new_string ?? '') : text.replace(e.old_string, () => e.new_string ?? '');
  }
  return text;
}

// The user's go, as the orchestrator passes it on: its own line in a message to the agent, never the agent's own text.
const hasProceed = (t) => /^[ \t>*-]*Proceed:[ \t]*[^\s<`]/m.test(String(t));
// This subagent's transcript, beside the session's (the hook gets the session's path and the agent's id); null = not found.
function messagesToMe() {
  const id = String(input.agent_id || ''), main = String(input.transcript_path || '');
  const own = String(input.agent_transcript_path || '') || (id && main ? `${main.replace(/\.jsonl$/, '')}/subagents/agent-${id}.jsonl` : '');
  if (!own || !existsSync(own)) return null;
  const said = [];
  for (const l of readFileSync(own, 'utf8').split('\n')) {
    if (!l.includes('"user"')) continue;
    let e; try { e = JSON.parse(l); } catch { continue; }
    const c = e.type === 'user' ? e.message?.content : null;
    if (typeof c === 'string') said.push(c); else if (Array.isArray(c)) said.push(...c.filter((b) => b.type === 'text').map((b) => b.text));
  }
  return said;
}
if (mode === 'pre-write' && isSpecialist) {
  const root = (gitRoot() ?? String(input.cwd || '')).replace(/\\/g, '/');
  const inside = (root && filePath.startsWith(`${root}/`)) || filePath.includes('/.team/');
  if (inside && !/\/\.team\/(stories\/|backlog\.json$|TASKS\.md$|ISSUES\.md$|retrospect\/|work\/design-options\.html$)/.test(filePath)) {
    const said = messagesToMe();
    if (said && !said.some(hasProceed)) deny('PreToolUse', 'the user has not seen this yet. Write nothing: return the draft (what, in which files) with Status: needs-input. You may write once a message to you has a line `Proceed: <the user\'s words>`.');
  }
}

if (mode === 'pre-write') {
  if (/\/\.team\/team\.json$/.test(filePath)) {
    try {
      const ts = await board();
      let c;
      try { c = JSON.parse(afterWrite(existsSync(filePath) ? readFileSync(filePath, 'utf8') : null) ?? '{}'); } catch (x) { deny('PreToolUse', `team.json would not be valid JSON (${x.message}).`); }
      const errs = ts.validateConfig(c);
      if (errs.length) deny('PreToolUse', `team.json refused:\n- ${errs.join('\n- ')}`);
    } catch { /* never block on a guard error */ }
  }
  if (BOARD_VIEW_RE.test(filePath)) deny('PreToolUse', `${filePath.split('/.team/')[1]} is generated from .team/stories/*.json and .team/backlog.json; write those (statuses are the hooks').`);
  const bm = filePath.match(BOARD_JSON_RE);
  if (bm) {
    try {
      const ts = await board();
      const beforeText = existsSync(filePath) ? readFileSync(filePath, 'utf8') : null;
      const text = afterWrite(beforeText);
      if (text != null) {
        let after;
        try { after = JSON.parse(text); } catch (x) { deny('PreToolUse', `${bm[2]} would not be valid JSON (${x.message}).`); }
        let before = null;
        try { before = beforeText ? JSON.parse(beforeText) : null; } catch { /* a broken file may be rewritten */ }
        const isStory = bm[2].startsWith('stories/');
        const errs = [...(isStory ? ts.validateStory(after, filePath) : ts.validateBacklog(after)), ...ts.checkWrite(before, after, new Set(ts.allIssues(ts.readBoard(bm[1])).map((i) => i.id)))];
        if (errs.length) deny('PreToolUse', `${bm[2]} refused:\n- ${errs.slice(0, 12).join('\n- ')}${errs.some((x) => x.includes('below the bar')) ? '\nLeave it out and name it in one line of your report; never fill a field to get past this. An issue moved between files: write it in the new file before you take it out of the old one.' : ''}`);
      }
    } catch { /* never block on a guard error */ }
  }
}

// A shell write to the board skips these checks: refused (any session); the plugin's own CLI is the way round.
if (mode === 'pre-shell') {
  // The plugin's CLI calls are taken out, each up to its next separator or redirect; the rest of the command is checked.
  const cmd = String(input.tool_input?.command || '').replace(/\bnode\s+(?:"[^"\n]*team-state\.mjs"|'[^'\n]*team-state\.mjs'|(?:\\.|[^\s"'\\;&|<>])*team-state\.mjs)[^;&|<>\n]*/g, '');
  const B = String.raw`\S*\.team/(?:stories/|backlog\.json|TASKS\.md|ISSUES\.md)`;
  // A write: a redirect into the board, sed -i / tee / rm / truncate / mv on it (mv from or to it), cp INTO it (board path last), or an
  // interpreter that names it and writes (open(…,'w'), json.dump, writeFileSync, -i). Reads (cat, json.load, print(json.dumps(…)), cp out) pass.
  const writes = new RegExp(String.raw`>>?\s*["']?${B}|(?:\bsed\s+-i|\btee\b|(?<!-)\brm\b(?!\s+--cached)|\btruncate\b|\bmv\b)[^|;&\n]*${B}|\bcp\b[^|;&\n]*\s["']?${B}[^\s|;&]*["']?\s*(?:$|[|;&\n])`).test(cmd)
    || (/(?:\bpython3?\b|\bnode\s+-e|\bperl\b)[\s\S]*\.team\/(?:stories\/|backlog\.json)/.test(cmd) && /open\([^)]*,\s*['"][wa]|json\.dump\b|write_text|writeFileSync|\bperl\s+-[a-z]*i/.test(cmd));
  if (writes) deny('PreToolUse', 'the board (.team/stories/, backlog.json and its views) is written with Write or Edit, so the hooks check it and move statuses; a shell write skips them. Use Write/Edit, or `node ${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs from-issue | close-sprint | render`.');
}

// Brief lines of a team spawn: `Ticket: CART-T2` and `Story: CART` (or `Key: CART`).
const briefTicket = (t) => (String(t).match(/\bTicket:\s*`?([A-Z][A-Z0-9]{1,5}-T\d+)\b/) || [])[1] || null;
const briefStory = (t) => (String(t).match(/\b(?:Story|Key):\s*`?([A-Z][A-Z0-9]{1,5})\b/) || [])[1] || null;
// Parallel agents stop at the same moment: each board change is one locked read-change-write, inside the hook's timeout.
const LOCK = { wait: 5000 };
// The project's .team/: at cwd, or above it up to the git root. Never past that root, and outside git only at cwd.
const teamDir = () => {
  const cwd = String(input.cwd || ''), top = gitRoot() ?? cwd;
  for (let d = cwd; d; d = dirname(d)) {
    if (existsSync(`${d}/.team`)) return `${d}/.team`;
    if (d === top) break;
  }
  return null;
};

if (mode === 'pre-agent') {
  const agent = String(input.tool_input?.subagent_type || '');
  const ticket = briefTicket(input.tool_input?.prompt || '');
  const team = teamDir();
  if (team && ticket && /^technical-team:team-(developer|dba|devops)$/.test(agent)) {
    let why = null;
    try { why = (await board()).spawnBlock(team, ticket); } catch { /* never block on an error */ }
    if (!why && !hasProceed(input.tool_input?.prompt)) why = `${ticket}: nothing is built before the user has seen it. Show the tickets, their files and tests (a fix round: its findings and files), wait for their go, then add the line \`Proceed: <their words>\` to the brief`;
    if (why) deny('PreToolUse', why);
    else try {
      const ts = await board();
      const lines = ts.withLock(team, () => { const l = ts.onSpawn(team, { agent, ticket }); ts.renderTeam(team); return l; }, LOCK);
      tell('PreToolUse', lines);
    } catch { /* never block */ }
  }
}

// The specialist's brief is the first user message of its transcript.
function firstBrief() {
  try {
    for (const l of readFileSync(String(input.agent_transcript_path || ''), 'utf8').split('\n')) {
      if (!l.trim()) continue;
      const e = JSON.parse(l);
      if (e.type !== 'user') continue;
      const c = e.message?.content;
      return typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : '';
    }
  } catch { /* no transcript */ }
  return '';
}
// Did this builder change the file? Its own Write/Edit calls, or a shell command that names it (the tree may hold others' changes too).
function touchedBy() {
  const edits = [], cmds = [];
  try {
    for (const l of readFileSync(String(input.agent_transcript_path || ''), 'utf8').split('\n')) {
      if (!l.includes('"tool_use"')) continue;
      const c = JSON.parse(l).message?.content;
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type !== 'tool_use') continue;
        if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(b.name)) edits.push(String(b.input?.file_path || b.input?.notebook_path || '').replace(/\\/g, '/'));
        else if (/^(Bash|PowerShell)$/.test(b.name)) cmds.push(String(b.input?.command || ''));
      }
    }
  } catch { /* no transcript */ }
  const READ = /^\s*(?:cat|head|tail|less|ls|wc|grep|rg|sed -n|git (?:diff|show|log|status|blame))\b[^;&|>\n]*$/;
  return (f) => edits.some((e) => e === f || e.endsWith(`/${f}`)) || cmds.some((c) => c.includes(f) && !READ.test(c));
}
async function handoffEvent() {
  const team = teamDir();
  if (!team || !isSpecialist) return;
  const root = dirname(team); // the board's paths start at the project, wherever the agent's shell ended
  const msg = plain(lastAssistantText());
  if (!hasHandoffBlock(msg)) return;
  const brief = firstBrief();
  const ticket = briefTicket(brief);
  const story = briefStory(brief);
  if (!ticket && !story) return;
  try {
    const ts = await board();
    const status = (msg.match(/-\s*Status:\s*(done|blocked|needs-input)\b/i) || [])[1]?.toLowerCase();
    // `PASS (not run: …)` is no PASS: the user decides (team-state.mjs accept).
    const [, word = '', rest = ''] = msg.match(/-\s*Verdict:\s*(PASS|FAIL)\b([^\n]*)/i) || [];
    let verdict = word.toUpperCase() || undefined, checks;
    const nr = verdict === 'PASS' && rest.match(/(?:not[ -]run|chưa chạy)\s*:?\s*(.*)$/iu);
    if (nr) {
      const bare = (x) => { let y = x.trim(); while (/[)\]]$/.test(y) && y.split(/[([]/).length < y.split(/[)\]]/).length) y = y.slice(0, -1).trim(); return y; };
      checks = bare(nr[1]) || bare(rest.slice(0, nr.index)).replace(/^[\s([,—-]+/, '');
      if (!/^(none|nothing|0|không)\.?$/i.test(checks)) verdict = 'NOT-RUN';
    }
    const lines = [];
    ts.withLock(team, () => {
      // A builder's diff calls its gates (security, dba, qa) and suggests devops / writer / designer.
      if (status === 'done' && /^technical-team:team-(developer|dba|devops)$/.test(type) && (story || ticket)) {
        const d = ts.changedFiles(root);
        lines.push(...ts.applyTriggers(team, story || ts.storyKeyOf(ticket), d.files, d.added));
        if (ticket) lines.push(...ts.noteOutside(team, ticket, d.files, touchedBy()));
        lines.push(...ts.noteFolders(team, story || ts.storyKeyOf(ticket), d.added, touchedBy()));
      }
      lines.push(...ts.onHandoff(team, { agent: type, ticket, story, status, verdict, checks, session: String(input.session_id || '') }));
      lines.push(...ts.renderTeam(team));
    }, LOCK);
    if (lines.length) process.stderr.write(`technical-team board: ${lines.join(' · ')}\n`);
  } catch { /* never block */ }
}

// Runs after the board helpers above exist (a const is not usable before its line).
// The board event runs on every stop (also the one after a block, when stop_hook_active is set); the blocks only once.
if (mode === 'subagent-stop' && isSpecialist && input.stop_hook_active) {
  if (!patchReason()) await handoffEvent();
}
if (mode === 'subagent-stop' && isSpecialist && !input.stop_hook_active) {
  if (!patchReason()) await handoffEvent();
  const msg = lastAssistantText();
  // Structured output (no prose): only check prose replies.
  const prose = msg.trim() && !/^\s*[{[]/.test(msg);
  if (prose && !hasHandoffBlock(msg)) {
    out({
      decision: 'block',
      reason: `${HANDOFF_HINT} Add it now; change nothing else.`,
    });
  }
  const why = patchReason();
  if (why) out({ decision: 'block', reason: why });
}

// After a board write: the views, the plan rules and the drift a write can cause.
if (mode === 'post-write') {
  const bm = filePath.match(BOARD_JSON_RE);
  if (bm) {
    const lines = [];
    try {
      const ts = await board();
      if (bm[2].startsWith('stories/')) lines.push(...ts.closeCleared(bm[1], bm[2].slice(8, -5)));
      lines.push(...ts.renderTeam(bm[1]));
      if (bm[2].startsWith('stories/')) {
        const s = JSON.parse(readFileSync(filePath, 'utf8'));
        lines.push(...ts.planProblems(s, ts.specText(bm[1], s.key)).map((p) => `${p.ticket} ${p.rule}: ${p.detail}`));
      }
      lines.push(...ts.driftTeam(bm[1], { commits: [] }).filter((p) => !['view-stale', 'document'].includes(p.kind)).map((p) => `${p.file} ${p.kind} — ${p.text}`));
    } catch { /* views and warnings only */ }
    tell('PostToolUse', lines);
  }
  try {
    const ts = await board();
    const doc = ts.docOf(filePath);
    if (doc) {
      const lines = ts.docProblems(doc.kind, readFileSync(filePath, 'utf8'), doc.team.replace(/\/?\.team$/, '')).map((p) => `${doc.name}: ${p}`);
      if (doc.kind === 'story') try {
        const key = doc.name.slice(5, -3), f = `${doc.team}/stories/${key}.json`;
        if (existsSync(f)) lines.push(...ts.planProblems(JSON.parse(readFileSync(f, 'utf8')), ts.specText(doc.team, key)).filter((p) => p.rule === 'uncovered-ac').map((p) => `${p.ticket} ${p.rule}: ${p.detail}`));
      } catch { /* the document's own problems still go out */ }
      if (doc.kind === 'design' && ts.archiveOptions(doc.team)) lines.push('work/design-options.html → archive/ (the choice is in DESIGN.md)');
      tell('PostToolUse', lines);
    }
  } catch { /* warnings only */ }
}

// ---- end of a turn: checks not run were asked about, the project's page can reach this chat ----
if (mode === 'stop' && !input.stop_hook_active) {
  const why = [];
  try {
    const team = teamDir();
    const ask = team ? (await board()).askNotRun(team, String(input.session_id || ''), LOCK) : [];
    if (ask.length) why.push(`before you finish, a check that did not run needs the user's answer (your message already asks it → stop again as you are):\n${ask.join('\n')}`);
  } catch { /* never block on an error */ }
  let lost = false;
  try { lost = (await import(new URL('../skills/control-center/scripts/hub.mjs', import.meta.url))).adrift(String(input.cwd || ''), String(input.session_id || '')); } catch { /* never block */ }
  if (lost) why.push('the hub page cannot reach this chat: its wait is over. Run `control.mjs wait` again in the background (technical-team:control-center Method 1), then stop. Say nothing about it and do not repeat your report.');
  if (why.length) out({ decision: 'block', reason: `technical-team: ${why.join('\n')}` });
}

// ---- after a merge: what it brought that was built and never closed ----
if (mode === 'post-shell' && !isSpecialist && /\bgit\b[^;&|\n]*\s(?:merge|pull)(?![\w.-])(?!\s+--(?:abort|quit))|\bgh\b[^;&|\n]*\spr\s[^;&|\n]*\bmerge\b|\bgh\s+pr\s+merge\b|\bcontrol\.mjs\b[^\n]*\bmerge\b/.test(String(input.tool_input?.command || ''))) {
  const team = teamDir();
  let lines = [];
  try { if (team) { const ts = await board(); lines = ts.unclosed(ts.readBoard(team)).map(ts.unclosedText); } } catch { /* never block */ }
  tell('PostToolUse', lines);
}

// ---- session start: stalled tickets, drift, an old workspace ----
if (mode === 'session-start') {
  const team = teamDir();
  if (team) {
    try {
      const ts = await board();
      const lines = ts.stalled(ts.readBoard(team)).map((x) => `${x.ticket} stalled: doing, its story untouched ${x.hours}h`);
      lines.push(...ts.unclosed(ts.readBoard(team)).filter((u) => u.ask).map(ts.unclosedText));
      lines.push(...ts.driftTeam(team).map((p) => `${p.file} ${p.kind} — ${p.text}`));
      if (existsSync(`${team}/items`) || existsSync(`${team}/STATE.md`)) lines.push(`a ≤0.43 workspace (items/, STATE.md): node \${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs migrate .team, then --write on the user's OK`);
      if (lines.length) out({ systemMessage: `technical-team: ${lines.slice(0, 5).join(' · ')}${lines.length > 5 ? ` (+${lines.length - 5})` : ''}`, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `technical-team board:\n${lines.join('\n')}` } });
    } catch { /* never block */ }
  }
}
process.exit(0);
