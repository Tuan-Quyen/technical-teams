---
description: "New project from an idea or PRD: ba → architect ∥ designer → pm milestones → each milestone like a feature (qa pre-check first, one E2E run when done) → release check"
argument-hint: "<idea | path/to/PRD> (empty = resume)"
---

# /technical-team:new

Start a new project with the technical team:

$ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*.

## When to use

- A new product from an idea or PRD, no application code yet.
- Empty request → resume from the Running section of `.team/TASKS.md`, or ask for the idea or PRD path. Not a git repo → ask the user to run `git init` first.

## Steps

| # | Step | Agent → writes | Gate / verify |
|---|---|---|---|
| 1 | Requirements | `technical-team:team-ba` → `.team/PRODUCT.md` and the MVP `.team/requirements/<slug>.md` | show its questions to the user and wait |
| 2 | Stack + design | in parallel: `technical-team:team-architect` proposes 2–3 options with one recommended for each stack choice the user left open (a stack the user named is a decision: record it in an ADR), writes `ARCHITECTURE.md` and the ADRs (numbers from the orchestrator); `technical-team:team-designer` (if there is UI) writes `frontend-design/DESIGN.md` and the MVP screen spec `frontend-design/<slug>.md` | show the user and wait for the stack choice |
| 3 | Plan | `technical-team:team-architect` → `.team/system-design/<slug>.md`; `technical-team:team-pm` → each milestone's tickets in its story (`<KEY>-M1` = walking skeleton: build, lint, test runner, one end-to-end slice) | the plan check printed when each story is saved: clean; show the milestones and wait for OK |
| 4 | Build, per milestone | steps 5–8 of `${CLAUDE_PLUGIN_ROOT}/commands/feature.md`: `test` (as a step: pre-check) → build (`technical-team:team-developer`) → [`review` (as a step: gate) → `test` (as a step: feature) → `fix` (as a step: findings)]* | review and test PASS; show what works and how to run it; wait for OK |
| 5 | Ship | `infra` (as a step: ship) in a ship story (a devops ticket, gates `code-reviewer`, `security`) adds CI and run/deploy files; `technical-team:team-writer` writes the README; then `release` (as a step: gate) with version `0.1.0` | release GO / NO-GO |
| 6 | Close | orchestrator §6 | every milestone and ship story `done` by the hook |

- **Stories** — each milestone is its own story (slug `<slug>-m<n>`, key `<KEY>M<n>` with KEY ≤4 capitals, own round and findings), written once the architect's plan names the milestones, before pm fills their tickets; gates `code-reviewer`, `qa` (+ `security`, `dba` as review adds them). One task-list entry per milestone; never skip review or test. A pre-check spec issue stops the milestone before any build (feature.md step 5).
- **Milestone close** — the hook closes the milestone's story when its gates pass; before the next milestone, compact the specs it touched (run-kit `workspace.md` § Compaction). Archive and report (orchestrator §6) once, at step 6.
- Step 5's release re-runs only the gates whose code changed since the last milestone passed; they check the range, not a story: their briefs carry no `Story:` line.

## Done when

- Every milestone story passed its gates and was shown to the user; the release check ran; orchestrator §6 is done.
