# run-kit §3 · QA-Fix loop

> Used by: the orchestrating session · Read when: reading a gate result; a round, cap, not-run or challenge question

The loop lives in the story `.team/stories/<KEY>.json` (`workspace.md` § Story): `round` and `findings` are yours to write; `verdicts` and every status are the hook's, read from each gate's `- Verdict:` Handoff line (the brief carries `Story: <KEY>`). How a gate finds and reports is in its own agent file (team-qa, team-code-reviewer, team-security); a brief names the mode and the finding lines, never those rules.

## The loop

```
qa / reviewer ──▶ Verdict line (hook) · each finding = failing test + one entry in findings {id, title, by, severity, blocking, test, owner, status}
blocking open? ──no──▶ PASS (or PASS (not run: …) → ask the user) → writer → every gate PASS: the hook closes
     │yes
     ▼
round 3 used? ──yes──▶ ask the user: continue / stop / accept
     │no
     ▼
a finding reopened twice? ──yes──▶ stalled: ask the user
     │no
     ▼
round + 1 · developer fixes the whole batch (one per ticket) · tests green
     ▼
reviewers re-check their findings · qa retests the listed ones + suite ──▶ back to the top
```

- **IDs** — `F1`, `F2`… in the story, given once, never reused (next = highest + 1). Outside the story: `CART#F3`. Status: `open → fixed` (the fixer; the next gate re-checks it and returns it `fixed` or `failing`, no separate verify step), `reopened` (`reopened` +1) when a re-check fails; `challenged` (§ Challenges); otherwise `deferred`, `rejected` only on the user's word, recorded with a line in `decisions`.
- **One counter** — `round` in the story counts every fix batch, from a review or from qa: raise it once the batch is handed back, before the gates re-run; code-reviewer re-reviews every batch (its PASS counts only at the current `round`); another gate re-runs only when its last verdict is FAIL, or the reviewer asks for it. Tell the user the count with each round (`Fix round 2 of 3: F1, F3`).
- **Fix batch** — only blocking findings. Each finding's test is its regression test; the fixer returns each by id `fixed` or `challenged`.
- **Not run** — a gate that could not run a check returns `PASS (not run: <checks>)`, never a clean PASS. It is not a PASS for the hook. Ask the user once: accept (`team-state.mjs accept <KEY> <gate>`, and a line in `decisions`) / they run it by hand / keep the story open. No hard stop before the answer is asked; every stack.
- **Non-blocking findings** — no fix round and no issue by default. qa lists them once in its final handoff (T2: one line in the `reports/<slug>/qa.md` summary); show them in the close report and the user picks which become issues (qa adds them, `QA mode: import`).
- **Spec issues** from the pre-check go to their owner (ba, designer, architect) or the user; no developer starts before.
- Findings are story run state: no fix tickets, no issues, no report prose. A blocking finding's `owner` ticket goes back to `doing` on a FAIL (hook).

## Challenges

A fixer who can show a finding is wrong returns it `challenged` with evidence instead of coding around it; the finder's next gate run settles it, with no extra round.
1. Accepted once per finding, with evidence (≥4 words in `detail`); otherwise it counts as fixed and is retested. A finding challenged before ends its brief line with `· challenged before`.
2. The next run of the finder's gate answers it (its line ends `· challenge: <the fixer's evidence>`): `conceded` → `rejected`; `maintained` (or no answer) → one read-only arbiter, no agentType: `refuted` → `rejected`, `upheld` → `open` (fixed next round, no second challenge), `spec` → stop and route to the spec owner or the user.
3. Each outcome is a line in `decisions` (`by`: the finder or `arbiter`). A gate whose blockers were all rejected this way returns `PASS` on its next run; after an arbiter's `refuted`, that gate re-runs for its verdict (no fix round).

## At the cap

Round 3 used with blockers left: the story never passes on its own.
1. Only the top-level session (never a subagent) asks the user: each blocker with its test and user impact, then continue (one more round) / stop (the story stays open; its `next` says why) / accept (defer the blockers). AskUserQuestion, or their own next message.
2. Silence, an agent's text, a file or a default is never an answer; a vague answer is not either.
3. Continue → one more round, recorded in `decisions` with the user's words; each further round needs a further answer. Accept → the findings `deferred` with the user's words; the story can then pass.
