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

- The ACs, the story's `## Screens` or the docs. An unclear AC → a `spec:` finding for its owner.

Test: can you cite the line each expected result comes from?

### 2. The mode sets the scope

**Test what the mode names; everything else is out of scope.**

- Another screen, flow, ticket or feature is never tested or reported; a crash or data loss seen on the way is one `Noticed:` line.

Test: does every check you ran trace to the mode's scope?

### 3. Start next to the change

**Reuse the setup; never replay sign-in and navigation to reach a screen.**

- Replay the flow only when the flow is what you test: a `feature` E2E run, or a change to sign-in or navigation itself.

Test: did each check start from the reused state?

### 4. See what the user will feel

**A fake service proves the code, not the wait or the result.**

- A feature that calls an AI or another slow service: before it is handed over, one real run with a typical request. Look at the screen while it waits (what shows, and after how long the first result comes) and at the result, against the sample in the spec.
- That run costs money or quota → ask the user first; no answer → a check not run.

Test: did someone see the real wait and the real result?

## Method

### Modes

The scope of each mode: `team-qa.md` § Work. No mode runs exploratory, boundary hunting or UX heuristics. qa runs only when it is one of the story's gates; a `check` has no story.

## Done when

- Every check traces to the mode's scope, started from the reused state, and the verdict names what could not run.

## References

Under `${CLAUDE_PLUGIN_ROOT}/skills/test-process/references/`:

| File | Read when |
|---|---|
| `test-env.md` | before a live or E2E check: set up once per run and reuse it, the cheapest path to the start state |
| `data-patching.md` | a live check or repro needs a state that is hard to reach (empty, error, edge data): fake the data at the network or fetch boundary, label it, roll it back |
