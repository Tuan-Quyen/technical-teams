---
description: "New project from an idea or PRD: ba → architect → designer → pm drafts, one go for the plan and one for the look → per milestone the flow (contract, build test-first, checks, gates, fix rounds) → run or package files → release check"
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
| 1 | Spec | `technical-team:team-ba` proposes the milestones (a name and a result each) and drafts the spec of the first, `.team/work/<KEY>M1.md`; a later one gets its spec once the one before it passed | the draft, passed on in the next briefs; no stop |
| 2 | Stack + design | `technical-team:team-architect` drafts `ARCHITECTURE.md` (the recommended choice for whatever the user left open, what lost in its `## Decisions`), `## Design` of the first milestone and its tickets; `technical-team:team-designer` (if there is UI) makes the page of three working samples | the drafts and the page; the only questions are the ones no draft can settle (designer: which product of this kind they are used to), asked together |
| 3 | Plan | `technical-team:team-pm` drafts the tickets of `<KEY>M1` (a walking skeleton: build, lint, test runner, one end-to-end slice). Show it all at once: milestones, the contract's three lines, spec, stack, design, tickets with files and tests, and the page of samples | **one go for the plan, one pick for the look, nothing else before the build**; then each owner writes what it drafted, designer `DESIGN.md` and `## Screens` from the pick; the plan check printed when the story is saved: clean |
| 4 | Build, per milestone | `technical-team:feature` (Skill, args `Story: <KEY>M<n>`; the first milestone skips its steps 1–2 and asks for no go: step 3's covers its build) in the milestone's story: contract → spec, design and screens as triggered → build → checks → Skill `technical-team:review` (as a step: gate) ∥ Skill `technical-team:test` (as a step: feature) → fix rounds | gates PASS; show what works and how to run it (*First version* below); then the next milestone's plan, with its one go (`feature` step 2) |
| 5 | Ship | Skill `technical-team:infra` (as a step: ship) in a ship story: how to run or package it on this machine; `technical-team:team-writer` writes the README; then Skill `technical-team:release` (as a step: gate) with version `0.1.0` | release GO / NO-GO |
| 6 | Close | orchestrator §6 | every milestone and ship story `done` by the hook |

- **Stories** — each milestone is its own story (slug `<slug>-m<n>`, key `<KEY>M<n>` with KEY ≤4 capitals, `pipeline: "new"` (the hook reads it for the new-UI rule), own contract, round and findings), written once the user agreed the milestones, before pm fills their tickets. One task-list entry per milestone; never skip its gates.
- **First version** — a milestone that is only the technical frame is shown as "not a version to judge yet", with what is still missing. Invite the user to try one only when it has the basic tools people expect of that kind of app.
- The hook closes each milestone's story when its gates pass; archive and report (orchestrator §6) once, at step 6.
- Step 5's release re-runs only the gates whose code changed since the last milestone passed; they check the range, not a story: their briefs carry no `Story:` line.

## Done when

- Every milestone story passed its gates and was shown to the user; the release check ran; orchestrator §6 is done.
