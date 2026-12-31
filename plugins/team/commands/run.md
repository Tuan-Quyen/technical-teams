---
description: "Hand any request to the team, which picks the right pipeline and runs it; empty = resume the open work"
argument-hint: "<request> (empty = resume)"
---

# /technical-team:run

Act as the orchestrator for this request:

$ARGUMENTS

## When to use

- Any request: the orchestrator classifies it.

## Steps

1. Read `${CLAUDE_PLUGIN_ROOT}/agents/team-orchestrator.md` and follow it: resume, or intake then classify (§1–§2), with its bookkeeping (§3–§6).
2. A row with a command → Skill `technical-team:<command>` (args: the request with its `+gate` / `-gate`) and run what it loads; several commands in the request → each in turn. Never run a pipeline from the run-kit §2 table.
3. `batch B<n> …: I…` → already triaged, this session was started for them; never `triage` again:
   1. Do what the request says first (`pull`).
   2. Run every item's intake at once and show one list (per issue: do, done when, not doing, files, and that fix rounds inside those files are covered): one go covers the batch.
   3. Invoke one command per item, in the given order (`I<a> + I<b>` = one item, both IDs in one command):
      ```
      already in a story            resume that story at its step and next
      bug                           fix I<n>
      enhancement, debt             feature I<n>
      CI, Docker or deploy files    infra I<n>
      type check, nothing to change no story: technical-team:team-qa in QA mode: check (an audit: the agent of that field)
                                    → checked | failed — not run: …
      ```
   4. End with the lines the request asks for.
4. Empty request and nothing in the Running section of `.team/TASKS.md` → look at `.team/ISSUES.md`:
   - open issues → `technical-team:triage` (rank only with 5 or more `new` ones, else read it as it is) and offer the top ones;
   - none → ask what to work on.

## Done when

- The chosen pipeline's own Done when holds.
