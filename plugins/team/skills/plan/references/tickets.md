# Tickets — pm

> Used by: pm · Read when: a ticket breakdown or plan-check problems

Output: the story's `tickets[]` in `.team/stories/<KEY>.json` (run-kit `workspace.md` § Story).

## From the proposal to tickets

One ticket per ticket architect proposed. One too big → split it and tell architect which; never merge two.

```
title    verb + object, ≤8 words, readable without the ID: CART-T2 (add coupon field to checkout)
desc     ≤25 words, only when the title is not enough
owner    developer: app code and its unit tests · dba: migrations, data scripts · devops: CI/CD, Docker, manifests
files    repo-relative; a directory owns everything under it
acs      the spec's ACs it proves; every AC is in at least one ticket
status   "todo"; the hooks move it from there
```

## Slicing

| Size | Do |
|---|---|
| one file or a few, one behaviour, testable alone | keep |
| a few files, one behaviour end to end, with its tests | keep |
| several behaviours: two tickets hiding as one | split |

- Slice vertically (one behaviour through its layers); split horizontally only when a contract lets the halves run in parallel.
- A ticket independent of others is better than a small one that waits for three.

## Dependencies and groups

- `depends` only for a real order: it needs the other ticket's code or migration first.
- `group`: same value = run in parallel. Group 1 has no dependency; a ticket goes in the group after its latest dependency.
- Same group = disjoint `files` and no dependency between them. Two tickets must touch the same file → different groups, or one ticket.
- Shared touch points (routes, DI registry, schema, a shared type) → one early ticket the others depend on.

## Milestones (new projects)

- `<KEY>-M1`, `<KEY>-M2`…; each is its own story (`commands/new.md`) and ends in something the user can see or run.
- M1 is a walking skeleton: build, lint, test runner and one end-to-end slice running.
- A ticket depends only on its own or an earlier milestone.

Sprints and risks: `sprint.md`.

## When the plan check prints problems

Saving the story prints each problem; a schema error refuses the write. Fix exactly those and save again (rules: `SKILL.md` § *The tickets are ready when*).

```
CART-T2, CART-T3 file-overlap: src/cart and src/cart/api.ts overlap in one parallel group
```
