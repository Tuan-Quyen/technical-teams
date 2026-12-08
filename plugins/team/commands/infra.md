---
description: "Infrastructure work: devops proposal → implement → code-reviewer ∥ security → runbook"
argument-hint: "<infra request>"
---

# /technical-team:infra

Infrastructure work with the technical team:

$ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*.

## When to use

- CI/CD, Docker, deploy, infrastructure. A change to user-facing runtime behaviour is a `feature`.
- Empty request → ask for the request, then stop.
- **Story** — one devops ticket (`<KEY>-T1`), gates `code-reviewer`, `security`. Step 1's brief carries `Story:` but no `Ticket:` (a proposal builds nothing); step 2's carries both.

## As a step

| Mode | Parent step | Runs | Hands back |
|---|---|---|---|
| `ship` | `new` 5 | steps 1–4 in the parent's ship story (CI, run and deploy files from the stack in `ARCHITECTURE.md`); the proposal's OK is still the user's | local checks and review PASS in that story; the runbook path |

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Propose | `technical-team:team-devops` in proposal mode: files, verification, remote steps, rollback | show it to the user and wait for OK |
| 2 | Build | `technical-team:team-devops` implements and verifies locally | local checks with output |
| 3 | Review | `review` (as a step: gate) with security (reports only at T2) | PASS, or blocking findings → `fix` (as a step: findings, devops), then 3 again |
| 4 | Runbook | `technical-team:team-writer` writes `.team/docs/runbooks/<slug>.md` (build, deploy, rollback) from the real files; `technical-team:team-architect` updates "Operations" in `ARCHITECTURE.md` if it changed | – |
| 5 | Close | orchestrator §6 | the exact remote commands for the user in order, plus rollback |

## Done when

- Local checks and review PASS; the user has the remote commands and the rollback in order.
- As a step: the same, in the parent's story; the parent closes.
