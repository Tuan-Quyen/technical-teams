// plugins/team/skills/retrospect/scripts/retro-miner.mjs on fake transcripts built in a temp dir: which sessions count, the day window,
// usage, guard firings, handoff status, evidence refs on the right line, redaction, dedupe, CLI output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collect, parseArgs, normBash, redact, renderDigest, show, workType, promptKey, previousDigest, pruneDigests, inventory, DAYS } from '../plugins/team/skills/retrospect/scripts/retro-miner.mjs';
import { emptyBacklog } from '../plugins/team/tools/team-state.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = path.join(REPO, 'plugins/team/skills/retrospect/scripts/retro-miner.mjs');
const NOW = '2026-11-22T12:00:00.000Z';
const at = (daysAgo) => new Date(Date.parse(NOW) - daysAgo * 864e5).toISOString();
const SINCE = at(10);
const usage = { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 20 };
const HINT = 'technical-team: end with your Handoff block from specialist-rules (### Handoff, then - Status: done | blocked | needs-input, - Files, - Evidence, - Next).';

const user = (text, ts, extra = {}) => ({ type: 'user', timestamp: ts, cwd: '/w/app', uuid: extra.uuid, message: { role: 'user', content: text }, ...extra });
const tool = (name, input, ts, id = `t-${name}`) => ({ type: 'assistant', timestamp: ts, message: { role: 'assistant', model: 'claude-sonnet-5-5', usage, content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, text, ts, isError = false) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: isError }] } });
const say = (text, ts) => ({ type: 'assistant', timestamp: ts, message: { role: 'assistant', model: 'claude-sonnet-5-5', usage, content: [{ type: 'text', text }] } });
const write = (f, rows) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); };

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-'));
  const t = at(2);
  const main = [
    user('<command-name>/technical-team:feature</command-name>\n<command-args>add export</command-args>', t, { uuid: 'first-1' }), // L1
    tool('Agent', { subagent_type: 'technical-team:team-developer', description: 'Build export' }, t, 'a1'), // L2
    tool('Workflow', { name: 'technical-team:team-build-loop', args: {} }, t), // L3
    user('no, wrong file; my token=abcd1234secret', t), // L4
    user('[Request interrupted by user]', t), // L5
    tool('Edit', { file_path: '/w/app/src/a.js', old_string: 'a', new_string: 'b' }, t), // L6
    { type: 'system', subtype: 'compact_boundary', timestamp: t }, // L7
    tool('Agent', { subagent_type: 'Explore', description: 'find export code' }, t, 'x1'), // L8
  ];
  const sdir = path.join(root, 'projA', 's1', 'subagents');
  write(path.join(root, 'projA', 's1.jsonl'), main);
  write(path.join(sdir, 'agent-a1.jsonl'), [
    tool('Bash', { command: 'cd /w/app && npm test -- --watch' }, t, 'b1'), // L1
    result('b1', 'Exit code 1\nFAIL a.test.js', t, true), // L2
    { type: 'attachment', timestamp: t, attachment: { type: 'hook_blocking_error', hookEvent: 'SubagentStop', blockingError: { blockingError: HINT } } }, // L3
    say('Done.\n### Handoff\n- Status: blocked\n- Evidence: npm test fails', at(1.9)), // L4
  ]);
  fs.writeFileSync(path.join(sdir, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'technical-team:team-developer', model: 'claude-sonnet-5-5', description: 'Build export' }));
  // Workflow agents: one returns StructuredOutput (its Next names a role that no longer exists), one ends without a Handoff.
  write(path.join(sdir, 'workflows', 'wf_1', 'agent-w1.jsonl'), [tool('Skill', { skill: 'technical-team:test-process' }, t),
    tool('StructuredOutput', { status: 'done', verdict: 'PASS', handoff: '### Handoff\n- Status: done\n- Evidence: 3 pass\n- Next: team-lead — close' }, t)]);
  fs.writeFileSync(path.join(sdir, 'workflows', 'wf_1', 'agent-w1.meta.json'), JSON.stringify({ agentType: 'technical-team:team-qa' }));
  write(path.join(sdir, 'workflows', 'wf_1', 'agent-w2.jsonl'), [say('All good, nothing else.', t)]);
  fs.writeFileSync(path.join(sdir, 'workflows', 'wf_1', 'agent-w2.meta.json'), JSON.stringify({ agentType: 'technical-team:team-writer' }));
  // A workflow journal is not an agent run.
  write(path.join(sdir, 'workflows', 'wf_1', 'journal.jsonl'), [say('journal entry', t)]);
  // A probe: one tiny agent run, no command → left out.
  write(path.join(root, 'projD', 'p1.jsonl'), [tool('Agent', { subagent_type: 'technical-team:team-ba', description: 'probe' }, t, 'p'), user('spawn the subagent again', t, { uuid: 'first-4' })]);
  write(path.join(root, 'projA', 's2.jsonl'), [user('plain session, no plugin', t, { uuid: 'first-2' })]);
  // An agent run of this session from before the window: not counted.
  write(path.join(sdir, 'agent-old.jsonl'), [say('old run', at(30))]);
  fs.writeFileSync(path.join(sdir, 'agent-old.meta.json'), JSON.stringify({ agentType: 'technical-team:team-ba' }));
  // Older than the window: excluded by mtime.
  const old = path.join(root, 'projB', 'old.jsonl');
  write(old, [user('<command-name>/technical-team:run</command-name>', at(40), { uuid: 'first-3' })]);
  fs.utimesSync(old, new Date(at(40)), new Date(at(40)));
  // A copied project: same transcript under another folder counts once.
  fs.mkdirSync(path.join(root, 'projC'));
  fs.copyFileSync(path.join(root, 'projA', 's1.jsonl'), path.join(root, 'projC', 's9.jsonl'));
  // A scratchpad session with a command: a probe all the same.
  write(path.join(root, 'C--Temp-claude-x-scratchpad-gateA', 'g1.jsonl'), [user('<command-name>/technical-team:run</command-name>', t, { uuid: 'first-5' })]);
  write(path.join(root, 'C--Temp-claude-y-scratchpad-w2', 'g2.jsonl'), [user('test the other plugin please', t, { uuid: 'first-7' })]);
  // Plugin development in a repo that no longer exists: it edited plugin source.
  write(path.join(root, 'projOld', 'd1.jsonl'), [user('<command-name>/technical-team:run</command-name>', t, { uuid: 'first-6', cwd: '/gone/plugin-repo' }),
    tool('Edit', { file_path: '/gone/plugin-repo/plugins/team/agents/team-qa.md', old_string: 'a', new_string: 'b' }, t)]);
  return root;
}

test('parseArgs clamps the window and drops an unsubstituted session id', () => {
  assert.equal(parseArgs([]).days, DAYS.def);
  const o = parseArgs(['3', '--exclude-session', '${CLAUDE_SESSION_ID}']);
  assert.equal(o.days, DAYS.min);
  assert.match(o.notes[0], /clamped/);
  assert.equal(o.excludeSession, undefined);
  assert.equal(parseArgs(['--days', '90']).days, DAYS.max);
});

test('normBash keys a command by its plain leading words; redact hides secrets', () => {
  assert.equal(normBash('cd /w/app && npm test -- --watch'), 'npm test');
  assert.equal(normBash('git status --short'), 'git status');
  assert.equal(normBash('cat a.txt'), null);
  assert.equal(normBash('python - <<EOF\nprint(1)\nEOF'), null);
  assert.equal(redact('key sk-abcdefghijklmnopqrstu and password: hunter2'), 'key [REDACTED] and [REDACTED]');
});

test('collect keeps plugin sessions in the window, once, with usage and signals', () => {
  const root = fixture();
  const d = collect({ root, now: NOW, days: 14, since: SINCE });
  assert.equal(d.meta.pluginSessions, 1, 'plain, old and copied sessions do not count');
  const s = d.sessions[0];
  assert.equal(s.ref, 'projA/s1.jsonl');
  assert.deepEqual(d.signals.usage.commands, { feature: 1 });
  assert.deepEqual(d.signals.usage.skills, { 'test-process': 1 }, 'skills loaded inside a specialist count');
  assert.deepEqual(d.signals.usage.workflows, { 'team-build-loop': 1 });
  assert.deepEqual(d.signals.usage.agents, { 'team-developer': 1, 'team-qa': 1, 'team-writer': 1 }, 'journal.jsonl and the old run do not count');
  assert.equal(d.meta.probeSessionsExcluded, 3, 'a tiny run and scratchpad sessions (plugin or not) are probes');
  assert.ok(!d.signals.inventory.some((r) => r.example?.ref.includes('scratchpad')), 'scratchpad prompts stay out of the work inventory');
  assert.equal(d.meta.devSessionsExcluded, 1, 'a session that edited plugin source is plugin development');
  assert.equal(s.agents.find((a) => a.type === 'technical-team:team-qa').workflow, 'wf_1');

  const ids = d.signals.list.map((x) => x.id);
  const guard = d.signals.list.find((x) => x.id === 'guard-handoff-missing-team-developer');
  assert.ok(guard, `guard signal in ${ids}`);
  assert.equal(guard.evidence[0].ref, 'projA/s1/subagents/agent-a1.jsonl:L3', 'ref points at the line');
  assert.ok(ids.includes('handoff-blocked-team-developer'));
  assert.ok(ids.includes('handoff-missing-team-writer'));
  const qa = s.agents.find((a) => a.type === 'technical-team:team-qa');
  assert.equal(qa.status, 'done', 'StructuredOutput handoff is read');
  assert.ok(ids.includes('invalid-next-team-qa'), 'Next: team-lead names no shipped role');
  assert.equal(s.corrections[0].actor, 'workflow:team-build-loop', 'the correction is charged to the last team piece of the turn');
  assert.equal(s.corrections[0].ref, 'projA/s1.jsonl:L4');
  assert.ok(s.prompts[0].withTeam, 'a command prompt used the team');
  assert.ok(!s.prompts[1].withTeam);
  assert.ok(d.signals.metrics.handoffCompliancePct > 0);
  assert.ok(d.signals.inventory.some((r) => r.type === 'feature'));
  assert.ok(ids.includes('compactions'));
  assert.ok(!ids.some((x) => x.startsWith('unused-')), 'too few sessions to call anything unused');
  assert.equal(s.leadEdits[0].ref, 'projA/s1.jsonl:L6');
  assert.equal(s.otherAgents[0].type, 'Explore');
  assert.equal(s.interrupts.length, 1);
  assert.match(s.prompts[1].snippet, /\[REDACTED\]/);
  assert.doesNotMatch(JSON.stringify(d), /abcd1234secret/);
  assert.match(renderDigest(d), /projA\/s1\/subagents\/agent-a1\.jsonl:L3/);
});

test('collect skips the excluded session and other projects on --project', () => {
  const root = fixture();
  assert.equal(collect({ root, now: NOW, since: SINCE, excludeSession: 's1' }).meta.pluginSessions, 1, 'the copy in projC remains');
  assert.equal(collect({ root, now: NOW, since: SINCE, project: 'projB' }).meta.pluginSessions, 0);
});

test('CLI writes digest.md and digest.json', () => {
  const root = fixture();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-out-'));
  const r = spawnSync(process.execPath, [TOOL, '--root', root, '--now', NOW, '--since', SINCE, '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 plugin sessions/);
  assert.match(fs.readFileSync(path.join(out, 'digest.md'), 'utf8'), /^# Retrospect digest/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'digest.json'), 'utf8')).meta.pluginSessions, 1);
});

test('workType, promptKey and --show', () => {
  assert.equal(workType('sửa lỗi đăng nhập'), 'fix');
  assert.equal(workType('add an export button'), 'feature');
  assert.equal(workType('why is this slow?'), 'question');
  assert.equal(promptKey('Run "npm test" in /w/app 3 times!'), promptKey('run "x" in /other/dir 5 times'));
  const root = fixture();
  const out = show('projA/s1.jsonl:L4', { root, radius: 1 });
  assert.match(out, /▶ L4 user/);
  assert.match(out, /L3 assistant.*\[Workflow\]/);
  assert.doesNotMatch(out, /abcd1234secret/);
  assert.match(show('../../etc/passwd.jsonl:L1', { root }), /outside|cannot read/);
});

test('only the audited plugin version counts; the last retro gives the Δ column', () => {
  const root = fixture();
  const cur = inventory().version;
  const ts = at(1);
  // A cache run of an older version and one of the current version (before the version start: still current by path).
  write(path.join(root, 'projV', 'old.jsonl'), [user('<command-name>/technical-team:run</command-name>', ts, { uuid: 'v-1' }),
    tool('Read', { file_path: '/u/.claude/plugins/cache/m/technical-team/0.1.0/agents/team-qa.md' }, ts)]);
  write(path.join(root, 'projV', 'cur.jsonl'), [user('<command-name>/technical-team:run</command-name>', at(12), { uuid: 'v-2' }),
    tool('Read', { file_path: `/u/.claude/plugins/cache/m/technical-team/${cur}/agents/team-qa.md` }, at(12))]);
  const d = collect({ root, now: NOW, days: 14, since: SINCE, project: 'projV' });
  assert.deepEqual(d.sessions.map((s) => s.id), ['cur'], 'the older version is out, the current one in');
  assert.equal(d.meta.olderVersionSessionsExcluded, 1);
  assert.equal(collect({ root, now: NOW, days: 14, since: SINCE, project: 'projV', allVersions: true }).meta.pluginSessions, 2);
  // A session without a released version before the version start is an older run.
  assert.equal(collect({ root, now: NOW, days: 14, since: at(1.5), project: 'projA' }).meta.pluginSessions, 0);

  const retro = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-runs-'));
  fs.mkdirSync(path.join(retro, '2026-11-01', 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(retro, '2026-11-01', 'evidence', 'digest.json'), JSON.stringify({ meta: { generated: '2026-11-01T00:00:00Z', pluginVersion: '0.39.0' }, signals: { metrics: { promptsWithTeamPct: 20 } } }));
  const prev = previousDigest(path.join(retro, '2026-11-22', 'evidence'));
  assert.equal(prev.version, '0.39.0');
  assert.equal(previousDigest(path.join(retro, 'elsewhere')), null, 'only beside an evidence/ folder');
  const today = path.join(retro, '2026-11-22', 'evidence'), has = (f) => fs.existsSync(path.join(retro, f));
  write(path.join(retro, '2026-10-01', 'evidence', 'digest.json'), [{}]); write(path.join(retro, '2026-10-01', 'changes.md'), [{}]);
  write(path.join(retro, '2026-11-22', 'evidence', 'digest.json'), [{ previous: prev }]);
  assert.deepEqual(pruneDigests(today).sort(), ['2026-10-01', '2026-11-01']);
  assert.ok(!has('2026-11-01') && !has('2026-10-01/evidence') && has('2026-10-01/changes.md') && has('2026-11-22/evidence/digest.json'), 'only old digests go');
  assert.equal(previousDigest(today).version, '0.39.0', 'a second run that day still compares');
  const md = renderDigest({ ...collect({ root, now: NOW, since: SINCE }), previous: prev });
  assert.match(md, /vs last retro 2026-11-01 \(0\.39\.0\)/);
  assert.match(md, /\| promptsWithTeamPct \| 20 \| \d+ \| -?\d+/);
});

test('the report groups proposals by Agents, Skills, Commands, each in the four-heading frame', () => {
  const read = (p) => fs.readFileSync(path.join(REPO, 'plugins/team', p), 'utf8').replace(/\r\n/g, '\n');
  const tpl = read('skills/retrospect/references/report.md');
  const h2 = [...tpl.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(h2, ['Verdict', 'Agents', 'Skills', 'Commands', 'Since the last retro', 'Not acted on', 'Evidence']);
  const frame = ['Why <new | update | delete>?', 'Improves which part?', 'Workflow', 'Committed improvement'];
  assert.deepEqual([...tpl.matchAll(/^#### (.+)$/gm)].map((m) => m[1]), frame, 'a proposal has the four headings in order');
  assert.match(tpl, /^### A1 · <new \| update \| delete> `agents\/<name>\.md` · signal/m, 'a proposal names its action, file and signal');
  assert.match(tpl, /## Skills\n\nnone\n/, 'an empty group is "none"');
  const skill = read('skills/retrospect/SKILL.md');
  for (const h of ['Why new / update / delete?', 'Improves which part?', 'Workflow', 'Committed improvement']) assert.ok(skill.includes(`| ${h} |`), `skill Method §5 defines "${h}"`);
  assert.match(skill, /≥2 real examples from ≥2 sessions/);
  const drafts = read('skills/retrospect/references/drafts.md');
  for (const k of ['| new |', '| update |', '| delete |', 'tests/contract.json']) assert.ok(drafts.includes(k), `drafts.md covers ${k}`);
  assert.match(read('agents/team-retrospector.md'), /four-heading frame/);
});

test('a newer-version session is named in a note, never dropped silently', () => {
  const root = fixture();
  const ts = at(1);
  write(path.join(root, 'projN', 'new.jsonl'), [user('<command-name>/technical-team:run</command-name>', ts, { uuid: 'n-1' }),
    tool('Read', { file_path: '/u/.claude/plugins/cache/m/technical-team/999.0.0/agents/team-qa.md' }, ts)]);
  const d = collect({ root, now: NOW, days: 14, since: SINCE, project: 'projN' });
  assert.equal(d.meta.olderVersionSessionsExcluded, 1);
  assert.ok(d.meta.notes.some((n) => /1 sessions ran 999\.0\.0, newer than --plugin-root/.test(n)), d.meta.notes.join(' | '));
});

test('qa setup per run: a retest that signs in twice is a signal; reading login.js is not a setup', () => {
  const root = fixture();
  const t = at(2);
  write(path.join(root, 'projQ', 'q.jsonl'), [user('<command-name>/technical-team:fix</command-name>\n<command-args>time</command-args>', t, { uuid: 'q-1' }),
    tool('Agent', { subagent_type: 'technical-team:team-qa', description: 'retest' }, t, 'q1')]);
  const sub = path.join(root, 'projQ', 'q', 'subagents');
  write(path.join(sub, 'agent-q1.jsonl'), [user('QA mode: retest. Re-check only the findings listed below', t),
    tool('Bash', { command: 'cat src/login.js' }, t, 'r0'),
    tool('Bash', { command: 'maestro test flows/login.yaml' }, t, 'r1'),
    tool('mcp__mobile__tap', { text: 'Sign in' }, t, 'r2'),
    say('### Handoff\n- Status: done\n- Evidence: ok', t)]);
  fs.writeFileSync(path.join(sub, 'agent-q1.meta.json'), JSON.stringify({ agentType: 'technical-team:team-qa' }));
  const d = collect({ root, now: NOW, days: 14, since: SINCE, project: 'projQ', allVersions: true });
  const s = d.signals.list.find((x) => x.id === 'qa-repeated-setup');
  assert.ok(s, 'signal raised');
  assert.equal(s.total, 2, 'two setups, the file read is not one');
  assert.equal(d.signals.metrics.qaSetupsPerRun, 2);
});

test('briefChars per role, the follow-up metrics, and one handoff-missing per run', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-brief-'));
  const t = at(2);
  const big = { input_tokens: 10, cache_creation_input_tokens: 5000, cache_read_input_tokens: 200000, output_tokens: 20 };
  write(path.join(root, 'projH', 'h.jsonl'), [user('<command-name>/technical-team:fix</command-name>\n<command-args>crash</command-args>', t, { uuid: 'h-1' }),
    tool('Agent', { subagent_type: 'technical-team:team-developer', description: 'fix', prompt: 'x'.repeat(100) }, t, 'd1'),
    tool('Agent', { subagent_type: 'technical-team:team-developer', description: 'fix again', prompt: 'x'.repeat(300) }, t, 'd2'),
    tool('Agent', { subagent_type: 'technical-team:team-qa', description: 'test', prompt: 'x'.repeat(600) }, t, 'q1'),
    { type: 'assistant', timestamp: t, message: { role: 'assistant', usage: big, content: [{ type: 'text', text: 'ok' }] } },
    { type: 'system', subtype: 'compact_boundary', timestamp: t },
    { type: 'system', subtype: 'compact_boundary', timestamp: t }]);
  const sub = path.join(root, 'projH', 'h', 'subagents');
  const stop = { type: 'attachment', timestamp: t, attachment: { type: 'hook_blocking_error', hookEvent: 'SubagentStop', blockingError: { blockingError: HINT } } };
  // One run: a pre-handback deny, then a stop block on its prose reply → one miss. Resumed by a new message → a second miss.
  write(path.join(sub, 'agent-d1.jsonl'), [user('fix the crash', t),
    tool('SubagentHandback', { message: 'done' }, t, 'hb1'),
    result('hb1', `PreToolUse:SubagentHandback hook error: ${HINT}`, t, true),
    say('Fixed it.', t), stop,
    user('also fix the toast', t),
    say('Fixed the toast.', t), stop]);
  fs.writeFileSync(path.join(sub, 'agent-d1.meta.json'), JSON.stringify({ agentType: 'technical-team:team-developer' }));
  const d = collect({ root, now: NOW, days: 14, since: SINCE, project: 'projH', allVersions: true });
  const g = d.signals.list.find((x) => x.id === 'guard-handoff-missing-team-developer');
  assert.equal(g.total, 2, 'deny + stop block in one run count once; the resumed run counts again');
  const b = d.signals.briefChars;
  assert.deepEqual(b.all, { briefs: 3, avgChars: 333, maxChars: 600 });
  assert.deepEqual(b.byRole.find((r) => r.type === 'team-developer'), { type: 'team-developer', briefs: 2, avgChars: 200, maxChars: 300 });
  assert.equal(d.signals.metrics.briefCharsAvg, 333);
  assert.equal(d.signals.metrics.leadContextMax, 205010);
  assert.equal(d.signals.metrics.compactions, 2);
  const md = renderDigest({ ...d, previous: { date: '2026-11-01', version: '0.42.1', metrics: { briefCharsAvg: 400, leadContextMax: 300000, compactions: 5 } } });
  assert.match(md, /\| briefCharsAvg \| 400 \| 333 \| -67 \|/);
  assert.match(md, /\| leadContextMax \| 300000 \| 205010 \| -94990 \|/);
  assert.match(md, /\| compactions \| 5 \| 2 \| -3 \|/);
  assert.match(md, /\| team-qa \| 1 \| 600 \| 600 \|/);
});

test('inventory tolerates a plugin without workflows/', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-inv-'));
  fs.mkdirSync(path.join(root, 'agents'));
  fs.writeFileSync(path.join(root, 'agents', 'team-qa.md'), '---\ndescription: qa\n---\n# QA\n');
  fs.mkdirSync(path.join(root, 'commands'));
  fs.writeFileSync(path.join(root, 'commands', 'fix.md'), '# fix\n');
  const inv = inventory(root);
  assert.deepEqual(inv.workflows, []);
  assert.ok(!inv.definitions.some((x) => x.kind === 'workflow'));
  assert.deepEqual(inv.agents, ['team-qa']);
});

test('per item: lead turns + runs naming the item, findings by gate, reopen, escapes (hard and by file), board drift', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-items-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-proj-'));
  fs.mkdirSync(path.join(proj, '.team', 'items'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.team', 'backlog.json'), JSON.stringify(emptyBacklog()));
  fs.writeFileSync(path.join(proj, '.team', 'TASKS.md'), 'hand edited\n'); // drift: not the generated view
  const t1 = at(5), t2 = at(4.9), t3 = at(2), t4 = at(1.9);
  const itemA = { v: 1, slug: 'cart-tax', key: 'CART', title: 't', pipeline: 'feature', tier: 'T1', step: 'qa', status: 'done', next: 'n', round: 1,
    findings: [{ id: 'F1', by: 'qa', blocking: true, reopened: 1 }, { id: 'F2', by: 'security', blocking: true }, { id: 'F3', by: 'code-reviewer', blocking: false }] };
  const itemB = { ...itemA, slug: 'fix-tax', pipeline: 'fix', findings: [] };
  const lead = (u, ts) => ({ ...user(u, ts, { uuid: `u-${ts}` }), cwd: proj });
  write(path.join(root, 'projI', 's9.jsonl'), [
    lead('<command-name>/technical-team:feature</command-name>\n<command-args>add VAT</command-args>', t1), // L1
    tool('Write', { file_path: `${proj}/.team/items/cart-tax.json`, content: JSON.stringify(itemA) }, t1, 'w1'), // L2
    tool('Agent', { subagent_type: 'technical-team:team-developer', prompt: 'Item: cart-tax · Key: CART' }, t2, 'g1'), // L3
    tool('Edit', { file_path: `${proj}/.team/items/cart-tax.json`, old_string: '"round":1', new_string: '"round":2' }, t2, 'w1b'), // L4: replayed on the Write
    lead('fix the VAT bug in src/tax.js', t3), // L4
    tool('Write', { file_path: `${proj}/.team/items/fix-tax.json`, content: JSON.stringify(itemB) }, t3, 'w2'), // L5
    tool('Bash', { command: `cat > ${proj}/.team/items/hot-fix.json <<'EOF'\n{"slug":"hot-fix","pipeline":"fix","findings":[]}\nEOF` }, t3, 'b9'), // L6: a heredoc item write
    tool('Edit', { file_path: `${proj}/.team/backlog.json`, old_string: '"issues": []', new_string: '"issues": [{ "id": "I7", "title": "VAT off", "type": "bug", "status": "open", "escaped": "CART" }]' }, t3, 'e1'),
  ]);
  const sub = path.join(root, 'projI', 's9', 'subagents');
  const agent = (id, item, ts) => {
    write(path.join(sub, `agent-${id}.jsonl`), [user(`Item: ${item} · Key: CART\nGoal: build`, ts), tool('Edit', { file_path: `${proj}/src/tax.js`, old_string: 'a', new_string: 'b' }, ts, `x${id}`), say('### Handoff\n- Status: done\n- Evidence: ok', ts)]);
    fs.writeFileSync(path.join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType: 'technical-team:team-developer' }));
  };
  agent('d1', 'cart-tax', t2);
  agent('d2', 'fix-tax', t4);
  const d = collect({ root, now: NOW, days: 14, allVersions: true });
  const m = d.signals.metrics;
  const a = d.signals.items.list.find((x) => x.slug === 'cart-tax');
  assert.ok(a.leadCost > 0 && a.agentCost > 0 && a.cost === a.leadCost + a.agentCost, 'item cost = its lead turns + its runs');
  assert.equal(a.runs, 1);
  assert.equal(a.state.round, 2, 'an Edit of the item JSON is replayed on its last full text');
  assert.equal(m.items, 3);
  assert.equal(m.itemsWithState, 3, 'Write, replayed Edit and heredoc each give a state');
  assert.equal(m.bashItemWrites, 1, 'a shell write of an item skips the post-write hook');
  assert.deepEqual([m.blockingQa, m.blockingSecurity, m.blockingReview, m.blockingDba], [1, 1, 0, 0]);
  assert.equal(m.reopenRatePct, 33);
  assert.equal(m.escapedBugs, 1, 'the backlog issue marked escaped');
  assert.equal(m.escapedBugsByFile, 1, 'fix-tax touches src/tax.js of cart-tax, closed 3 days before');
  assert.ok(m.boardDrift >= 1 && d.signals.board[0].problems.some((p) => p.kind === 'view-stale'));
  const md = renderDigest(d);
  assert.match(md, /\| tokensPerItem \| \d+ \|/);
  assert.match(md, /\| Plugin version\(s\) \| Items \|/);
  assert.match(md, /view-stale/);
});

// A minimal session of the current flow; `rows` follow the typed command.
const oneSession = (rows) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-one-'));
  write(path.join(root, 'projN', 'n1.jsonl'), [user('<command-name>/technical-team:run</command-name>\n<command-args>fix login</command-args>', at(2), { uuid: 'n-1' }), ...rows]);
  return collect({ root, now: NOW, days: 14, since: SINCE });
};

test('a command the orchestrator invokes with the Skill tool counts as a command, not as an unknown skill', () => {
  const d = oneSession([tool('Skill', { skill: 'technical-team:run-kit' }, at(2)), tool('Skill', { skill: 'technical-team:fix' }, at(2))]);
  assert.deepEqual(d.signals.usage.commands, { run: 1, fix: 1 });
  assert.deepEqual(d.signals.usage.skills, { 'run-kit': 1 });
  assert.ok(!d.signals.neverUsed.includes('commands/fix'));
  assert.ok(!d.signals.list.some((x) => x.id === 'unknown-skills'));
});

test('escaped bugs: issues marked `escaped` in a story or the backlog, by Write or Edit, once per issue ID', () => {
  const iss = (id) => ({ id, title: 'VAT off', type: 'bug', status: 'open', escaped: 'CART' });
  const edit = (new_string, old_string = 'x') => tool('Edit', { file_path: '/w/app/.team/backlog.json', old_string, new_string }, at(2));
  const d = oneSession([
    tool('Write', { file_path: '/w/app/.team/backlog.json', content: JSON.stringify({ ...emptyBacklog(), issues: [iss('I8'), { ...iss('I9'), escaped: undefined }] }) }, at(2)),
    tool('Write', { file_path: '/w/app/.team/stories/I7.json', content: JSON.stringify({ v: 2, key: 'I7', issues: [iss('I7')] }) }, at(2)),
    edit(JSON.stringify([iss('I8'), iss('I10')], null, 2)), // I8 again
    edit('"status": "open", "escaped": "CART"', '"status": "open"'), // names no issue: still counted
  ]);
  assert.deepEqual(d.signals.items.escapes.map((e) => e.id).slice(0, 3).sort(), ['I10', 'I7', 'I8']);
  assert.equal(d.signals.metrics.escapedBugs, 4);
});

test('guard: each refusal guard.mjs writes today is counted under its rule', () => {
  const src = fs.readFileSync(path.join(REPO, 'plugins/team/hooks/guard.mjs'), 'utf8') + fs.readFileSync(path.join(REPO, 'plugins/team/tools/team-state.mjs'), 'utf8');
  const cases = [
    ['board-view', 'TASKS.md is generated from .team/stories/*.json and .team/backlog.json; write those', 'is generated from .team/stories/*.json and .team/backlog.json; write those'],
    ['board-write', 'stories/Z9.json refused:\n- v must be 2', '} refused:\\n- '],
    ['board-write', 'backlog.json would not be valid JSON (Unexpected end).', ' would not be valid JSON ('],
    ['board-shell', 'the board (.team/stories/, backlog.json and its views) is written with Write or Edit, so', 'the board (.team/stories/, backlog.json and its views) is written with Write or Edit'],
    ['builder-spawn', ".team/stories/CART.json has no contract.out: name at least one thing near the request that will not be done before a builder's spawn", "that will not be done before a builder's spawn"],
    ['no-proceed', 'CART-T1: nothing is built before the user has seen it. Show the tickets', 'nothing is built before the user has seen it'],
    ['no-proceed', 'the user has not seen this yet. Write nothing', 'the user has not seen this yet'],
    ['temp-patch', `${'TEAM-TEMP'}-PATCH left in the working tree (src/a.js:1).`, ' left in the working tree ('],
  ];
  for (const [rule, text, source] of cases) {
    assert.ok(src.includes(source), `guard text changed: ${source}`);
    const d = oneSession([tool('Write', {}, at(2), 'g'), result('g', `PreToolUse:Write hook error: technical-team: ${text}`, at(2), true)]);
    assert.ok(d.signals.list.some((x) => x.id === `guard-${rule}-orchestrator`), `${rule}: ${text}`);
  }
});
