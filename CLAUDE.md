# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is — read first

**This repo builds the configuration of a technical agent team (a Claude Code plugin). It is NOT a product project.**

- The deliverable is prompts and config: agent definitions, slash commands, skills, templates, hooks and tools under `plugins/team/`, distributed through the marketplace in `.claude-plugin/marketplace.json`.
- "Building a feature" here means changing how the team behaves (an agent's prompt, a pipeline, a hook rule, a template), not writing application code.
- The team's own pipelines (`/technical-team:feature`, `fix`, `review`, …) may be run on this repo. They come from the *installed* copy of this plugin, which may differ from the source being edited: to dogfood the working copy, start with `claude --plugin-dir plugins/team`. The run's `.team/` workspace stays local (gitignored), and the rules below still apply to whatever the pipeline changes.
- `example/pomodoro-timer/` is a sample product the plugin built (`BRIEF.md` = the run's brief, `PLUGIN-REPORT.md` = findings about the plugin). It is evidence of plugin behaviour, not code to develop; it has its own `package.json` and CI (`.github/workflows/pomodoro-timer.yml`).
- Root `.team/` and `docs/` are gitignored on purpose (local scratch / redesign notes). Never commit them.

User-facing docs (README, CHANGELOG) are written in Vietnamese/English as they already are; agent/skill/command prompts are in English.

## Commands

Node ≥ 21, no dependencies to install.

| Task | Command |
|---|---|
| All tests (also runs `claude plugin validate --strict` if the `claude` CLI is on PATH) | `npm test` |
| One test file | `node --test tests/hooks.test.mjs` |
| One test by name | `node --test --test-name-pattern="<regex>" tests/<file>.test.mjs` |
| Validate manifests only | `npm run validate` |
| Try the working copy of the plugin | `claude --plugin-dir plugins/team`, then `/reload-plugins` after edits |
| Migrate an old `.team/` workspace | `node plugins/team/tools/team-state.mjs migrate <dir>/.team` (dry run; `--write`) |

CI (`.github/workflows/plugin.yml`) installs a pinned `@anthropic-ai/claude-code` and runs `npm test`.

## Architecture

```
plugins/team/
├── agents/      team-orchestrator (orchestrator) + 13 specialists (one role each)
├── commands/    run, triage, standup, retrospect, control + 7 pipelines (feature fix review test infra release new)
├── skills/      run-kit (orchestrator's reference: roster, the flow, briefs, workspace) · specialist-rules (shared rules +
│                Handoff, preloaded by every specialist via `skills:`) · method
│                skills: plan, test-process (qa modes,
│                test state + data patching),
│                retrospect (+ scripts/retro-miner.mjs, transcript miner),
│                triage-board (+ scripts/triage-board.mjs: batches, run state, page from assets/board.html),
│                control-center (+ scripts/control.mjs: its commands → board, git, or a brief for the session; log in
│                .team/control/events.jsonl · scripts/hub.mjs: the local server of assets/control.html, and
│                `wait`, which brings a click to the chat)
├── hooks/       hooks.json → guard.mjs (deterministic rule enforcement)
├── tools/       team-state.mjs (story/backlog schema, write rule, state machine, triggers, views, report, drift,
│                close-sprint, migrate) — shared: hook, orchestrator's shell, retro miner, tests
└── templates/   files the agents fill in the target project's .team/
```

How the pieces connect (each needs several files to see):

- **Orchestrator → one flow → specialists.** A command (or `team-orchestrator` as main agent) runs the intake (questions until the contract is clear: scope, acceptance tests, out of scope; `references/intake.md`), then classifies the request and runs the one flow (run-kit § The flow) → debugger / ba / designer / architect / pm only by trigger → the builder writes tests first → the orchestrator runs build/lint/tests itself → gates once, in parallel on one diff (code-reviewer always; security, dba, qa when `triggersFrom()` in `team-state.mjs` says the diff calls them, plus `.team/team.json` and the user's `+gate`/`-gate`) → one fix batch per round. No tiers or lanes. Orchestrator must run in the main session — subagents cannot spawn subagents.
- **The board is JSON in the target project.** `.team/stories/<KEY>.json` (a story's run state, tickets, issues) and `.team/backlog.json` are the truth; `TASKS.md` (its Running section is the resume point) and `ISSUES.md` are generated views. Resume = `/technical-team:run` with no args.
- **Statuses move on events, never by an agent** (the user may move one from the control center: `setTicket`). Hooks call `team-state.mjs`: builder spawn with `Ticket:` → `doing`; Handoff `blocked`; a builder's diff → gates; a gate's `- Verdict:` line (`PASS (not run: …)` → `NOT-RUN`, open until the user accepts it) → when every gate passes (code-reviewer at the current round) tickets `done`, issues `fixed`. A commit moves nothing: a subject naming an ID is no evidence. A write that changes a status is refused (`checkWrite`).
- **Three hand-written files** in a target project: `work/<KEY>.md` (one per story: Spec by ba, Design by architect, Screens by designer), `ARCHITECTURE.md`, `DESIGN.md`. Their sections are in `templates/core/` and in `PARTS` of `team-state.mjs` (a test holds them together); `docProblems()` checks them after a write, `renderTeam()` moves a done story's file to `archive/` and applies its `### Replaces` (`replacesOf()`: exact forms only, since it deletes ACs from old specs), so `archive/<KEY>.md` = what the product does now. An agent is called for its judgement, not because a file is its own: small settled edits are the orchestrator's (run-kit §4). A new kind of file needs an answer to "which agent does what wrong without it?".
- **Nothing is written before the user saw it, and a plan is seen once.** Before a build, ba, architect, designer and pm hand their drafts on and the user gives one go for all (run-kit § The flow 2); a new UI adds one pick from three working samples; each fix round asks again. The rule is run-kit §2 *Proceed* and specialist-rules *Intake, draft, proceed*; the line `Proceed: <the user's words>` in the brief carries the go, and `guard.mjs` refuses a builder's spawn or a specialist's Write/Edit without it.
- **One path.** Every pipeline runs inline: the orchestrating session spawns each specialist (no Workflow-tool scripts). The QA-Fix loop is `skills/run-kit/references/qa-loop.md`: one `round` counter, the user asked at the cap (`ROUND_CAP` in `team-state.mjs`).
- **Just enough tests is the only level**, never a question or a setting: specialist-rules *Just enough tests* is its one home; developer, code-reviewer and qa point to it. CI is never built or proposed unless the user asks.
- **QA is dev-test, and only a gate when the diff calls it.** A fix → smoke of the screen or function it names; a feature or `new` milestone → one E2E run; `/test` → the story's ACs only. Comprehensive testing (exploratory, UX/a11y, test plans, wide regression) belongs to a separate plugin (`tester-teams`, its own `.tester/` workspace): do not add it back here.
- **A rule lives with the agent that executes it.** How qa, code-reviewer, security and developer find, report and fix is in their own agent files; a brief (run-kit §3) carries only story data and the user's decisions, and points to files instead of restating them.
- **Hook = only the rules that need code.** `guard.mjs`: for `technical-team:team-*` specialists only, it blocks `git commit`/`push` and rejects reports without a `### Handoff` (Status + Evidence) or with a leftover temp-patch marker. For any session it refuses writes to the generated views, invalid or status-changing board writes (Write/Edit) and shell writes to the board; refuses a specialist's write, and a builder's spawn, without the user's `Proceed:` line, and a new UI's builder before the user picked from the samples (`uiBlock`); moves statuses on spawn and SubagentStop; adds gates from a builder's diff; after a merge lists the stories built but not closed; at Stop sends a chat back once when its story waits only for checks not run, or when it stopped waiting for the hub's clicks; and at SessionStart reports stalled tickets and drift. A guard error must exit 0 (never block work).
- **One home per rule.** Rules every pipeline shares (routing table, the flow and its triggers, the board, task list, check-only close, no commit/push) live in run-kit §2 *Running a pipeline*; a command file holds only its own steps. Add a shared rule there, not to each command.
- **An agent's `description` is its job role and when to use it**: `<Role>: expert in <field>. Use PROACTIVELY <when>.` (checked by test). Steps, files, statuses and handoffs belong in the agent's sections, never there.
- **Agent colors** live only in agent frontmatter `color:` (mirrored in the run-kit roster, checked by test); no personas.
- **Agents declare no `tools` allowlist** so they inherit project MCP servers and skills; `disallowedTools` only removes what the role must not do (e.g. debugger has no `Edit`, ba, pm, architect and designer have no `Bash`).

## Document format

Every prompt file follows the skeleton of its type; `tests/structure.test.mjs` checks the headings. Write new content into the section it belongs to; do not add sections.

| Type | Skeleton |
|---|---|
| Agent (`agents/*.md`) | `# <Role>` · bold one-line mission · `## Inputs` · `## Before you start` · `## Work` (numbered steps, `→ verify:` where a step has a check) · `## Done when` · `## Stop and report` · `## Writes` · `## Never` |
| Command (`commands/*.md`) | `# /technical-team:<name>` · request + run-kit line · `## When to use` · `## As a step` (blocks only: fix, infra, release, review, standup, test — table `\| Mode \| Parent step \| Runs \| Hands back \|`) · `## Steps` (table `\| # \| Step \| Agent \| Gate / verify \|`) · `## Done when` |
| Method skill (`SKILL.md`) | `# <skill> — purpose` · `## When to load` · `## Principles` (each `### n. title` → bold rule → bullets → `Test:` line) · `## Method` · `## Done when` · `## References` (table) |
| Reference (`references/*.md`) | `# <title>` · `> Used by: <role> · Read when: <step>` · its sections |

The four working principles (Think before you work · Simplicity first · Surgical changes · Goal-driven, from forrestchang/andrej-karpathy-skills) live once in `skills/specialist-rules`; an agent states only what is specific to its role, in its own sections.

## Rules when changing the plugin

- **Still in development: remove outright.** Unused or unwanted pieces are deleted fully — no `deprecated`/`removed` entries in `tests/contract.json`, no Deprecated/Removed/Migration lines in `CHANGELOG.md`, no compat fallbacks. Drop the name from `tests/contract.json` and from the `V031_*` lists in `tests/contract.test.mjs` too. These two files still pin everything that remains (plugin id, command and agent names, `.team/` paths, handoff fields), so add new public names there.
- Adding/renaming/removing a command, agent, skill or template → update the lists in `tests/commands.test.mjs` and the tables in `README.md` (the test cross-checks README, the `.team/` layout and that every referenced file exists).
- **Keep `README.md` and its art in sync, in the same change.** The README images in `.github/assets/` are made with the [`demo-studio`](https://github.com/Tuan-Quyen/demo-studio) plugin (`/demo-studio:art README.md`, slug `readme-art`; never hand-edit the PNGs). A change that alters what an image shows re-runs that image through its art → privacy → QA → GA flow before the change is done:

  | Change | Image(s) |
  |---|---|
  | command flow (agents, order, ∥, trigger, optional step) | `pipeline.png` (fix), `pipeline-{feature,review-release,new,triage}.png` |
  | agent added, renamed, removed, or its one-line job | `roster.png` (+ `hero.png`, `social.png` when counts change) |
  | agent / command / skill counts, tagline | `hero.png`, `social.png` |

  - Image text traces to repo text (`#art.texts[].from`, anchored as `README.md#<section>: "<quote>"`): the `## Lệnh` "Vấn đề" column and the legend line are art sources, so edit their wording together with the images.
  - Style: `B4 + C4` + the user's 14 chibi agent characters (kept outside the repo) on the light indigo palette; text in Vietnamese. P2 is waived only for those 14 assets.
  - `docs/` is gitignored: images live in `.github/assets/` only. The `.demo/` workspace stays local.
- A release bumps `version` in `plugins/team/.claude-plugin/plugin.json` and adds a `CHANGELOG.md` entry (with a Breaking section when it applies).
- Keep prompts short: orchestrator context size per run is a tracked metric in the CHANGELOG; prefer moving detail into a skill reference loaded on demand over growing an agent or command file.
- Line endings: tests normalise CRLF, but keep files LF.
- No behaviour evals (removed: low signal for their cost). Code (tools, hooks) is covered by `npm test`; a prompt change is checked by dogfooding the working copy (`claude --plugin-dir plugins/team`) and measured on real sessions with the retro-miner (`/technical-team:retrospect`).
