# Tickets — pm

> Used by: pm · Read when: a ticket breakdown or plan-check problems

Output: the story's `tickets[]` in `.team/stories/<KEY>.json` (run-kit `workspace.md` § Story). Every new ticket is `status: "todo"`; the hooks move it from there.

## From plan steps to tickets

- One ticket per implementation-plan step. A step too big for one ticket → split it and tell the architect which step; never merge two steps into one ticket.
- `title`: verb + object, ≤ 8 words, readable without the ID (`CART-T2 (add coupon field to checkout)`); detail in `desc` (≤ 25 words) only when the title is not enough.
- `owner`: `developer` for app code and its unit tests, `dba` for migrations and data scripts, `devops` for CI/CD, Docker, manifests.
- `files`: the step's paths, repo-relative; a directory owns everything under it.
- `acs`: the requirement IDs (`CART-AC1`) the ticket proves; every AC of the story appears in at least one ticket.

## Slicing

| Size | Means | Do |
|---|---|---|
| one file or a few, one behaviour | testable alone | keep |
| a few files, one behaviour end to end, with its tests | testable alone | keep |
| several behaviours | two tickets hiding as one | split |

- Slice vertically (one behaviour through its layers) so each ticket can be tested alone; split horizontally only when a contract lets the halves run in parallel.
- A ticket independent of others is better than a small one that waits for three.

## Dependencies and groups

- `depends` only for a real order: it needs the other ticket's code or migration first.
- `group`: tickets with the same value run in parallel. Group 1 holds tickets with no dependency; a ticket goes in the group after its latest dependency.
- Same group = disjoint `files` and no dependency between them. Two tickets that must touch the same file → different groups, or one ticket.
- Shared touch points (routes, DI registry, schema, a shared type) → one early ticket the others depend on.

## Milestones (new projects)

- `<KEY>-M1`, `<KEY>-M2`…; each milestone is its own story (`commands/new.md`). M1 is a walking skeleton: build, lint, test runner and one end-to-end slice running.
- Each milestone ends in something the user can see or run; a ticket depends only on its own or an earlier milestone.

Sprints and risks: `sprint.md`.

## When the plan check prints problems

Saving the story prints each problem with the ticket, the rule and the detail (`CART-T2, CART-T3 file-overlap: src/cart and src/cart/api.ts overlap in one parallel group`); a schema error refuses the write. Fix exactly those and save again. The rules are in `SKILL.md` § *The tickets are ready when*.
