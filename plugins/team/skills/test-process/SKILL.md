---
name: test-process
description: "The QA engineer's dev-test method: the scope of each testing qa mode (smoke, feature E2E, retest, test, release), reaching a test state fast and reusing it, faking hard-to-reach data. qa loads it before a live or E2E check; developer and debugger read its references for a repro."
---

# test-process — test the change, from the nearest state, no wider

qa here is dev-test: it proves the change does what its ACs say. Deep testing (exploratory, UX, accessibility, test plans, wide regression, performance) is not this team's job.

## When to load

qa, before a live or E2E check. `team-qa` holds the rules; this skill holds the mode scopes and the state setup.

## Principles

### 1. Expected results come from a source

**Never from current behaviour, never invented.**

- The ACs, the frontend design or the docs. An unclear AC → a `spec:` finding for its owner.

Test: can you cite the line each expected result comes from?

### 2. The mode sets the scope

**Test what the mode names; everything else is out of scope.**

- Another screen, flow, ticket or feature is never tested or reported; a crash or data loss seen on the way is one `Noticed:` line.

Test: does every check you ran trace to the mode's scope?

### 3. Start next to the change

**Reuse the setup; never replay sign-in and navigation to reach a screen.**

- Replay the flow only when the flow is what you test: a `feature` E2E run, or a change to sign-in or navigation itself.

Test: did each check start from the reused state?

## Method

### Modes

| Mode | When | Scope |
|---|---|---|
| `smoke` | a fix, as a gate in parallel with review | the screen or function it names: its regression test, the contract's acceptance tests, the related suite |
| `feature` | a feature or a `new` milestone, once every ticket is built | one E2E run of each of its flows through the real interface, then each acceptance test, then the suite |
| `retest` | after a fix round | the listed findings and the suite; a flow again only when the fix touched it |
| `test` | `/technical-team:test` | the story's ACs: the missing integration, E2E and acceptance tests |
| `check` | an issue of type `check`, in a batch or alone | what its `accept` names, once what it `needs` is there; no story, no test files |
| `release` | `/technical-team:release` | the full suite and a smoke of the main flows |

No mode runs exploratory, boundary hunting or UX heuristics. qa runs only when it is one of the story's gates; a `check` has no story.

## Done when

- Every check traces to the mode's scope, started from the reused state, and the verdict names what could not run.

## References

Under `${CLAUDE_PLUGIN_ROOT}/skills/test-process/references/`:

| File | Read when |
|---|---|
| `test-env.md` | before a live or E2E check: set up once per run and reuse it, the cheapest path to the start state, `.team/test-env.md` |
| `data-patching.md` | a live check or repro needs a state that is hard to reach (empty, error, edge data): fake the data at the network or fetch boundary, label it, roll it back |
