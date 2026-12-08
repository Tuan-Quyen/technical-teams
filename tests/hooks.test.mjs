// Tests for plugins/team/hooks: hooks.json wiring and guard.mjs decisions.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins/team');
const GUARD = path.join(ROOT, 'hooks/guard.mjs');
const run = (mode, input) => {
  const r = spawnSync(process.execPath, [GUARD, mode], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' });
  assert.equal(r.status, 0, 'guard always exits 0');
  return r.stdout ? JSON.parse(r.stdout) : null;
};
const dev = 'technical-team:team-developer';

test('hooks.json wires both guards through node and CLAUDE_PLUGIN_ROOT', () => {
  const h = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks/hooks.json'), 'utf8')).hooks;
  assert.match(h.PreToolUse[0].matcher, /Bash/);
  assert.match(h.PreToolUse[0].hooks[0].command, /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/guard\.mjs" pre-shell$/);
  const hb = h.PreToolUse.find((e) => e.matcher === '^SubagentHandback$');
  assert.ok(hb, 'SubagentHandback is guarded before the call ends the run');
  assert.match(hb.hooks[0].command, /guard\.mjs" pre-handback$/);
  assert.equal(h.SubagentStop[0].matcher, '^technical-team:team-');
  assert.match(h.SubagentStop[0].hooks[0].command, /guard\.mjs" subagent-stop$/);
});

test('pre-shell denies git commit/push for specialists only', () => {
  for (const command of ['git commit -m x', 'git add -A && git commit -am x', 'git push origin main', 'git -C repo push']) {
    assert.equal(run('pre-shell', { agent_type: dev, tool_input: { command } })?.hookSpecificOutput?.permissionDecision, 'deny', command);
  }
  for (const command of ['git status', 'git diff HEAD', 'git log --oneline', 'npm test']) {
    assert.equal(run('pre-shell', { agent_type: dev, tool_input: { command } }), null, command);
  }
  assert.equal(run('pre-shell', { tool_input: { command: 'git push' } }), null, 'user session untouched');
  assert.equal(run('pre-shell', { agent_type: 'technical-team:team-orchestrator', tool_input: { command: 'git push' } }), null, 'orchestrator untouched');
  assert.equal(run('pre-shell', { agent_type: 'other-plugin:x', tool_input: { command: 'git push' } }), null, 'other agents untouched');
});

test('subagent-stop sends a prose reply without Handoff back once, and never blocks structured or repeated stops', () => {
  const qa = 'technical-team:team-qa';
  assert.equal(run('subagent-stop', { agent_type: qa, last_assistant_message: 'All good, tests pass.' })?.decision, 'block');
  assert.equal(run('subagent-stop', { agent_type: qa, last_assistant_message: '### Handoff\n- Status: needs-input\n- Files: none\n- Evidence: none' }), null);
  assert.equal(run('subagent-stop', { agent_type: qa, stop_hook_active: true, last_assistant_message: 'x' }), null, 'no loop');
  assert.equal(run('subagent-stop', { agent_type: qa, last_assistant_message: '{"status":"done"}' }), null, 'workflow structured output');
  assert.equal(run('subagent-stop', { agent_type: qa, last_assistant_message: '' }), null, 'empty');
  assert.equal(run('subagent-stop', { agent_type: 'technical-team:team-orchestrator', last_assistant_message: 'hi' }), null, 'orchestrator untouched');
  assert.equal(run('subagent-stop', 'not json'), null, 'bad input is ignored');
});

test('pre-handback refuses a specialist report without its Handoff block', () => {
  const qa = 'technical-team:team-qa';
  const call = (agent_type, message) => run('pre-handback', { agent_type, tool_name: 'SubagentHandback', tool_input: { message } });
  assert.equal(call(qa, 'ok')?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal(call(qa, 'ok\n- Status: done\n- Evidence: npm test 4/4')?.hookSpecificOutput?.permissionDecision, 'deny', 'fields without the ### Handoff heading');
  assert.equal(call(qa, 'ok\n### Handoff\n- Status: blocked\n- Files: none\n- Evidence: npm test failed'), null);
  assert.equal(call('technical-team:team-orchestrator', 'ok'), null, 'orchestrator untouched');
  assert.equal(call(undefined, 'ok'), null, 'non-team subagents untouched');
});

test('subagent-stop reads the subagent transcript when last_assistant_message is empty', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-hook-'));
  const write = (name, events) => { const p = path.join(dir, name); fs.writeFileSync(p, events.map((e) => JSON.stringify(e)).join('\n')); return p; };
  const text = (t) => ({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } });
  const qa = 'technical-team:team-qa';
  const noHandoff = write('a.jsonl', [text('working'), text('Done, all tests pass.')]);
  const withHandoff = write('b.jsonl', [text('### Handoff\n- Status: done\n- Files: none\n- Evidence: npm test 4/4')]);
  const structured = write('c.jsonl', [text('thinking'), { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'StructuredOutput', input: {} }] } }]);
  assert.equal(run('subagent-stop', { agent_type: qa, last_assistant_message: '', agent_transcript_path: noHandoff })?.decision, 'block');
  assert.equal(run('subagent-stop', { agent_type: qa, agent_transcript_path: withHandoff }), null);
  assert.equal(run('subagent-stop', { agent_type: qa, agent_transcript_path: structured }), null, 'ended on a tool call');
  const hb = (m) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'SubagentHandback', input: { message: m } }] } });
  assert.equal(run('subagent-stop', { agent_type: qa, agent_transcript_path: write('d.jsonl', [hb('ok')]) })?.decision, 'block', 'handback without handoff');
  assert.equal(run('subagent-stop', { agent_type: qa, agent_transcript_path: write('e.jsonl', [hb('ok\n### Handoff\n- Status: done\n- Evidence: none')]) }), null, 'handback with handoff');
  assert.equal(run('subagent-stop', { agent_type: qa, agent_transcript_path: path.join(dir, 'missing.jsonl') }), null, 'missing transcript');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- .team/ writes ----
const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const tmpTeam = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-hook-'));
  made.push(dir);
  fs.mkdirSync(path.join(dir, '.team', 'items'), { recursive: true });
  return dir;
};
const item = (o = {}) => ({ v: 1, slug: 'fix-discount', key: 'CART', title: 'Fix full discount total', pipeline: 'fix', tier: 'T1', step: 'qa', status: 'running', next: 'Retest F1', round: 1, findings: [{ id: 'F1', title: 'Full discount adds one cent', by: 'qa', severity: 'major', blocking: true, status: 'reopened', test: 'test/cart.test.js::100% off', reopened: 1 }], ...o });

test('hooks.json wires post-write (STATE.md, ticket check, close, audit), post-bash and session-start (commit close)', () => {
  const h = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks/hooks.json'), 'utf8')).hooks;
  assert.ok(!h.PreToolUse.some((e) => /pre-write/.test(e.hooks[0].command)), 'no pre-write guard');
  assert.match(h.PostToolUse[0].matcher, /Write\|Edit/);
  assert.match(h.PostToolUse[0].hooks[0].command, /guard\.mjs" post-write$/);
  assert.equal(h.PostToolUse[1].matcher, '^Bash$');
  assert.match(h.PostToolUse[1].hooks[0].command, /guard\.mjs" post-bash$/);
  assert.match(h.SessionStart[0].hooks[0].command, /guard\.mjs" session-start$/);
});

test('post-write: saving an item JSON regenerates STATE.md; other .team/ files and bad JSON are left alone', () => {
  const dir = tmpTeam();
  const f = path.join(dir, '.team', 'items', 'fix-discount.json');
  fs.writeFileSync(f, JSON.stringify(item()));
  assert.equal(run('post-write', { tool_input: { file_path: f } }), null);
  const view = fs.readFileSync(path.join(dir, '.team', 'STATE.md'), 'utf8');
  assert.match(view, /\| \[FIX\] \[DISCOUNT\] \| CART \| fix-discount \| fix · T1 \| qa \| running \| 1 of 3 \| F1 \| Retest F1 \|/);
  for (const p of [f.replace(/\\/g, '/'), f.replace(/\//g, '\\')]) {
    fs.rmSync(path.join(dir, '.team', 'STATE.md'));
    assert.equal(run('post-write', { tool_input: { file_path: p } }), null);
    assert.ok(fs.existsSync(path.join(dir, '.team', 'STATE.md')), `regenerated for ${p}`);
  }
  fs.writeFileSync(f, '{ not json');
  assert.equal(run('post-write', { tool_input: { file_path: f } }), null, 'bad JSON never blocks');
  const spec = path.join(dir, '.team', 'requirements', 'x.md');
  fs.mkdirSync(path.dirname(spec), { recursive: true });
  fs.writeFileSync(spec, '# X\n\n## Revision 2\n');
  assert.equal(run('post-write', { tool_input: { file_path: spec } }), null, 'spec files are not checked by the hook');
});

test('post-write: TASKS.md and item saves run the ticket check, an item set done prints the board audit; warnings only, never a block', () => {
  const dir = tmpTeam();
  const tasks = path.join(dir, '.team', 'TASKS.md');
  const head = ['## [FIX] [DISCOUNT] fix-discount · CART — Fix', '', '| Ticket | Summary | Owner | Files | Depends on | Est (d) | Agent time | Sprint | ACs |', '|---|---|---|---|---|---|---|---|---|'];
  fs.writeFileSync(tasks, [...head, '| CART-T1 | x | developer | src/a.js | – | 1 | – | S1 | CART-AC1 |', '| CART-T2 | y | developer | src/a.js | – | 1 | – | S1 | CART-AC2 |', '', 'Parallel groups: CART-T1 ∥ CART-T2', ''].join('\n'));
  const warn = run('post-write', { tool_input: { file_path: tasks } });
  assert.equal(warn.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.ok(!('decision' in warn) && !warn.hookSpecificOutput.permissionDecision, 'never blocks');
  assert.match(warn.hookSpecificOutput.additionalContext, /CART-T1, CART-T2 file-overlap/);
  fs.writeFileSync(tasks, [...head, '| CART-T1 | x | developer | src/a.js | – | 1 | – | S1 | CART-AC1 |', ''].join('\n'));
  assert.equal(run('post-write', { tool_input: { file_path: tasks } }), null, 'a clean board says nothing');
  const f = path.join(dir, '.team', 'items', 'fix-discount.json');
  fs.writeFileSync(f, JSON.stringify(item({ tickets: [{ id: 'CART-T1', status: 'doing' }, { id: 'CART-T5', status: 'todo' }] })));
  assert.match(run('post-write', { tool_input: { file_path: f } }).hookSpecificOutput.additionalContext, /CART-T5 not-on-board/);
  assert.match(fs.readFileSync(path.join(dir, '.team', 'STATE.md'), 'utf8'), /## Tickets\n\n- \[FIX\] \[DISCOUNT\]: CART-T1 doing/, 'STATE.md shows live ticket status');
  fs.writeFileSync(path.join(dir, '.team', 'ISSUES.md'), '| ID | Title | Status | Item |\n|---|---|---|---|\n| I4 | Typo | fixed | – |\n');
  fs.writeFileSync(f, JSON.stringify(item({ status: 'done' })));
  fs.writeFileSync(f, JSON.stringify(item({ status: 'done', tickets: [{ id: 'CART-T1', status: 'doing' }] })));
  const done = run('post-write', { tool_input: { file_path: f } }).hookSpecificOutput.additionalContext;
  assert.match(done, /CART-T1 done/, 'item done → its tickets closed');
  assert.match(done, /ISSUES\.md:3 closed-issue — I4 fixed/, 'item done → leftovers printed');
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).tickets[0].status, 'done');
});

test('post-bash after git commit and session-start close the open issue a commit subject names; no .team/ → nothing; never blocks', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-commit-'));
  made.push(d);
  gitIn(d, 'init', '-q');
  fs.writeFileSync(path.join(d, 'a.js'), '1\n');
  gitIn(d, 'add', '-A'); gitIn(d, 'commit', '-qm', 'init');
  assert.equal(run('session-start', { cwd: d }), null, 'no .team/ → no-op');
  fs.mkdirSync(path.join(d, '.team'));
  fs.writeFileSync(path.join(d, '.team', 'ISSUES.md'), '| ID | Title | Status | Item |\n|---|---|---|---|\n| I3 | Total | open | – |\n| I30 | Other | open | – |\n');
  assert.equal(run('session-start', { cwd: d }), null, 'no commit names an issue');
  fs.writeFileSync(path.join(d, 'a.js'), '2\n');
  gitIn(d, 'commit', '-qam', 'fix(cart): first line (I3)');
  const hash = gitIn(d, 'rev-parse', '--short', 'HEAD').stdout.trim();
  assert.equal(run('post-bash', { cwd: d, tool_input: { command: 'git status' } }), null, 'only after git commit');
  const r = run('post-bash', { cwd: d, tool_input: { command: 'git commit -am x' } });
  assert.match(r.systemMessage, new RegExp(`I3 closed by ${hash}`));
  assert.ok(!r.decision && !r.hookSpecificOutput.permissionDecision, 'never blocks');
  assert.match(fs.readFileSync(path.join(d, '.team', 'ISSUES.md'), 'utf8'), new RegExp(`\\| I3 \\| Total \\| fixed ${hash} \\|[^\\n]*\\n\\| I30 \\| Other \\| open \\|`));
  fs.writeFileSync(path.join(d, 'a.js'), '3\n');
  gitIn(d, 'commit', '-qam', 'fix: I30 outside Claude');
  assert.match(run('session-start', { cwd: d }).systemMessage, /I30 closed by/, 'session start catches commits made elsewhere');
  assert.equal(run('session-start', { cwd: d }), null, 'scanned once: the last hash is kept in .team/.last-commit');
});

// ---- leftover temp-patch marker ----
const MARK = 'TEAM-TEMP' + '-PATCH';
const gitIn = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd, encoding: 'utf8' });
const tmpRepo = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-repo-'));
  made.push(d);
  fs.writeFileSync(path.join(d, 'a.js'), 'const a = 1;\nconst b = 2;\n');
  fs.writeFileSync(path.join(d, 'NOTES.md'), '# notes\n');
  gitIn(d, 'init', '-q'); gitIn(d, 'add', '-A'); gitIn(d, 'commit', '-qm', 'init');
  return d;
};
const okReport = '### Handoff\n- Status: done\n- Files: none\n- Evidence: ok';
const hand = (cwd, agent_type = dev) => run('pre-handback', { agent_type, cwd, tool_name: 'SubagentHandback', tool_input: { message: okReport } });
const stop = (cwd, extra = {}) => run('subagent-stop', { agent_type: dev, cwd, last_assistant_message: okReport, ...extra });

test('temp-patch marker: an added code line (tracked or untracked) refuses the hand-back, once at stop', () => {
  const d = tmpRepo();
  assert.equal(hand(d), null, 'clean tree');
  fs.writeFileSync(path.join(d, 'a.js'), `const a = 1;\nconst b = fake(); // ${MARK}\n`);
  const denied = hand(d)?.hookSpecificOutput;
  assert.equal(denied?.permissionDecision, 'deny');
  assert.match(denied.permissionDecisionReason, /a\.js:2/);
  assert.match(denied.permissionDecisionReason, /data-patching\.md/);
  assert.equal(stop(d)?.decision, 'block');
  assert.equal(stop(d, { stop_hook_active: true }), null, 'no loop');
  fs.writeFileSync(path.join(d, 'a.js'), 'const a = 1;\nconst b = 2;\n');
  fs.writeFileSync(path.join(d, 'new.js'), `x(); /* ${MARK} */\n`);
  assert.match(hand(d)?.hookSpecificOutput?.permissionDecisionReason, /new\.js:1/, 'untracked file');
});

test('temp-patch marker: markdown, .team/, a removed marker and a missing Handoff keep their own outcome', () => {
  const d = tmpRepo();
  fs.writeFileSync(path.join(d, 'NOTES.md'), `# notes\nrun git grep ${MARK}\n`);
  fs.mkdirSync(path.join(d, '.team'));
  fs.writeFileSync(path.join(d, '.team/x.txt'), `${MARK}\n`);
  assert.equal(hand(d), null, 'md and .team ignored');
  fs.writeFileSync(path.join(d, 'a.js'), `const a = 1; // ${MARK}\n`);
  gitIn(d, 'add', 'a.js'); gitIn(d, 'commit', '-qm', 'oops');
  fs.writeFileSync(path.join(d, 'a.js'), 'const a = 1;\n');
  assert.equal(hand(d), null, 'removed');
  fs.writeFileSync(path.join(d, 'a.js'), `const a = 1; // ${MARK}\n`);
  const noHandoff = run('pre-handback', { agent_type: dev, cwd: d, tool_name: 'SubagentHandback', tool_input: { message: 'ok' } });
  assert.match(noHandoff.hookSpecificOutput.permissionDecisionReason, /### Handoff/, 'Handoff check stays first');
});

test('temp-patch marker: a git-ignored file refuses the hand-back; ignored directories, markdown and .team/ do not', () => {
  const d = tmpRepo();
  fs.writeFileSync(path.join(d, '.gitignore'), '*.local.js\n*.local.md\nnode_modules/\n.team/\n');
  gitIn(d, 'add', '.gitignore'); gitIn(d, 'commit', '-qm', 'ignore');
  fs.writeFileSync(path.join(d, 'notes.local.md'), `${MARK}\n`);
  fs.mkdirSync(path.join(d, '.team'));
  fs.writeFileSync(path.join(d, '.team/x.js'), `${MARK}\n`);
  fs.mkdirSync(path.join(d, 'node_modules/pkg'), { recursive: true });
  fs.writeFileSync(path.join(d, 'node_modules/pkg/index.js'), `x(); // ${MARK}\n`);
  assert.equal(hand(d), null, 'ignored markdown, .team/ and a wholly ignored directory are skipped');
  fs.writeFileSync(path.join(d, 'api.local.js'), `const api = 1;\nfetch = fake; // ${MARK}\n`);
  const denied = hand(d)?.hookSpecificOutput;
  assert.equal(denied?.permissionDecision, 'deny', 'ignored file');
  assert.match(denied.permissionDecisionReason, /api\.local\.js:2/);
  assert.doesNotMatch(denied.permissionDecisionReason, /node_modules|\.team|notes\.local/);
  assert.equal(stop(d)?.decision, 'block');
});

test('temp-patch marker: orchestrator, user session and non-repo cwd are not touched', () => {
  const d = tmpRepo();
  fs.writeFileSync(path.join(d, 'a.js'), `x(); // ${MARK}\n`);
  assert.equal(hand(d, 'technical-team:team-orchestrator'), null);
  assert.equal(hand(d, ''), null, 'user session');
  assert.equal(stop(d, { agent_type: 'technical-team:team-orchestrator' }), null);
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-plain-'));
  made.push(plain);
  fs.writeFileSync(path.join(plain, 'a.js'), `x(); // ${MARK}\n`);
  assert.equal(hand(plain), null, 'not a repo');
  assert.equal(stop(path.join(plain, 'missing')), null, 'bad cwd');
});
