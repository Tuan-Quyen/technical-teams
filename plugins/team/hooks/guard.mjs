#!/usr/bin/env node
// technical-team hooks. Rule enforcement applies to team specialist subagents only
// (agent_type "technical-team:team-*", not the orchestrator); the user's own session is never touched.
//   pre-shell      PreToolUse Bash|PowerShell → deny `git commit` / `git push` (specialists never commit or push)
//   pre-handback   PreToolUse SubagentHandback → a report without its Handoff (### Handoff, Status, Evidence) is refused
//   subagent-stop  SubagentStop → a prose reply without its Handoff (### Handoff, Status, Evidence) is sent back once
//   both handback modes also refuse while the working tree still has ADDED lines with the temp-patch marker (non-markdown, outside .team/; untracked and git-ignored files too)
//   post-write     PostToolUse Write|Edit|MultiEdit (any session): .team/items/*.json → regenerate STATE.md; .team/TASKS.md or an
//                  item → the ticket check; an item set to done → its tickets done, its ISSUES.md rows fixed, the board audit.
//                  Problems go back to the writer as context, never a block.
//   post-bash      PostToolUse Bash (any session) after `git commit` → open ISSUES.md rows a new commit subject names → fixed <hash>
//   session-start  SessionStart → the same for commits made outside Claude since the last scan (.team/.last-commit)
// Exit 0 with no output = no opinion. Any internal error also exits 0: a broken guard must not block work.
import { readFileSync, statSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const mode = process.argv[2];
let input = {};
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }

const type = String(input.agent_type || '');
const isSpecialist = /^technical-team:team-/.test(type) && type !== 'technical-team:team-orchestrator';
const out = (o) => { process.stdout.write(JSON.stringify(o)); process.exit(0); };

if (mode === 'pre-shell' && isSpecialist) {
  const cmd = String(input.tool_input?.command || '');
  if (/\bgit\b[^\n|;&]*\b(commit|push)\b/.test(cmd)) {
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
const hasHandoffBlock = (m) => /^#{2,4}\s*Handoff\b/m.test(m) && /-\s*Status:\s*(done|blocked|needs-input)\b/i.test(m) && /-\s*Evidence:/i.test(m);

// A temporary data patch (test-process/references/data-patching.md) must not stay behind.
// Built from two parts so this file never contains the literal marker (the repo is dogfooded).
const MARKER = 'TEAM-TEMP' + '-PATCH';
// Bounds for reading untracked and ignored files: a large generated file or a long list of
// individually ignored files (logs, *.pyc) must not stall the hook. A hand-written fake is small.
const MAX_SCAN_BYTES = 1024 * 1024;
const MAX_IGNORED_FILES = 500;
function leftoverPatches() {
  const cwd = String(input.cwd || '');
  if (!cwd) return [];
  const git = (args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024 });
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
const patchReason = () => {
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

if (mode === 'subagent-stop' && isSpecialist && !input.stop_hook_active) {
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

// ---- .team/items/*.json → regenerate the STATE.md view; TASKS.md or an item → ticket check; item done → board audit ----
const filePath = String(input.tool_input?.file_path || '').replace(/\\/g, '/');
const m = filePath.match(/^(.*\/\.team)\/(items\/[^/]+\.json|TASKS\.md)$/);
if (mode === 'post-write' && m) {
  const notes = [];
  try {
    const ts = await import(new URL('../tools/team-state.mjs', import.meta.url));
    const team = m[1];
    const tasks = existsSync(`${team}/TASKS.md`) ? readFileSync(`${team}/TASKS.md`, 'utf8') : '';
    if (m[2] === 'TASKS.md') {
      notes.push(...ts.checkTickets(tasks).map((p) => `${p.ticket} ${p.rule}: ${p.detail}`));
    } else {
      ts.renderTeam(team);
      let item = null;
      try { item = JSON.parse(readFileSync(filePath, 'utf8')); } catch { /* invalid item: `team-state.mjs check` reports it */ }
      if (item && Array.isArray(item.tickets) && item.tickets.length) {
        notes.push(...ts.checkTickets(tasks, { key: item.key }).map((p) => `${p.ticket} ${p.rule}: ${p.detail}`));
        for (const t of item.tickets) if (t && t.id && !new RegExp(`\\|\\s*${t.id}\\s*\\|`).test(tasks)) notes.push(`${t.id} not-on-board: the item names a ticket TASKS.md does not have`);
      }
      if (item && item.status === 'done' && item.slug) {
        notes.push(...ts.closeItem(team, item.slug));
        ts.renderTeam(team);
        notes.push(...ts.auditTeam(team).map((p) => `${p.file}:${p.line} ${p.kind} — ${p.text} → ${p.owner}: ${p.fix}`));
      }
    }
  } catch { /* view and warnings only */ }
  if (notes.length) {
    const head = m[2] === 'TASKS.md' ? 'technical-team ticket check (fix these in TASKS.md):' : 'technical-team: ticket check and board audit for this item:';
    out({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: [head, ...notes.slice(0, 20), notes.length > 20 ? `+${notes.length - 20} more` : ''].filter(Boolean).join('\n') } });
  }
}

// ---- a commit naming an open issue closes its row: after `git commit` in Claude, and at session start for the rest ----
async function commitScan(event) {
  const cwd = String(input.cwd || '');
  if (!cwd || !existsSync(`${cwd}/.team/ISSUES.md`)) return;
  try {
    const ts = await import(new URL('../tools/team-state.mjs', import.meta.url));
    const lines = ts.scanCommits(`${cwd}/.team`);
    if (lines.length) out({ systemMessage: `technical-team: ${lines.join(' · ')}`, hookSpecificOutput: { hookEventName: event, additionalContext: `technical-team: ${lines.join('\n')} (ISSUES.md status set to fixed <hash>; qa sets it back to open if the fix did not hold)` } });
  } catch { /* never block */ }
}
if (mode === 'post-bash' && /\bgit\b[^\n|;&]*\bcommit\b/.test(String(input.tool_input?.command || ''))) await commitScan('PostToolUse');
if (mode === 'session-start') await commitScan('SessionStart');
process.exit(0);
