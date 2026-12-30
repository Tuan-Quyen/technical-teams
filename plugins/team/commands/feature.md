---
description: "Build a feature: intake (questions until the contract is clear) → ba / designer / architect / pm only when triggered → developer, tests first → checks → code-reviewer ∥ the gates the diff calls for (security, dba, qa E2E) → fix rounds → writer / devops if suggested"
argument-hint: "<feature description or issue ID (I3)> [+<gate>] [-<gate>] (e.g. +security -qa)"
---

# /technical-team:feature

Build this feature with the technical team:

$ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline* and § The flow.

## When to use

- A new capability, or a change to how the product behaves. A bug → `fix`.
- Empty request → ask what to build, then stop.
- `+<gate>` / `-<gate>` in `$ARGUMENTS` → add to the story's `gates` / `skip` (§ The flow 5; never `-code-reviewer`).

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Intake | – (§ The flow 1; the story: `contract.scope`, `accept`, `out`) | nothing in the three lines is guessed; they go into the plan below |
| 2 | Before the build | only those § The flow 2 triggers, in this order: `technical-team:team-ba` → `## Spec` · `technical-team:team-architect` → `## Design` · `technical-team:team-designer` → `## Screens`, all in `.team/work/<KEY>.md` · `technical-team:team-pm` → tickets in `.team/stories/<KEY>.json` | one line per agent run saying why; the drafts and the three lines shown together, with the tickets, their files and tests → one go (a new UI: also the pick from three samples) → each writes its part; the plan check printed when the story is saved: clean |
| 3 | Build | `technical-team:team-developer` per ticket (`technical-team:team-dba` for migrations) | the plan's go covers it (no step 2 and not a `new` milestone whose plan has its go → the three lines, the ticket, its files and tests → the go); the contract's tests written first and shown failing, then green |
| 4 | Checks | – (the orchestrator runs build, lint, tests) | green; red → back to the builder with the output |
| 5 | Gates, in parallel, once all tickets are built | Skill `technical-team:review` (as a step: gate) ∥ Skill `technical-team:test` (as a step: feature) when `qa` is in `gates` | each gate's `Verdict:` line |
| 6 | Fix rounds | Skill `technical-team:fix` (as a step: findings), then 4 and the gates that must re-run (run-kit `qa-loop.md`) | each round's findings and files shown → a go; no open blocking finding, or the user's answer at the cap |
| 7 | After | the story's `suggest` (`technical-team:team-writer`, `technical-team:team-devops`) | – |
| 8 | Handoff | orchestrator §6 | the story `done` by the hook; one-screen report |

## Done when

- Every gate in `gates` PASS at the current `round` with no open blocking finding (the hook closes the story), and orchestrator §6 is done.
