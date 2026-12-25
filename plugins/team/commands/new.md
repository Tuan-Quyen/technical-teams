---
description: "New project from an idea or PRD: ba → architect → designer → pm milestones → per milestone the flow (contract, build test-first, checks, gates, fix rounds) → infra → release check"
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

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Spec | `technical-team:team-ba` proposes the milestones (a name and a result each) and writes the spec of the first, `.team/work/<KEY>M1.md`; a later one gets its spec when it starts | its intake → the milestones and the draft shown → the user's go |
| 2 | Stack + design | `technical-team:team-architect` proposes 2–3 options with one recommended for each stack or architecture choice the user left open, then writes `ARCHITECTURE.md` (choices as lines in its `## Decisions`); `technical-team:team-designer` (if there is UI) shows five working styles, writes `DESIGN.md` from the pick, then `## Screens` of the first milestone | each its own intake; the user picks the stack and the style, then a go per draft |
| 3 | Plan | `technical-team:team-architect` → `## Design` of the first milestone and its tickets proposed; `technical-team:team-pm` → its tickets in its story (`<KEY>M1` = walking skeleton: build, lint, test runner, one end-to-end slice) | design and tickets shown → the user's go; the plan check printed when the story is saved: clean |
| 4 | Build, per milestone | `technical-team:feature` (Skill, args `Story: <KEY>M<n>`; the first milestone skips its step 2, done above) in the milestone's story: contract → spec, design and screens as triggered → build → checks → Skill `technical-team:review` (as a step: gate) ∥ Skill `technical-team:test` (as a step: feature) → fix rounds | gates PASS; show what works and how to run it; wait for OK |
| 5 | Ship | Skill `technical-team:infra` (as a step: ship) in a ship story adds CI and run/deploy files; `technical-team:team-writer` writes the README; then Skill `technical-team:release` (as a step: gate) with version `0.1.0` | release GO / NO-GO |
| 6 | Close | orchestrator §6 | every milestone and ship story `done` by the hook |

- **Stories** — each milestone is its own story (slug `<slug>-m<n>`, key `<KEY>M<n>` with KEY ≤4 capitals, own contract, round and findings), written once the user agreed the milestones, before pm fills their tickets. One task-list entry per milestone; never skip its gates.
- The hook closes each milestone's story when its gates pass; archive and report (orchestrator §6) once, at step 6.
- Step 5's release re-runs only the gates whose code changed since the last milestone passed; they check the range, not a story: their briefs carry no `Story:` line.

## Done when

- Every milestone story passed its gates and was shown to the user; the release check ran; orchestrator §6 is done.
