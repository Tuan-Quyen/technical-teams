---
description: "Build a feature: contract → ba / designer / architect / pm only when triggered → developer, tests first → checks → code-reviewer ∥ the gates the diff calls for (security, dba, qa E2E) → fix rounds → writer / devops if suggested"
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
| 1 | Contract | – (the story: `contract.scope`, `accept`, `out`) | shown to the user in one line; they may correct it |
| 2 | Before the build | only those § The flow 2 triggers: `technical-team:team-ba` → `.team/requirements/<slug>.md` · `technical-team:team-designer` → `.team/frontend-design/<slug>.md` · `technical-team:team-architect` → `.team/system-design/<slug>.md` · `technical-team:team-pm` → tickets in `.team/stories/<KEY>.json` | one line per agent run saying why; ba's questions → the user; the architect's plan → the user's OK; the plan check printed when the story is saved: clean |
| 3 | Build | `technical-team:team-developer` per ticket (`technical-team:team-dba` for migrations) | the contract's tests written first and shown failing, then green |
| 4 | Checks | – (the orchestrator runs build, lint, tests) | green; red → back to the builder with the output |
<<<<<<< HEAD
| 5 | Gates, in parallel, once all tickets are built | Skill `technical-team:review` (as a step: gate) ∥ Skill `technical-team:test` (as a step: feature) when `qa` is in `gates` | each gate's `Verdict:` line |
| 6 | Fix rounds | Skill `technical-team:fix` (as a step: findings), then 4 and the gates that must re-run (run-kit `qa-loop.md`) | no open blocking finding, or the user's answer at the cap |
=======
| 5 | Gates, in parallel, once all tickets are built | `review` (as a step: gate) ∥ `test` (as a step: feature) when `qa` is in `gates` | each gate's `Verdict:` line |
| 6 | Fix rounds | `fix` (as a step: findings), then 4 and the gates that must re-run (run-kit `qa-loop.md`) | no open blocking finding, or the user's answer at the cap |
>>>>>>> 4e7efe27ec2bf3abbaa717cd734ab665c95733f5
| 7 | After | the story's `suggest` (`technical-team:team-writer`, `technical-team:team-devops`) | – |
| 8 | Handoff | orchestrator §6 | the story `done` by the hook; one-screen report |

## Done when

- Every gate in `gates` PASS at the current `round` with no open blocking finding (the hook closes the story), and orchestrator §6 is done.
