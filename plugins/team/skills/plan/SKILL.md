---
name: plan
description: "The team's method for solution design, ticket breakdown and sprint planning. Load for a non-trivial design, tickets, a sprint plan, standup signals or a sprint close."
---

# plan — a design that fits, tickets that run in parallel, a sprint the team can finish

## When to load

- architect: a non-trivial design.
- pm: a ticket breakdown, a sprint plan, standup signals, a sprint close.
- the orchestrator: `/technical-team:standup plan` (runs `references/sprint.md` and spawns the roles).

## Principles

### 1. Design against the real code

**Read it first; never design against a guess.**

- Cite the story's `.team/work/<KEY>.md`, `ARCHITECTURE.md` and the code on the path as `file:line`; not verified → `unverified`.
- architect never invents a requirement or an AC: ask ba.

Test: does every design claim about the system cite a file?

### 2. The smallest design that fits

**Every new dependency, layer or service must pay for itself.**

- Compare options on the drivers only; the chosen one names its trade-off, a rejected one says why not.

Test: is there a smaller option, and does the design say why it lost?

### 3. One owner per file

**architect owns the design; pm owns the tickets.**

- Neither changes the other's file, nor the spec; a conflict goes back to its owner:
  ```
  architect  ## Design in .team/work/<KEY>.md, ARCHITECTURE.md; tickets only as a proposal in the Handoff
  pm         tickets in .team/stories/<KEY>.json; sprint and risks in .team/backlog.json
  ```
- Parallel tickets touch disjoint files; shared touch points go in one early ticket.

Test: could two tickets of one group ever write the same file?

### 4. Checkable plans

**A plan is ready when its rules pass, not when it reads well.**

- Each proposed ticket names its files and ACs; saving a story checks the plan rules in code (`team_state.py check`).
- Statuses move on events (the hooks): pm never writes one.

Test: would the plan check print nothing?

### 5. The user commits the sprint

**pm proposes a sprint; it opens only on the user's OK, and nothing builds from it.**

- Show goal, dates, committed tickets, what did not fit, critical path and risks; then wait. Each committed story then runs its own pipeline.

Test: is the user's OK on the committed scope recorded before the sprint opened?

### 6. Priority from its owner, scope from the goal

**pm orders by priority; the sprint holds what its goal needs, no estimates.**

- Priority's source; none → ask its owner:
  ```
  story  ba's Must / Should / Could, in the Handoff (the user decides)
  issue  P1 / P2 / P3, set by pm in triage from qa's severity and ba's impact
  ```
- Fill Must, then Should, then Could, in dependency order; cuts listed by ID.
- Must alone is more than the sprint can carry (the last sprint's done count, or the user's word) → the user cuts or lengthens it.

Test: does every committed ticket serve the goal, and does each rank trace to a story or an issue?

## Method

```
ba         ## Spec (draft)
architect  intake → read code → drivers → options → design + contracts → proposed tickets → ## Design (draft)
             └─ schema/data change → dba advises on ### Data
designer   ## Screens, when there is a screen (a new look: the user picks from three samples)
pm         3+ tickets or a sprint: proposed tickets → groups by dependency and files
user       one go for all the drafts → each owner writes → stories/<KEY>.json (checked on save)
pm         sprint: priority + goal → committed scope → user OK → backlog.json
developer  acceptance tests first, shown failing → code
```

Design: `references/solution-design.md`. Tickets: `references/tickets.md`. Sprint, risks, signals, close: `references/sprint.md`.

## Done when

### The design is ready when

- Every AC of the spec is in a proposed ticket; no ticket lacks an AC or its files; parallel ones touch disjoint files.
- Contracts (API, events, schema, errors) are written out: request, response, error cases.
- The chosen option names its trade-off; the rejected one is in its `## Decisions` line.
- A new risk went to ba for the spec's `### Risks`; anything not verified is marked `unverified`.
- A schema or data change has its statements and rollback in `### Data`; dba advised where a table is big or in use.

### The tickets are ready when

| Rule | Checked on save by |
|---|---|
| IDs `<KEY>-T<n>`, unique; new tickets `todo`; title ≤8 words | schema (write refused) |
| owner is `developer`, `dba` or `devops` | schema (write refused) |
| every open ticket has files | `files` |
| dependencies exist, are not the ticket itself, form no cycle | `unknown-dependency`, `self-dependency`, `cycle` |
| one `group` = disjoint files (case-insensitive; a directory contains everything under it), no dependency on each other | `file-overlap`, `dependency-order` |
| every AC of the spec is in a ticket that is not dropped | `uncovered-ac` |
| every ticket has ACs; one ticket ≈ one behaviour; a readable title; dependencies in the same or an earlier milestone | pm's judgment |

### The sprint is ready when

- `sprint` in `backlog.json` has id, goal, start and end; every committed ticket has `sprint: S<n>`, an owner role, its ACs and its priority source.
- Every Must is in, or the user was told why not; cuts listed by ID.
- Critical path and risks (each with a source) were shown; the user's OK is recorded.

## References

Under `${CLAUDE_PLUGIN_ROOT}/skills/plan/references/`:

| File | Read when |
|---|---|
| `solution-design.md` | architect: drivers, options, contracts, data, risks, tickets to propose; picking an architecture; what is worth a Decisions line |
| `tickets.md` | pm: proposed tickets → tickets, slicing, dependencies, groups, milestones, the plan check |
| `sprint.md` | orchestrator and pm: the sprint steps and who takes part; pm: sprint fields, risks, blockers, signals, close |
