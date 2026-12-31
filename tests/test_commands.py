"""The plugin in plugins/team/ agrees with itself and the README.
- Consistency: commands, agents, skills, templates and the .team/ layout.
- Manifests: plugin.json and marketplace.json carry homepage, repository and the MIT license.
- Validate: `claude plugin validate --strict` on the plugin and the marketplace (skipped without the claude CLI)."""
import os
import re
import shutil
import subprocess
from os.path import isfile, join
from unittest import skipUnless

from support import REPO, ROOT, Case, load, main
from support import read as slurp

PLUGIN_DIR = 'plugins/team'
REPO_URL = 'https://github.com/Tuan-Quyen/technical-teams'
PIPELINES = ['feature', 'fix', 'infra', 'new', 'release', 'review', 'test']
COMMANDS = sorted([*PIPELINES, 'control', 'retrospect', 'run', 'standup', 'triage'])
COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'cyan']
WORKERS = [f'team-{a}' for a in ('architect', 'ba', 'code-reviewer', 'dba', 'debugger', 'designer', 'developer', 'devops', 'pm', 'qa', 'retrospector', 'security', 'writer')]
AGENTS = sorted([*WORKERS, 'team-orchestrator'])
SKILLS = ['control-center', 'plan', 'retrospect', 'run-kit', 'specialist-rules', 'test-process', 'triage-board']
TEMPLATE_DIRS = ['core']

# The .team/ layout documented in the README; `<KEY>` is a placeholder.
LAYOUT = [re.compile(rx + r'\Z') for rx in (
    r'\.team/?', r'\.team/items/', r'\.team/stories/(<KEY>\.json|\*\.json)?', r'\.team/backlog\.json', r'\.team/ISSUES\.md', r'\.team/retrospect/(<YYYY-MM-DD>/((changes\.md|evidence/?|drafts/.*))?|\.gitignore)?',
    r'\.team/TASKS\.md', r'\.team/ARCHITECTURE\.md', r'\.team/DESIGN\.md', r'\.team/work/(<KEY>\.md|<KEY>M1\.md|design-options\.html)?', r'\.team/team\.json', r'\.team/triage/(board\.json|index\.html)?',
    r'\.team/control/(events\.jsonl|config\.json|server\.json|main\.json|inbox/|report\.txt)?', r'\.team/archive/((dropped/)?<KEY>\.md|<sprint>\.jsonl|v1/)?')]


def read(p, base=ROOT):
    return slurp(join(base, p))


def names(folder):
    return sorted(f[:-3] for f in os.listdir(join(ROOT, folder)) if f.endswith('.md'))


def walk(top):
    """Every .md under a folder of the plugin, as a path from the plugin's root."""
    return sorted(join(d, f)[len(ROOT) + 1:].replace(os.sep, '/') for d, _, files in os.walk(join(ROOT, top)) for f in files if f.endswith('.md'))


DOCS = [*walk('commands'), *walk('agents'), *walk('skills'), *walk('templates')]


def frontmatter(p):
    m = re.match(r'---\n([\s\S]*?)\n---', read(p))
    assert m, f'{p} has frontmatter'
    return m[1]


def first(rx, s, default=''):
    m = re.search(rx, s, re.M)
    return m[1] if m else default


class Commands(Case):
    def test_command_agent_and_skill_sets_are_exactly_the_documented_ones(self):
        self.eq(names('commands'), COMMANDS)
        self.eq(names('agents'), AGENTS)
        self.eq(sorted(os.listdir(join(ROOT, 'skills'))), SKILLS)

    def test_every_command_has_a_description_an_argument_hint_and_uses_arguments(self):
        for c in COMMANDS:
            fm = frontmatter(f'commands/{c}.md')
            self.match(fm, r'(?m)^description: ".+"$', f'{c}: description')
            self.match(fm, r'(?m)^argument-hint: ".+"$', f'{c}: argument-hint')
            self.assertIn('$ARGUMENTS', read(f'commands/{c}.md'), f'{c}: uses $ARGUMENTS')

    def test_every_command_runs_per_run_kit_2_which_routes_to_every_pipeline_and_points_at_the_orchestrator(self):
        kit = read('skills/run-kit/SKILL.md')
        for c in COMMANDS:
            if c != 'run':
                self.match(read(f'commands/{c}.md'), r'Load `technical-team:run-kit` and run this per its §2 \*Running a pipeline\*', f'{c}: runs per run-kit §2')
        self.match(read('commands/run.md'), r'agents/team-orchestrator\.md', 'run hands the request to the orchestrator')
        for c in PIPELINES:
            self.match(kit, rf'\| `{c}[` ]', f'run-kit §2 routes to {c}')
        self.match(kit, r'(?m)^### Running a pipeline$', 'run-kit holds the shared pipeline rules')
        self.assertIn('follow `${CLAUDE_PLUGIN_ROOT}/agents/team-orchestrator.md` §3–§6', kit, 'run-kit §2 points at the orchestrator')
        self.match(read('agents/team-orchestrator.md'), r'pick the row of its §2 table', 'the orchestrator classifies with run-kit §2')

    def test_every_agent_has_name_equal_to_its_file_a_description_and_a_model(self):
        for a in AGENTS:
            fm = frontmatter(f'agents/{a}.md')
            self.match(fm, rf'(?m)^name: {a}$', f'{a}: name')
            desc = first(r'^description: (.+)$', fm)
            self.ok(desc, f'{a}: description')
            self.ok(desc.startswith('"') or ': ' not in desc, f'{a}: a description with ": " must be quoted, or the YAML frontmatter breaks')
            self.match(fm, r'(?m)^model: (sonnet|opus|haiku|inherit)$', f'{a}: model')

    def test_an_agent_description_is_its_job_role_and_when_to_use_it_never_its_procedure(self):
        for a in AGENTS:
            desc = first(r'^description: "(.+)"$', frontmatter(f'agents/{a}.md'))
            self.match(desc, r'^[A-Z][^:.]+: expert in .+\. Use PROACTIVELY (for|when|whenever) .+\.$', f'{a}: "<Role>: expert in <field>. Use PROACTIVELY <when>."')
            self.no_match(desc, r'\.team|`|→|PASS|FAIL|Handoff|Verdict|\b(gates?|tickets?|story|spawns?)\b', f"{a}: steps, files and statuses belong in the agent's own sections")
            self.ok(len(desc.split()) <= 45, f'{a}: ≤45 words')

    def test_no_command_or_skill_blocks_the_model_from_invoking_it_so_pipelines_can_chain(self):
        for f in DOCS:
            self.no_match(read(f), r'disable-model-invocation', f)

    def test_a_command_or_skill_description_says_what_it_does_never_its_procedure(self):
        for f, most in [*((f'commands/{c}.md', 20) for c in COMMANDS), *((f'skills/{k}/SKILL.md', 40) for k in SKILLS)]:
            desc = first(r'^description: "(.+)"$', frontmatter(f))
            self.ok(desc, f'{f}: quoted description')
            self.no_match(desc, r'→|∥|team-(?!state)[a-z]+', f'{f}: the steps and agents are in the file')
            self.ok(len(desc.split()) <= most, f'{f}: ≤{most} words')

    def test_no_agent_has_a_tools_allowlist_so_project_mcp_tools_and_skills_reach_it(self):
        for a in AGENTS:
            fm = frontmatter(f'agents/{a}.md')
            self.no_match(fm, r'(?m)^tools:', f'{a}: use disallowedTools, not a tools allowlist')
            deny = re.split(r',\s*', first(r'^disallowedTools: (.+)$', fm))
            self.ok(not any(t.startswith('mcp__') or t == 'Skill' for t in deny), f'{a}: does not block MCP tools or skills')
        self.match(read('agents/team-orchestrator.md'), r'mcp__', 'orchestrator names MCP tools in briefs')

    def test_the_orchestrator_finds_project_agents_and_briefs_them_with_the_team_rules(self):
        orchestrator, kit = read('agents/team-orchestrator.md'), read('skills/run-kit/SKILL.md')
        self.match(orchestrator, r'Glob `\.claude/agents/\*\.md`', 'orchestrator lists project agents at start')
        self.match(orchestrator, r'### Project specialists', 'orchestrator has a Project specialists section')
        for mode in ('replace', 'consult'):
            self.match(orchestrator, rf'\*\*{mode}\*\*', f'orchestrator defines mode {mode}')
        self.match(kit, r'\*\*Project specialists\*\*', 'run-kit roster mentions project specialists')
        self.match(kit, r'\*\*Briefing a project specialist\*\*', 'run-kit has the specialist brief')

    def test_every_agent_has_a_color_and_the_run_kit_roster_shows_the_same_one(self):
        kit = read('skills/run-kit/SKILL.md').split('\n')
        for a in AGENTS:
            color = first(r'^color: (\w+)$', frontmatter(f'agents/{a}.md'))
            self.assertIn(color, COLORS, f'{a}: color')
            row = next((line for line in kit if line.startswith(f'| `{a}` |')), None)
            self.ok(row, f'{a}: has a row in the run-kit roster')
            self.eq(row.split('|')[2].strip(), color, f'{a}: roster color matches frontmatter')

    def test_every_specialist_lists_what_it_writes_and_preloads_the_one_shared_rules_skill(self):
        rules = read('skills/specialist-rules/SKILL.md')
        self.match(rules, r'### Handoff', 'shared rules hold the handoff')
        self.match(rules, r'Never commit or push', 'shared rules forbid commit and push')
        for a in WORKERS:
            s, fm = read(f'agents/{a}.md'), frontmatter(f'agents/{a}.md')
            self.match(s, r'\n## Writes\n', f'{a}: has a Writes section')
            self.no_match(fm, r'run-kit', f'{a}: does not preload run-kit')
            self.match(fm, r'(?m)^skills: \["technical-team:specialist-rules"\]$', f'{a}: preloads specialist-rules')
            self.no_match(s, r'### Handoff', f'{a}: no copy of the handoff block (it lives in specialist-rules)')
        self.no_match(frontmatter('agents/team-orchestrator.md'), r'specialist-rules', 'the orchestrator does not preload specialist rules')

    def test_run_kit_covers_roster_pipelines_brief_workspace_and_handoff_only(self):
        kit = read('skills/run-kit/SKILL.md')
        self.eq(re.findall(r'^## \d+\. (.+)$', kit, re.M), ['Roster', 'Pipelines', 'Writing a brief', 'Workspace `.team/`', 'Handoff'])
        for a in AGENTS:
            self.assertIn(f'| `{a}` |', kit, f'roster lists {a}')
        for c in COMMANDS:
            self.assertIn(f'| `{c}', kit, f'run-kit lists command {c}')
        self.no_match(kit, r'claude --agent|main session', 'run-kit does not prescribe how the orchestrator is launched')
        # The core stays short; detail lives in references the core names, each read only when its step comes up.
        refs = sorted(os.listdir(join(ROOT, 'skills/run-kit/references')))
        self.eq(refs, ['intake.md', 'qa-loop.md', 'roles.md', 'workspace.md'])
        for r in refs:
            self.assertIn(f'| `{r}` (§', kit, f"run-kit's map names {r}")

    # Words, not lines: a line cap rewards long lines, and context is paid in words.
    def test_every_skill_file_stays_under_2500_words_longer_content_goes_to_a_reference(self):
        for f in DOCS:
            if f.startswith('skills/'):
                n = len(read(f).split())
                self.ok(n < 2500, f'{f}: {n} words')

    def test_the_board_stories_and_backlog_are_the_truth_the_views_are_generated_statuses_are_the_hooks(self):
        kit = read('skills/run-kit/SKILL.md')
        self.match(kit, r'(?m)^### Orchestrating without the orchestrator$', 'run-kit covers direct orchestration')
        self.match(frontmatter('skills/run-kit/SKILL.md'), r'spawning team agents yourself', 'run-kit loads for direct orchestration')
        self.match(kit, r'Spawned agents never write run state or statuses \(specialist-rules\)')
        self.match(kit, r'Story: <KEY>[^\n]*Ticket: <<KEY>-T<n>', 'the brief carries the lines the hooks read')
        self.match(read('agents/team-orchestrator.md'), r'You write only `\.team/stories/<KEY>\.json` plan fields')
        self.match(read('skills/run-kit/references/workspace.md'), r'\| `TASKS\.md`, `ISSUES\.md` \| views, generated on every board write \| nobody: a write is refused \|')
        self.match(read('skills/specialist-rules/SKILL.md'), r'- Verdict: PASS \| FAIL \| PASS \(not run: <checks>\)', 'gates end with the line the hook reads')
        for f in DOCS:
            self.no_match(read(f), r'\.team/STATE\.md|team_state\.py (audit|tickets)|standup tidy|Est \(d\)', f'{f}: no 0.43 board')
            self.no_match(read(f), r'(?i)write[^\n]*`?(\.team/)?(TASKS|ISSUES)\.md`?[^\n]*(row|section|column)', f'{f}: nobody writes a view')

    def test_a_blocks_parent_step_is_the_step_of_the_parent_that_runs_it(self):
        for block in ('review', 'test', 'infra', 'release'):
            section = read(f'commands/{block}.md').split('## As a step\n')[1].split('\n## ')[0]
            for row in section.split('\n'):
                for parent, step in re.findall(r'`([a-z]+)` (\d+)', row.split('|')[2]) if row.startswith('| `') else []:
                    line = next((x for x in read(f'commands/{parent}.md').split('\n') if x.startswith(f'| {step} |')), '')
                    self.assertIn(f'technical-team:{block}`', line, f'{block}: {parent} step {step} runs it')

    def test_every_referenced_agent_skill_and_plugin_file_exists(self):
        for f in DOCS:
            s = read(f)
            for name in re.findall(r'technical-team:(team-[a-z-]+)', s):
                self.assertIn(name, AGENTS, f'{f}: missing agent')
            for name in re.findall(r'technical-team:([a-z]+-[a-z-]+)`', s):
                self.ok(name.startswith('team-') or name in SKILLS, f'{f}: missing skill {name}')
            for p in re.findall(r'\$\{CLAUDE_PLUGIN_ROOT\}/([A-Za-z0-9_./-]+\.(?:md|py))', s):
                self.ok(isfile(join(ROOT, p)), f'{f}: missing {p}')

    def test_templates_are_grouped_by_type_and_every_template_is_used(self):
        self.eq(sorted(os.listdir(join(ROOT, 'templates'))), TEMPLATE_DIRS, 'only type folders at the top')
        named = {t for f in [*walk('agents'), *walk('commands')] for t in re.findall(r'\}/templates/([A-Za-z/-]+\.md)', read(f))}
        self.eq(sorted(named), [p[len('templates/'):] for p in walk('templates')])

    def test_every_team_path_fits_the_documented_layout(self):
        for f in DOCS:
            for p in re.findall(r'\.team/[A-Za-z0-9<>_*./-]*', read(f)):
                clean = re.sub(r'\*\*\Z', '', re.sub(r'[.,]+\Z', '', p))
                self.ok(any(rx.match(clean) for rx in LAYOUT), f'{f}: {clean} is not in the layout')

    def test_readme_lists_every_command_and_only_those(self):
        self.eq(sorted(set(re.findall(r'^\| `/technical-team:([a-z-]+)` \|', read('README.md', REPO), re.M))), COMMANDS)

    def test_readme_counts_blocked_tools_table_and_template_tree_match_the_plugin(self):
        readme, templates = read('README.md', REPO), [p[len('templates/'):] for p in walk('templates')]
        for rx, n in ((r'\*\*(\d+) agent chuyên môn\*\*', len(WORKERS)), (r'\*\*(\d+) lệnh\*\*', len(COMMANDS)), (r'\*\*(\d+) template\*\*', len(templates))):
            self.eq(first(rx, readme), str(n), rx)

        # Template tree: `├── core/   A.md · B.md`, one line per type folder.
        tree = re.search(r'```\ntemplates/\n([\s\S]*?)```', readme)
        self.ok(tree, 'README has the templates/ tree')
        self.eq(sorted(f'{d}/{f.strip()}' for d, files in re.findall(r'^[├└]── ([a-z]+)/\s+(.+)$', tree[1], re.M) for f in files.split('·')), templates, 'templates/ tree')

        # Blocked-tools table: `| \`team-x\` · \`team-y\` | \`Bash\`, \`NotebookEdit\` (note) | ✅ |`; "không" = none.
        documented = {}
        for agents, blocked in re.findall(r'^\| (`team-[a-z-]+`(?: · `team-[a-z-]+`)*) \| ([^|]+) \| ✅ \|$', readme, re.M):
            tools = [] if blocked.strip().startswith('không') else sorted(re.findall(r'`([A-Za-z_]+)`', blocked))
            documented.update((a, tools) for a in re.findall(r'`(team-[a-z-]+)`', agents))
        self.eq(sorted(documented), WORKERS, 'every specialist is in the blocked-tools table once')
        for a in WORKERS:
            actual = first(r'^disallowedTools: (.+)$', frontmatter(f'agents/{a}.md')).split(',')
            self.eq(documented[a], sorted(t.strip() for t in actual if t.strip()), f'{a}: README blocked tools vs disallowedTools')

    def test_nothing_points_at_removed_machinery(self):
        gone = [r'team-hr', r'agent-kit', r'W-NNN', r'OPS_HANDOFF', r'\bG[1-4]\b', r'/technical-team:docs\b', r'Phiếu bàn giao', r'CLAUDE_PLUGIN_ROOT\}/(hooks|config|scripts|workflows)',
                r'qa-lines', r'plan-tickets', r'build-loop', r'(?i)board[- ]sync', r'Workflow opt-in', r'Workflow tool', r'\.mjs\b']
        for f in DOCS:
            for rx in gone:
                self.no_match(read(f), rx, f)

    def test_plugin_json_and_marketplace_json_carry_homepage_repository_and_the_mit_license(self):
        plugin = load(join(ROOT, '.claude-plugin/plugin.json'))
        self.eq([plugin[k] for k in ('name', 'license', 'repository')], ['technical-team', 'MIT', REPO_URL])
        self.ok(plugin['homepage'].startswith(REPO_URL))
        self.match(read('LICENSE', REPO), r'^MIT License', 'repo ships the license text')
        entry = next(p for p in load(join(REPO, '.claude-plugin/marketplace.json'))['plugins'] if p['name'] == plugin['name'])
        self.eq([entry[k] for k in ('source', 'license', 'repository', 'homepage')], [f'./{PLUGIN_DIR}', 'MIT', REPO_URL, plugin['homepage']])

    @skipUnless(shutil.which('claude'), 'claude CLI not installed')
    def test_claude_plugin_validate_strict(self):
        for target in (PLUGIN_DIR, '.claude-plugin/marketplace.json'):
            r = subprocess.run([shutil.which('claude'), 'plugin', 'validate', target, '--strict'], cwd=REPO, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding='utf-8', timeout=120)
            self.eq(r.returncode, 0, f'{target}\n{r.stdout}')

    def test_one_flow_no_tiers_run_kit_holds_the_flow_and_its_triggers_feature_and_fix_take_gate_flags(self):
        kit = read('skills/run-kit/SKILL.md')
        self.match(kit, r'(?m)^### The flow$')
        for k in ('Intake', 'Checks', 'Gates, once, in parallel'):
            self.match(kit, rf'\*\*{k}', f'the flow names {k}')
        for c in ('feature', 'fix'):
            self.match(frontmatter(f'commands/{c}.md'), r'argument-hint: ".*\+<gate>', f'{c}: +gate flag')
        for f in DOCS:
            self.no_match(read(f), r'--small|--tier|(?<!-)\bT[012]\b(?!-)|pre-check|reports/<slug>|arbiter', f'{f}: no tiers, pre-check, report files or arbiter')

    def test_ci_is_never_a_default_and_the_test_level_is_one_rule_in_one_place(self):
        ship = next(line for line in read('commands/infra.md').split('\n') if line.startswith('| `ship` |'))
        self.no_match(read('commands/new.md'), r'\bCI\b')
        self.no_match(ship, r'\bCI\b')
        self.match(read('agents/team-devops.md'), r'CI only when the user asked for it')
        self.eq([f for f in DOCS if re.search(r'^\*\*Just enough tests\*\*', read(f), re.M)], ['skills/specialist-rules/SKILL.md'])
        for a in ('developer', 'code-reviewer', 'qa'):
            self.match(read(f'agents/team-{a}.md'), r'specialist-rules \*Just enough tests\*', a)
        self.match(read('commands/new.md'), r'one go for the plan, one pick for the look, nothing else before the build')


if __name__ == '__main__':
    main()
