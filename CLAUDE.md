# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is — read first

**This repo builds the configuration of a technical agent team (a Claude Code plugin). It is NOT a product project.**

- The deliverable is prompts and config under `plugins/team/`, distributed through `.claude-plugin/marketplace.json`. "Building a feature" = changing how the team behaves, not writing application code.
- The `/technical-team:*` pipelines may run on this repo, but they come from the *installed* copy, which may differ from the source. The rules below still apply to what they change.
- `example/pomodoro-timer/` is a sample product the plugin built: evidence of its behaviour, not code to develop.
- Root `.team/` and `docs/` are gitignored local scratch. Never commit them.
- README and CHANGELOG stay in Vietnamese/English as they are; agent, skill and command prompts are in English.

## Commands

Python ≥ 3.9, standard library only: nothing to install, and nothing newer than 3.9 in the code. CI (`.github/workflows/plugin.yml`) runs the tests.

```bash
python3 -m unittest discover -s tests      # all tests + claude plugin validate --strict when the CLI is on PATH
python3 tests/test_hooks.py                # one file
python3 tests/test_<file>.py -k <pattern>  # some tests of it
claude plugin validate plugins/team --strict && claude plugin validate .claude-plugin/marketplace.json --strict
claude --plugin-dir plugins/team           # dogfood the working copy; /reload-plugins after edits
```

## Architecture

```
plugins/team/
├── agents/      team-orchestrator + 13 specialists, one role each
├── commands/    7 pipelines (feature fix review test infra release new) + run, triage, standup, retrospect, control
├── skills/      run-kit (orchestrator's reference) · specialist-rules (preloaded by every specialist) ·
│                methods: plan, test-process, triage-board, control-center, retrospect
├── hooks/       guard.py: the rules that need code
├── tools/       team_state.py: board schema, state machine, triggers, views, CLI; shared by hook, orchestrator, miner, tests
└── templates/   files the agents fill in the target project's .team/
```

Read the source before you change a part; do not restate it here:

| Topic | Its home |
|---|---|
| the flow, triggers, gates, *Proceed*, briefs | `skills/run-kit/SKILL.md` |
| intake · fix rounds · who decides | `skills/run-kit/references/` `intake.md` · `qa-loop.md` · `roles.md` |
| `.team/` files, story JSON, statuses, issues, CLI | `skills/run-kit/references/workspace.md` |
| rules, handoff and test level of every specialist | `skills/specialist-rules/SKILL.md` |
| what the hook refuses, moves and reports | header of `hooks/guard.py` |

Design decisions to keep:

- **One flow, one path**: no tiers or lanes, no Workflow-tool scripts. The orchestrator runs in the main session (subagents cannot spawn subagents) and calls agents only by trigger.
- **The board is JSON; hooks move statuses on events**, never an agent and never a commit. `TASKS.md` and `ISSUES.md` are generated views.
- **The user sees everything before it is written**: one go for the plan, one pick for a new look, and each fix round asks again.
- **Three hand-written files** in a target project (`work/<KEY>.md`, `ARCHITECTURE.md`, `DESIGN.md`). A new kind needs an answer to "which agent does what wrong without it?". Their sections live in `templates/core/` and in `PARTS` of `team_state.py`: change both.
- **An agent is called for its judgement**, not because a file is its own: small settled edits are the orchestrator's.
- **Just enough tests** is the only level, never a setting. CI only when the user asks.
- **QA is dev-test.** Comprehensive testing (exploratory, UX/a11y, test plans, wide regression) belongs to the separate `tester-teams` plugin: do not add it back.
- **One home per rule**: shared by pipelines → run-kit §2; shared by specialists → `specialist-rules`; one role's → its agent file. Everything else points there.
- **Hook = only rules that need code.** A guard error must exit 0 (never block work).
- **Agents declare no `tools` allowlist**, so they inherit project MCP servers and skills; `disallowedTools` removes only what the role must not do.
- **No `disable-model-invocation`** on a command or skill: pipelines chain by themselves.
- **Colors** live in agent frontmatter `color:`, mirrored in the run-kit roster; no personas.

## Document format

Every prompt file follows the skeleton of its type (checked by `tests/test_structure.py`). Write into the section it belongs to; do not add sections.

| Type | Skeleton |
|---|---|
| Agent | `# <Role>` · bold one-line mission · `## Inputs` · `## Before you start` · `## Work` (numbered) · `## Done when` · `## Stop and report` · `## Writes` · `## Never` |
| Command | `# /technical-team:<name>` · request + run-kit line · `## When to use` · `## As a step` (blocks only: `\| Mode \| Parent step \| Runs \| Hands back \|`) · `## Steps` (`\| # \| Step \| Agent \| Gate / verify \|`) · `## Done when` |
| Method skill | `# <skill> — purpose` · `## When to load` · `## Principles` (`### n. title` → bold rule → bullets → `Test:`) · `## Method` · `## Done when` · `## References` |
| Reference | `# <title>` · `> Used by: <role> · Read when: <step>` · its sections |

`description` says what it does and when to use it, never its procedure (checked by test):

```
agent    <Role>: expert in <field>. Use PROACTIVELY <when>.      ≤45 words
command  one sentence                                            ≤20 words
skill    one sentence. Load for/before <when>.                   ≤40 words
```

Style, for every `.md` under `plugins/team/`:

- One step = one line that says what to do: `**Verb** — the action. → verify: <check>`. Branches go in sub-bullets: `<condition> → <action>`.
- A command, format, schema, field list, mapping or flow goes in a fenced block, never described in words.
- A table cell is short; what needs a sentence goes in a bullet under the table.
- Aim for ≤300 characters a line. Skill files stay under 2,500 words (checked by test).
- Keep prompts short: orchestrator context per run is a tracked metric; move detail into a reference loaded on demand.
- The four working principles live once, in `specialist-rules`; an agent states only what is specific to its role.

## Rules when changing the plugin

- **Still in development: remove outright.** No deprecated/removed entries, migration lines or compat fallbacks; drop the name from `tests/contract.json` and the `V031_*` lists in `tests/test_contract.py` too.
- **Add, rename or remove** a command, agent, skill or template → update `tests/contract.json`, the lists in `tests/test_commands.py` and the tables in `README.md`.
- **Release** = bump `version` in `plugins/team/.claude-plugin/plugin.json` + a `CHANGELOG.md` entry (with a Breaking section when it applies).
- **No behaviour evals.** Code is covered by the tests; a prompt change is checked by dogfooding the working copy and measured with `/technical-team:retrospect`.
- Keep files LF.
- **README images stay in sync, in the same change.** Never hand-edit the PNGs in `.github/assets/`; re-run `/demo-studio:art README.md` (slug `readme-art`) through its art → privacy → QA → GA flow:

  | Change | Image(s) |
  |---|---|
  | command flow (agents, order, ∥, trigger, optional step) | `pipeline.png` (fix), `pipeline-{feature,review-release,new,triage}.png` |
  | agent added, renamed, removed, or its one-line job | `roster.png` (+ `hero.png`, `social.png` when counts change) |
  | agent / command / skill counts, tagline | `hero.png`, `social.png` |

  - Image text comes from README (`#art.texts[].from`): the `## Lệnh` "Vấn đề" column and the legend line. Edit their wording together with the images.
  - Style: `B4 + C4`, light indigo palette, Vietnamese text, the user's 14 chibi characters (kept outside the repo; P2 is waived only for them).
