// Tests for the technical-team plugin in plugins/team/.
// - Consistency: commands, agents, skills, templates and the .team/ layout
//   match each other and the README.
// - Manifests: plugin.json and marketplace.json carry homepage, repository and
//   the MIT license, and the marketplace points at the plugin folder.
// - Validate: `claude plugin validate --strict` on the plugin and the
//   marketplace (skipped when the claude CLI is not installed).
// Run from the repo root: npm test   (or: node --test tests/*.test.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_DIR = 'plugins/team';
const ROOT = path.join(REPO, PLUGIN_DIR);
const read = (p, base = ROOT) => fs.readFileSync(path.join(base, p), 'utf8').replace(/\r\n/g, '\n');
const json = (p, base = ROOT) => JSON.parse(read(p, base));
const list = (dir) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.md') ? [`${dir}/${e.name}`] : []);
const frontmatter = (p) => {
  const m = read(p).match(/^---\n([\s\S]*?)\n---/);
  assert.ok(m, `${p} has frontmatter`);
  return m[1];
};

const PIPELINES = ['feature', 'fix', 'infra', 'new', 'release', 'review', 'test'];
const COMMANDS = [...PIPELINES, 'control', 'retrospect', 'run', 'standup', 'triage'].sort();
const COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'cyan'];
const WORKERS = ['architect', 'ba', 'code-reviewer', 'dba', 'debugger', 'designer', 'developer', 'devops', 'pm', 'qa', 'retrospector', 'security', 'writer'].map((a) => `team-${a}`);
const AGENTS = [...WORKERS, 'team-orchestrator'].sort();
const SKILLS = ['control-center', 'plan', 'retrospect', 'run-kit', 'specialist-rules', 'test-process', 'triage-board'];
const TEMPLATE_DIRS = ['core'];
const DOCS = [...walk('commands'), ...walk('agents'), ...walk('skills'), ...walk('templates')];
const REPO_URL = 'https://github.com/Tuan-Quyen/technical-teams';

// The .team/ layout documented in the README; `<KEY>` is a placeholder.
const LAYOUT = [
  /^\.team\/?$/, /^\.team\/items\/$/, /^\.team\/stories\/(<KEY>\.json|\*\.json)?$/, /^\.team\/backlog\.json$/, /^\.team\/ISSUES\.md$/, /^\.team\/retrospect\/(<YYYY-MM-DD>\/((changes\.md|evidence\/?|drafts\/.*))?|\.gitignore)?$/, /^\.team\/TASKS\.md$/, /^\.team\/ARCHITECTURE\.md$/,
  /^\.team\/DESIGN\.md$/, /^\.team\/work\/(<KEY>\.md|<KEY>M1\.md|design-options\.html)?$/,
  /^\.team\/team\.json$/, /^\.team\/triage\/(board\.json|index\.html)?$/, /^\.team\/control\/(events\.jsonl|config\.json|server\.json|main\.json|inbox\/|report\.txt)?$/, /^\.team\/archive\/((dropped\/)?<KEY>\.md|<sprint>\.jsonl|v1\/)?$/,
];

test('command, agent and skill sets are exactly the documented ones', () => {
  assert.deepEqual(list('commands'), COMMANDS);
  assert.deepEqual(list('agents'), AGENTS);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'skills')).sort(), SKILLS);
});

test('every command has a description, an argument-hint and uses $ARGUMENTS', () => {
  for (const c of COMMANDS) {
    const fm = frontmatter(`commands/${c}.md`);
    assert.match(fm, /^description: ".+"$/m, `${c}: description`);
    assert.match(fm, /^argument-hint: ".+"$/m, `${c}: argument-hint`);
    assert.match(read(`commands/${c}.md`), /\$ARGUMENTS/, `${c}: uses $ARGUMENTS`);
  }
});

test('every command runs per run-kit §2, which routes to every pipeline and points at the orchestrator', () => {
  const kit = read('skills/run-kit/SKILL.md');
  for (const c of COMMANDS.filter((x) => x !== 'run')) assert.match(read(`commands/${c}.md`), /Load `technical-team:run-kit` and run this per its §2 \*Running a pipeline\*/, `${c}: runs per run-kit §2`);
  assert.match(read('commands/run.md'), /agents\/team-orchestrator\.md/, 'run hands the request to the orchestrator');
  for (const c of PIPELINES) assert.match(kit, new RegExp(`\\| \`${c}[\` ]`), `run-kit §2 routes to ${c}`);
  assert.match(kit, /^### Running a pipeline$/m, 'run-kit holds the shared pipeline rules');
  assert.match(kit, /follow `\$\{CLAUDE_PLUGIN_ROOT\}\/agents\/team-orchestrator\.md` §3–§6/, 'run-kit §2 points at the orchestrator');
  assert.match(read('agents/team-orchestrator.md'), /pick the row of its §2 table/, 'the orchestrator classifies with run-kit §2');
});

test('every agent has name = file name, a description and a model', () => {
  for (const a of AGENTS) {
    const fm = frontmatter(`agents/${a}.md`);
    assert.match(fm, new RegExp(`^name: ${a}$`, 'm'), `${a}: name`);
    assert.match(fm, /^description: .+$/m, `${a}: description`);
    const desc = fm.match(/^description: (.+)$/m)[1];
    assert.ok(desc.startsWith('"') || !/: /.test(desc), `${a}: a description with ": " must be quoted, or the YAML frontmatter breaks`);
    assert.match(fm, /^model: (sonnet|opus|haiku|inherit)$/m, `${a}: model`);
  }
});

test('an agent description is its job role and when to use it, never its procedure', () => {
  for (const a of AGENTS) {
    const desc = frontmatter(`agents/${a}.md`).match(/^description: "(.+)"$/m)?.[1] ?? '';
    assert.match(desc, /^[A-Z][^:.]+: expert in .+\. Use PROACTIVELY (for|when|whenever) .+\.$/, `${a}: "<Role>: expert in <field>. Use PROACTIVELY <when>."`);
    assert.doesNotMatch(desc, /\.team|`|→|PASS|FAIL|Handoff|Verdict|\b(gates?|tickets?|story|spawns?)\b/, `${a}: steps, files and statuses belong in the agent's own sections`);
    assert.ok(desc.split(/\s+/).length <= 45, `${a}: ≤45 words`);
  }
});

test('no agent has a tools allowlist, so project MCP tools and skills reach it', () => {
  for (const a of AGENTS) {
    const fm = frontmatter(`agents/${a}.md`);
    assert.doesNotMatch(fm, /^tools:/m, `${a}: use disallowedTools, not a tools allowlist`);
    const deny = fm.match(/^disallowedTools: (.+)$/m)?.[1].split(/,\s*/) ?? [];
    assert.ok(!deny.some((t) => t.startsWith('mcp__') || t === 'Skill'), `${a}: does not block MCP tools or skills`);
  }
  assert.match(read('agents/team-orchestrator.md'), /mcp__/, 'orchestrator names MCP tools in briefs');
});

test('the orchestrator finds project agents and briefs them with the team rules', () => {
  const orchestrator = read('agents/team-orchestrator.md');
  assert.match(orchestrator, /Glob `\.claude\/agents\/\*\.md`/, 'orchestrator lists project agents at start');
  assert.match(orchestrator, /### Project specialists/, 'orchestrator has a Project specialists section');
  for (const mode of ['replace', 'consult']) assert.match(orchestrator, new RegExp(`\\*\\*${mode}\\*\\*`), `orchestrator defines mode ${mode}`);
  const kit = read('skills/run-kit/SKILL.md');
  assert.match(kit, /\*\*Project specialists\*\*/, 'run-kit roster mentions project specialists');
  assert.match(kit, /\*\*Briefing a project specialist\*\*/, 'run-kit has the specialist brief');
});

test('every agent has a color, and the run-kit roster shows the same one', () => {
  const kit = read('skills/run-kit/SKILL.md');
  for (const a of AGENTS) {
    const color = frontmatter(`agents/${a}.md`).match(/^color: (\w+)$/m)?.[1];
    assert.ok(COLORS.includes(color), `${a}: color is one of ${COLORS.join(', ')}`);
    const row = kit.split('\n').find((l) => l.startsWith(`| \`${a}\` |`));
    assert.ok(row, `${a}: has a row in the run-kit roster`);
    assert.equal(row.split('|')[2].trim(), color, `${a}: roster color matches frontmatter`);
  }
});

test('every specialist lists what it writes and preloads the one shared rules skill', () => {
  const rules = read('skills/specialist-rules/SKILL.md');
  assert.match(rules, /### Handoff/, 'shared rules hold the handoff');
  assert.match(rules, /Never commit or push/, 'shared rules forbid commit and push');
  for (const a of WORKERS) {
    const s = read(`agents/${a}.md`);
    const fm = frontmatter(`agents/${a}.md`);
    assert.match(s, /\n## Writes\n/, `${a}: has a Writes section`);
    assert.doesNotMatch(fm, /run-kit/, `${a}: does not preload run-kit`);
    assert.match(fm, /^skills: \["technical-team:specialist-rules"\]$/m, `${a}: preloads specialist-rules`);
    assert.doesNotMatch(s, /### Handoff/, `${a}: no copy of the handoff block (it lives in specialist-rules)`);
  }
  assert.doesNotMatch(frontmatter('agents/team-orchestrator.md'), /specialist-rules/, 'the orchestrator does not preload specialist rules');
});

test('run-kit covers roster, pipelines, brief, workspace and handoff only', () => {
  const kit = read('skills/run-kit/SKILL.md');
  const sections = [...kit.matchAll(/^## \d+\. (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(sections, ['Roster', 'Pipelines', 'Writing a brief', 'Workspace `.team/`', 'Handoff']);
  for (const a of AGENTS) assert.ok(kit.includes(`| \`${a}\` |`), `roster lists ${a}`);
  for (const c of COMMANDS) assert.ok(kit.includes(`| \`${c}`), `run-kit lists command ${c}`);
  assert.doesNotMatch(kit, /claude --agent|main session/, 'run-kit does not prescribe how the orchestrator is launched');
  // The core stays short; detail lives in references the core names, each read only when its step comes up.
  const refs = fs.readdirSync(path.join(ROOT, 'skills/run-kit/references')).sort();
  assert.deepEqual(refs, ['intake.md', 'qa-loop.md', 'roles.md', 'workspace.md']);
  for (const r of refs) assert.match(kit, new RegExp(`\\| \`${r.replace('.', '\\.')}\` \\(§`), `run-kit's map names ${r}`);
});

test('every skill file stays under 150 lines; longer content goes to a reference', () => {
  for (const f of DOCS.filter((d) => d.startsWith('skills/') && d.endsWith('.md'))) {
    const n = read(f).split('\n').length - (read(f).endsWith('\n') ? 1 : 0);
    assert.ok(n < 150, `${f}: ${n} lines`);
  }
});

test('the board: stories and backlog are the truth, the views are generated, statuses are the hooks\'', () => {
  const kit = read('skills/run-kit/SKILL.md');
  assert.match(kit, /^### Orchestrating without the orchestrator$/m, 'run-kit covers direct orchestration');
  assert.match(frontmatter('skills/run-kit/SKILL.md'), /spawning team agents yourself/, 'run-kit loads for direct orchestration');
  assert.match(kit, /Spawned agents never write run state or statuses \(specialist-rules\)/);
  assert.match(kit, /Story: <KEY>[^\n]*Ticket: <<KEY>-T<n>/, 'the brief carries the lines the hooks read');
  assert.match(read('agents/team-orchestrator.md'), /You write only `\.team\/stories\/<KEY>\.json` plan fields/);
  assert.match(read('skills/run-kit/references/workspace.md'), /\| `TASKS\.md`, `ISSUES\.md` \| views, generated on every board write \| nobody: a write is refused \|/);
  assert.match(read('skills/specialist-rules/SKILL.md'), /- Verdict: PASS \| FAIL \| PASS \(not run: <checks>\)/, 'gates end with the line the hook reads');
  for (const f of DOCS) {
    assert.doesNotMatch(read(f), /\.team\/STATE\.md|team-state\.mjs (audit|tickets)|standup tidy|Est \(d\)/, `${f}: no 0.43 board`);
    assert.doesNotMatch(read(f), /write[^\n]*`?(\.team\/)?(TASKS|ISSUES)\.md`?[^\n]*(row|section|column)/i, `${f}: nobody writes a view`);
  }
});

test('a block\'s parent step is the step of the parent that runs it', () => {
  for (const block of ['review', 'test', 'infra', 'release']) {
    const section = read(`commands/${block}.md`).split('## As a step\n')[1].split('\n## ')[0];
    for (const row of section.split('\n').filter((l) => /^\| `/.test(l))) {
      for (const [, parent, step] of row.split('|')[2].matchAll(/`([a-z]+)` (\d+)/g)) {
        const line = read(`commands/${parent}.md`).split('\n').find((l) => l.startsWith(`| ${step} |`)) || '';
        assert.ok(line.includes(`technical-team:${block}\``), `${block}: ${parent} step ${step} runs it`);
      }
    }
  }
});

test('every referenced agent, skill and plugin file exists', () => {
  for (const f of DOCS) {
    const s = read(f);
    for (const [, name] of s.matchAll(/technical-team:(team-[a-z-]+)/g)) assert.ok(AGENTS.includes(name), `${f}: missing agent ${name}`);
    for (const [, name] of s.matchAll(/technical-team:([a-z]+-[a-z-]+)`/g)) {
      if (!name.startsWith('team-')) assert.ok(SKILLS.includes(name), `${f}: missing skill ${name}`);
    }
    for (const [, p] of s.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([A-Za-z0-9_./-]+\.md)/g)) {
      assert.ok(fs.existsSync(path.join(ROOT, p)), `${f}: missing ${p}`);
    }
  }
});

test('templates are grouped by type, and every template is used', () => {
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'templates')).sort(), TEMPLATE_DIRS, 'only type folders at the top');
  const have = walk('templates').map((p) => p.slice('templates/'.length)).sort();
  const named = new Set();
  for (const f of [...walk('agents'), ...walk('commands')]) {
    for (const [, t] of read(f).matchAll(/\}\/templates\/([A-Za-z/-]+\.md)/g)) named.add(t);
  }
  assert.deepEqual([...named].sort(), have);
});

test('every .team/ path fits the documented layout', () => {
  for (const f of DOCS) {
    for (const [p] of read(f).matchAll(/\.team\/[A-Za-z0-9<>_*.\/-]*/g)) {
      const clean = p.replace(/[.,]+$/, '').replace(/\*\*$/, '');
      assert.ok(LAYOUT.some((re) => re.test(clean)), `${f}: ${clean} is not in the layout`);
    }
  }
});

test('README lists every command, and only those', () => {
  const cmds = [...read('README.md', REPO).matchAll(/^\| `\/technical-team:([a-z-]+)` \|/gm)].map((m) => m[1]);
  assert.deepEqual([...new Set(cmds)].sort(), COMMANDS);
});

test('README counts, blocked-tools table and template tree match the plugin', () => {
  const readme = read('README.md', REPO);
  const count = (re) => Number(readme.match(re)?.[1]);
  assert.equal(count(/\*\*(\d+) agent chuyên môn\*\*/), WORKERS.length, 'specialist count');
  assert.equal(count(/\*\*(\d+) lệnh\*\*/), COMMANDS.length, 'command count');
  const templates = walk('templates').map((p) => p.slice('templates/'.length)).sort();
  assert.equal(count(/\*\*(\d+) template\*\*/), templates.length, 'template count');

  // Template tree: `├── core/   A.md · B.md`, one line per type folder.
  const tree = readme.match(/```\ntemplates\/\n([\s\S]*?)```/);
  assert.ok(tree, 'README has the templates/ tree');
  const listed = [...tree[1].matchAll(/^[├└]── ([a-z]+)\/\s+(.+)$/gm)]
    .flatMap(([, dir, files]) => files.split('·').map((f) => `${dir}/${f.trim()}`)).sort();
  assert.deepEqual(listed, templates, 'templates/ tree');

  // Blocked-tools table: `| \`team-x\` · \`team-y\` | \`Bash\`, \`NotebookEdit\` (note) | ✅ |`; "không" = none.
  const rows = [...readme.matchAll(/^\| (`team-[a-z-]+`(?: · `team-[a-z-]+`)*) \| ([^|]+) \| ✅ \|$/gm)];
  const documented = {};
  for (const [, agents, blocked] of rows) {
    const tools = blocked.trim().startsWith('không') ? [] : [...blocked.matchAll(/`([A-Za-z_]+)`/g)].map((m) => m[1]).sort();
    for (const [, a] of agents.matchAll(/`(team-[a-z-]+)`/g)) documented[a] = tools;
  }
  assert.deepEqual(Object.keys(documented).sort(), WORKERS, 'every specialist is in the blocked-tools table once');
  for (const a of WORKERS) {
    const actual = (frontmatter(`agents/${a}.md`).match(/^disallowedTools: (.+)$/m)?.[1] ?? '')
      .split(',').map((t) => t.trim()).filter(Boolean).sort();
    assert.deepEqual(documented[a], actual, `${a}: README blocked tools vs disallowedTools`);
  }
});

test('nothing points at removed machinery', () => {
  const gone = [/team-hr/, /agent-kit/, /W-NNN/, /OPS_HANDOFF/, /\bG[1-4]\b/, /\/technical-team:docs\b/, /Phiếu bàn giao/, /CLAUDE_PLUGIN_ROOT\}\/(hooks|config|scripts|workflows)/,
    /qa-lines/, /plan-tickets/, /build-loop/, /board[- ]sync/i, /Workflow opt-in/, /Workflow tool/];
  for (const f of DOCS) for (const re of gone) assert.doesNotMatch(read(f), re, `${f} still mentions ${re}`);
});

test('plugin.json and marketplace.json carry homepage, repository and the MIT license', () => {
  const plugin = json('.claude-plugin/plugin.json');
  assert.equal(plugin.name, 'technical-team');
  assert.equal(plugin.license, 'MIT');
  assert.equal(plugin.repository, REPO_URL);
  assert.match(plugin.homepage, new RegExp(`^${REPO_URL}`));
  assert.match(read('LICENSE', REPO), /^MIT License/, 'repo ships the license text');

  const market = json('.claude-plugin/marketplace.json', REPO);
  const entry = market.plugins.find((p) => p.name === plugin.name);
  assert.ok(entry, 'marketplace lists the plugin');
  assert.equal(entry.source, `./${PLUGIN_DIR}`);
  assert.equal(entry.license, 'MIT');
  assert.equal(entry.repository, REPO_URL);
  assert.equal(entry.homepage, plugin.homepage);
});

const claude = spawnSync('claude', ['--version'], { shell: true, encoding: 'utf8' });
const hasClaude = claude.status === 0;

for (const target of [PLUGIN_DIR, '.claude-plugin/marketplace.json']) {
  test(`claude plugin validate --strict ${target}`, { skip: !hasClaude && 'claude CLI not installed' }, () => {
    const r = spawnSync('claude', ['plugin', 'validate', target, '--strict'], { cwd: REPO, shell: true, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  });
}

test('one flow, no tiers: run-kit holds the flow and its triggers; feature and fix take gate flags', () => {
  const kit = read('skills/run-kit/SKILL.md');
  assert.match(kit, /^### The flow$/m);
  for (const k of ['Intake', 'Checks', 'Gates, once, in parallel']) assert.match(kit, new RegExp(`\\*\\*${k}`), `the flow names ${k}`);
  for (const c of ['feature', 'fix']) assert.match(frontmatter(`commands/${c}.md`), /argument-hint: ".*\+<gate>/, `${c}: +gate flag`);
  for (const f of DOCS) assert.doesNotMatch(read(f), /--small|--tier|(?<!-)\bT[012]\b(?!-)|pre-check|reports\/<slug>|arbiter/, `${f}: no tiers, pre-check, report files or arbiter`);
});

test('CI is never a default, and the test level is one rule in one place', () => {
  const row = (f, k) => read(f).split('\n').find((l) => l.startsWith(k));
  assert.doesNotMatch(read('commands/new.md'), /\bCI\b/);
  assert.doesNotMatch(row('commands/infra.md', '| `ship` |'), /\bCI\b/);
  assert.match(read('agents/team-devops.md'), /CI only when the user asked for it/);
  assert.deepEqual(DOCS.filter((f) => /^\*\*Just enough tests\*\*/m.test(read(f))), ['skills/specialist-rules/SKILL.md']);
  for (const a of ['developer', 'code-reviewer', 'qa']) assert.match(read(`agents/team-${a}.md`), /specialist-rules \*Just enough tests\*/, a);
  assert.match(read('commands/new.md'), /one go for the plan, one pick for the look, nothing else before the build/);
});
