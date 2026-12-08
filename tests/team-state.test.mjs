// Tests for plugins/team/tools/team-state.mjs: the item schema, the STATE.md view and the spec rules,
// and that the workflows embed the same limits (they cannot import the module).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from '../plugins/team/tools/team-state.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins/team');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const item = (o = {}) => ({ v: 1, slug: 'add-format', key: 'CART', title: 'Add formatCents helper', pipeline: 'feature', tier: 'T0', step: 'build', status: 'running', next: 'Build T1', round: 0, findings: [], ...o });
const f1 = (o = {}) => ({ id: 'F1', title: 'x', by: 'qa', severity: 'major', blocking: false, status: 'open', ...o });

test('a minimal item is valid; every limit is enforced', () => {
  assert.deepEqual(ts.validateItem(item()), []);
  assert.deepEqual(ts.validateItem(item(), '/p/.team/items/add-format.json'), []);
  const bad = {
    'file name': [item(), '/p/.team/items/other.json'],
    'title: ≤8 words': [item({ title: 'one two three four five six seven eight nine' })],
    'next: the next action': [item({ next: 'word '.repeat(31) })],
    'tier: one of': [item({ tier: 'T9' })],
    'round: QA-Fix round': [item({ round: -1 })],
    'id F<n>': [item({ findings: [f1({ id: 'CART-B1' })] })],
    'needs test': [item({ findings: [f1({ blocking: true, test: '' })] })],
    'detail ≤40': [item({ findings: [f1({ severity: 'minor', detail: 'w '.repeat(41) })] })],
    'needs challenge': [item({ findings: [f1({ status: 'challenged' })] })],
    'challenge ≤40': [item({ findings: [f1({ status: 'challenged', challenge: 'w '.repeat(41) })] })],
    'history: not part': [item({ history: [] })],
    'notes: ≤5': [item({ notes: ['a', 'b', 'c', 'd', 'e', 'f'] })],
  };
  assert.deepEqual(ts.validateItem(item({ findings: [f1({ status: 'challenged', challenge: 'AC2 says before tax' })] })), [], 'a challenged finding with its evidence');
  for (const [msg, [it, file]] of Object.entries(bad)) assert.ok(ts.validateItem(it, file).some((e) => e.includes(msg)), `rejects: ${msg}`);
});

test('the STATE.md view: open items only, blocked at the cap, questions and notes', () => {
  const blocked = item({ slug: 'fix-a', pipeline: 'fix', tier: 'T1', round: 3, findings: [f1({ id: 'F2', title: 'Still fails', blocking: true, status: 'reopened', test: 't' })], questions: [{ q: 'Defer F2?', options: 'yes / no → no' }], notes: ['branch x not merged'] });
  const v = ts.renderState([item(), blocked, item({ slug: 'closed', status: 'done' })]);
  assert.match(v, /Generated from `\.team\/items\/\*\.json`/);
  assert.match(v, /\| \[FIX\] \[A\] \| CART \| fix-a \| fix · T1 \| build \| blocked \(cap\) \| 3 of 3 \| F2 \|/);
  assert.match(v, /- \[FIX\] \[A\]: Defer F2\? \(yes \/ no → no\)/);
  assert.match(v, /- \[FIX\] \[A\]: branch x not merged/);
  assert.doesNotMatch(v, /closed/);
  assert.ok(v.split('\n').every((l) => l.length <= 300));
  assert.equal(ts.isBlocked(blocked), true);
});

test('labels: [AREA] [FEATURE] from the slug or the area field; the view groups an area', () => {
  assert.equal(ts.itemLabel(item({ slug: 'cart-checkout' })), '[CART] [CHECKOUT]');
  assert.equal(ts.itemLabel(item({ slug: 'banner-carousel', area: 'STORE' })), '[STORE] [BANNER-CAROUSEL]');
  assert.equal(ts.itemLabel(item({ slug: 'store-paging', area: 'STORE' })), '[STORE] [PAGING]');
  assert.equal(ts.itemLabel(item({ slug: 'cart' })), '[CART]');
  assert.ok(ts.validateItem(item({ area: 'store' })).some((e) => e.startsWith('area:')));
  assert.deepEqual(ts.validateItem(item({ area: 'USER-AUTH' })), []);
  const v = ts.renderState([item({ slug: 'store-paging' }), item({ slug: 'cart-change' }), item({ slug: 'banner', area: 'STORE' })]);
  const order = v.split('\n').filter((l) => /^\| \[/.test(l)).map((l) => l.split(' | ')[0]);
  assert.deepEqual(order, ['| [CART] [CHANGE]', '| [STORE] [BANNER]', '| [STORE] [PAGING]']);
});

test('deriveKey: readable, never taken, never a digit suffix', () => {
  const taken = new Set();
  const keys = ['cart-checkout', 'cart-charges', 'cart-chosen', 'store-banner'].map((s) => { const k = ts.deriveKey(s, taken); taken.add(k); return k; });
  assert.deepEqual(keys, ['CART', 'CARTCH', 'CARCHO', 'STOR']);
  assert.equal(ts.deriveKey('cart', taken), null, 'nothing free → no invented key');
  assert.equal(ts.deriveKey('2fa-setup'), 'FA2');
});

test('spec rules ignore fenced code, catch revision headings and long lines', () => {
  assert.deepEqual(ts.specProblems('# A\n\n## Decision log\n\n- 2026-11-21 · keep X · because Y\n'), []);
  assert.equal(ts.specProblems('## Revised plan (r2)\n').length, 1);
  assert.equal(ts.specProblems('### Round 3 changes\n').length, 1);
  assert.equal(ts.specProblems('```\n## Round 3\n```\n').length, 0);
  assert.match(ts.specProblems(`${'x'.repeat(301)}\n`)[0], /301 chars/);
});

test('migrate: a 0.32 workspace (STATE.md § QA-Fix state + findings.md) becomes valid items, dry run first', async () => {
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-mig-'));
  const team = path.join(dir, '.team');
  fs.mkdirSync(path.join(team, 'reports', 'cart-checkout'), { recursive: true });
  fs.writeFileSync(path.join(team, 'STATE.md'), [
    '# Team state', '', '## Active work', '',
    '| Slug | Key | Pipeline | Step | Agent | Ticket | Files in use | Status | Workflows | Next step |',
    '|---|---|---|---|---|---|---|---|---|---|',
    '| cart-checkout | CART | feature | 8 — test | team-qa | CART-T2 | src/cart.js | running | yes | Retest CART-B2 after the fix |',
    '', '## QA-Fix state', '', '| Slug | Key | Fix rounds | Last bug no. | Review fixes |', '|---|---|---|---|---|', '| cart-checkout | CART | 2 | 2 | 0 |', '',
  ].join('\n'));
  const tracker = [
    { id: 'CART-B1', origin: 'CODE_REVIEW', sourceId: 'CART-R1', status: 'VERIFIED', severity: 'major', blocking: true, title: 'Negative quantity accepted by addItem', file: 'src/cart.js', line: 4, history: [] },
    { id: 'CART-B2', origin: 'QA', sourceId: 'CART-Q1', status: 'FIXED_PENDING_RETEST', severity: 'critical', blocking: false, leadBlocking: true, title: 'Total wrong at full discount for every cart in the store', file: 'src/cart.js', line: 11, evidence: 'node --test test/cart.test.js', history: [{ round: 1, event: 'reopened' }] },
  ];
  fs.writeFileSync(path.join(team, 'reports', 'cart-checkout', 'findings.md'), `# findings\n\n## Tracker data\n\n\`\`\`json\n${JSON.stringify(tracker, null, 2)}\n\`\`\`\n`);
  const dry = ts.migrateTeam(team);
  assert.equal(dry.items.length, 1);
  assert.equal(fs.existsSync(path.join(team, 'items')), false, 'dry run writes nothing');
  const it = dry.items[0];
  assert.deepEqual([it.key, it.pipeline, it.round, it.status], ['CART', 'feature', 2, 'running']);
  assert.deepEqual(it.findings.map((f) => [f.id, f.by, f.status, f.blocking]), [['F1', 'code-reviewer', 'fixed', true], ['F2', 'qa', 'fixed', true]]);
  assert.equal(it.findings[1].reopened, 1);
  assert.ok(it.findings[1].title.split(' ').length <= 8);
  ts.migrateTeam(team, { write: true });
  assert.deepEqual(ts.validateItem(JSON.parse(fs.readFileSync(path.join(team, 'items', 'cart-checkout.json'), 'utf8')), path.join(team, 'items', 'cart-checkout.json')), []);
  assert.ok(fs.existsSync(path.join(team, 'archive', 'cart-checkout', 'findings-0.32.md')), 'findings.md archived');
  assert.ok(fs.existsSync(path.join(team, 'archive', 'STATE-0.32.md')), 'old STATE.md kept in the archive');
  assert.match(fs.readFileSync(path.join(team, 'STATE.md'), 'utf8'), /Generated from[\s\S]*\| \[CART\] \[CHECKOUT\] \| CART \| cart-checkout \| feature · T1 \|/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('migrate: an item finding `verified` (before 0.42.2) becomes `fixed`; the schema rejects `verified`', async () => {
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-verified-'));
  const team = path.join(dir, '.team');
  fs.mkdirSync(path.join(team, 'items'), { recursive: true });
  const file = path.join(team, 'items', 'add-format.json');
  fs.writeFileSync(file, JSON.stringify(item({ findings: [f1({ status: 'verified' })] })));
  assert.ok(ts.validateItem(JSON.parse(fs.readFileSync(file, 'utf8'))).some((e) => e.includes('status one of')), 'verified rejected');
  assert.ok(!ts.CLOSED.includes('verified'));
  assert.deepEqual(ts.migrateTeam(team).notes, ['add-format: F1 verified → fixed']);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).findings[0].status, 'verified', 'dry run writes nothing');
  ts.migrateTeam(team, { write: true });
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(after.findings[0].status, 'fixed');
  assert.deepEqual(ts.validateItem(after, file), []);
  assert.ok(fs.existsSync(path.join(team, 'STATE.md')), 'STATE.md re-rendered');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('migrate: derived keys never collide, still read as the slug, and are never invented', async () => {
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-key-'));
  const team = path.join(dir, '.team');
  fs.mkdirSync(team, { recursive: true });
  fs.writeFileSync(path.join(team, 'STATE.md'), [
    '# Team state', '', '## Active work', '',
    '| Slug | Key | Pipeline | Step | Status | Next step |', '|---|---|---|---|---|---|',
    '| cart-checkout | – | feature | build | running | Build |',
    '| cart-charges | – | feature | build | running | Build |',
    '| cart-chosen | CARTCH2 | feature | build | running | Build |',
    '| other | CARCHA | feature | build | running | Build |',
    '| ab | – | feature | build | running | Build |',
    '| ab-x | AB | feature | build | running | Build |', '',
  ].join('\n'));
  const res = ts.migrateTeam(team);
  const keys = Object.fromEntries(res.items.map((i) => [i.slug, i.key]));
  assert.deepEqual(keys, { 'cart-checkout': 'CART', 'cart-charges': 'CARTCH', 'cart-chosen': 'CARCHO', other: 'CARCHA', 'ab-x': 'AB' });
  assert.ok(res.notes.some((n) => /^ab: not migrated: every key from its slug is taken/.test(n)), 'no invented key');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('audit: closed sections, orphan risks, an ended sprint, closed or orphan issues, a legacy STATE.md, a stale item', async () => {
  const os = await import('node:os');
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tt-audit-')), '.team');
  fs.mkdirSync(path.join(dir, 'items'), { recursive: true });
  const live = item({ slug: 'cart-checkout', key: 'CART' });
  fs.writeFileSync(path.join(dir, 'items', 'cart-checkout.json'), JSON.stringify(live));
  fs.writeFileSync(path.join(dir, 'items', 'old-work.json'), JSON.stringify(item({ slug: 'old-work', key: 'OLD' })));
  const now = Date.parse('2026-12-01T00:00:00Z');
  fs.utimesSync(path.join(dir, 'items', 'old-work.json'), new Date(now - 20 * 86400000), new Date(now - 20 * 86400000));
  fs.utimesSync(path.join(dir, 'items', 'cart-checkout.json'), new Date(now), new Date(now));
  fs.writeFileSync(path.join(dir, 'STATE.md'), '# Team state\n\n| Slug | Next step |\n|---|---|\n');
  fs.writeFileSync(path.join(dir, 'TASKS.md'), [
    '# Task board', '', '## Sprints', '', 'Current: **S2** · 2026-11-20 → 2026-11-27 · goal: x · capacity 5d', '',
    '## [CART] [CHECKOUT] cart-checkout · CART — Checkout', '', '| Ticket | Status |', '|---|---|', '| CART-T1 | doing |', '',
    '## [PAY] [REFUND] pay-refund · PAY — Refund', '', 'Done: PAY-T1..T3 (3d)', '',
    '## Risks', '', '| Risk | Summary | Owner | Source | Status |', '|---|---|---|---|---|',
    '| R1 | Refund timeout | developer | PAY-T2 | open |', '| R2 | Cart race | developer | cart-checkout#F1 | open |',
    '| R3 | Old leak | developer | pay-refund#F4 | closed |', '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'ISSUES.md'), [
    'Next ID: I5', '', '| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |', '|---|---|---|---|---|---|---|---|---|',
    '| I1 | Total off | bug | major | P1 | CART | open | user | cart-checkout |', '| I2 | Refund twice | bug | major | P2 | PAY | in-progress | user | pay-refund |',
    '| I3 | Slow list | debt | minor | P3 | PAY | open | pay-refund#F2 | pay-refund |', '| I4 | Typo | bug | trivial | P3 | UI | fixed | user | – |', '',
  ].join('\n'));
  const ps = ts.auditTeam(dir, { now });
  const kinds = ps.map((p) => `${p.file} ${p.kind}`).sort();
  assert.deepEqual(kinds, ['ISSUES.md closed-issue', 'ISSUES.md orphan-issue', 'ISSUES.md stale-link', 'STATE.md legacy-state', 'TASKS.md closed-section', 'TASKS.md orphan-risk', 'TASKS.md sprint-ended', 'items/old-work.json stale-item'].sort());
  assert.match(ps.find((p) => p.kind === 'orphan-risk').text, /^R1 open/, 'only the open risk of the closed item; R2 is the live item, R3 closed');
  assert.match(ps.find((p) => p.kind === 'closed-section').text, /pay-refund · PAY/);
  for (const p of ps) assert.ok(p.owner && p.fix && Number.isInteger(p.line), `${p.kind}: owner, fix and line`);
  fs.writeFileSync(path.join(dir, 'STATE.md'), ts.renderState([live]));
  fs.rmSync(path.join(dir, 'items', 'old-work.json'));
  assert.ok(!ts.auditTeam(dir, { now }).some((p) => ['legacy-state', 'stale-item'].includes(p.kind)), 'a generated STATE.md and fresh items pass');
  fs.writeFileSync(path.join(dir, 'items', 'pay-refund.json'), JSON.stringify(item({ slug: 'pay-refund', key: 'PAY', status: 'done' })));
  const cut = ts.auditTeam(dir, { now });
  assert.ok(cut.some((p) => p.kind === 'unclosed-item'), 'a done item left behind by an interrupted close is reported');
  assert.ok(cut.some((p) => p.kind === 'closed-section' && /pay-refund/.test(p.text)), 'a done item does not count as open: its section is still flagged');
});

test('audit after a tidy: a Closed items line keeps the item closed; an annotated status still counts; project risks stay', async () => {
  const os = await import('node:os');
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tt-audit2-')), '.team');
  fs.mkdirSync(path.join(dir, 'items'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'TASKS.md'), [
    '# Task board', '', '## Closed items', '', '- pay-refund (PAY, Refund flow): closed 2026-11-28', '- `cart-tax` · CART — Add VAT · Done CART-T1..T3 (3d)', '',
    '## Risks', '', '| Risk | Summary | Owner | Source | Status |', '|---|---|---|---|---|',
    '| R1 | Refund timeout | developer | qa r1 PAY-T2 | open (ISSUES I24) |', '| R2 | VAT rounding | developer | cart-tax#F2 | watching |',
    '| R3 | Worktree build | developer | project (still ships; PAY-T4) | open |', '',
  ].join('\n'));
  const ps = ts.auditTeam(dir).filter((p) => p.kind === 'orphan-risk').map((p) => p.text.split(' ')[0]);
  assert.deepEqual(ps, ['R1', 'R2'], 'R1 open with a note, R2 by slug from Closed items; R3 kept as a project risk');
  fs.appendFileSync(path.join(dir, 'TASKS.md'), `| R4 | ${'x'.repeat(300)} | pm | project | open |
> ${'y'.repeat(320)}
`);
  const long = ts.auditTeam(dir).filter((p) => p.kind === 'long-line');
  assert.equal(long.length, 1, 'a board row over the spec line limit is reported; template guidance (>) is not');
  assert.equal(long[0].owner, 'pm');
});

// TASKS.md text for the ticket check: rows [id, owner, files, deps, est, acs], a Parallel groups line, optional milestones.
const board = (rows, groups = '', { key = 'CART', ms = null } = {}) => [
  '# Task board', '', '## Sprints', '', 'Current: **S1**', '', `## [CART] [CHECKOUT] cart-checkout · ${key} — Checkout`, '',
  ...(ms ? [] : ['| Ticket | Summary | Owner | Files | Depends on | Est (d) | Agent time | Sprint | ACs |', '|---|---|---|---|---|---|---|---|---|']),
  ...rows.flatMap((r) => (typeof r === 'string' ? ['', r, '', '| Ticket | Summary | Owner | Files | Depends on | Est (d) | Agent time | Sprint | ACs |', '|---|---|---|---|---|---|---|---|---|']
    : [`| ${r[0]} | x | ${r[1] ?? 'developer'} | ${r[2] ?? 'src/a.js'} | ${r[3] ?? '–'} | ${r[4] ?? 1} | – | S1 | ${r[5] ?? 'CART-AC1'} |`])),
  '', ...(groups ? [`Parallel groups: ${groups}`] : []), '', '## Risks', '', '| Risk | Summary | Owner | Source | Status |', '|---|---|---|---|---|', '| R1 | x | pm | CART-T9 | open |', '',
].join('\n');
const rules = (text, o) => ts.checkTickets(text, o).map((i) => i.rule).sort();

test('ticket check: ids, owner role, files, ACs, estimates, dependencies, cycles, parallel-group overlap', () => {
  assert.deepEqual(rules(board([['CART-T1', 'developer', 'src/a.js'], ['CART-T2', 'dba', 'db/m1.sql'], ['CART-T3', 'devops', 'ci.yml', 'CART-T1, CART-T2', 0.5]], 'CART-T1 ∥ CART-T2; CART-T3')), [], 'clean board');
  assert.deepEqual(rules(board([['CART-T1', 'developer', 'src/a.js'], ['CART-T2', 'developer', './src/A.js']], 'CART-T1 ∥ CART-T2').replace('./src', 'src')), ['file-overlap'], 'same file in one group, any case');
  assert.deepEqual(rules(board([['CART-T1', 'developer', 'src/a'], ['CART-T2', 'developer', 'src/a/b.js']], 'CART-T1 ∥ CART-T2')), ['file-overlap'], 'a directory contains its files');
  assert.deepEqual(rules(board([['CART-T1', 'developer', 'src/ab.js'], ['CART-T2', 'developer', 'src/a/b.js']], 'CART-T1 ∥ CART-T2')), [], 'a name prefix is not a directory');
  assert.deepEqual(rules(board([['CART-T1', 'developer', 'src/a.js'], ['CART-T2', 'developer', 'src/a.js']], 'CART-T1; CART-T2')), [], 'same file in different groups');
  assert.deepEqual(rules(board([['CART-T1'], ['CART-T2', 'developer', 'b.js', 'CART-T1']], 'CART-T1 ∥ CART-T2')), ['dependency-order'], 'a dependency in the same group');
  assert.ok(rules(board([['CART-T1', 'developer', 'a.js', 'CART-T2'], ['CART-T2', 'developer', 'b.js', 'CART-T1']])).includes('cycle'), 'cycle');
  assert.deepEqual(rules(board([['CART-T1', 'developer', 'a.js', 'CART-T9']])), ['unknown-dependency'], 'unknown dependency');
  assert.deepEqual(rules(board([['CART-T1', 'developer', 'a.js', 'CART-T1']])), ['self-dependency'], 'self dependency');
  assert.deepEqual(rules(board([['T-1'], ['USER-T2'], ['CART-T0']])), ['id-format', 'id-format', 'id-format'], 'old, foreign and zero IDs');
  assert.deepEqual(rules(board([['CART-T1'], ['CART-T1', 'developer', 'b.js']])), ['unique-id'], 'duplicate id');
  assert.deepEqual(rules(board([['CART-T1', 'qa']])), ['role'], 'owner is not a builder role');
  assert.deepEqual(rules(board([['CART-T1', 'developer', '–']])), ['files'], 'no files');
  assert.deepEqual(rules(board([['CART-T1', 'developer', 'a.js', '–', 1, '–']])), ['acs'], 'no ACs');
  assert.deepEqual(rules(board([['CART-T1', 'developer', 'a.js', '–', 0]])), ['estimate'], 'zero estimate');
  assert.deepEqual(rules(board([['CART-T1', 'developer', 'a.js', '–', 1.3]])), ['estimate'], 'not in 0.5-day steps');
  assert.deepEqual(rules(board([['CART-T1', 'developer', 'a.js', '–', 3]])), ['estimate-split'], 'over 2d is split');
  assert.deepEqual(rules(board([['CART-T1']], 'CART-T1 ∥ CART-T7')), ['unknown-ticket'], 'a group names a ticket the table lacks');
  assert.deepEqual(rules(board(['### CART-M1 — skeleton', ['CART-T1', 'developer', 'a.js', 'CART-T2'], '### CART-M2 — more', ['CART-T2', 'developer', 'b.js']], '', { ms: true })), ['dependency-order'], 'a dependency in a later milestone');
  assert.deepEqual(rules(board([['CART-T1', 'qa']]), { key: 'USER' }), [], 'key limits the check to one section');
  assert.deepEqual(rules('# Task board\n\n## Risks\n\n| Risk | Status |\n|---|---|\n| R1 | open |\n'), [], 'a board without item sections');
});

test('item tickets: validated, rendered into STATE.md with their open blockers; TASKS.md has no Status column', () => {
  const it = item({ tier: 'T2', tickets: [{ id: 'CART-T1', status: 'done' }, { id: 'CART-T2', status: 'doing' }], findings: [f1({ blocking: true, test: 't.js::x', owner: 'CART-T2' })] });
  assert.deepEqual(ts.validateItem(it), []);
  assert.ok(ts.validateItem(item({ tickets: [{ id: 'USER-T1', status: 'done' }] }))[0].startsWith('tickets[0]: id'), 'foreign key');
  assert.ok(ts.validateItem(item({ tickets: [{ id: 'CART-T1', status: 'shipped' }] }))[0].startsWith('tickets[0]: status'), 'unknown status');
  const view = ts.renderState([it]);
  assert.match(view, /## Tickets\n\n- \[ADD\] \[FORMAT\]: CART-T1 done · CART-T2 doing \(F1\)/);
  assert.doesNotMatch(ts.renderState([item()]), /## Tickets/, 'no tickets, no section');
  assert.doesNotMatch(read('templates/core/TASKS.md'), /\| Status \|\n\|---\|---\|---\|---\|---\|---\|---\|---\|---\|---\|/, 'the ticket table has no Status column');
  assert.match(read('templates/core/TASKS.md'), /\| Ticket \| Summary \| Owner \| Files \| Depends on \| Est \(d\) \| Agent time \| Sprint \| ACs \|\n/);
});

test('close by hook: commits naming an open issue set it fixed <hash>; an item set done closes its tickets and rows', async () => {
  const os = await import('node:os');
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tt-close-')), '.team');
  fs.mkdirSync(path.join(dir, 'items'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'items', 'cart-checkout.json'), JSON.stringify(item({ slug: 'cart-checkout', key: 'CART', tickets: [{ id: 'CART-T1', status: 'doing' }] })));
  const rows = [
    'Next ID: I90', '', '| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |', '|---|---|---|---|---|---|---|---|---|',
    '| I3 | Total off | bug | major | P1 | CART | open | user | – |', '| I8 | Slow | debt | minor | P3 | UI | open | user | – |',
    '| I86 | Socket stale | bug | major | P2 | CHAT | new | user | – |', '| I9 | Busy | bug | major | P2 | CART | in-progress | user | cart-checkout |',
    '| I4 | Typo | bug | trivial | P3 | UI | wontfix | user | – |', '',
  ];
  fs.writeFileSync(path.join(dir, 'ISSUES.md'), rows.join('\n'));
  const commits = [
    { hash: 'a1', subject: 'fix(chat): drop stale socket (I86)' },
    { hash: 'b2', subject: 'fix(cart): rounding I3, I9, I4' },
    { hash: 'c3', subject: 'feat: I80 and I30 are other ids, I8x too' },
  ];
  assert.deepEqual(ts.closeByCommits(dir, commits), ['I3 closed by b2', 'I86 closed by a1'], 'word boundary; I9 belongs to an open item; I4 is already closed');
  const text = fs.readFileSync(path.join(dir, 'ISSUES.md'), 'utf8');
  assert.match(text, /\| I3 \|[^\n]*\| fixed b2 \|/);
  assert.match(text, /\| I8 \|[^\n]*\| open \|/);
  assert.match(text, /\| I4 \|[^\n]*\| wontfix \|/);
  assert.deepEqual(ts.closeByCommits(dir, commits), [], 'a second pass changes nothing');
  assert.deepEqual(ts.closeByCommits(dir, []), [], 'a commit without the ID is not seen');
  assert.ok(ts.auditTeam(dir).some((p) => p.kind === 'closed-issue' && /^I3 fixed/.test(p.text)), 'the audit reads `fixed <hash>` as closed');
  // The item set done: its tickets done and its rows fixed.
  fs.writeFileSync(path.join(dir, 'items', 'cart-checkout.json'), JSON.stringify(item({ slug: 'cart-checkout', key: 'CART', status: 'done', tickets: [{ id: 'CART-T1', status: 'doing' }] })));
  assert.deepEqual(ts.closeItem(dir, 'cart-checkout'), ['CART-T1 done', 'I9 closed by item cart-checkout']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'items', 'cart-checkout.json'), 'utf8')).tickets[0].status, 'done');
  assert.match(fs.readFileSync(path.join(dir, 'ISSUES.md'), 'utf8'), /\| I9 \|[^\n]*\| fixed \| user \| cart-checkout \|/);
  assert.deepEqual(ts.closeItem(dir, 'cart-checkout'), [], 'idempotent');
  assert.ok(!ts.TICKET_STATUSES.includes('review'), 'no review step');
});

test('driftTeam: board status vs items/*.json and git; a board in sync has none', () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'drift-'));
  const team = path.join(dir, '.team');
  fs.mkdirSync(path.join(team, 'items'), { recursive: true });
  const put = (f, s) => fs.writeFileSync(path.join(team, f), s);
  const live = item({ slug: 'cart-pay', key: 'CART', tickets: [{ id: 'CART-T1', status: 'done' }, { id: 'CART-T2', status: 'doing' }],
    findings: [f1({ blocking: true, test: 'test/cart.test.js::pays', owner: 'CART-T1' })] });
  put('items/cart-pay.json', JSON.stringify(live));
  put('items/old-fix.json', JSON.stringify(item({ slug: 'old-fix', key: 'OLD', status: 'done' })));
  put('STATE.md', 'hand edited\n');
  put('TASKS.md', '# Task board\n\n## [CART] [PAY] cart-pay · CART — Pay\n\n| Ticket | Summary |\n|---|---|\n| CART-T1 | a |\n| CART-T3 | c |\n');
  put('ISSUES.md', '| ID | Title | Status | Item |\n|---|---|---|---|\n| I1 | a | open | – |\n| I2 | b | in-progress | gone-item |\n| I3 | c | fixed abc1234 | – |\n| I4 | d | open | cart-pay |\n');
  const commits = [{ hash: 'def5678', subject: 'fix(cart): rounding (I1)' }, { hash: 'aaa0000', subject: 'chore: I4 prep' }];
  const kinds = ts.driftTeam(team, { commits, hasCommit: (h) => h === 'def5678' }).map((p) => p.kind).sort();
  assert.deepEqual(kinds, ['issue-open-committed', 'issue-unknown-hash', 'orphan-issue', 'state-stale', 'ticket-done-blocker', 'tickets-mismatch', 'unclosed-item']);

  // The same board, consistent: no drift.
  fs.rmSync(path.join(team, 'items', 'old-fix.json'));
  put('items/cart-pay.json', JSON.stringify({ ...live, tickets: [{ id: 'CART-T1', status: 'doing' }, { id: 'CART-T3', status: 'todo' }] }));
  put('ISSUES.md', '| ID | Title | Status | Item |\n|---|---|---|---|\n| I3 | c | fixed def5678 | – |\n| I4 | d | in-progress | cart-pay |\n');
  ts.renderTeam(team);
  assert.deepEqual(ts.driftTeam(team, { commits, hasCommit: (h) => h === 'def5678' }), []);
});
