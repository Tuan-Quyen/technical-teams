---
description: "Infrastructure work: devops proposal → your OK → the flow with devops as builder (checks → code-reviewer ∥ the gates the diff calls for, typically security → fix rounds) → runbook"
argument-hint: "<infra request>"
---

# /technical-team:infra

Infrastructure work with the technical team:

$ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline* and § The flow.

## When to use

- Docker, deploy, infrastructure; CI/CD only when the user asks for it, never proposed. A change to user-facing runtime behaviour is a `feature`.
- Empty request → ask for the request, then stop.
- **Story** — one devops ticket (`<KEY>-T1`). Step 1's brief carries `Story:` but no `Ticket:` (a proposal builds nothing); step 2's carries both.

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `ship` | `new` 5 | steps 1–5 in the parent's ship story (how to run or package it on this machine, from the stack in `ARCHITECTURE.md`; nothing else unless the user asked for it); the proposal's OK is still the user's | checks and gates PASS in that story; the runbook path |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Intake, then propose | – (§ The flow 1; as a step: the parent's contract), then `technical-team:team-devops` in proposal mode: files, verification, remote steps, rollback | show it to the user and wait for OK; the OK'd proposal completes the contract (`out`: its remote steps, the user's) |
| 2 | Build | `technical-team:team-devops` implements and verifies locally | local checks with output |
| 3 | Checks + gates | § The flow 4–5: the orchestrator's checks, then Skill `technical-team:review` (as a step: gate) — code-reviewer ∥ what the diff adds (typically security) | each gate's `Verdict:` line |
| 4 | Fix rounds | Skill `technical-team:fix` (as a step: findings), devops as fixer, then 3 again | no open blocking finding |
| 5 | Runbook | `technical-team:team-writer` writes the project's `docs/runbooks/<slug>.md` (build, deploy, rollback) from the real files; `technical-team:team-architect` updates `## Commands` in `ARCHITECTURE.md` if one changed | shown first → the user's go |
| 6 | Close | orchestrator §6 | the exact remote commands for the user in order, plus rollback |

## Done when

- Checks and gates PASS; the user has the remote commands and the rollback in order.
- As a step: the same, in the parent's story; the parent closes.
