// Tests for plugins/team/tools/team-state.mjs: the item schema, the STATE.md view and the spec rules,
// and that the workflows embed the same limits (they cannot import the module).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

test('workflows embed the same cap, statuses and limits as team-state.mjs', () => {
  const arr = (xs) => `[${xs.map((x) => `'${x}'`).join(', ')}]`;
  const bl = read('workflows/build-loop.js');
  assert.ok(bl.includes(`\nconst ROUND_CAP = ${ts.ROUND_CAP}\n`));
  assert.ok(bl.includes(`\nconst SEVERITIES = ${arr(ts.SEVERITIES)}\n`), 'severities');
  assert.ok(bl.includes(`\nconst CLOSED = ${arr(ts.CLOSED)}\n`), 'closed statuses');
  for (const w of ['review.js', 'release.js']) {
    const s = read(`workflows/${w}`);
    assert.ok(s.includes(`\nconst ROUND_CAP = ${ts.ROUND_CAP}\n`), `${w}: cap`);
    assert.ok(s.includes(`\nconst CLOSED = ${arr(ts.CLOSED)}\n`), `${w}: closed statuses`);
  }
  const c = read('workflows/compact.js');
  assert.ok(c.includes(`\nconst MAX_LINE = ${ts.LIMITS.line}\n`) && c.includes(`\nconst MAX_WORDS = ${ts.LIMITS.specWords}\n`), 'compact limits');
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
  assert.deepEqual([it.key, it.pipeline, it.round, it.workflows, it.status], ['CART', 'feature', 2, true, 'running']);
  assert.deepEqual(it.findings.map((f) => [f.id, f.by, f.status, f.blocking]), [['F1', 'code-reviewer', 'verified', true], ['F2', 'qa', 'fixed', true]]);
  assert.equal(it.findings[1].reopened, 1);
  assert.ok(it.findings[1].title.split(' ').length <= 8);
  ts.migrateTeam(team, { write: true });
  assert.deepEqual(ts.validateItem(JSON.parse(fs.readFileSync(path.join(team, 'items', 'cart-checkout.json'), 'utf8')), path.join(team, 'items', 'cart-checkout.json')), []);
  assert.ok(fs.existsSync(path.join(team, 'archive', 'cart-checkout', 'findings-0.32.md')), 'findings.md archived');
  assert.ok(fs.existsSync(path.join(team, 'archive', 'STATE-0.32.md')), 'old STATE.md kept in the archive');
  assert.match(fs.readFileSync(path.join(team, 'STATE.md'), 'utf8'), /Generated from[\s\S]*\| \[CART\] \[CHECKOUT\] \| CART \| cart-checkout \| feature · T1 \|/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('compact: a file still over the word budget after a cut is not done; a split under budget is', async () => {
  const body = read('workflows/compact.js').replace(/^export const meta/m, 'const meta');
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const runCompact = (verdict) => {
    const agent = async (_p, o) => (o.label.startsWith('rewrite:') ? { status: 'done', files: ['.team/spec.md'], handoff: 'h' } : verdict);
    const fn = new AsyncFunction('agent', 'parallel', 'pipeline', 'phase', 'log', 'args', body);
    return fn(agent, (fs) => Promise.all(fs.map((f) => f())), null, () => {}, () => {}, { files: [{ path: '.team/spec.md', owner: 'ba' }] });
  };
  const v = (o) => ({ wordsBefore: 5000, wordsAfter: 4500, maxFileWords: 4500, maxLine: 80, revisionHeadings: 0, lost: [], ...o });
  const over = await runCompact(v());
  assert.equal(over.status, 'stopped');
  assert.match(over.results[0].problems.join(' '), /a file of 4500 words \(max 4000\)/);
  assert.equal((await runCompact(v({ maxFileWords: 3000 }))).status, 'done', 'split parts may total more than the budget');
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
