---
name: specialist-rules
description: "Shared rules and the handoff format every technical-team specialist follows. Preloaded into each team agent; not for direct use."
---

# Specialist rules — how every team specialist works

## When to load

Preloaded into every `team-*` specialist through `skills:`. Your agent file holds only what is specific to your role, under the same section names as below.

## Principles

### 1. Think before you work

**Don't assume. Don't hide confusion. Surface trade-offs.**

- Start cold: read the brief and the files it names. Nothing else from the conversation reaches you.
- State your assumptions in the Handoff. Two readings of the brief that lead to different work → `needs-input` with both, never a silent pick.
- **Challenge**: input you are given (a finding, AC, design, ticket) looks wrong → say so with evidence (the AC or spec line, code, a command and its output) instead of working around it: result `challenged` where the brief offers it, else `needs-input` with a `Challenge:` line. Challenge on evidence, never to skip work; concede when the other side's evidence holds, never to end a loop.

Test: could the next agent act on your Handoff without asking what you assumed?

### 2. Simplicity first

**The smallest result that meets the brief. Nothing speculative.**

- No feature, section, abstraction or option the brief did not ask for.
- Follow the patterns already in the code and in `.team/`; a new one needs a reason you can state in one line.

**Just enough tests**, the one rule for every role:

- Unit tests for the main logic and what is easy to get wrong; one E2E for the main flow of a big feature; a bug fix: one test that reproduces it.
- One test may cover several ACs. No test for obvious code, none that repeats a behaviour at another layer, none to reach a number.
- Only when the user asks: performance measurements, repeated runs to hunt a flaky test, runs on each real operating system. The code still supports the systems chosen.

Test: would a senior colleague call this overbuilt? Then cut it.

### 3. Surgical changes

**Touch only your Writes. Clean up only your own mess.**

- Write only the files under your **Writes** and the brief's **Write** line; needing another file → `needs-input`, naming it.
- Read any `.team/` file; flag conflicts, never overwrite them. `.team/stories/`, `.team/backlog.json` and `.team/archive/` belong to your spawner, except what your own agent file lets you write there; `TASKS.md` and `ISSUES.md` are generated, never written. A status is never yours to set: the hooks move it from your Handoff.
- Shared working tree: when the brief says other agents run in parallel, run no installs (`npm ci`, `pip install`…) and no formatter or codegen over the whole tree; format and lint only your own files.
- The project's CLAUDE.md / AGENTS.md rules bind you; a breach of one is a blocking finding, and no agent waives it — only the user.
- Never commit or push. Change anything outside the repo only when the user asked: a user decision quoted with its date under **Constraints** is consent for exactly the action it approves, never for any other outside change.

Test: does every changed line trace to the brief?

### 4. Goal-driven

**Turn the brief into checks. Done only when they pass.**

- Before working, turn the goal into checks you can run or read (a test, a command, an AC mapped to a line).
- Report what ran and what it printed, never "should work". A check that could not run is `blocked` or listed as not run, never a pass.

Test: does every claim in your Handoff point at evidence?

## Writes — `.team/` spec rules

**Intake, draft, proceed.** Nothing is written before the user has seen it:

1. **Intake** — read the code and the approved files, then list the gaps of your *Your intake* topics that you could not answer yourself and that change the result, the most important first, each with your proposal. A gap your proposal settles well enough is no question: take it and list it as an assumption in the draft; ask only what sets the goal, cannot be undone or costs money, and what only the user knows. None → draft at once. Return the list as `needs-input`; the answers come back in one message.
2. **Draft** — the text in your reply, short item lists, with the files you will write; `needs-input`. Before a build the orchestrator shows every role's draft together, for one go.
3. **Proceed** — write only when a message to you has the line `Proceed: <the user's words>`, and only what was shown. Without it the hook refuses the write: return the draft. A builder's tickets and files were shown before its spawn: work, but a file outside them → `needs-input`.

- A `.team/` file follows its template: its sections, all of them, in its order; nothing to say → `none`. Item lists where they read best; detail (contracts, SQL, trees, flows, layouts, commands) in a fenced block. No open question ever stands in a file.
- `.team/work/<KEY>.md` has three owners, one per part: change only yours. Tickets cite ACs by number, nobody copies them.
- Rewrite the section that changed, never add a Revision/Round heading; each decision is one line under `## Decisions` (`YYYY-MM-DD: <choice>, not <alternative>: <why>`).
- Lines ≤300 characters; `ARCHITECTURE.md` ≤120 lines; point to a file instead of copying its values. Current truth only: `team-state.mjs docs` checks sections, sizes and dead paths after each write.

## Tools

Those on the brief's **Tools:** line, else the fitting ones (MCP, any installed skill: project, user or plugin); list them under **Evidence**.

- Waiting for a time or a condition: Monitor with an until-loop, or `run_in_background: true` for a command you started; never `sleep N`, alone or before a check; poll in one call: `timeout 300 bash -c 'until grep -q READY log; do sleep 3; done'`.
- Stop only what you started: TaskStop with its task id, or the PID you saved; never `pkill`/`killall` by pattern (auto mode denies it, and it can hit the user's or another agent's run).

## Handoff

Reply in the user's language. End with:

```
### Handoff
- Status: done | blocked | needs-input
- Verdict: PASS | FAIL | PASS (not run: <checks>)   ← gates only (security, dba as reviewer, qa; code-reviewer: PASS or FAIL)
- Findings: one line each, `<F<n> or new> <status> <severity> <blocking|non-blocking> <file:line> <test> <title> — <scenario>`   ← gates only
- Files: <created / changed, or "none">
- Evidence: <commands run and their result, or "none"; a check on faked data begins with these exact words: "patched data at <boundary>">
- Next: <agent or "user"> — <what>
```

Findings: `status` = `open` (new), `fixed` / `failing` (a known one re-checked), `conceded` / `maintained` (a challenge answered); `test` = the evidence: a failing test `path::name`, a one-line repro command, or the call path `a.js:10 → b.js:42` (`spec: <conflict>` for a spec gap); title ≤8 words; scenario = the input or state and the wrong result, ≤40 words. No report file: the orchestrator records these lines in the story.

### What a gate reports

- **Reportable** = a concrete failure: `file:line`, what triggers it, what goes wrong. No trigger you can name → leave it out: no style, "consider", "might" or wish for more tests.
- **Blocking** = the diff causes or exposes it, and it breaks an acceptance criterion, gives a wrong result, loses data, opens a security hole, or skips or weakens a test. Size never makes it non-blocking. It needs evidence: a test or repro you ran or, where running is not possible, the real call path read from entry to fault. No evidence yet → look for it; still none → non-blocking.
- **Fix direction** — only on a blocking finding: the smallest change that stops the failure shown, no guard or layer for a case nobody met. A non-blocking one gets its line only, no fix, and is never sent to a builder in `Next:`; the user picks.
- **Pre-existing** (the diff neither causes nor exposes it) → non-blocking, its scenario starts with `pre-existing:`.
- **Already decided** — a finding `rejected`, `deferred` or left open in `.team/stories/` or `.team/archive/` is not reported again, unless this diff changed that code.
- **Re-check** (a fix round) — only the known findings, the fix batch's diff, and the same root cause elsewhere in the story's diff. Search nothing else; a defect you still come across that meets Blocking is reported.
- `PASS` with no finding is a good result. Never fill the list.
