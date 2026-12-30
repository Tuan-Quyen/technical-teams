---
description: "Standup / status report from the board in code (`team-state.mjs report`): done, doing, blocked, stalled, sprint progress; pm only when the report shows signals (blocked, stalled, sprint ended, open risks); `close` ends the sprint with pm's review and archives its done work; `plan` plans a sprint from a goal or epic (ba → architect → pm) and opens it on your OK"
argument-hint: "[close | plan [<weeks>] [<goal or epic>]]"
---

# /technical-team:standup

Standup: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*. No code changes; no pm spawn for status: the report is code.

## When to use

- "Standup / status / progress / sprint / risks", only when the user asks.
- "Close the sprint / sprint review" → `close`.
- "Plan a sprint / sprint planning / what goes in the next sprint" → `plan`.

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `report` | a parent that needs the board picture (a resume, a story's close report) | step 1 only | the report lines and its signals; no pm spawn |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Report | – | run `node ${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs report .team`; no `.team/stories/` and no `backlog.json` → say there is nothing planned yet and stop (`plan`: go on) |
| 1b | Plan (`plan` only) | load `technical-team:plan` and run `references/sprint.md` steps 1–5: goal and length from the user, the backlog, a new epic through `feature` steps 1–2 with `technical-team:team-ba`, `technical-team:team-architect`, `technical-team:team-pm` (and `technical-team:team-designer` for UI), then stop before its step 3 (Build) | one go for spec, design and tickets together; the plan check printed when the story is saved: clean |
| 2 | Signals | `technical-team:team-pm` with Read `.team/stories/*.json`, `.team/backlog.json`, Write the same, today's date, the report lines and one mode line below — only when the report's `signals:` line is not `none`, or for `close` and `plan` | pm's handoff names an action or owner for each signal |
| 3 | Show | – | print the report and pm's actions and new or changed risks; ask nothing unless pm's Handoff needs a decision. `close` → run `node ${CLAUDE_PLUGIN_ROOT}/tools/team-state.mjs close-sprint .team` (`--delete` when the project's CLAUDE.md/AGENTS.md says closed work is deleted) and show its output. `plan` → show goal, committed tickets, not-fit list, critical path and risks, and wait for the user's OK; then run `from-issue I<n>` for each committed backlog issue, and pm writes the sprint |

Mode line by request:
- empty, with signals → `PM mode: signals. For each signal: who unblocks it or the re-plan; an ended sprint → propose the close; each open risk: still applies, its mitigation. Statuses are the hooks': never write one.`
- `close` → `PM mode: close sprint. Sprint review in your handoff (tickets committed vs done, carry-over by ID); move unfinished tickets' sprint to the next one; set sprint.next when empty.`
- `plan …` → `PM mode: sprint plan. Load plan (references/sprint.md). Length from this brief; fill the sprint by priority, then dependency order, for the goal; list what did not fit and the critical path; write the sprint only when the user's OK is in a brief.` Give each candidate's priority source (the story's Must / Should / Could, issue `I<n>`) under **Constraints**.

## Done when

- The report is shown; pm ran only on its signals (statuses are the hooks' job, never pm's).
- As a step (`report`): the report lines and signals are handed back; nothing written.
- `close`: pm's review shown, `close-sprint` ran, the next sprint is current.
- `plan`: the sprint is open in `backlog.json` with the user's OK, per plan § The sprint is ready when; no build started.
