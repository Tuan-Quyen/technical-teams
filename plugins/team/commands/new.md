---
description: "Start a new product from an idea or PRD and build it milestone by milestone"
argument-hint: "<idea | path/to/PRD> (empty = resume)"
---

# /technical-team:new

Start a new project with the technical team:

$ARGUMENTS

Load `technical-team:run-kit` and run this per its §2 *Running a pipeline*.

## When to use

- A new product from an idea or PRD, no application code yet.
- Empty request → resume from the Running section of `.team/TASKS.md`, or ask for the idea or PRD path.
- Not a git repo → ask the user to run `git init` first.

## Steps

| # | Step | Agent | Gate / verify |
|---|---|---|---|
| 1 | Spec | `technical-team:team-ba` proposes the milestones (a name and a result each) and drafts the first one's spec, `.team/work/<KEY>M1.md` | the draft goes on in the next briefs; no stop |
| 2 | Stack + design | `technical-team:team-architect` drafts `ARCHITECTURE.md`, `## Design` of the first milestone and its tickets; `technical-team:team-designer` (if there is UI) makes the page of three samples | the drafts and the page; ask only what no draft can settle, together |
| 3 | Plan | `technical-team:team-pm` drafts the tickets of `<KEY>M1`, a walking skeleton: build, lint, test runner, one end-to-end slice | **one go for the plan, one pick for the look, nothing else before the build**; then each owner writes its draft; the plan check printed on save: clean |
| 4 | Build, per milestone | Skill `technical-team:feature` (args `Story: <KEY>M<n>`) in the milestone's story, with Skill `technical-team:review` (as a step: gate) ∥ Skill `technical-team:test` (as a step: feature) | gates PASS; show what works and how to run it; then the next milestone's plan, with its one go (`feature` step 2) |
| 5 | Ship | Skill `technical-team:infra` (as a step: ship) in a ship story → `technical-team:team-writer` writes the README → Skill `technical-team:release` (as a step: gate) with version `0.1.0` | release GO / NO-GO |
| 6 | Close | orchestrator §6, once | every milestone and ship story `done` by the hook |

- **Step 1** — a later milestone gets its spec once the one before it passed.
- **Step 2** — architect picks the recommended choice for whatever the user left open; what lost goes in `## Decisions`. The usual open question: which product of this kind they are used to (designer).
- **Step 3 shows, all at once** — milestones, the contract's three lines, spec, stack, design, tickets with files and tests, the page of samples. Designer writes `DESIGN.md` and `## Screens` from the pick.
- **Step 4, first milestone** — skips `feature` steps 1–2 and asks for no go: step 3's covers its build.
- **Step 5's release** — re-runs only the gates whose code changed since the last milestone passed; they check the range: no `Story:` line in their briefs.
- **Stories** — one per milestone, written once the user agreed the milestones, before pm fills the tickets; one task-list entry each; never skip its gates:
  ```
  slug <slug>-m<n> · key <KEY>M<n> (KEY ≤4 capitals) · pipeline "new" (the hook reads it for the new-UI rule) · own contract, round, findings
  ```
- **First version** — a milestone that is only the technical frame → "not a version to judge yet", with what is still missing. Invite the user to try one only when it has the basic tools people expect of that kind of app.

## Done when

- Every milestone story passed its gates and was shown to the user; the release check ran; orchestrator §6 is done.
