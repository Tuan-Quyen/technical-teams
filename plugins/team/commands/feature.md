---
description: "Build a feature with the technical team, from a clear contract to reviewed, tested code"
argument-hint: "<feature description or issue ID (I3)> [+<gate>] [-<gate>] (e.g. +security -qa)"
---

# /technical-team:feature

Build this feature with the technical team:

$ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline* and § The flow.

## When to use

- A new capability, or a change to how the product behaves. A bug → `fix`.
- Empty request → ask what to build, then stop.
- `+<gate>` / `-<gate>` → the story's `gates` / `skip` (§ The flow 5; never `-code-reviewer`).

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Intake | – (§ The flow 1) | nothing in the contract's three lines is guessed |
| 2 | Before the build | only those § The flow 2 triggers: `technical-team:team-ba` → `technical-team:team-architect` → `technical-team:team-designer` → `technical-team:team-pm` | all drafts shown together → one go; the plan check printed on save: clean |
| 3 | Build | `technical-team:team-developer` per ticket (`technical-team:team-dba` for migrations) | the contract's tests shown failing, then green |
| 4 | Checks | – (the orchestrator runs build, lint, tests) | green; red → back to the builder with the output |
| 5 | Gates, in parallel, once all tickets are built | Skill `technical-team:review` (as a step: gate) ∥ Skill `technical-team:test` (as a step: feature) when `qa` is in `gates` and the change is not trivial (§ The flow 5) | each gate's `Verdict:` line |
| 6 | Fix rounds | Skill `technical-team:fix` (as a step: findings), then 4 and the gates that must re-run (run-kit `qa-loop.md`) | each round has its go; no open blocking finding, or the user's answer at the cap |
| 7 | After | the story's `suggest` (`technical-team:team-writer`, `technical-team:team-devops`) | – |
| 8 | Handoff | orchestrator §6 | the story `done` by the hook; one-screen report |

- **Step 2 shows** — one line per agent run saying why, the three lines, the drafts, the tickets with their files and tests; a new UI: also the pick from three samples. After the go each writes its part:
  ```
  ba ## Spec · architect ## Design · designer ## Screens   → .team/work/<KEY>.md
  pm tickets                                               → .team/stories/<KEY>.json
  ```
- **Step 3's go** — the plan's go covers it. No step 2, and not a `new` milestone whose plan has its go → show the three lines, the ticket, its files and tests, and wait.

## Done when

- Every gate in `gates` PASS at the current `round` with no open blocking finding (the hook closes the story), and orchestrator §6 is done.
