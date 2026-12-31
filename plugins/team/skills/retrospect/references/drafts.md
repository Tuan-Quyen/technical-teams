# Drafts — the files and diffs behind each proposal

> Used by: retrospector · Read when: writing a proposal's draft or diff

The proposals the user picked get their files in `.team/retrospect/<YYYY-MM-DD>/`, never in the plugin:

| Proposal | Draft (`drafts/<agents\|skills\|commands>/<name>.md`) | Diff (`changes.md`, heading `## <id> · <path>`) | Also |
|---|---|---|---|
| new | the full file, in its type's skeleton | – | the lists, tables and contract entries it must be added to |
| update | the full file as it should read after the change | the exact change | – |
| delete | – | the removal, and every file that names the piece | the `tests/contract.json` entry, the README tables, `tests/test_commands.py` lists |

A rename is a delete plus a new. A hook, tool, template or miner change goes into the draft or diff of the piece that owns it.

## An edit to an existing file

Give a unified diff (or the current and the new text), never "improve the wording". Write the change into the section it belongs to: an agent rule in its Work, Stop and report or Never; a shared rule in `specialist-rules` or run-kit §2, not in each file.

```diff
--- agents/team-<role>.md
+++ agents/team-<role>.md
@@ ## Work
-3. <current step>
+3. <new step> → verify: <check>
```

## A new or updated file

New only with ≥2 real examples from ≥2 sessions (skill Principle 3). Skeletons (the plugin's CLAUDE.md § Document format):

| Type | Skeleton |
|---|---|
| Agent | below |
| Command | frontmatter `description`, `argument-hint` · `# /technical-team:<name>` · request with `$ARGUMENTS` + the run-kit line · `## When to use` · `## As a step` (blocks only) · `## Steps` (`\| # \| Step \| Agent \| Gate / verify \|`) · `## Done when` |
| Method skill | frontmatter `name`, `description` · `# <skill> — purpose` · `## When to load` · `## Principles` (`### n. title`, bold rule, bullets, `Test:`) · `## Method` · `## Done when` · `## References` |
| Reference | `# <title>` · `> Used by: <role> · Read when: <step>` · its sections |

```markdown
---
name: team-<kebab-case>
description: "<Role>: expert in <field>. Use PROACTIVELY when <the situations seen in the evidence>."
model: <sonnet | opus | haiku | inherit>
color: <one of the 8, by role group>
disallowedTools: <only what the role must not do>
skills: ["technical-team:specialist-rules"]
---

# <Role>

**<Mission in one line.>**

Shared principles, spec rules and the Handoff: the preloaded `technical-team:specialist-rules`.

## Inputs
## Before you start
## Work                 numbered, one line per step, `→ verify:` where it has a check
## Done when
## Stop and report
## Writes
## Never
```

Name what else adding it touches: `tests/contract.json`, `tests/test_commands.py` lists, README tables, the run-kit roster and routing table, CHANGELOG.

## Not acted on

Each dropped or downgraded proposal, one line in the report: what it was, which self-critique question it failed, the evidence it had.
