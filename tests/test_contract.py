"""The public contract: only what users and existing projects depend on — plugin id, slash entry points, agent names,
.team/ paths and the handoff fields. Internals may change freely; a new public name is added to tests/contract.json."""
import os
import re
from os.path import exists, join

from support import REPO, ROOT, Case, load, main, read

CONTRACT = load(join(REPO, 'tests', 'contract.json'))
CHANGELOG = read(join(REPO, 'CHANGELOG.md')) if exists(join(REPO, 'CHANGELOG.md')) else ''
ALL_DOCS = '\n'.join(read(join(d, f)) for top in ('agents', 'commands', 'skills', 'templates') for d, _, files in os.walk(join(ROOT, top)) for f in files if f.endswith('.md'))

# What shipped in 0.31.0 and still exists. While in development a removed name is
# deleted from these lists and from tests/contract.json (no deprecated/removed entries).
V031_ENTRY = ['feature', 'fix', 'infra', 'new', 'release', 'review', 'run', 'test']
V031_AGENTS = [f'team-{a}' for a in ('architect', 'ba', 'code-reviewer', 'dba', 'debugger', 'designer', 'developer', 'devops', 'orchestrator', 'pm', 'qa', 'security', 'writer')]
V031_WORKSPACE = ['.team/TASKS.md', '.team/ARCHITECTURE.md', '.team/archive/']


def in_plugin(p):
    return exists(join(ROOT, p))


class Contract(Case):
    def section(self, name, frozen, section, resolves):
        for i in frozen:
            entry, what = section.get(i), f'{name} "{i}"'
            self.ok(entry, f'{what} shipped in 0.31.0 and must stay in tests/contract.json (mark it deprecated or removed instead of deleting it)')
            self.assertIn(entry['status'], ('stable', 'deprecated', 'removed'), f'{what}: unknown status')
            if entry['status'] == 'removed':
                self.ok(entry.get('since'), f'{what} removed: needs "since"')
                self.match(CHANGELOG, rf'Removed[\s\S]*{re.escape(i)}', f'{what} removed: CHANGELOG.md must list it under Removed')
                self.ok(not resolves(i), f'{what} is marked removed but still exists')
                continue
            self.ok(resolves(i), f"{what} is {entry['status']} but does not resolve")
            if entry['status'] == 'deprecated':
                self.ok(entry.get('since') and entry.get('replacement'), f'{what} deprecated: needs "since" and "replacement"')
                self.match(CHANGELOG, rf'Deprecated[\s\S]*{re.escape(i)}', f'{what} deprecated: CHANGELOG.md must list it under Deprecated')

    def test_plugin_and_marketplace_ids_are_unchanged(self):
        self.eq(load(join(ROOT, '.claude-plugin/plugin.json'))['name'], CONTRACT['plugin']['name'])
        market = load(join(REPO, '.claude-plugin/marketplace.json'))
        self.eq(market['name'], CONTRACT['plugin']['marketplace'])
        self.assertIn(CONTRACT['plugin']['name'], [p['name'] for p in market['plugins']], 'marketplace still lists the plugin')

    def test_every_0_31_0_slash_entry_point_resolves_as_a_command_or_a_skill(self):
        self.section('entry point', V031_ENTRY, CONTRACT['entryPoints'], lambda i: in_plugin(f'commands/{i}.md') or in_plugin(f'skills/{i}/SKILL.md'))

    def test_every_0_31_0_agent_name_resolves(self):
        self.section('agent', V031_AGENTS, CONTRACT['agents'], lambda i: in_plugin(f'agents/{i}.md'))

    def test_every_0_31_0_team_path_is_still_documented_and_tasks_md_is_the_resume_point(self):
        self.section('workspace path', V031_WORKSPACE, CONTRACT['workspace'], lambda p: p in ALL_DOCS)
        self.match(read(join(ROOT, 'commands/run.md')), r'TASKS\.md', 'run resumes from TASKS.md')
        for p in ('.team/stories/', '.team/backlog.json', '.team/work/', '.team/DESIGN.md'):
            self.assertIn(p, ALL_DOCS, f'{p} is documented')

    def test_the_handoff_keeps_its_status_values_and_evidence_field(self):
        for f in CONTRACT['briefLines']:
            self.ok(re.search(rf'\b{f}: <', ALL_DOCS), f'brief line "{f}:" is documented')
        for f in CONTRACT['handoff']['fields']:
            self.ok(re.search(f'- {f}:', ALL_DOCS), f'handoff field "{f}:" is documented')
        for v in CONTRACT['handoff']['statusValues']:
            self.ok(re.search(rf'Status: [^\n]*\b{v}\b', ALL_DOCS), f'handoff Status value "{v}" is documented')


if __name__ == '__main__':
    main()
