---
name: run-kit
description: "The technical team's roster, pipelines, brief format, workspace and handoff. Load before planning, explaining or running any technical-team work, writing a brief, reading a handoff, or spawning team agents yourself."
---

# technical-team run kit — roster, pipelines, briefs, workspace, handoff

## When to load

Running a pipeline, writing a brief, reading a handoff, or before spawning team agents yourself. Read a reference only when its step comes up (§ References).

## 1. Roster

| Agent (`technical-team:…`) | Color | Does | Writes |
|---|---|---|---|
| `team-orchestrator` | purple | classifies the request, runs the pipeline, keeps run state | `stories/<KEY>.json` plan fields |
| `team-ba` | cyan | spec: purpose, goals, ACs, out of scope, risks | `## Spec` in `work/<KEY>.md` |
| `team-designer` | pink | the look (user picks from three samples); a story's flow, layout, states | `DESIGN.md`; `## Screens` in `work/<KEY>.md` |
| `team-architect` | blue | stack, structure, pattern, conventions; a story's design; proposes tickets | `ARCHITECTURE.md`; `## Design` in `work/<KEY>.md` |
| `team-pm` | yellow | tickets, order, milestones, sprints, risks; on signals, not for status | tickets in `stories/<KEY>.json`; `backlog.json` sprint, risks, priority |
| `team-developer` | green | code per ticket, unit/component tests, evidence | source, config, unit/component tests |
| `team-debugger` | orange | bug of unknown cause: repro, root cause, owner (or: no bug) | handoff |
| `team-code-reviewer` | red | reviews every story's diff; may ask for another gate | findings in its result |
| `team-qa` | yellow | dev-test: a fix's smoke or one feature E2E; retest; triage | integration/E2E tests; issues in `stories/`, `backlog.json` |
| `team-security` | red | vulnerability review of a diff or the repo | findings in its result |
| `team-dba` | blue | zero-downtime migrations, local/test databases only; advises on data | migrations |
| `team-devops` | green | CI/CD, Docker, manifests; remote steps as commands for the user | infra files |
| `team-writer` | cyan | README, API docs, CHANGELOG, runbooks | product docs, `docs/**` |
| `team-retrospector` | purple | audits the team, proposes plugin changes (skill `retrospect`) | `retrospect/<YYYY-MM-DD>/` |

Paths are under `.team/`; everyone reads; small settled edits are the orchestrating session's (§4). Color = frontmatter `color:`.

**Project specialists** — the project's own `.claude/agents/*.md`, routed by `description` (`team-orchestrator.md` § Project specialists).

## 2. Pipelines

This table only picks the row; then run the command (Skill `technical-team:<command>`), never a pipeline from here. `→` sequential, `∥` parallel.

| The request is… | Command | Pipeline |
|---|---|---|
| anything; empty = resume from Running in `TASKS.md` | `run <request>` | classified into a row below |
| a new capability or changed behaviour | `feature` | the flow |
| a bug, error, failing test | `fix` | the flow from a regression test; debugger first unless the cause is shown |
| review a diff, audit security | `review` | code-reviewer ∥ security (∥ dba); no code changes |
| add tests / is this covered | `test` | qa writes the tests the ACs miss |
| rank issues, or several bugs at once | `triage [list · run <B…> · merged <B>]` | qa → ba ∥ architect (∥ security) → pm → script groups batches; no story; one session per batch (skill `triage-board`) |
| one page to see and steer everything | `control [status · log]` | local page, clicks reach this chat; no story (skill `control-center`) |
| standup, status, sprint, risks | `standup [close · plan [<weeks>] [<goal or epic>]]` | `team_state.py report`; pm only on its signals; `plan`: ba → architect → pm → your OK |
| retro / what should the team change | `retrospect [days]` | retrospector proposes plugin changes; no story (skill `retrospect`) |
| Docker, deploy, infra; CI/CD when asked for | `infra` | devops proposal → your OK → the flow |
| ready to release? / prepare version X | `release` | qa ∥ security ∥ devops (∥ dba) → writer: GO / NO-GO |
| a new product, no application code yet | `new` | ba → architect → designer → pm → per milestone the flow → `infra` → `release` |
| record an architecture decision | – | brief `team-architect`: a line in `## Decisions` of `ARCHITECTURE.md` |
| a question, or one role's task with no code change | – | answer it or brief that agent; no story |

- The bug matches an open issue in `.team/ISSUES.md` → `fix I<n>`, never a new issue.
- Code or behaviour changes → intake first (The flow 1), then the row; between two rows → one of its questions.

### The flow

```
intake ⟲ until the contract is clear ─▶ [debugger? ba? architect? designer? pm?] ─▶ builder: tests first, then code
  ─▶ checks (orchestrator: build, lint, tests) ─▶ code-reviewer ∥ security? ∥ dba? ∥ qa?
  ─▶ [one fix batch, round + 1]* ─▶ the hook closes the story ─▶ suggest: writer? devops? ─▶ handoff
```

1. **Intake** — run `references/intake.md` until the contract is clear; never size or class the work before it.
   - The story holds `contract.scope`, `contract.accept`, `contract.out` before any spawn.
   - Show them as three lines (do, done when, not doing) with step 2's plan; no role triggered → with the ticket, its files and tests, then wait for the go.
2. **Before the build** — order ba → architect → designer → pm, only when triggered, one line each saying why; none → build:
   ```
   ba         designer or architect triggered · ≥2 tickets · no checkable done criteria · user asks for a spec
   architect  new contract or module · data change · structure change
   designer   new screen or UI flow (team_state.py triggers <planned files>)
   pm         ≥3 tickets · a sprint
   ```
   - **One plan, one go**: each returns a draft, the next brief carries it, the user sees spec, stack, design and tickets together, once.
   - Ask separately only: what cannot be undone, a changed goal, the pick of the look (that pick = the go for `DESIGN.md` and `## Screens`).
   - A role's open questions → one at a time to the user, answers back in one message.
3. **Build** — developer (dba, devops for their files): the contract's tests first, shown failing, then code.
   - Bug → debugger first. No bug → the user may `drop` the story.
   - **Cause already shown** (output you have seen, and the wrong line itself is plain, not only the crash site; a guess in the report does not count) → straight to the owner; its regression test does not fail as described → debugger.
   - The hook refuses a builder without `contract.accept` and `contract.out`, and a new UI's before the samples pick (user skips it → `decisions`: `skip: "design-options"`).
4. **Checks** — run the project's own build, lint, tests yourself, one after the other; test output in a file outside the repo.
   - Timeout → that test alone once more before calling it red. Red → builder, with the output. A claim without output never counts.
5. **Gates, once, in parallel, on one diff** — code-reviewer always; the hook adds the rest from the diff:
   ```
   security  auth, input, secrets, payment, uploads     dba  schema, migrations, models
   qa        screens, routes, APIs, integrations        .team/team.json  adds or removes per project
   user      +security, +qa → gates · -qa → skip (never code-reviewer)
   ```
   - **Trivial, no qa**: display text or a few visual values, ~98% sure (diff, usage search) nothing else is affected; also after a qa FAIL.
     - Never: logic, state, API, navigation, auth, payment, schema, dependencies, config, behaviour values (timeout, limit, price), any doubt.
     - `Trivial: <reason>` in code-reviewer's brief; it confirms → `team_state.py accept <KEY> qa --trivial "<reason>"`; don't ask the user.
     - Mixed: one short smoke of the logic parts (a feature's first run: E2E). `+qa` always wins; other gates stay.
   - A gate code-reviewer asks for → add it. Blocking findings of all gates → one fix batch (`references/qa-loop.md`).
6. **After** — run the story's `suggest` (writer, devops) before the report.
7. **Handoff** — one screen: done, evidence (real output), out of scope seen, open risks (if any), the commit to make. Try it yourself; never hand the user a test list.

### Running a pipeline

- **Who runs it** — you are the orchestrator: follow `${CLAUDE_PLUGIN_ROOT}/agents/team-orchestrator.md` §3–§6 (Read it unless you are it). `triage`, `standup`, `release`, `retrospect` open no story (a new epic in `standup plan` does, as `feature`): only its Rules and §4 apply.
- **Issue ID** — a request that is `I<n>` → that issue is the request: `references/workspace.md` § Work on an issue.
- **QA scope** — fix: smoke of the screen or function named; feature or `new` milestone: one E2E run. qa runs only as a gate.
- **Board** — every code change has a story and a ticket; statuses are the hooks' (`references/workspace.md` § Statuses). `Story:` in every brief, `Ticket:` in a builder's. Never write a status, verdict or `closed`.
- **Task list and hub** — before the first spawn:
  - seed the task list (orchestrator §3); no task tool → carry on;
  - `run`, `feature`, `fix`, `infra`, `new`, `triage` connect the hub (skill `control-center`, Method 1). Skip when it already waits, in a block run as a step, or in a batch's session; it fails → one line to the user, carry on.
- **Composing commands** — parents: `run`, `feature`, `new`; blocks: `fix`, `review`, `test`, `infra`, `release`, `standup`. A step naming a block (`` `review` (as a step: gate) ``):
  - Skill `technical-team:<block>`, args `as a step: <mode> · Story: <KEY>`; run only that mode's row of `## As a step`, never from memory;
  - the block works in the parent's story, asks its own user gates, opens, closes, archives and seeds nothing, and hands its verdict back.
- **Check-only** (`review`, `test`, alone) — list open findings; offer those past the bar (`references/workspace.md`) as issues, write only the picked ones. Never open, change, close or report PASS on a story.
- **Proceed** — nothing is written before the user saw it:
  - show what will be written and in which files, wait for the user's own go, put `Proceed: <their words>` in the brief (the hook refuses without it);
  - one go covers only what was shown; each fix round or extra file asks again; several items → one list, one go;
  - no go needed: the board, its views, what scripts generate, the page of samples.
- **Outside the project** — never commit, push, tag, deploy or publish unless the user asks; give the exact commands.

## 3. Writing a brief

An agent sees only its brief: say WHAT the step needs; HOW is in its own file. Required lines first, the rest only when not default:

```
Story: <KEY> · Slug: <slug> · Step: <n — name> · Ticket: <<KEY>-T<n>, a builder's only> · Language: <the user's>
Goal: <what this step produces; qa starts with QA mode: smoke | feature | retest | test | check | import | triage>
Reply: end with the §5 `### Handoff`
Read: <files it would not find itself: story file, handoff file, code paths; before the go: earlier drafts, verbatim>
Proceed: <the user's words that approved what was shown; qa writing tests: the build's; left out = it returns a draft>
Write: <only when not its default Writes; the issues the step adds>
Constraints: <user decisions verbatim + date (consent only for the action named), finding lines, parallel agents, outside changes allowed>
Tools: <skills / mcp__server__* this step needs, with what each is for>
State: <qa live/E2E: the last qa Handoff's Reusable state> · Rebuild: <what the fix changed>
```

- Point to files (`file:line` for a format, contract or ID shape); never restate docs, code or the agent's rules, never "the findings above".
- Never widen the scope: no "optional" check, other ticket or flow in a qa brief.
- Finding line: `F1 fixed major blocking src/cart.js:42 <test> <title>`.
- Parallel agents share no **Write** file and no tree-wide state (installs, formatters); name them under **Constraints**: `parallel with: qa, devops`.

**Briefing a project specialist** — it has none of the team's rules, so add:

```
Rules: write only the files under Write (none = advise only). Never write .team/stories/, backlog.json, TASKS.md or ISSUES.md; never commit or push.
       Use the Tools line. Reading MCP is free; an outside change only if Constraints says the user allowed it.
Reply ending: the Handoff block of §5.
```

## 4. Workspace `.team/`

- **Call an agent for its judgement, never because a file is its own**: new questions or trade-offs → the role in §1; a small settled edit (an AC the user just gave, a convention the code has, a few README lines, a picked issue) → you, after the go. One writer per file at a time.
- By hand, no others: `work/<KEY>.md`, `ARCHITECTURE.md`, `DESIGN.md` (UI only). Truth: `stories/<KEY>.json`, `backlog.json`. Generated: `TASKS.md`, `ISSUES.md`.
- Schema, events, issues, sprint, IDs, worktrees: `references/workspace.md`. Templates: `${CLAUDE_PLUGIN_ROOT}/templates/`.

### Orchestrating without the orchestrator

Spawning team agents without a command → the orchestrator's bookkeeping is yours:

- One handoff, no code change → no story. Else, before the first spawn, write `.team/stories/<KEY>.json` (pipeline `direct`, a `todo` ticket per builder step) or add to the open story that covers it; update its plan fields after each handoff.
- An orchestrator subagent returned a plan → take over its story and continue. The hooks close and archive it.
- Spawned agents never write run state or statuses (specialist-rules).

## 5. Handoff

```
### Handoff
- Status: done | blocked | needs-input
- Verdict: PASS | FAIL | PASS (not run: <checks>)   ← gates only; the hook reads it
- Files: <created / changed, or "none">
- Evidence: <commands run and their result, or "none">
- Next: <agent or "user"> — <what>
```

- `done` with evidence → next step; no evidence → treat as `blocked`; no Handoff block → ask the agent for it.
- `blocked` → debugger (unclear failure), architect (design problem), else the user.
- `needs-input` → show the user the draft or question, pass the answer back verbatim (a go: as `Proceed:`).
- Who decides each call: `references/roles.md` § Who decides.

## References

| Reference (`${CLAUDE_PLUGIN_ROOT}/skills/run-kit/references/`) | Holds | Read when |
|---|---|---|
| `intake.md` (§2) | the contract, the intake loop, a contract that changes after the go | any request to change code or behaviour |
| `qa-loop.md` (§2, §5) | rounds, fix batch, not run, challenges, the cap | reading a gate result; a round or approval question |
| `workspace.md` (§4) | every `.team/` file and owner; story JSON, events, issues, sprint, CLI | creating or checking a `.team/` file or a story; an issue ID |
| `roles.md` (§2, §5) | who owns which check, who decides which call | a gap or duplicate check; recording a verdict or decision |
