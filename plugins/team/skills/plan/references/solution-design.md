# Solution design — architect

> Used by: architect · Read when: a non-trivial design, a new project's architecture, or an architecture decision

Output: `## Design` of `.team/work/<KEY>.md` (`templates/core/STORY.md`: Approach · Contracts · Data), the proposed tickets in the Handoff, and `.team/ARCHITECTURE.md` when the system's shape changes.

## Design

1. **Read first** — the spec, `ARCHITECTURE.md`, and the code on the path (entry points, modules, tests, config), cited `file:line`. Library or platform behaviour → its docs (context7 or the vendor's); a command or flag you cannot run → `unverified`.
2. **Drivers** — name the 2–4 that really constrain this change: functional fit (who owns the behaviour today) · data (entities, ownership, consistency, volume, retention) · performance and scale, when the spec names them · reliability (failure modes, retries, idempotency) · security and privacy (authz, sensitive data, trust boundaries) · operability (config, rollout, rollback, observability) · maintainability (fit with existing patterns, test seams).
3. **Options** — at least two for a real decision, the smallest that fits existing patterns first; compare on the drivers only, pick one and name its cost. A new dependency, layer or service must pay for itself by a driver. The choice and what lost → one line in `## Decisions`.
4. **Contracts first** — each endpoint, event or function in a fenced block: full field names and types, response, errors (codes, shapes) and its compatibility rule, so parallel tickets depend on contracts, not on each other's code.
5. **Data** — statements and rollback in a fenced `sql` block; a table that is big or in use → dba advises first (expand → backfill → contract, lock and duration at real size); order the tickets to match (code that reads both shapes before the contract step).
6. **Risks** — a new one goes in the Handoff with how it is handled (a test, a flag, a staged rollout, a spike), for ba to add to the spec. A risk that blocks the design → `needs-input` with options.
7. **Tickets to propose** — one per independently testable change, with files, dependencies and ACs; vertical where possible so a ticket proves an AC by itself; parallel ones touch disjoint files, shared files (routes, registries, schema) go in one the others depend on. A new project's first milestone is a walking skeleton: build, lint, test runner and one end-to-end slice.

## Picking an architecture

The user's choice, or what the code already does, wins. Nobody chose → propose one per side with its reason; these are starting points, not rules:

| Architecture | Often fits |
|---|---|
| MVC | a web app rendered on the server |
| MVP | an older Android app on Views |
| MVVM | Compose, SwiftUI, Vue, React with hooks |
| BLoC | Flutter with many states |
| Clean Architecture | a large app, or complex business rules |
| Layered (Route, Service, Repository) | an API server |

## Decisions

A line in the `## Decisions` of `ARCHITECTURE.md` (`YYYY-MM-DD: <choice>, not <alternative>: <why>`), after the user's go:

| Worth a line | Not |
|---|---|
| lasting and costly to reverse (stack, framework, database, protocol) | local to one module and cheap to change |
| a cross-cutting rule (auth model, error format, ID scheme, versioning) | already said by an earlier line |
| a deliberate exception to an existing pattern | a detail that matters to one story only (its own `## Decisions`) |

A decision that no longer holds → a new line naming the one it replaces, and the old line goes.
