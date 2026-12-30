---
name: run-kit
description: Load before you plan, explain or run any technical-team work — which team agents, in what order, which pipeline — and before spawning team agents yourself, writing a brief or reading a handoff. Holds the roster, the one flow and its triggers (intake, contract, test first, automatic checks, parallel gates), the brief format, the .team/ workspace and the handoff.
---

# technical-team run kit — roster, pipelines, briefs, workspace, handoff

## When to load

Running a pipeline, writing a brief or reading a handoff; before spawning team agents yourself for multi-step work. Read a reference only when its step comes up (§ References).

## 1. Roster

| Agent (`technical-team:…`) | Color | Does | Writes |
|---|---|---|---|
| `team-orchestrator` | purple | classifies a request, runs the pipeline, keeps the story's run state | `stories/<KEY>.json` plan fields, moves into `archive/` |
| `team-ba` | cyan | the spec of a story: purpose, goals, acceptance criteria, out of scope, risks | `## Spec` in `work/<KEY>.md` |
| `team-designer` | pink | the look of the product, picked by the user from three working samples; a story's flow, layout and states | `DESIGN.md`; `## Screens` in `work/<KEY>.md` |
| `team-architect` | blue | tech stack, structure, design pattern, conventions; a story's design; proposes its tickets | `ARCHITECTURE.md`; `## Design` in `work/<KEY>.md` |
| `team-pm` | yellow | PM / Scrum Master: tickets with dependencies, owners, parallel groups, milestones, sprints, risks; called on signals, not for status | tickets in `stories/<KEY>.json`; `backlog.json` sprint, risks, issue priority |
| `team-developer` | green | code changes per ticket or debug report, unit/component tests, self-check with evidence | source code, config, unit/component tests |
| `team-debugger` | orange | a bug whose cause is not known: reproduce, root cause with evidence, the owner who fixes it (or: no bug) | handoff |
| `team-code-reviewer` | red | review the diff (every story), PASS / FAIL; may ask for another gate | findings in its result |
| `team-qa` | yellow | dev-test where a flow or integration is in the diff: a fix's smoke or one feature E2E run; retest; PASS / FAIL | integration/E2E tests; issues in `stories/` and `backlog.json` (triage) |
| `team-security` | red | vulnerability review of a diff or the repo, PASS / FAIL | findings in its result |
| `team-dba` | blue | zero-downtime migrations, local/test databases only; adviser for a design's data | migrations |
| `team-devops` | green | CI/CD, Docker, manifests, local verification, remote steps for the user | infra files |
| `team-writer` | cyan | README, API docs, CHANGELOG, runbooks | product docs, the project's `docs/**` |
| `team-retrospector` | purple | audits the team from local transcripts, `.team/`, git and the plugin definitions (skill `retrospect`), proposes plugin changes with evidence, in its reply | `retrospect/<YYYY-MM-DD>/`: the digest; drafts of the proposals you pick |

Paths are under `.team/`. The Writes column is who writes when the work needs that role; small settled edits are the orchestrating session's (§4). Everyone reads. Color = the agent's frontmatter `color:` (its UI label and spawn badge); a color groups roles: red gates · green builders · blue design/data · yellow planning/checking · cyan words/needs · purple the team itself.

**Project specialists** — the project's own agents in `.claude/agents/*.md`; the orchestrator routes a step to one by its `description` (`team-orchestrator.md` § Project specialists).

## 2. Pipelines

The orchestrator picks the command from the request; `/technical-team:<command>` runs one directly. `→` sequential, `∥` parallel.

| The request is… | Command | Pipeline |
|---|---|---|
| anything; empty = resume from the Running section of `TASKS.md` | `run <request>` | the orchestrator classifies it into a row below |
| a new capability, or a change to how the product behaves | `feature` | the flow (§ The flow) |
| a bug, an error, a failing test, wrong behaviour | `fix` | the flow from a regression test; debugger first (reproduce, cause, owner) unless the cause is already shown |
| review / check this diff / audit security | `review` | code-reviewer ∥ security (∥ dba); no code changes |
| add tests / is this covered | `test` | qa writes the missing tests for the story's ACs |
| sort / rank issues, or several bugs or issues at once | `triage [list · run <B…> · merged <B>]` | qa assesses the issues → ba ∥ architect (∥ security) advise → pm sets priority → a script groups them into parallel batches and renders the board (skill `triage-board`); no story; each batch you start runs in its own session |
| one page to see and steer everything (issues, batches, stories, documents, approvals) | `control [status · log]` | a small server shows the project's own page on the user's computer and brings its clicks to this chat (skill `control-center`); no story, no specialist |
| standup / status / progress / sprint / risks / plan a sprint | `standup [close · plan [<weeks>] [<goal or epic>]]` | `team-state.mjs report` (code); pm only on its signals (blocked, stalled, sprint ended, risks); `close` = pm's sprint review → `close-sprint`; `plan` runs the plan skill's sprint steps (ba → architect → pm → your OK); no story unless a new epic |
| how has the team done / retro / what should the team change | `retrospect [days]` | retrospector audits the team (skill `retrospect`) and proposes plugin changes; no story |
| Docker, deploy, infrastructure, CI/CD when asked for | `infra` | devops proposal → your OK → the flow with devops as builder |
| ready to release? / prepare version X | `release` | qa ∥ security ∥ devops (∥ dba) → writer: GO / NO-GO |
| a new product from an idea or PRD, no application code yet | `new` | ba → architect → designer → pm milestones → per milestone: the flow → `infra` → `release` |
| record an architecture decision | – | brief `team-architect`: a line in the `## Decisions` of `ARCHITECTURE.md`; no pipeline |
| a question, or one task for one role that changes no code | – | answer it, or brief that one agent; no story |

The Pipeline column only picks the row: run the command itself (Skill `technical-team:<command>`), never a pipeline from this table. A bug that matches an open issue (`.team/ISSUES.md`) → `fix I<n>` on it, never a new one. A request to change code or behaviour → its intake first (§ The flow 1), then the row; still between two rows → one of its questions.

### The flow

```
intake ⟲ until the contract is clear ──▶ [debugger? ba? architect? designer? pm?] ──▶ developer: tests first, then code
   ──▶ checks (the orchestrator runs build, lint, tests) ──▶ code-reviewer ∥ security? ∥ dba? ∥ qa?
   ──▶ [one fix batch, round + 1]* ──▶ the hook closes the story ──▶ writer? ──▶ handoff
```

1. **Intake** — a loop that ends with the contract; run it per `references/intake.md`: read the code, draft, ask only the gaps, redraft, stop when nothing is guessed. Never size or class the work before it: pipeline, agents and route follow from the contract. The story holds it before any spawn: `contract.scope` (≤40 words), `contract.accept` (the acceptance tests: `path::name` or a check the user can see; a fix: the regression test of the symptom the user sees, never of a guessed cause; nothing that needs CI, a machine or an account the user does not have), `contract.out` (what will not be done, at least one). The three lines (do, done when, not doing) are shown with the plan of step 2; none triggered → show them with the ticket, its files and tests, and stop for the go (*Proceed* below).
2. **Before the build**, by trigger (one line each in the report saying why; none triggered → straight to the build, however the user worded the request): **ba** — the story needs its file `work/<KEY>.md`: designer or architect is triggered, it takes 2 or more tickets, no checkable done criteria came out of the intake, or the user asks for a spec. Anything less stays in the chat and the story JSON; **designer** — a new screen or UI flow (`team-state.mjs triggers <planned files>` suggests it); **architect** — a new contract or module, a data change, or a change to the structure; **pm** — 3 or more tickets, or a sprint. Order: ba → architect → designer → pm. **One plan, one go**: each hands back its draft (specialist-rules *Intake, draft, proceed*), the next brief carries it, and the user sees spec, stack, design and tickets together, once. Asked apart from it: what cannot be undone, a change of the goal, and the pick of the look (three samples; that pick is the go for `DESIGN.md` and `## Screens`). A role's open questions: one at a time, answers handed back in one message.
3. **Build** — developer (dba, devops for their files) writes the contract's tests first and shows them failing, then the code. A bug goes to the debugger first: it reproduces, proves the cause and names the owner; no bug → the user may `drop` the story. **Cause already shown** (output you have seen, a failing test or an error, and the wrong line itself is plain, not only where it crashes; a guess in the report does not count) → straight to the owner; its regression test does not fail as described → back to the debugger. The hook refuses a builder's spawn while `contract.accept` or `contract.out` is empty, and a new UI's until the user picked from the samples (they say to skip it → `decisions`: `skip: "design-options"`).
4. **Checks** — the orchestrator runs the project's own build, lint and tests itself (from its CLAUDE.md / AGENTS.md / package scripts) on the tree, one after the other (parallel load makes tests time out), the test output kept in a file outside the repo; a timeout → that test alone once more before you call it red. Red → back to the builder with the output. A builder's claim without output never counts.
5. **Gates, once, in parallel, on one diff** — the hook adds gates from the diff (`triggersFrom`: security on auth, input, secrets, payment, uploads; dba on schema, migrations, models; qa on screens, routes, APIs, integrations); code-reviewer always; `.team/team.json` adds or removes some for the project. The user forces with `+security`, `+qa` (add to `gates`) or `-qa` (`skip`; never code-reviewer). code-reviewer may ask for another gate: add it. Blocking findings of all gates → one fix batch (`references/qa-loop.md`).
6. **After** — the story's `suggest` (devops, writer: usage, API or operations changed) runs before the report.
7. **Handoff** to the user — one screen, short item lists: what was done, evidence (real output), out of scope seen, open risks (none → leave it out), the commit to make. What you can try yourself you try; never hand the user a list of things to test.

### Running a pipeline

- **Who runs it** — the session running a command is the orchestrator: follow `${CLAUDE_PLUGIN_ROOT}/agents/team-orchestrator.md` §3–§6, Read it if you are not already the orchestrator. `triage`, `standup`, `release` and `retrospect` open no story (a new epic in `standup plan` opens its story as `feature`): only its Rules and §4 apply.
- **Issue ID** — a request that is `I<n>` → that issue is the request: in `backlog.json` → `team-state.mjs from-issue I<n> .team` makes story `I<n>`; several IDs (they change the same file) → `from-issue I<a> I<b> …`: one story and one ticket, closed together; already the issues of one open story → resume it; in another open story → add a ticket there and set the issue's `ticket`. The spawn moves it `in-progress`. Type `check` (a live check, an audit) → no story, ticket or gate: qa in `QA mode: check`, its result to the user, who closes it (`verified`); a defect it shows is a new issue.
- **QA scope** — a fix gets a smoke of the screen or function it names; a feature or a `new` milestone gets one E2E run of its flows; never more. qa runs only when it is a gate.
- **Board** — every code change has a story and a ticket. Statuses are the hooks' (`references/workspace.md` § Statuses): put `Story: <KEY>` in every brief and `Ticket: <KEY>-T<n>` in a builder's; never write a status, verdict or `closed`; no pm spawn for status.
- **Task list and hub** — before the first spawn, put the command's steps on the session's task list (orchestrator §3 *Task list*). No task tool → carry on: the story is the truth. Before the first spawn, `run`, `feature`, `fix`, `infra`, `new` and `triage` connect the hub (skill `control-center`, Method 1: open the page, wait for its clicks in the background): the project's page runs on the user's computer, shows all work by itself and is never published. Already waiting in this session, a block run as a step, or a batch's own session → skip it. It never stops work: it fails → one line to the user, carry on.
- **Composing commands** — `run`, `feature` and `new` are parents; `fix`, `review`, `test`, `infra`, `release` and `standup` are blocks that also run alone. A step that names a block (`` `review` (as a step: gate) ``) → invoke the block with the Skill tool (`technical-team:<block>`, args `as a step: <mode> · Story: <KEY>`) and run only that mode's row of its `## As a step`, never the gates or the fix batch from memory. As a step a block opens, closes and archives nothing and seeds no task list: it works in the parent's story (findings, round, gates), asks its own user gates, and ends by handing its verdict back to the parent's next step.
- **Check-only** (`review`, `test`, alone) — findings still open at the end are listed in the report; offer those that pass the bar (`workspace.md`) as issues, and write only the ones the user picks (§4). They open no story. An open story in scope is never changed, closed or reported PASS or ready by them: only its own pipeline closes it.
- **Proceed** — nothing is written before the user saw it, be it one file: show a short list of what will be written and in which files, wait for the user's own go, then put `Proceed: <their words>` in the brief (the hook refuses a builder's spawn and a specialist's write without it). One go covers what was shown and nothing more: the plan's go covers its documents, tickets, their files and tests; a fix round shows its findings and files and asks again; another file → ask again. Several items in one session → one list, one go. No go needed: the board, its views, what scripts generate, the page of samples. **Outside the project**: never commit, push, tag, deploy or publish unless the user asks; give the user the exact commands.

## 3. Writing a brief

Every agent starts cold and sees only the brief. A brief says WHAT this step needs; HOW is in the agent's own file. Required lines first, the rest only when not default:

```
Story: <KEY> · Slug: <slug> · Step: <n — name> · Ticket: <<KEY>-T<n>, a builder's only> · Language: <the user's>
Goal: <what this step must produce; a qa step starts with its mode: QA mode: smoke | feature | retest | test | check | import | triage>
Reply: end with the §5 `### Handoff`
Read: <files it would not find itself: the story's file, a handoff's file, the code paths in scope; before the plan's go: the drafts of the roles before it, verbatim>
Proceed: <the user's words that approved what was shown; a qa that writes tests: the build's; left out = the agent writes nothing and returns its draft>
Write: <only when not the agent's default Writes; the issues the step adds>
Constraints: <the user's decisions verbatim + date ("no Flutter tests", "Android only"; each is consent only for the action it names), finding lines to fix or re-check, parallel agents, outside changes allowed>
Tools: <skills / mcp__server__* this step needs, with what each is for>
State: <qa live/E2E reuse: the last qa Handoff's Reusable state> · Rebuild: <what the fix changed>
```

- Don't restate project docs, code or the agent's own rules: point to the file.
- Never widen a step's scope: a qa brief carries no "optional" check, other ticket or other flow. A format, contract or ID shape → its `file:line`.
- Name files, not "the findings above": the agent cannot see the conversation. A finding line: `F1 fixed major blocking src/cart.js:42 <test> <title>`.
- Parallel agents never share a file in **Write**, nor tree-wide state (installs, whole-tree formatters): name them under **Constraints** (`parallel with: qa, devops`).

**Briefing a project specialist** — it has none of the team's Rules, so the brief carries them. Use the format above, then add:

```
Rules: write only the files under Write (none = advise only). Never write .team/stories/, backlog.json, TASKS.md or ISSUES.md; never commit or push.
       Use the Tools line. Reading MCP is free; an outside change only if Constraints says the user allowed it.
Reply ending: the Handoff block of §5.
```

## 4. Workspace `.team/`

**Call an agent for its judgement, never because a file is its own.** New questions, choices or trade-offs → the role in §1. A small edit that is already settled → the orchestrating session writes it itself after the go: an AC, wording or state the user just gave, a folder or convention the code already has, a few lines of README or CHANGELOG, an issue the user picked with its facts complete. One writer per file at a time. Three files are written by hand, no others: `work/<KEY>.md` (one per story, archived by the hook when it is done), `ARCHITECTURE.md`, and `DESIGN.md` when there is a UI. `stories/<KEY>.json` and `backlog.json` are the board's truth; `TASKS.md` and `ISSUES.md` are generated views; the hooks move every status. Templates under `${CLAUDE_PLUGIN_ROOT}/templates/`. Story schema, events, issues, sprint, project config, readable IDs, spec rules, worktree sessions: `references/workspace.md`.

### Orchestrating without the orchestrator

Spawning team agents yourself, without a pipeline command, makes you the orchestrating session: the orchestrator's bookkeeping for that work is yours.

- No code change and one handoff → no story. Otherwise, before the first spawn, write `.team/stories/<KEY>.json` (pipeline `direct`, a `todo` ticket per builder step), or add to the open story that covers the work (never a second one); update its plan fields after each handoff.
- Done → the hooks close it and archive its file. An orchestrator subagent's returned plan → take over its story and continue from it.
- Spawned agents never write run state or statuses (specialist-rules).

## 5. Handoff

Every agent ends its reply with:

```
### Handoff
- Status: done | blocked | needs-input
- Verdict: PASS | FAIL | PASS (not run: <checks>)   ← gates only; the hook reads it
- Files: <created / changed, or "none">
- Evidence: <commands run and their result, or "none">
- Next: <agent or "user"> — <what>
```

- `done` — step finished, evidence attached → next step (no evidence → treat as `blocked`; no Handoff block → ask the agent for it first). `blocked` — cannot continue → debugger for an unclear failure, architect for a design problem, otherwise the user. `needs-input` — a decision belongs to the user → show them the draft or the question, pass the answer back verbatim (a go: as `Proceed:`).
- Who decides each call (ticket status, closing, severity, ISSUES rows, defer): `references/roles.md` § Who decides.

## References

| Reference (`${CLAUDE_PLUGIN_ROOT}/skills/run-kit/references/`) | Holds | Read when |
|---|---|---|
| `intake.md` (§2) | the intake loop: draft, questions, when to stop | every request to change code or behaviour, before its pipeline |
| `qa-loop.md` (§2, §5) | the QA-Fix loop: rounds, fix batch, not run, non-blocking findings, challenges, the cap | reading a gate result; a round or approval question |
| `workspace.md` (§4) | every `.team/` file, its owner and template; the story JSON, events, issues, sprint, `team.json`; readable IDs; spec rules | creating or checking a `.team/` file or a story |
| `roles.md` (§2, §5) | who owns which quality check (developer, code-reviewer, qa), and who decides each call on the work | a gap or duplicate check between those three; recording a verdict or decision |
