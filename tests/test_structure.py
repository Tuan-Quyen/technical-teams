"""Document format of plugins/team: every agent, command, skill and reference follows the section skeleton of its type
(CLAUDE.md § Document format)."""
import os
import re
from os.path import isdir, join

from support import ROOT, Case, main
from support import read as slurp

AGENT = ['Inputs', 'Before you start', 'Work', 'Done when', 'Stop and report', 'Writes', 'Never']
METHOD = ['When to load', 'Principles', 'Method', 'Done when', 'References']
METHOD_SKILLS = ['control-center', 'plan', 'retrospect', 'test-process', 'triage-board']
# Blocks run alone or as a step of a parent pipeline (run-kit §2 Composing commands); only they have `## As a step`.
BLOCKS = ['fix', 'infra', 'release', 'review', 'standup', 'test']


def read(p):
    return slurp(join(ROOT, p))


def md(folder):
    return sorted(f for f in os.listdir(join(ROOT, folder)) if f.endswith('.md'))


def body(s):
    return re.sub(r'```[\s\S]*?```', '', re.sub(r'\A---\n[\s\S]*?\n---\n', '', s))


def h2(s):
    return re.findall(r'^## (.+)$', body(s), re.M)


def h1(s):
    return re.findall(r'^# (.+)$', body(s), re.M)


class Structure(Case):
    def test_agents_have_one_title_a_bold_mission_line_then_the_agent_sections_in_order(self):
        for f in md('agents'):
            s = read(f'agents/{f}')
            self.eq(len(h1(s)), 1, f'{f}: one H1')
            self.match(body(s), r'(?m)^# .+\n\n\*\*.+', f'{f}: bold mission line under the title')
            self.eq(h2(s), AGENT, f'{f}: sections')
            if f != 'team-orchestrator.md':
                self.match(s, r'preloaded `technical-team:specialist-rules`', f'{f}: points at the shared rules')

    def test_commands_title_is_the_slash_command_then_when_to_use_as_a_step_for_blocks_steps_done_when(self):
        for f in md('commands'):
            s, name = read(f'commands/{f}'), f[:-3]
            self.eq(h1(s), [f'/technical-team:{name}'], f'{f}: title')
            self.eq(h2(s), ['When to use', *(['As a step'] if name in BLOCKS else []), 'Steps', 'Done when'], f'{f}: sections')
            if name != 'run':
                self.match(s, r'\n## Steps\n\n\| # \| Step \| Agent[^|]*\| Gate / verify \|', f'{f}: steps table')

    def test_method_skills_have_when_to_load_principles_method_done_when_references(self):
        for k in METHOD_SKILLS:
            s = read(f'skills/{k}/SKILL.md')
            self.eq(h2(s), METHOD, f'{k}: sections')
            items = re.split(r'(?m)^### ', body(s).split('\n## Principles\n')[1].split('\n## Method\n')[0])[1:]
            self.ok(len(items) >= 3, f'{k}: at least three principles')
            for p in items:
                title = p.split('\n')[0]
                self.match(p, r'\A\d\. .+\n\n\*\*.+\*\*\n', f'{k}: "{title}" opens with a bold rule')
                self.match(p, r'\nTest: .+', f'{k}: "{title}" ends with a Test line')
            for f in os.listdir(join(ROOT, 'skills', k, 'references')):
                self.assertIn(f'`{f}`', s, f'{k}: References lists {f}')

    def test_specialist_rules_holds_the_four_principles_once_and_run_kit_opens_with_when_to_load(self):
        rules = read('skills/specialist-rules/SKILL.md')
        self.eq(h2(rules), ['When to load', 'Principles', 'Writes — `.team/` spec rules', 'Tools', 'Handoff'])
        self.eq(re.findall(r'^### (\d\. .+)$', rules, re.M), ['1. Think before you work', '2. Simplicity first', '3. Surgical changes', '4. Goal-driven'])
        self.eq(len(re.findall(r'^Test: ', rules, re.M)), 4, 'each principle ends with a Test line')
        for f in md('agents'):
            self.no_match(read(f'agents/{f}'), r'(?m)^### \d\. (Think|Simplicity|Surgical|Goal)', f'{f}: no copy of the principles')
        kit = h2(read('skills/run-kit/SKILL.md'))
        self.eq((kit[0], kit[-1]), ('When to load', 'References'))

    def test_every_skill_reference_opens_with_its_title_and_a_used_by_read_when_line(self):
        for k in os.listdir(join(ROOT, 'skills')):
            folder = join(ROOT, 'skills', k, 'references')
            for f in os.listdir(folder) if isdir(folder) else []:
                lines = slurp(join(folder, f)).split('\n')
                self.match(lines[0], r'^# ', f'{k}/{f}: title')
                self.match(lines[2], r'^> Used by: .+ · Read when: .+', f'{k}/{f}: Used by · Read when')

    def test_blocks_have_a_table_of_modes_and_every_mode_a_command_uses_is_one_the_block_defines(self):
        modes = {}
        for b in BLOCKS:
            s = read(f'commands/{b}.md')
            sec = body(s).split('\n## As a step\n')[1].split('\n## ')[0]
            self.match(sec, r'(?m)^\| Mode \| Parent step \| Runs \| Hands back \|$', f'{b}: As a step table')
            modes[b] = re.findall(r'^\| `([\w-]+)` \|', sec, re.M)
            self.ok(modes[b], f'{b}: at least one mode')
            self.match(s, r'(?m)^- As a step[^\n]*$', f'{b}: Done when says what a step hands back')
        uses = 0
        for f in md('commands'):
            for block, mode in re.findall(r'Skill `technical-team:([\w-]+)` \(as a step: ([\w-]+)\)', read(f'commands/{f}')):
                uses += 1
                self.assertIn(block, BLOCKS, f'{f}: {block} is not a block')
                self.assertIn(mode, modes[block], f'{f}: {block} has no mode {mode}')
        self.ok(uses >= 10, 'parents compose blocks')
        for p in ('feature', 'new'):
            self.match(read(f'commands/{p}.md'), r'Skill `technical-team:review` \(as a step: gate\)', f'{p}: composes review')
        self.match(read('skills/run-kit/SKILL.md'), r'\*\*Composing commands\*\*', 'run-kit §2 holds the composition rule')


if __name__ == '__main__':
    main()
