---
description: "Show the project's progress and risks from the board; also plans or closes a sprint"
argument-hint: "[close | plan [<weeks>] [<goal or epic>]]"
---

# /technical-team:standup

Standup: $ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*. No code changes; no pm spawn for status: the report is code.

## When to use

- "Standup / status / progress / sprint / risks", only when the user asks.
- "Close the sprint / sprint review" → `close`.
- "Plan a sprint / what goes in the next sprint" → `plan`.

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `report` | a parent that needs the board picture (a resume, a story's close report) | step 1 only | the report lines and its signals; no pm spawn |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Report | – (`report` below) | no `.team/stories/` and no `backlog.json` → say nothing is planned yet and stop (`plan`: go on) |
| 1b | Plan (`plan` only) | load `technical-team:plan`, run `references/sprint.md` steps 1–5; a new epic → `feature` steps 1–2 with `technical-team:team-ba`, `technical-team:team-architect`, `technical-team:team-designer` (UI), `technical-team:team-pm`, then stop before its Build | one go for spec, design and tickets together; the plan check printed on save: clean |
| 2 | Signals | `technical-team:team-pm`, only when `signals:` is not `none`, or for `close` and `plan`: Read and Write `.team/stories/*.json`, `.team/backlog.json`, today's date, the report lines, one mode line below | an action or owner for each signal |
| 3 | Show | – | the report, pm's actions, new or changed risks; ask nothing unless pm's Handoff needs a decision |
| 4 | `close` | – (`close-sprint` below) | its output shown |
| 5 | `plan` | – | goal, committed tickets, not-fit list, critical path and risks shown → the user's OK; then `from-issue I<n>` per committed backlog issue, and pm writes the sprint |

```
python3 ${CLAUDE_PLUGIN_ROOT}/tools/team_state.py report .team
python3 ${CLAUDE_PLUGIN_ROOT}/tools/team_state.py close-sprint .team     # --delete when the project's CLAUDE.md/AGENTS.md says closed work is deleted
```

Mode line by request (`plan`: each candidate's priority source, Must / Should / Could or `I<n>`, goes under **Constraints**):

```
signals  PM mode: signals. For each signal: who unblocks it or the re-plan; an ended sprint → propose the close; each open risk: still applies,
         its mitigation. Statuses are the hooks': never write one.
close    PM mode: close sprint. Sprint review in your handoff (tickets committed vs done, carry-over by ID); move unfinished tickets' sprint
         to the next one; set sprint.next when empty.
plan     PM mode: sprint plan. Load plan (references/sprint.md). Length from this brief; fill the sprint by priority, then dependency order,
         for the goal; list what did not fit and the critical path; write the sprint only when the user's OK is in a brief.
```

## Done when

- The report is shown; pm ran only on its signals.
- As a step (`report`): the report lines and signals are handed back; nothing written.
- `close`: pm's review shown, `close-sprint` ran, the next sprint is current.
- `plan`: the sprint is open in `backlog.json` with the user's OK, per plan § The sprint is ready when; no build started.
