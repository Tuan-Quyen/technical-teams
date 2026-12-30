// Tests for plugins/team/hooks: hooks.json wiring and guard.mjs decisions.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins/team');
const tsMod = await import(path.join(ROOT, 'tools', 'team-state.mjs'));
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
  for (const command of ['git commit -m x', 'git add -A && git commit -am x', 'git push origin main', 'git -C repo push', 'git -c user.name="A B" commit -m x', 'git --no-pager -C "my repo" push', 'git -C $(git rev-parse --show-toplevel) commit -am x', 'git -C /tmp/my\\ repo push']) {
    assert.equal(run('pre-shell', { agent_type: dev, tool_input: { command } })?.hookSpecificOutput?.permissionDecision, 'deny', command);
  }
  for (const command of ['git status', 'git diff HEAD', 'git log --oneline', 'git log --grep commit', 'git show HEAD -- src/push.js', 'npm test']) {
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

// ---- the board: .team/stories/*.json + backlog.json; statuses are the hooks' ----
const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const tmpTeam = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-hook-'));
  made.push(dir);
  fs.mkdirSync(path.join(dir, '.team', 'stories'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.team', 'backlog.json'), JSON.stringify({ v: 2, nextIssue: 2, sprint: { current: null, next: null }, issues: [] }));
  return dir;
};
const story = (o = {}) => ({ v: 2, key: 'CART', title: 'Fix full discount total', status: 'todo', round: 0, gates: ['code-reviewer'],
  contract: { scope: 'Round the full discount total', accept: ['test/cart.test.js::full discount'], out: ['coupon codes'] },
  tickets: [{ id: 'CART-T1', title: 'Round the discount', owner: 'developer', status: 'todo', files: ['src/cart.js'] }],
  issues: [{ id: 'I1', title: 'Full discount adds a cent', type: 'bug', status: 'open', ticket: 'CART-T1' }], ...o });
const putStory = (d, s) => { const f = path.join(d, '.team', 'stories', `${s.key}.json`); fs.writeFileSync(f, JSON.stringify(s, null, 2)); return f; };
const readStory = (d, k = 'CART') => JSON.parse(fs.readFileSync(path.join(d, '.team', 'stories', `${k}.json`), 'utf8'));
const decision = (r) => r?.hookSpecificOutput?.permissionDecision;

test('hooks.json wires pre-shell, pre-handback, pre-write, pre-agent, post-write, subagent-stop and session-start', () => {
  const h = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks/hooks.json'), 'utf8')).hooks;
  const pre = Object.fromEntries(h.PreToolUse.map((e) => [e.hooks[0].command.match(/guard\.mjs" (\S+)$/)[1], e.matcher]));
  assert.match(pre['pre-write'], /Write\|Edit\|MultiEdit/);
  assert.equal(pre['pre-agent'], '^(Agent|Task)$');
  const post = Object.fromEntries(h.PostToolUse.map((e) => [e.hooks[0].command.match(/guard\.mjs" (\S+)$/)[1], e.matcher]));
  assert.match(post['post-write'], /Write\|Edit/);
  assert.equal(post['post-bash'], undefined, 'no hook after a shell command: a commit moves nothing');
  assert.match(h.SessionStart[0].hooks[0].command, /guard\.mjs" session-start$/);
});

test('stop: the chat that takes the hub\'s clicks is sent back once when its wait is over; no other session is', () => {
  const h = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks/hooks.json'), 'utf8')).hooks;
  assert.match(h.Stop[0].hooks[0].command, /guard\.mjs" stop$/);
  const d = tmpTeam(), stopped = (x = {}) => run('stop', { cwd: d, session_id: 's1', ...x });
  const main = (x) => { fs.mkdirSync(path.join(d, '.team/control'), { recursive: true }); fs.writeFileSync(path.join(d, '.team/control/main.json'), JSON.stringify({ session: 's1', pid: null, at: new Date().toISOString(), ...x })); };
  assert.equal(stopped(), null, 'no hub'); assert.equal(fs.existsSync(path.join(d, '.team/control')), false, 'and none is made');
  main(); assert.equal(stopped()?.decision, 'block'); assert.match(stopped().reason, /wait/);
  assert.equal(stopped({ stop_hook_active: true }), null, 'once'); assert.equal(stopped({ session_id: 's2' }), null, 'another session');
  main({ pid: process.pid }); assert.equal(stopped(), null, 'it waits');
  main({ at: '2026-01-01T00:00:00Z' }); assert.equal(stopped(), null, 'let go long ago');
});

test('pre-write: the views are refused; a story write that breaks the schema or moves a status is refused, any session', () => {
  const d = tmpTeam();
  const f = putStory(d, story());
  const w = (file_path, tool_input) => run('pre-write', { cwd: d, tool_name: 'Write', tool_input: { file_path, ...tool_input } });
  assert.equal(decision(w(path.join(d, '.team', 'TASKS.md'), { content: 'x' })), 'deny', 'TASKS.md is generated');
  assert.equal(decision(w(path.join(d, '.team', 'ISSUES.md'), { content: 'x' })), 'deny', 'ISSUES.md is generated');
  assert.equal(decision(w(f, { content: '{not json' })), 'deny');
  const moved = story(); moved.tickets[0].status = 'done';
  const r = w(f, { content: JSON.stringify(moved) });
  assert.equal(decision(r), 'deny');
  assert.match(r.hookSpecificOutput.permissionDecisionReason, /CART-T1 status todo → done/);
  const edited = run('pre-write', { cwd: d, tool_name: 'Edit', tool_input: { file_path: f, old_string: '"status": "open"', new_string: '"status": "fixed"' } });
  assert.equal(decision(edited), 'deny', 'an Edit is applied before the check; fixed is the hook\'s');
  const ok = story({ next: 'Build CART-T1' }); ok.tickets.push({ id: 'CART-T2', title: 'Add a test', owner: 'developer', status: 'todo', files: ['test/cart.test.js'] });
  assert.equal(w(f, { content: JSON.stringify(ok) }), null, 'plan fields and a new todo ticket are the writer\'s');
  assert.equal(decision(w(path.join(d, '.team', 'stories', 'NEW.json'), { content: JSON.stringify(story()) })), 'deny', 'file name must match the key');
  assert.equal(w(path.join(d, 'src', 'cart.js'), { content: 'x' }), null, 'other files untouched');
});

test('pre-write: a new issue below the bar is refused; one moved out of a story is not', () => {
  const d = tmpTeam(); putStory(d, story());
  const w = (i) => run('pre-write', { cwd: d, tool_name: 'Write', tool_input: { file_path: path.join(d, '.team', 'backlog.json'), content: JSON.stringify({ v: 2, nextIssue: 3, sprint: { current: null, next: null }, issues: [i] }) } });
  const no = w({ id: 'I2', title: 'Test name is stale', type: 'debt', status: 'new', severity: 'trivial', source: 'CART#F2' });
  assert.equal(decision(no), 'deny'); assert.match(no.hookSpecificOutput.permissionDecisionReason, /below the bar[^]*one line of your report/);
  assert.equal(w({ id: 'I2', title: 'Total is wrong', type: 'bug', status: 'new', severity: 'major', source: 'CART#F2', seen: 'npm test: total 101', hurts: 'a buyer pays too much' }), null);
  assert.equal(w({ id: 'I1', title: 'Full discount adds a cent', type: 'bug', status: 'open' }), null, 'moved');
});

test('pre-shell: a shell write to the board is refused for any session; reads and the plugin CLI are not', () => {
  const sh = (command) => decision(run('pre-shell', { tool_input: { command } }));
  for (const c of ['cat > .team/stories/CART.json <<EOF\n{}\nEOF', 'echo x >> .team/TASKS.md', "sed -i '' 's/todo/done/' .team/backlog.json",
    'python3 -c "open(\'.team/stories/A.json\',\'w\').write(1)"', 'rm .team/stories/CART.json', 'cp /tmp/x.json .team/stories/CART.json',
    'mv /tmp/b.json .team/backlog.json', 'mv .team/stories/CART.json /tmp/CART.json', 'git mv .team/stories/CART.json .team/stories/SHOP.json', 'node -e "fs.writeFileSync(\'.team/backlog.json\',x)"']) assert.equal(sh(c), 'deny', c);
  for (const c of ['cat .team/TASKS.md', 'grep -n CART .team/stories/CART.json', 'cat .team/TASKS.md > /tmp/x',
    'node plugins/team/tools/team-state.mjs close-sprint', 'npm test', 'python3 -c "import json;print(json.dumps(json.load(open(\'.team/backlog.json\'))[\'issues\']))"', 'python3 -c "import json;print(json.load(open(\'.team/stories/CART.json\'))[\'next\'])"',
    'cp .team/backlog.json /tmp/b.json', 'git rm --cached .team/TASKS.md', 'docker run --rm app cat .team/backlog.json', 'node -e "console.log(require(\'./.team/backlog.json\').nextIssue)"']) assert.equal(sh(c), undefined, c);
});

test('pre-shell: a CLI call in the same command does not let a shell write to the board through', () => {
  const sh = (command) => decision(run('pre-shell', { tool_input: { command } }));
  const cli = 'node "/Users/a/Library/Application Support/plug in/tools/team-state.mjs"';
  for (const c of ["cat > .team/stories/CART.json <<'E'\n{}\nE\nS=$(find ~/.claude -name team-state.mjs | head -1); node $S render .team",
    `T=/x/tools/team-state.mjs; node $T --help | head; cat > "$M/.team/stories/CART.json" <<'E'\n{}\nE`,
    `python3 - <<'E'\nimport json\np='.team/stories/CART.json'; d=json.load(open(p))\njson.dump(d,open(p,'w'))\nE\n${cli} check .team`,
    `${cli} render .team && rm .team/stories/CART.json`, `${cli} report | tee .team/TASKS.md`, 'echo team-state.mjs > .team/backlog.json']) assert.equal(sh(c), 'deny', c);
  for (const c of [`${cli} render .team`, `${cli} check .team 2>&1 | grep -i cart; cat .team/TASKS.md`, 'node "${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs" from-issue I3 && cat .team/stories/I3.json',
    'node /Users/a/Application\\ Support/tools/team-state.mjs report --json > /tmp/r.json', "node '/a b/team-state.mjs' accept CART qa .team; git status",
    `python3 -c "import json;json.dump({},open('/tmp/r.json','w'))"; ${cli} docs .team/stories/`]) assert.equal(sh(c), undefined, c);
});

test('pre-agent: a builder spawned with a Ticket line moves it doing and its issue in-progress; other spawns do nothing', () => {
  const d = tmpTeam();
  putStory(d, story());
  const spawn = (subagent_type, prompt) => run('pre-agent', { cwd: d, tool_name: 'Agent', tool_input: { subagent_type, prompt } });
  assert.equal(spawn('technical-team:team-code-reviewer', 'Story: CART · Ticket: CART-T1'), null, 'a gate moves no ticket');
  assert.equal(readStory(d).tickets[0].status, 'todo');
  const r = spawn(dev, 'Story: CART · Ticket: CART-T1\nProceed: ok\nGoal: round the discount');
  assert.match(r.hookSpecificOutput.additionalContext, /CART-T1 todo → doing/);
  const s = readStory(d);
  assert.deepEqual([s.tickets[0].status, s.issues[0].status, s.status], ['doing', 'in-progress', 'doing']);
  assert.match(fs.readFileSync(path.join(d, '.team', 'TASKS.md'), 'utf8'), /\| CART-T1 \| Round the discount \| developer \| doing \|/);
  assert.equal(decision(spawn(dev, 'Ticket: CART-T9\nProceed: ok')), 'deny', 'a ticket not in its story');
  assert.match(spawn(dev, 'Ticket: CART-T9\nProceed: ok').hookSpecificOutput.permissionDecisionReason, /not a ticket/);
  assert.match(spawn(dev, 'Ticket: NOPE-T1\nProceed: ok').hookSpecificOutput.permissionDecisionReason, /no \.team\/stories\/NOPE\.json/);
  fs.writeFileSync(path.join(d, '.team', 'stories', 'BAD.json'), '{"v":2,"key":"BAD"');
  assert.match(spawn(dev, 'Ticket: BAD-T1\nProceed: ok').hookSpecificOutput.permissionDecisionReason, /BAD\.json is invalid/);
});

test('pre-agent: a builder spawn for a story with no contract.accept is denied; the ticket stays todo', () => {
  const d = tmpTeam();
  putStory(d, story({ contract: undefined }));
  const r = run('pre-agent', { cwd: d, tool_name: 'Agent', tool_input: { subagent_type: dev, prompt: 'Story: CART · Ticket: CART-T1\nProceed: ok' } });
  assert.equal(r.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(r.hookSpecificOutput.permissionDecisionReason, /no contract\.accept/);
  assert.equal(readStory(d).tickets[0].status, 'todo');
  putStory(d, story({ contract: { scope: 'Round the total', accept: ['test/cart.test.js::full discount'], out: [] } }));
  assert.match(run('pre-agent', { cwd: d, tool_name: 'Agent', tool_input: { subagent_type: dev, prompt: 'Ticket: CART-T1\nProceed: ok' } }).hookSpecificOutput.permissionDecisionReason, /no contract\.out/);
  const dbg = run('pre-agent', { cwd: d, tool_name: 'Agent', tool_input: { subagent_type: 'technical-team:team-debugger', prompt: 'Story: CART · Ticket: CART-T1' } });
  assert.equal(dbg, null, 'the debugger runs before the contract');
});

test('subagent-stop: builder blocked / done, then the gate verdict closes the ticket and its issue; FAIL reopens', () => {
  const d = tmpTeam();
  putStory(d, story());
  const tr = (brief, handoff) => {
    const p = path.join(d, `t${Math.random()}.jsonl`);
    fs.writeFileSync(p, [{ type: 'user', message: { content: brief } }, { type: 'assistant', message: { content: [{ type: 'text', text: handoff } ] } }].map((e) => JSON.stringify(e)).join('\n'));
    return p;
  };
  const stopAs = (agent_type, brief, handoff) => run('subagent-stop', { agent_type, cwd: d, agent_transcript_path: tr(brief, handoff) });
  const brief = 'Story: CART · Ticket: CART-T1\nProceed: ok\nGoal: x';
  run('pre-agent', { cwd: d, tool_input: { subagent_type: dev, prompt: brief } });
  stopAs(dev, brief, '### Handoff\n- Status: blocked\n- Evidence: repro fails');
  assert.equal(readStory(d).tickets[0].status, 'blocked');
  run('pre-agent', { cwd: d, tool_input: { subagent_type: dev, prompt: brief } });
  stopAs(dev, brief, '### Handoff\n- Status: done\n- Evidence: npm test 5/5');
  assert.equal(readStory(d).tickets[0].status, 'doing', 'built, not done: the gate has not passed');
  stopAs('technical-team:team-code-reviewer', 'Story: CART\nReview the diff', '### Handoff\n- Status: done\n- Verdict: FAIL\n- Evidence: F1');
  assert.equal(readStory(d).tickets[0].status, 'doing');
  stopAs(dev, brief, '### Handoff\n- Status: done\n- Evidence: npm test 6/6');
  stopAs('technical-team:team-code-reviewer', 'Story: CART', '### Handoff\n- Status: done\n- Verdict: PASS (not run: e2e)\n- Evidence: x');
  assert.equal(readStory(d).tickets[0].status, 'doing', 'PASS (not run) is not a PASS');
  assert.deepEqual([readStory(d).verdicts['code-reviewer'].v, readStory(d).verdicts['code-reviewer'].checks], ['NOT-RUN', 'e2e'], 'it replaces the FAIL and keeps the check');
  stopAs('technical-team:team-code-reviewer', 'Story: CART\nReview the diff', '### Handoff\n- Status: done\n- Verdict: PASS\n- Evidence: clean');
  const s = readStory(d);
  assert.deepEqual([s.tickets[0].status, s.issues[0].status, s.status], ['done', 'fixed', 'done']);
  assert.ok(s.closed && !('findings' in s) && !('round' in s), 'a done story is compacted');
  assert.match(fs.readFileSync(path.join(d, '.team', 'ISSUES.md'), 'utf8'), /\| I1 \|[^\n]*\| fixed \| CART \|/);
});

test('subagent-stop: files the builder changed that no ticket lists go to the ticket; tests, docs and others\' changes do not', () => {
  const d = tmpTeam();
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: d, stdio: 'ignore' });
  const put = (f, x) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), x); };
  const all = ['src/cart.js', 'src/tax.js', 'src/shell.js', 'src/mine.js', 'test/tax.test.js', 'README.md'];
  for (const f of all) put(f, '1');
  putStory(d, story());
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x');
  for (const f of all) put(f, '2');
  const brief = 'Story: CART · Ticket: CART-T1\nProceed: ok';
  const use = (name, input) => ({ type: 'tool_use', name, input });
  const stop = (uses) => {
    run('pre-agent', { cwd: d, tool_input: { subagent_type: dev, prompt: brief } });
    const p = path.join(os.tmpdir(), `tt-out-${process.pid}.jsonl`); made.push(p);
    fs.writeFileSync(p, [{ type: 'user', message: { content: brief } }, { type: 'assistant', message: { content: uses } },
      { type: 'assistant', message: { content: [{ type: 'text', text: '### Handoff\n- Status: done\n- Evidence: 5/5' }] } }].map((e) => JSON.stringify(e)).join('\n'));
    run('subagent-stop', { agent_type: dev, cwd: d, agent_transcript_path: p });
    return readStory(d).tickets[0].outside;
  };
  const edits = ['src/cart.js', 'src/tax.js', 'test/tax.test.js', 'README.md'].map((f) => use('Edit', { file_path: path.join(d, f) }));
  assert.deepEqual(stop([...edits, use('Read', { file_path: path.join(d, 'src/mine.js') }), use('Bash', { command: 'cat src/mine.js' }), use('Bash', { command: 'sed -i s/1/2/ src/shell.js' })]), ['src/shell.js', 'src/tax.js']);
  assert.deepEqual(stop([edits[0]]), ['src/shell.js', 'src/tax.js'], 'the next builder did not touch them: still noted');
  put('src/tax.js', '1');
  assert.deepEqual(stop([edits[0]]), ['src/shell.js'], 'taken out: gone');
  const s = readStory(d); s.tickets[0].files.push('src/shell.js'); putStory(d, s);
  assert.equal(stop([edits[0]]), undefined, 'listed: gone');
  put('.team/ARCHITECTURE.md', '## Structure\n```\nsrc/\n└── cart/   the cart\n```\n');
  put('src/pay/a.js', '1');
  stop([use('Write', { file_path: path.join(d, 'src/pay/a.js') })]);
  assert.deepEqual(readStory(d).folders, ['src/pay/'], 'a new folder the tree does not show');
});

test('subagent-stop: a hand-back from a subfolder still reaches the board, up to the git root and no further', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-cwd-'));
  made.push(d);
  const app = path.join(d, 'app'), deep = path.join(app, 'lib', 'cart'), brief = 'Story: CART · Ticket: CART-T1\nProceed: ok';
  fs.mkdirSync(path.join(app, '.team', 'stories'), { recursive: true });
  fs.mkdirSync(deep, { recursive: true });
  fs.writeFileSync(path.join(app, '.team', 'backlog.json'), JSON.stringify({ v: 2, nextIssue: 2, sprint: { current: null, next: null }, issues: [] }));
  fs.writeFileSync(path.join(d, '.gitignore'), '.team/\n.claude/\n');
  fs.writeFileSync(path.join(deep, 'a.js'), '1\n');
  gitIn(d, 'init', '-q'); gitIn(d, 'add', '-A'); gitIn(d, 'commit', '-qm', 'init');
  const tr = path.join(os.tmpdir(), `tt-cwd-${process.pid}.jsonl`); made.push(tr);
  const from = (cwd, agent_type, handoff) => {
    fs.writeFileSync(tr, [{ type: 'user', message: { content: brief } }, { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: path.join(app, 'src/auth/login.js') } }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: `### Handoff\n${handoff}\n- Evidence: 3/3` }] } }].map((e) => JSON.stringify(e)).join('\n'));
    return run('subagent-stop', { agent_type, cwd, agent_transcript_path: tr });
  };
  const doing = () => putStory(app, story({ status: 'doing', tickets: [{ ...story().tickets[0], status: 'doing', built: false }] }));
  doing();
  fs.mkdirSync(path.join(app, 'src', 'auth'), { recursive: true });
  fs.writeFileSync(path.join(app, 'src', 'auth', 'login.js'), 'x\n');
  from(deep, dev, '- Status: done');
  let s = readStory(app);
  assert.equal(s.tickets[0].built, true);
  assert.deepEqual(s.gates, ['code-reviewer', 'security'], 'the diff is the project\'s, not the subfolder\'s');
  assert.deepEqual(s.tickets[0].outside, ['src/auth/login.js'], 'paths start at the project');
  assert.match(run('pre-agent', { cwd: deep, tool_input: { subagent_type: dev, prompt: 'Ticket: CART-T9\nProceed: ok' } })?.hookSpecificOutput?.permissionDecisionReason || '', /not a ticket/, 'a spawn from there is checked too');
  // A worktree's root holds a .git file: the board of the checkout around it is not this one's.
  const wt = path.join(app, '.claude', 'worktrees', 'w1');
  assert.equal(gitIn(d, 'worktree', 'add', '-q', wt).status, 0);
  assert.ok(fs.statSync(path.join(wt, '.git')).isFile());
  doing();
  from(path.join(wt, 'app', 'lib', 'cart'), dev, '- Status: blocked');
  assert.equal(readStory(app).tickets[0].status, 'doing', 'never past the git root');
  fs.symlinkSync(path.join(app, '.team'), path.join(wt, 'app', '.team'));
  from(path.join(wt, 'app', 'lib', 'cart'), dev, '- Status: blocked');
  assert.equal(readStory(app).tickets[0].status, 'blocked', 'the worktree\'s own link to the board is found');
  const loose = tmpTeam(); putStory(loose, story({ status: 'doing', tickets: [{ ...story().tickets[0], status: 'doing', built: false }] }));
  fs.mkdirSync(path.join(loose, 'src'));
  assert.equal(from(path.join(loose, 'src'), dev, '- Status: blocked'), null);
  assert.equal(readStory(loose).tickets[0].status, 'doing', 'outside git: only at cwd');
});

test('subagent-stop: the stop after a block (stop_hook_active) still records the verdict', () => {
  const d = tmpTeam();
  putStory(d, story());
  const tr = (brief, handoff) => {
    const p = path.join(d, `t${Math.random()}.jsonl`);
    fs.writeFileSync(p, [{ type: 'user', message: { content: brief } }, { type: 'assistant', message: { content: [{ type: 'text', text: handoff } ] } }].map((e) => JSON.stringify(e)).join('\n'));
    return p;
  };
  const brief = 'Story: CART · Ticket: CART-T1\nProceed: ok\nGoal: x';
  run('pre-agent', { cwd: d, tool_input: { subagent_type: dev, prompt: brief } });
  run('subagent-stop', { agent_type: dev, cwd: d, agent_transcript_path: tr(brief, '### Handoff\n- Status: done\n- Evidence: npm test 5/5') });
  const cr = 'technical-team:team-code-reviewer';
  assert.equal(decision(run('subagent-stop', { agent_type: cr, cwd: d, agent_transcript_path: tr('Story: CART', 'Looks fine.') })), undefined);
  const r = run('subagent-stop', { agent_type: cr, cwd: d, stop_hook_active: true, agent_transcript_path: tr('Story: CART', '### Handoff\n- Status: done\n- Verdict: PASS\n- Evidence: clean') });
  assert.equal(r, null, 'no block the second time');
  assert.deepEqual([readStory(d).verdicts?.['code-reviewer']?.v, readStory(d).tickets[0].status], [undefined, 'done'], 'the PASS closed the ticket (verdicts compacted)');
});

test('post-write and session-start tell a ticket that every gate passed but its builder never handed back as done', () => {
  const d = tmpTeam(), cr = 'technical-team:team-code-reviewer', brief = 'Story: CART · Ticket: CART-T1\nProceed: ok';
  putStory(d, story());
  const other = putStory(d, story({ key: 'SHOP', tickets: [], issues: [] }));
  const tr = path.join(d, 't.jsonl');
  const stopAs = (agent_type, first, handoff) => {
    fs.writeFileSync(tr, [{ type: 'user', message: { content: first } }, { type: 'assistant', message: { content: [{ type: 'text', text: `### Handoff\n${handoff}\n- Evidence: x` }] } }].map((e) => JSON.stringify(e)).join('\n'));
    return run('subagent-stop', { agent_type, cwd: d, agent_transcript_path: tr });
  };
  const told = () => run('post-write', { cwd: d, tool_input: { file_path: other } })?.hookSpecificOutput?.additionalContext || '';
  run('pre-agent', { cwd: d, tool_input: { subagent_type: dev, prompt: brief } });
  stopAs(cr, 'Story: CART', '- Status: done\n- Verdict: PASS');
  assert.doesNotMatch(told(), /CART-T1/, 'its builder still runs');
  stopAs(dev, brief, '- Status: needs-input');
  assert.doesNotMatch(told(), /CART-T1/, 'handed back after that PASS: nobody reviewed it');
  stopAs(cr, 'Story: CART', '- Status: done\n- Verdict: PASS');
  assert.match(told(), /ticket-not-built — CART-T1 still doing though every gate passed: [^\n]*needs-input/, 'the next board write of the session tells it');
  assert.match(run('session-start', { cwd: d }).hookSpecificOutput.additionalContext, /CART-T1 still doing though every gate passed/);
  assert.equal(readStory(d).tickets[0].status, 'doing', 'told, not closed');
  stopAs(dev, brief, '- Status: done');
  assert.doesNotMatch(told(), /CART-T1/, 'built: it waits for the review of that diff');
  stopAs(dev, brief, '- Status: needs-input');
  stopAs(cr, 'Story: CART', '- Status: done\n- Verdict: PASS');
  assert.equal(readStory(d).tickets[0].status, 'done', 'a needs-input after its done changes nothing: the PASS closes it');
});

test('post-write: the PASS that closed one ticket does not speak for the next one, whose builder asks before any review', () => {
  const d = tmpTeam(), cr = 'technical-team:team-code-reviewer', briefOf = (n) => `Story: CART · Ticket: CART-T${n}\nProceed: ok`;
  const t1 = story().tickets[0];
  putStory(d, story({ tickets: [t1, { ...t1, id: 'CART-T2', title: 'Show the discount' }] }));
  const other = putStory(d, story({ key: 'SHOP', tickets: [], issues: [] }));
  const tr = path.join(d, 't.jsonl');
  const stopAs = (agent_type, first, handoff) => {
    fs.writeFileSync(tr, [{ type: 'user', message: { content: first } }, { type: 'assistant', message: { content: [{ type: 'text', text: `### Handoff\n${handoff}\n- Evidence: x` }] } }].map((e) => JSON.stringify(e)).join('\n'));
    return run('subagent-stop', { agent_type, cwd: d, agent_transcript_path: tr });
  };
  const told = () => run('post-write', { cwd: d, tool_input: { file_path: other } })?.hookSpecificOutput?.additionalContext || '';
  run('pre-agent', { cwd: d, tool_input: { subagent_type: dev, prompt: briefOf(1) } });
  stopAs(dev, briefOf(1), '- Status: done');
  stopAs(cr, 'Story: CART', '- Status: done\n- Verdict: PASS');
  run('pre-agent', { cwd: d, tool_input: { subagent_type: dev, prompt: briefOf(2) } });
  stopAs(dev, briefOf(2), '- Status: needs-input');
  assert.deepEqual(readStory(d).tickets.map((t) => t.status), ['done', 'doing']);
  assert.doesNotMatch(told(), /ticket-not-built/, 'T2 was never reviewed');
  stopAs(cr, 'Story: CART', '- Status: done\n- Verdict: PASS');
  assert.match(told(), /ticket-not-built — CART-T2 still doing/, 'reviewed after it handed back: told');
});

test('pre-agent: a builder spawn for a dropped ticket is denied; the board stays closed', () => {
  const d = tmpTeam();
  putStory(d, story({ status: 'done', closed: '2026-12-08', tickets: [{ id: 'CART-T1', title: 'Round the discount', owner: 'developer', status: 'dropped', files: [], closed: '2026-12-08' }],
    issues: [{ id: 'I1', title: 'Full discount adds a cent', type: 'bug', status: 'not-a-bug', ticket: 'CART-T1', closed: '2026-12-08' }] }));
  const r = run('pre-agent', { cwd: d, tool_name: 'Agent', tool_input: { subagent_type: dev, prompt: 'Story: CART · Ticket: CART-T1\nProceed: ok' } });
  assert.equal(decision(r), 'deny');
  assert.match(r.hookSpecificOutput.permissionDecisionReason, /dropped by the user/);
  assert.deepEqual([readStory(d).tickets[0].status, readStory(d).status], ['dropped', 'done']);
});

test('changedFiles: a project inside a monorepo sees only its own diff, with paths from the project', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-mono-'));
  made.push(d);
  fs.mkdirSync(path.join(d, 'mobile', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(d, 'backend', 'migrations'), { recursive: true });
  fs.writeFileSync(path.join(d, 'mobile', 'lib', 'a.dart'), '1\n');
  fs.writeFileSync(path.join(d, 'backend', 'migrations', '001.sql'), '1\n');
  gitIn(d, 'init', '-q'); gitIn(d, 'add', '-A'); gitIn(d, 'commit', '-qm', 'init');
  fs.writeFileSync(path.join(d, 'mobile', 'lib', 'a.dart'), '2\n');
  fs.writeFileSync(path.join(d, 'backend', 'migrations', '001.sql'), '2\n');
  fs.mkdirSync(path.join(d, 'mobile', 'lib', 'auth'));
  fs.writeFileSync(path.join(d, 'mobile', 'lib', 'auth', 'login.dart'), '1\n');
  const ts = tsMod;
  const r = ts.changedFiles(path.join(d, 'mobile'));
  assert.deepEqual(r.files.sort(), ['lib/a.dart', 'lib/auth/login.dart']);
  assert.deepEqual(ts.triggersFrom(r.files, { gates: { paths: { dba: ['lib/a.dart'] } } }).gates, ['code-reviewer', 'security', 'dba'], 'project-relative globs match; the backend migration adds nothing');
});

test('subagent-stop: a builder\'s diff adds the gates it calls (git), and team.json is checked on write', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-trig-'));
  made.push(d);
  gitIn(d, 'init', '-q');
  fs.writeFileSync(path.join(d, 'a.js'), '1\n');
  gitIn(d, 'add', '-A'); gitIn(d, 'commit', '-qm', 'init');
  fs.mkdirSync(path.join(d, '.team', 'stories'), { recursive: true });
  fs.writeFileSync(path.join(d, '.team', 'backlog.json'), JSON.stringify({ v: 2, nextIssue: 2, sprint: { current: null, next: null }, issues: [] }));
  putStory(d, story());
  fs.mkdirSync(path.join(d, 'src', 'auth'), { recursive: true });
  fs.writeFileSync(path.join(d, 'src', 'auth', 'login.js'), 'x\n');
  const p = path.join(d, 't.jsonl');
  fs.writeFileSync(p, [{ type: 'user', message: { content: 'Story: CART · Ticket: CART-T1' } }, { type: 'assistant', message: { content: [{ type: 'text', text: '### Handoff\n- Status: done\n- Evidence: npm test 3/3' }] } }].map((e) => JSON.stringify(e)).join('\n'));
  run('pre-agent', { cwd: d, tool_input: { subagent_type: dev, prompt: 'Story: CART · Ticket: CART-T1\nProceed: ok' } });
  run('subagent-stop', { agent_type: dev, cwd: d, agent_transcript_path: p });
  assert.deepEqual(readStory(d).gates, ['code-reviewer', 'security']);
  const cfg = (content) => decision(run('pre-write', { cwd: d, tool_input: { file_path: path.join(d, '.team', 'team.json'), content } }));
  assert.equal(cfg('{"gates":{"never":["code-reviewer"]}}'), 'deny');
  assert.equal(cfg('{"gates":{"always":["qa"]}}'), undefined);
});

test('post-write: a board write regenerates TASKS.md and ISSUES.md and tells plan problems; never a block', () => {
  const d = tmpTeam();
  const s = story(); s.tickets[0].files = [];
  const f = putStory(d, s);
  const r = run('post-write', { cwd: d, tool_input: { file_path: f } });
  assert.match(r.hookSpecificOutput.additionalContext, /CART-T1 files: no files/);
  assert.ok(!r.hookSpecificOutput.permissionDecision);
  assert.match(fs.readFileSync(path.join(d, '.team', 'TASKS.md'), 'utf8'), /^# Task board/);
  assert.match(fs.readFileSync(path.join(d, '.team', 'ISSUES.md'), 'utf8'), /\| I1 \| Full discount adds a cent \|/);
  assert.equal(run('post-write', { cwd: d, tool_input: { file_path: path.join(d, 'src', 'a.js') } }), null, 'other files untouched');
});

test('post-write: an AC of the spec that is in no ticket is told; never a block', () => {
  const d = tmpTeam(), work = path.join(d, '.team', 'work');
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, 'CART.md'), '### Acceptance criteria\n- AC1: a → b\n- AC2: c → d\n');
  const s = story(); s.tickets[0].acs = ['AC1'];
  const r = run('post-write', { cwd: d, tool_input: { file_path: putStory(d, s) } });
  assert.match(r.hookSpecificOutput.additionalContext, /CART uncovered-ac: AC2 in no ticket/);
  assert.ok(!r.hookSpecificOutput.permissionDecision && !r.decision);
});

test('post-write: a spec save tells the ACs in no ticket, once the story has tickets', () => {
  const d = tmpTeam(), work = path.join(d, '.team', 'work'), f = path.join(work, 'CART.md');
  fs.mkdirSync(work);
  fs.writeFileSync(f, '### Acceptance criteria\n- AC1: a → b\n- AC2: c → d\n');
  const save = () => run('post-write', { cwd: d, tool_input: { file_path: f } })?.hookSpecificOutput?.additionalContext || '';
  assert.doesNotMatch(save(), /uncovered-ac/, 'no story yet');
  putStory(d, story({ tickets: [] }));
  assert.doesNotMatch(save(), /uncovered-ac/, 'no tickets yet');
  const s = story(); s.tickets[0].acs = ['AC1']; s.tickets[0].files = [];
  putStory(d, s);
  const got = save();
  assert.match(got, /CART uncovered-ac: AC2 in no ticket/);
  assert.doesNotMatch(got, /no files/, 'only that rule');
});

test('FAIL, fix, PASS (not run), the user accepts: asked once at the end of the turn, listed after a merge, closed', () => {
  const d = tmpTeam(), qa = 'technical-team:team-qa', brief = 'Story: CART · Ticket: CART-T1\nProceed: ok';
  putStory(d, story({ gates: ['code-reviewer', 'qa'] }));
  const stopAs = (agent_type, first, verdict) => {
    const p = path.join(d, 't.jsonl');
    fs.writeFileSync(p, [{ type: 'user', message: { content: first } }, { type: 'assistant', message: { content: [{ type: 'text', text: `### Handoff\n- Status: done\n${verdict ? `- Verdict: ${verdict}\n` : ''}- Evidence: x` }] } }].map((e) => JSON.stringify(e)).join('\n'));
    run('subagent-stop', { agent_type, cwd: d, session_id: 's1', agent_transcript_path: p });
  };
  const build = () => { run('pre-agent', { cwd: d, tool_input: { subagent_type: dev, prompt: brief } }); stopAs(dev, brief); };
  const stop = (o = {}) => run('stop', { cwd: d, session_id: 's1', ...o });
  const merge = (command, o = {}) => run('post-shell', { cwd: d, tool_input: { command }, ...o })?.hookSpecificOutput.additionalContext;
  build(); stopAs('technical-team:team-code-reviewer', 'Story: CART', 'PASS'); stopAs(qa, 'Story: CART', 'FAIL');
  assert.equal(stop(), null, 'a FAIL has its fix round');
  assert.match(merge('git merge feat/cart'), /CART built, not closed: qa FAIL at round 0/);
  build(); stopAs('technical-team:team-code-reviewer', 'Story: CART', 'PASS'); stopAs(qa, 'Story: CART', '**PASS** (not run: save dialog (macOS))');
  assert.equal(readStory(d).verdicts.qa.checks, 'save dialog (macOS)');
  for (const [v, want] of [['PASS (not-run: e2e)', 'e2e'], ['PASS — not run: e2e', 'e2e'], ['PASS (e2e not run)', 'e2e'], ['PASS [not run: e2e]', 'e2e'], ['PASS (chưa chạy: e2e)', 'e2e']]) {
    stopAs(qa, 'Story: CART', v);
    assert.deepEqual([readStory(d).verdicts.qa.v, readStory(d).verdicts.qa.checks], ['NOT-RUN', want], v);
  }
  stopAs(qa, 'Story: CART', 'PASS (not run: save dialog)');
  assert.equal(stop({ session_id: 's2' }), null, 'another chat');
  assert.match(stop().reason, /CART built, not closed: qa did not run: save dialog/);
  assert.equal(stop(), null, 'once');
  assert.match(run('session-start', { cwd: d }).systemMessage, /qa did not run: save dialog/);
  for (const c of ['git pull --ff-only', 'cd x && git -C . merge b', 'gh pr merge 6 --squash', 'gh -R o/r pr merge 3', 'node x/control.mjs merge B1']) assert.match(merge(c), /CART built/, c);
  for (const c of ['git merge-base a b', 'git merge --abort', 'git status', 'npm test']) assert.equal(merge(c), undefined, c);
  assert.equal(merge('git pull', { agent_type: dev }), undefined, 'not a specialist');
  tsMod.acceptGate(path.join(d, '.team'), 'CART', 'qa');
  assert.deepEqual([readStory(d).status, readStory(d).issues[0].status], ['done', 'fixed']);
  assert.equal(merge('git pull'), undefined);
});

test('pre-agent: a new UI is not built before the user picked from working samples, or said to skip', () => {
  const page = '<button>Draw</button>';
  const setup = (files = ['src/renderer/Editor.tsx'], o = {}) => {
    const d = tmpTeam(); gitIn(d, 'init', '-q');
    const s = story(o); s.tickets[0].files = files; putStory(d, s);
    const put = (f, x) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), x); };
    const spawnDev = () => run('pre-agent', { cwd: d, tool_input: { subagent_type: dev, prompt: 'Story: CART · Ticket: CART-T1\nProceed: ok' } })?.hookSpecificOutput;
    return { d, put, spawnDev };
  };
  const denied = (x, m) => { const h = x.spawnDev(); assert.equal(h?.permissionDecision, 'deny', m); assert.match(h.permissionDecisionReason, /new UI nobody has seen/, m); };
  const passes = (x, m) => { assert.notEqual(x.spawnDev()?.permissionDecision, 'deny', m); assert.equal(readStory(x.d).tickets[0].status, 'doing', m); };

  const none = setup(); denied(none, 'no page');
  none.put('.team/DESIGN.md', '# Design'); denied(none, 'DESIGN.md without a page: a theme picked from a list');
  none.put('.team/archive/design-options.html', '<pre>wireframe</pre>'); denied(none, 'a page nothing on it works');

  const picked = setup(); picked.put('.team/work/design-options.html', page); denied(picked, 'shown, not picked');
  picked.put('.team/DESIGN.md', '# Design');
  run('post-write', { cwd: picked.d, tool_input: { file_path: path.join(picked.d, '.team/DESIGN.md') } });
  passes(picked, 'picked');

  const skip = setup(), s = readStory(skip.d);
  putStory(skip.d, { ...s, decisions: [{ date: '2026-12-30', by: 'user', text: 'no samples, just build', skip: 'design-options' }] });
  passes(skip, 'the user skipped it');
  assert.match(tsMod.validateStory({ ...s, decisions: [{ by: 'orchestrator', text: 'x', skip: 'design-options' }] }).join(), /decisions: skip/);

  for (const f of ['src/main.ts', 'shop/views/orders.py', 'internal/components/db.go', 'db/views/totals.sql', 'templates/email.html']) passes(setup([f]), `${f}: no UI file`);
  for (const f of ['src/components/', 'lib/main.dart', 'index.html', 'src/pages/home.js']) denied(setup([f]), f);
  for (const [ticket, there] of [['index.html', 'index.html'], ['src/components/', 'src/components/A.tsx'], ['src/New.tsx', 'src/App.tsx']]) {
    const old = setup([ticket]); old.put(there, ''); passes(old, `${there}: the repo has a UI already`);
  }
  const docs = setup(); docs.put('docs/index.html', ''); denied(docs, 'a docs page is not the product\'s UI');
  const fresh = setup(undefined, { pipeline: 'new' }); fresh.put('src/App.tsx', ''); denied(fresh, 'new: a scaffold is not a UI somebody chose');
  putStory(fresh.d, { ...story({ status: 'done', tickets: [{ ...story().tickets[0], id: 'OLD-T1', status: 'done', files: ['src/App.tsx'] }], issues: [] }), key: 'OLD' });
  passes(fresh, 'new: an earlier UI ticket is done');
});

test('pre-write: the page of design options needs no go; DESIGN.md does', () => {
  const d = tmpTeam(), t = path.join(d, 'a.jsonl');
  fs.writeFileSync(t, JSON.stringify({ type: 'user', message: { content: 'Story: CART' } }));
  const write = (f) => run('pre-write', { agent_type: 'technical-team:team-designer', cwd: d, agent_transcript_path: t, tool_input: { file_path: path.join(d, '.team', f), content: 'x' } })?.hookSpecificOutput?.permissionDecision;
  assert.equal(write('work/design-options.html'), undefined);
  assert.equal(write('DESIGN.md'), 'deny');
});

test('session-start: a commit moves nothing and leaves no file; an open issue it names is drift; an old workspace is told to migrate', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-commit-'));
  made.push(d);
  gitIn(d, 'init', '-q');
  fs.writeFileSync(path.join(d, 'a.js'), '1\n');
  gitIn(d, 'add', '-A'); gitIn(d, 'commit', '-qm', 'init');
  assert.equal(run('session-start', { cwd: d }), null, 'no .team/ → no-op');
  fs.mkdirSync(path.join(d, '.team', 'stories'), { recursive: true });
  fs.writeFileSync(path.join(d, '.team', 'backlog.json'), JSON.stringify({ v: 2, nextIssue: 31, sprint: { current: null, next: null }, issues: [
    { id: 'I3', title: 'Total wrong', type: 'bug', status: 'open' }, { id: 'I30', title: 'Other', type: 'bug', status: 'open' }] }));
  putStory(d, story());
  assert.equal(run('session-start', { cwd: d }), null, 'no commit names anything');
  gitIn(d, 'add', '-A'); gitIn(d, 'commit', '-qm', 'board');
  fs.writeFileSync(path.join(d, 'a.js'), '2\n');
  gitIn(d, 'commit', '-qam', 'fix(cart): first line (I3, CART-T1)');
  assert.equal(run('post-bash', { cwd: d, tool_input: { command: 'git commit -am x' } }), null, 'no hook after git commit');
  assert.match(run('session-start', { cwd: d }).systemMessage, /issue-open-committed — I3 open/, 'a commit naming an open issue is reported, not believed');
  assert.equal(gitIn(d, 'status', '--porcelain').stdout, '', 'the tree is clean after a commit: no .last-commit, no hash on the board');
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, '.team', 'backlog.json'), 'utf8')).issues[0].status, 'open');
  fs.mkdirSync(path.join(d, '.team', 'items'));
  assert.match(run('session-start', { cwd: d }).systemMessage, /≤0\.43 workspace/);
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
  fs.renameSync(path.join(d, 'new.js'), path.join(d, 'chào.js'));
  assert.match(hand(d)?.hookSpecificOutput?.permissionDecisionReason || '', /chào\.js:1/, 'a name git would quote');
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

test('temp-patch marker: from a subfolder, new and git-ignored files elsewhere in the repo are found too', () => {
  const d = tmpRepo(), sub = path.join(d, 'src', 'ui');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(d, '.gitignore'), '*.local.js\n');
  gitIn(d, 'add', '-A'); gitIn(d, 'commit', '-qm', 'ignore');
  assert.equal(hand(sub), null, 'clean tree');
  const why = () => hand(sub)?.hookSpecificOutput?.permissionDecisionReason || '';
  fs.writeFileSync(path.join(d, 'new.js'), `x(); // ${MARK}\n`);
  assert.match(why(), /\(new\.js:1\)/, 'untracked, above the shell\'s folder');
  fs.rmSync(path.join(d, 'new.js'));
  fs.writeFileSync(path.join(d, 'api.local.js'), `x(); // ${MARK}\n`);
  assert.match(why(), /\(api\.local\.js:1\)/, 'git-ignored');
  fs.rmSync(path.join(d, 'api.local.js'));
  fs.writeFileSync(path.join(sub, 'own.js'), `x(); // ${MARK}\n`);
  assert.match(why(), /\(src\/ui\/own\.js:1\)/, 'its own folder, path from the repo root');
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

test('subagent-stop: gates that finish together all keep their verdict', async () => {
  const gates = ['code-reviewer', 'security', 'qa'];
  for (let n = 0; n < 6; n++) {
    const d = tmpTeam();
    putStory(d, story({ status: 'doing', gates, tickets: [{ id: 'CART-T1', title: 'Round the discount', owner: 'developer', status: 'doing', built: true, files: ['src/cart.js'] }], issues: [] }));
    const tr = path.join(d, 'brief.jsonl');
    fs.writeFileSync(tr, JSON.stringify({ type: 'user', message: { content: 'Story: CART' } }));
    await Promise.all(gates.map((g) => new Promise((ok) => {
      const p = spawn(process.execPath, [GUARD, 'subagent-stop'], { stdio: ['pipe', 'ignore', 'ignore'] });
      p.on('close', ok);
      p.stdin.end(JSON.stringify({ agent_type: `technical-team:team-${g}`, cwd: d, agent_transcript_path: tr, last_assistant_message: '### Handoff\n- **Status:** done\n- **Verdict:** `PASS`\n- **Evidence:** clean' }));
    })));
    assert.equal(readStory(d).status, 'done', `run ${n}`);
  }
});

test('post-write: a conceded challenge written after the gate\'s PASS closes the story', () => {
  const d = tmpTeam();
  const f = { id: 'F1', title: 'Total off by a cent', by: 'code-reviewer', severity: 'major', blocking: true, file: 'src/cart.js:4', test: 'a.js:1 → b.js:2', detail: 'a full discount leaves one cent', owner: 'CART-T1', status: 'challenged' };
  const s = story({ status: 'doing', round: 1, verdicts: { 'code-reviewer': { v: 'PASS', round: 1 } }, findings: [f], issues: [],
    tickets: [{ id: 'CART-T1', title: 'Round the discount', owner: 'developer', status: 'doing', built: true, files: ['src/cart.js'] }] });
  const file = putStory(d, s);
  run('post-write', { cwd: d, tool_input: { file_path: file } });
  assert.equal(readStory(d).status, 'doing', 'still challenged');
  putStory(d, { ...s, findings: [{ ...f, status: 'rejected' }] });
  run('post-write', { cwd: d, tool_input: { file_path: file } });
  assert.equal(readStory(d).status, 'done');
});

test('temp-patch marker: another agent\'s patch does not hold back a gate that writes no file', () => {
  const d = tmpRepo();
  fs.writeFileSync(path.join(d, 'a.js'), `x(); // ${MARK}\n`);
  assert.equal(hand(d, 'technical-team:team-code-reviewer'), null);
  assert.equal(decision(hand(d, 'technical-team:team-qa')), 'deny');
});

test('pre-agent: a builder spawn without the user\'s Proceed line is denied and moves nothing', () => {
  const d = tmpTeam();
  putStory(d, story());
  const spawn = (prompt) => run('pre-agent', { cwd: d, tool_name: 'Agent', tool_input: { subagent_type: dev, prompt } });
  for (const p of ['Story: CART · Ticket: CART-T1', 'Ticket: CART-T1\nProceed:', 'Ticket: CART-T1\nProceed: <the user\'s words>', 'Ticket: CART-T1\nThe brief has no `Proceed: ok` line']) {
    const r = spawn(p);
    assert.equal(decision(r), 'deny', p);
    assert.match(r.hookSpecificOutput.permissionDecisionReason, /wait for their go/);
  }
  assert.equal(readStory(d).tickets[0].status, 'todo');
  assert.equal(decision(spawn('Ticket: CART-T1\nProceed: làm đi')), undefined);
  assert.equal(readStory(d).tickets[0].status, 'doing');
});

test('pre-write: a specialist writes only after a message to it has the Proceed line', () => {
  const d = tmpTeam();
  const main = path.join(d, 's.jsonl'), own = path.join(d, 's', 'subagents', 'agent-a1.jsonl');
  fs.mkdirSync(path.dirname(own), { recursive: true });
  const say = (...messages) => fs.writeFileSync(own, messages.map((m) => JSON.stringify(m)).join('\n'));
  const user = (content) => ({ type: 'user', message: { content } });
  const write = (file, over = {}) => decision(run('pre-write', { cwd: d, agent_type: 'technical-team:team-ba', agent_id: 'a1', transcript_path: main, tool_input: { file_path: path.join(d, file), content: 'x' }, ...over }));
  say(user('Story: CART\nGoal: the spec'), { type: 'assistant', message: { content: [{ type: 'text', text: 'Proceed: I said so' }] } }, user([{ type: 'tool_result', content: 'Proceed: from a file' }]));
  assert.equal(write('.team/work/CART.md'), 'deny', 'neither its own words nor a tool\'s output is the user\'s go');
  assert.equal(write('src/a.js'), 'deny');
  assert.equal(write('.team/retrospect/.gitignore'), undefined, 'local data of a script');
  assert.equal(write('.team/work/CART.md', { agent_type: '' }), undefined, 'the user\'s session is not touched');
  assert.equal(write('../elsewhere/notes.txt'), undefined, 'outside the project');
  assert.equal(write('.team/work/CART.md', { agent_id: 'zz' }), undefined, 'no transcript → no opinion');
  say(user('Story: CART\nGoal: the spec'), user([{ type: 'text', text: 'The user answered.\nProceed: ok' }]));
  assert.equal(write('.team/work/CART.md'), undefined, 'a later message brings the go');
});

test('pre-write: from a subfolder, the Proceed line is asked for the whole repo, and not past its root', () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-sub-')); made.push(top);
  const own = path.join(top, 'agent.jsonl');
  const say = (content) => fs.writeFileSync(own, JSON.stringify({ type: 'user', message: { content } }));
  const write = (cwd, file) => decision(run('pre-write', { cwd, agent_type: dev, agent_transcript_path: own, tool_input: { file_path: file, content: 'x' } }));
  const repo = path.join(top, 'repo'), deep = path.join(repo, 'src', 'ui'), tree = path.join(repo, 'wt'), treeDeep = path.join(tree, 'src');
  for (const x of [deep, treeDeep, path.join(repo, '.git')]) fs.mkdirSync(x, { recursive: true });
  fs.writeFileSync(path.join(tree, '.git'), 'gitdir: elsewhere\n'); // a worktree's .git is a file
  say('Story: CART');
  assert.equal(write(deep, path.join(repo, 'src', 'a.js')), 'deny', 'above the shell\'s folder');
  assert.equal(write(deep, path.join(repo, 'README.md')), 'deny', 'at the repo root');
  assert.equal(write(treeDeep, path.join(tree, 'a.js')), 'deny', 'a worktree');
  assert.equal(write(deep, path.join(top, 'notes.txt')), undefined, 'outside the repo');
  assert.equal(write(deep, path.join(top, 'repo-2', 'a.js')), undefined, 'a sibling whose name starts the same');
  say('Story: CART\nProceed: ok');
  assert.equal(write(deep, path.join(repo, 'src', 'a.js')), undefined, 'the go');
});

test('post-write: a document\'s problems are told; DESIGN.md sends the options page to archive/', () => {
  const d = tmpTeam();
  fs.mkdirSync(path.join(d, '.team', 'work'), { recursive: true });
  const put = (f, text) => { const p = path.join(d, '.team', f); fs.writeFileSync(p, text); return run('post-write', { cwd: d, tool_input: { file_path: p, content: text } }); };
  assert.match(put('work/CART.md', '# CART: Cart\n\n## Spec\n').hookSpecificOutput.additionalContext, /work\/CART\.md: no "Design"/);
  fs.writeFileSync(path.join(d, '.team', 'work', 'design-options.html'), '<p>');
  const parts = ['Style', 'Foundations', 'Components', 'Layout', 'Motion', 'Patterns', 'Wording', 'Accessibility', 'Decisions'];
  const r = put('DESIGN.md', `# Design\n\n${parts.map((x) => `## ${x}\nnone\n`).join('\n')}`);
  assert.equal(r.hookSpecificOutput.additionalContext, 'technical-team board:\nwork/design-options.html → archive/ (the choice is in DESIGN.md)');
  assert.ok(fs.existsSync(path.join(d, '.team', 'archive', 'design-options.html')));
});
