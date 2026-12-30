---
name: plan
description: "The team's planning method: solution design that fits the real code, the tickets it proposes, ticket breakdown that passes the plan check (slices, owners, files, dependencies, parallel groups, milestones), and sprint planning from a goal or epic to a committed sprint (who takes part in each step, priority from ba and qa, goal fit, critical path, risks, standup signals, sprint close). architect loads it for a non-trivial design; pm for tickets, a sprint, standup signals or a close; the orchestrator for `standup plan`."
---

# plan — a design that fits, tickets that run in parallel, a sprint the team can finish

A plan is good when the developer needs no second design pass, parallel tickets never touch the same file, each ticket proves its ACs on its own, and the user committed the sprint knowingly.

## When to load

architect, for a non-trivial design; pm, for a ticket breakdown, a sprint plan, standup signals or a sprint close; the orchestrator, for `/technical-team:standup plan` (it runs `references/sprint.md` and spawns the roles).

## Principles

### 1. Design against the real code

**Read it first; never design against a guess.**

- The story's `.team/work/<KEY>.md`, `ARCHITECTURE.md` and the code on the path, cited `file:line`. Anything you could not verify is marked `unverified`.
- architect never invents a requirement or an AC: ask ba.

Test: does every design claim about the system cite a file?

### 2. The smallest design that fits

**Every new dependency, layer or service must pay for itself.**

- Compare options on the drivers only; the chosen option names its trade-off, a rejected one says why not.

Test: is there a smaller option, and does the design say why it lost?

### 3. One owner per file

**architect owns the design; pm owns the tickets.**

- architect: `## Design` in `.team/work/<KEY>.md`, `ARCHITECTURE.md`; tickets only as a proposal in the Handoff. pm: the tickets in `.team/stories/<KEY>.json`, the sprint and risks in `.team/backlog.json`.
- Neither changes the other's file, nor the spec: a conflict goes back to its owner.
- Parallel tickets touch disjoint files; shared touch points go in one early ticket.

Test: could two tickets of one group ever write the same file?

### 4. Checkable plans

**A plan is ready when its rules pass, not when it reads well.**

- Each proposed ticket names its files and ACs; the plan rules below are checked in code each time a story is saved (`team-state.mjs check`).
- Statuses move on events (the hooks): pm never writes one.

Test: would the plan check print nothing?

### 5. The user commits the sprint

**pm proposes a sprint; it opens only on the user's OK, and nothing builds from it.**

- Show goal, dates, committed tickets, what did not fit, critical path and risks, each question already asked; then wait. Each committed story then runs its own pipeline.

Test: is the user's OK on the committed scope recorded before the sprint opened?

### 6. Priority from its owner, scope from the goal

**pm orders by priority, never sets it; the sprint holds what its goal needs, no estimates.**

- Stories: ba's Must / Should / Could, said in the Handoff (the user decides). Issues: P1 / P2 / P3 set by pm in triage, from qa's severity and ba's impact. No priority → ask its owner.
- Fill Must, then Should, then Could, in dependency order; cuts listed by ID. Must alone more than the sprint can carry (the last sprint's done count, or the user's word) → the user cuts or lengthens it.

Test: does every committed ticket serve the goal, and does each rank trace to a story or an issue?

## Method

```
## Spec (ba, draft)
   │
   ▼
architect: intake → read code → drivers → options → design + contracts → proposed tickets → ## Design (draft)
   │                                        └─ schema/data change → dba advises on ### Data
   ▼
## Screens (designer, when there is a screen; a new look: the user picks from three samples)
   │
   ▼
pm (3+ tickets or a sprint): the proposed tickets → groups by dependency and files → the user's one go for all the drafts → each owner writes → stories/<KEY>.json (code-checked on save)
   │
   ▼
pm: sprint — priority (ba, qa) + goal → committed scope → user OK → backlog.json
   │
   ▼
developer: acceptance tests first, shown failing → code
```

Design steps: `references/solution-design.md`. Tickets: `references/tickets.md`. Sprint steps, who takes part, risks, standup signals and close: `references/sprint.md`.

## Done when

### The design is ready when

- Every AC of the spec is in a proposed ticket; no ticket lacks an AC.
- Contracts (API, events, schema, errors) are written out: request, response, error cases.
- Each proposed ticket names its files and ACs; those meant to run in parallel touch disjoint files.
- The chosen option names its trade-off; the rejected one is in its `## Decisions` line.
- A new risk went to ba for the spec's `### Risks`; anything you could not verify is marked `unverified`.
- A schema or data change has its statements and rollback in `### Data`; dba advised where a table is big or in use.

### The tickets are ready when (schema and plan check on save check the first six in code)

| Rule | Code check |
|---|---|
| IDs `<KEY>-T<n>` with the story key, unique; new tickets `todo`; title ≤ 8 words | schema (write refused) |
| owner is `developer`, `dba` or `devops` | schema (write refused) |
| every open ticket has files | `files` |
| dependencies exist, are not the ticket itself, and form no cycle | `unknown-dependency`, `self-dependency`, `cycle` |
| tickets with one `group` have disjoint files (case-insensitive; a directory contains everything under it) and do not depend on each other | `file-overlap`, `dependency-order` |
| every AC of the spec is in a ticket that is not dropped | `uncovered-ac` |
| every ticket has ACs; one ticket ≈ one behaviour; a title a user can read; dependencies in the same or an earlier milestone | pm's judgment |

### The sprint is ready when

- `sprint` in `backlog.json` has id, goal, start and end; every committed ticket has `sprint: S<n>`.
- Every Must is in, or the user was told why not; cuts listed by ID; every committed ticket has an owner role, its ACs and its priority source.
- Critical path and risks (each with a source) were shown; the user's OK is recorded.

## References

Under `${CLAUDE_PLUGIN_ROOT}/skills/plan/references/`:

| File | Read when |
|---|---|
| `solution-design.md` | architect: drivers, options and trade-off, contracts, data, risks, the tickets to propose; picking an architecture; what is worth a Decisions line |
| `tickets.md` | pm: proposed tickets → tickets, slicing, dependencies, groups, milestones, the plan check |
| `sprint.md` | orchestrator and pm: the sprint steps and who takes part, goal fit, critical path; pm: sprint fields, risks and blockers, standup signals, closing a sprint |
