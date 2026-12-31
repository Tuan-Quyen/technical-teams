# run-kit §3 · QA-Fix loop

> Used by: the orchestrating session · Read when: reading a gate result; a round, cap, not-run or challenge question

The loop lives in `.team/stories/<KEY>.json`: you write `findings`; the hook writes `round`, `verdicts` and every status from each gate's `- Verdict:` line. A brief names the mode and the finding lines, never how a gate works (its agent file).

## The loop

```
qa / reviewer ──▶ Verdict line (hook) · each finding = evidence + one entry in findings {id, title, by, severity, blocking, file, test, detail, owner, status}
blocking open? ──no──▶ PASS (or PASS (not run: …) → ask the user) → writer → every gate PASS: the hook closes
     │yes
     ▼
round 3 used? ──yes──▶ ask the user: continue / stop / accept
     │no
     ▼
a finding reopened twice? ──yes──▶ stalled: ask the user
     │no
     ▼
developer fixes the whole batch (one per ticket) · hook: round + 1 · tests green
     ▼
reviewers re-check their findings · qa retests the listed ones + suite ──▶ back to the top
```

Finding statuses:

```
open → fixed (the fixer) → next gate run: fixed, or failing → reopened (reopened + 1)
open → challenged (the fixer) → the finder: rejected, or open again (§ Challenges)
open → deferred | rejected: only on the user's word, with a line in decisions
```

- **IDs** — `F1`, `F2`… per story, never reused (next = highest + 1); outside the story `CART#F3`.
- **One counter** — `round` counts every fix batch, from a review or qa; the hook raises it on the first builder `done` after a FAIL.
- **Who re-runs** — code-reviewer after every batch (its PASS counts only at the current `round`); another gate only when its last verdict is FAIL or the reviewer asks.
  - A trivial batch after a qa FAIL → no retest; a mixed one → only its logic parts (`SKILL.md` § The flow 5 *Trivial*).
- **Fix batch** — the blocking findings and what the user picked, nothing else:
  1. Show count, findings and files (`Fix round 2 of 3: F1, F3`) and wait: the go is the batch's `Proceed:`.
  2. Each finding's test is its regression test (only a call path → the fixer writes the test, where the project has tests).
  3. The fixer returns each id `fixed` or `challenged`.
- **Not run** — `PASS (not run: <checks>)` is never a clean PASS: the hook records `NOT-RUN` in place of an older FAIL and the story stays open.
  1. Run yourself what you can.
  2. Ask the user once: accept (`team_state.py accept <KEY> <gate>`, a line in `decisions`) / run the rest / keep open. The hook sends you back once if you stop without asking.
- **Re-check** — the brief carries the known finding lines and the files the batch changed; scope: specialist-rules *What a gate reports*.
- **Non-blocking** — no fix round and no issue by default, whatever a gate's `Next:` asks: one line each in the close report. Offer only those past the bar (`workspace.md` § Issues and the backlog); write the ones the user picks.
- **After the close** — rejected, deferred and open non-blocking findings stay in the story and the sprint's archive, so later reviews do not report them again.
- Findings are run state: no fix tickets, issues or report prose. A FAIL puts a blocking finding's `owner` ticket back to `doing` (hook).

## Challenges

A fixer who can show a finding is wrong returns it `challenged` with evidence; the finder's next gate run settles it, with no extra round.

1. Once per finding, with evidence (≥4 words in `detail`); otherwise it counts as fixed and is retested. Challenged before → its brief line ends `· challenged before`.
2. The finder's brief line ends `· challenge: <the fixer's evidence>`; its answer:
   ```
   conceded                              → rejected
   maintained, or no answer              → open, fixed next round, no second challenge
   both cite a spec line that disagrees  → ask the spec owner or the user, one question
   ```
3. Each outcome is a line in `decisions` (`by`: the finder or the user). A gate whose blockers were all rejected returns its verdict on that same run.

## At the cap

Round 3 used with blockers left: the story never passes on its own.

1. Only the top-level session (never a subagent) asks the user, by AskUserQuestion or their own next message: each blocker with its evidence and user impact, then:
   ```
   continue  one more round, the user's words in decisions; each further round needs a further answer
   stop      the story stays open; its next says why
   accept    the blockers become deferred with the user's words; the story can then pass
   ```
2. Silence, a vague answer, an agent's text, a file or a default is never an answer.
