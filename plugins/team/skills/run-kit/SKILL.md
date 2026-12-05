---
name: run-kit
description: Load before you plan, explain or run any technical-team work — which team agents, in what order, which pipeline or tier — and before spawning team agents yourself, writing a brief or reading a handoff. Holds the roster, the pipelines and their shared rules (lanes by tier, the fix lane with its regression test), the brief format, the .team/ workspace and the handoff.
---

# technical-team run kit — roster, pipelines, briefs, workspace, handoff

## When to load

Running a pipeline, writing a brief or reading a handoff; before spawning team agents yourself for multi-step work. Read a reference only when its step comes up (§ References).

## 1. Roster

| Agent (`technical-team:…`) | Color | Does | Writes |
|---|---|---|---|
| `team-orchestrator` | purple | classifies a request, runs the pipeline, keeps the item state | `items/<slug>.json`, moves into `archive/` |
| `team-ba` | cyan | requirements: stories, Given/When/Then ACs, edge cases, open questions | `requirements/<slug>.md`, `PRODUCT.md` |
| `team-designer` | pink | design system, flows, screens, every state, copy | `frontend-design/DESIGN.md`, `frontend-design/<slug>.md` |
| `team-architect` | blue | solution + implementation plan, architecture overview, ADRs | `system-design/<slug>.md`, `ARCHITECTURE.md`, `adr/` |
| `team-pm` | yellow | PM / Scrum Master: tickets with day estimates, dependencies, owners, parallel groups, milestones, sprints, progress, risks, status report | `TASKS.md` (task board); `ISSUES.md` priority (triage) |
| `team-developer` | green | code changes per ticket or debug report, unit/component tests, self-check with evidence | source code, config, unit/component tests |
| `team-debugger` | orange | reproduce, root cause with evidence, fix direction | handoff; `reports/<slug>/debug.md` at T2 |
| `team-code-reviewer` | red | review the diff, PASS / FAIL | findings in its result; `reports/<slug>/review.md` at T2 |
| `team-qa` | yellow | pre-check before build (checks, regression test, spec issues); execution after review (integration/E2E/acceptance, live preview, UX, regression, PASS / FAIL) | integration/E2E/acceptance tests; `reports/<slug>/qa.md` at T2; `ISSUES.md` (triage); `test-env.md` |
| `team-security` | red | vulnerability review of a diff or the repo, PASS / FAIL | findings in its result; `reports/<slug>/security.md` at T2 |
| `team-dba` | blue | zero-downtime migrations, local/test databases only | migrations, "Data and migrations" in `system-design/<slug>.md` |
| `team-devops` | green | CI/CD, Docker, manifests, local verification, remote steps for the user | infra files |
| `team-writer` | cyan | README, API docs, CHANGELOG, runbooks | product docs, `docs/**` |
| `team-retrospector` | purple | audits the team from local transcripts, `.team/`, git and the plugin definitions (skill `retrospect`), proposes plugin changes with evidence | `retrospect/<YYYY-MM-DD>/` |

Paths are under `.team/`. Only the agent in the Writes column writes a file; everyone reads. Color = the agent's frontmatter `color:` (its UI label and spawn badge); a color groups roles: red gates · green builders · blue design/data · yellow planning/checking · cyan words/needs · purple the team itself.

**Project specialists** — the project's own agents in `.claude/agents/*.md`; the orchestrator routes a step to one by its `description` (`team-orchestrator.md` § Project specialists).

## 2. Pipelines

The orchestrator picks the command from the request; `/technical-team:<command>` runs one directly. `→` sequential, `∥` parallel.

| The request is… | Command | Pipeline |
|---|---|---|
| anything; empty = resume from `STATE.md` | `run <request>` | the orchestrator classifies it into a row below |
| a new capability, or a change to how the product behaves | `feature` | T1: ba → developer → [`review` → `test` → `fix`]* · T2: ba → (designer) → architect → pm → `test` pre-check → developer ⟳ → [`review` ⟳ → `test` ⟳ → `fix`]* → writer |
| small and in existing patterns (the user's flag only; the orchestrator may suggest it, never choose it) | `feature --small` | T0: developer → code-reviewer |
| a bug, an error, a failing test, wrong behaviour | `fix` | T1: debugger → developer (regression test first, then the fix) → [`review` → `test` → fix]* · T2 adds a `test` pre-check; ⟳ when the bug is in a board ticket |
| review / check this diff / audit security | `review` | code-reviewer ∥ security (∥ dba); no code changes |
| add tests / is this covered | `test` | qa writes missing tests |
| sort / rank issues, or several bugs or issues at once | `triage [list]` | qa assesses `ISSUES.md` → ba ∥ architect (∥ security) advise → pm sets priority; no item; the pick goes to `fix` or `feature` |
| standup / status / progress / sprint / risks / plan a sprint / clean up the board | `standup [close · tidy · plan [<weeks> <days>] [<goal or epic>]]` | pm writes the status report on `TASKS.md`; `close` ends the sprint; `tidy` clears closed work off `TASKS.md` (pm) ∥ `ISSUES.md` (qa) from the board audit; `plan` runs the plan skill's sprint steps (ba → architect → pm → your OK); no item unless a new epic |
| how has the team done / retro / what should the team change | `retrospect [days]` | retrospector audits the team (skill `retrospect`) and proposes plugin changes; no item |
| CI/CD, Docker, deploy, infrastructure | `infra` | devops proposal → devops → [`review` → fix]* → writer |
| ready to release? / prepare version X | `release` | qa ∥ security ∥ devops (∥ dba) → writer: GO / NO-GO |
| a new product from an idea or PRD, no application code yet | `new` | ba → architect ∥ designer → architect → pm → per milestone: `feature` steps 5–9 → compact → `infra` → `release` |
| record an architecture decision | – | brief `team-architect` for an ADR; no pipeline |
| a question, or one small task for one role | – | answer it, or brief that one agent; no item |

A bug that matches an open `.team/ISSUES.md` row → `fix I<n>` on that row, never a new one. Unsure between two rows → ask the user one short question.

### Running a pipeline

- **Who runs it** — the session running a command is the orchestrator: follow `${CLAUDE_PLUGIN_ROOT}/agents/team-orchestrator.md` §3–§6, Read it if you are not already the orchestrator. `triage`, `standup` and `retrospect` open no item (a new epic in `standup plan` opens its item as `feature`): only its Rules and §4 apply.
- **Issue ID** — a request that is `I<n>` → that `.team/ISSUES.md` row is the request; set its `status` to `in-progress` and `item` to this item's slug.
- **Tier** (`feature`, `fix`; written in the item; the user forces one with `--tier`) — **T2**: new screen flow, new contract or module, auth or permissions, payment processing (charging, refunds, payouts), schema migrations, or deleting or rewriting stored data; calculation logic that tests cover (prices, totals, tax) is not T2. **T1**: everything else. **T0**: `feature --small` only. Raise a tier at any step when the work turns out bigger; lowering one needs the reason in the item's `notes`.
- **Board sync** (`⟳` above; an item with tickets on `TASKS.md` only) — after the build, after each review and qa round, at PASS and at a stall or the round cap: `standup` as a step (`sync`), statuses derived from the item by `references/qa-loop.md` § Board sync. The build-loop workflow runs the in-loop syncs; you run the last one, and every sync of an inline run.
- **Task list** — before the first spawn, put the command's steps on the session's task list (orchestrator §3 *Task list*). No task tool → carry on: the item is the truth.
- **Workflow opt-in** — the Workflow tool is available (also if deferred) AND the user typed a slash command of this plugin for this item (the command itself, or `/technical-team:run`, which hands the chosen pipeline to the orchestrator) → run the command's workflow step (§6). Otherwise (no tool, or the orchestrator was started without a slash command) → run the command's steps inline.
- **Composing commands** — `run`, `feature` and `new` are parents; `fix`, `review`, `test`, `infra`, `release` and `standup` are blocks that also run alone. A step that names a block (`` `review` (as a step: gate) ``) → Read `${CLAUDE_PLUGIN_ROOT}/commands/<block>.md` and run the rows its `## As a step` names for that mode. As a step a block opens, closes and archives nothing and seeds no task list: it works in the parent's item (findings, round, verdicts), keeps the parent's tier and workflow choice, asks its own user gates, and ends by handing its verdict back to the parent's next step. A build-loop workflow runs the review, test, fix and sync steps itself.
- **Check-only** (`review`, `test`, alone) — findings still open at the end (not fixed in this run) → `technical-team:team-qa` with Write `.team/ISSUES.md`, the qa-lines *check-only import* line and those findings, so none is lost in the archive. Then close by deleting the command's own item JSON and moving its `reports/<slug>/` (if any) to `.team/archive/<slug>/`. A build-loop item in scope (it has `.team/items/<slug>.json`) is never changed, closed or reported PASS or ready by them: only its own pipeline closes it.
- **Outside changes** — never commit, push, tag, deploy or publish unless the user asks; give the user the exact commands.

## 3. Writing a brief

Every agent starts cold and sees only the brief. Give it:

```
Item: <slug> · Key: <KEY> · Pipeline: <name> · Step: <n — name> · Ticket: <<KEY>-T<n> or –>
Goal: <what this step must produce>
Read: <the .team/ files and code paths it needs>
Write: <the files it owns for this step>
Constraints: <scope, user decisions so far (verbatim + date; each is consent only for the action it names), finding IDs to fix, ADR number if any, which outside changes the user allowed>
Tools: <skills / mcp__server__* / commands this step needs, each with what it is for — chosen by the orchestrator for this step; none → –>
State: <qa live/E2E only: the last qa Handoff's Reusable state (device, signed-in account, fixture ids, how to reach the screen)> · Rebuild: <what the fix changed, else none>
User's language: <language>
Reply: end with the §5 `### Handoff`
```

- A format, contract or ID shape → quote the source `file:line`; never paraphrase or invent one.
- Name files, not "the findings above": the agent cannot see the conversation.
- Pass user answers verbatim.
- Parallel agents never share a file in **Write**, and never share tree-wide state: no installs or whole-tree formatters while others run. Name the parallel agents under **Constraints** (`parallel with: qa, devops`) so each one holds back.

**Briefing a project specialist** — it has none of the team's Rules, so the brief carries them. Use the format above, then add:

```
Rules: write only the files under Write (none = advise only). Never write .team/items/ or STATE.md, never commit or push.
       Use the Tools line. Reading MCP is free; an outside change only if Constraints says the user allowed it.
Reply ending: the Handoff block of §5.
```

## 4. Workspace `.team/`

One owner per file (§1 Writes; `items/<slug>.json` is the orchestrating session's, `STATE.md` is generated from it); `items/<slug>.json` is the truth of an item's step, round, findings and verdicts, and `STATE.md` and the ticket statuses in `TASKS.md` are views of it: when they disagree, read the item, never the view. Templates under `${CLAUDE_PLUGIN_ROOT}/templates/`. Item schema, readable IDs, spec rules, compaction, worktree sessions: `references/workspace.md`.

### Orchestrating without the orchestrator

Spawning team agents yourself, without a pipeline command, makes you the orchestrating session: the orchestrator's bookkeeping for that work is yours.

- One step that finishes in one handoff → no item. Two or more steps, or work someone may resume later → before the first spawn, write `.team/items/<slug>.json` (pipeline `direct`), or update the open item that covers the work (never a second one); update it after each handoff.
- Finished → move its files to `archive/<slug>/` and delete the item JSON, as the orchestrator's close step does. An orchestrator subagent's returned plan → take over its item and continue from it.
- Spawned agents never write item state (specialist-rules).

## 5. Handoff

Every agent ends its reply with:

```
### Handoff
- Status: done | blocked | needs-input
- Files: <created / changed, or "none">
- Evidence: <commands run and their result, or "none">
- Next: <agent or "user"> — <what>
```

qa after a live or E2E run adds `- Reusable state:` (no secrets); it goes verbatim into the `State:` line of the next qa brief for the item.

| Status | Means | Next move |
|---|---|---|
| `done` | step finished, evidence attached | next step of the pipeline (no evidence → treat as `blocked`; no Handoff block → ask the agent for it first) |
| `blocked` | cannot continue | debugger for an unclear failure, architect for a design problem, otherwise the user |
| `needs-input` | a decision belongs to the user | ask the user, pass the answer back verbatim |

Who decides each call (ticket status, closing, severity, ISSUES rows, defer): `references/roles.md` § Who decides.

## 6. Workflow steps

Running a step through the Workflow tool and routing its result (`status`, then each `needsUser`): `references/workflow.md`. Write `item` back before anything else.

## References

Under `${CLAUDE_PLUGIN_ROOT}/skills/run-kit/references/`:

| Reference | Holds | Read when |
|---|---|---|
| `qa-loop.md` (§3 QA) | the QA-Fix loop, finding IDs, past the cap | reading a gate result; a round or approval question |
| `qa-lines.md` (§3 QA) | the verbatim qa and reviewer brief lines | writing an inline qa, reviewer or fix brief |
| `workspace.md` (§4) | every `.team/` file, its owner and template; the item JSON; readable IDs; spec rules; compaction | creating or checking a `.team/` file or the item |
| `roles.md` (§2, §5) | who owns which quality check (developer, code-reviewer, qa), and who decides each call on the work | a gap or duplicate check between those three; recording a verdict or decision |
| `workflow.md` (§6) | running a step through the Workflow tool, routing every `status` / `needsUser`, re-runs | a command says "workflow run" or "per run-kit §6" |
