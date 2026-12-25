---
description: "Hand any request to the orchestrator: it classifies the request, picks the pipeline and runs it; empty = resume from the Running section of .team/TASKS.md"
argument-hint: "<request> (empty = resume)"
---

# /technical-team:run

Act as the orchestrator for this request:

$ARGUMENTS

## When to use

- Any request: the orchestrator classifies it.

## Steps

1. Read `${CLAUDE_PLUGIN_ROOT}/agents/team-orchestrator.md` and follow it: resume, or intake then classify (§1–§2), with its bookkeeping (§3–§6).
2. A row with a command → invoke it with the Skill tool (`technical-team:<command>`, args: the request with its `+gate` / `-gate`) and run what it loads. Several commands in the request (e.g. `triage` first, then the fixes) → invoke each in turn. Never run a pipeline from the run-kit §2 table: it picks the row, the steps are in the command.
3. `batch B<n> …: I…` → the user already triaged these issues and started this session for them: never `triage` again. Do what the request says first (`pull`), then run every item's intake at once and show one list (per issue: do, done when, not doing, files, and that fix rounds inside those files are covered): one go covers the batch. Then invoke one command per item, in the given order (`I<a> + I<b>` = one item, both IDs in one command): an issue the request says is already in a story → resume that story (its `step` and `next`); a bug → `fix I<n>`; an enhancement or debt → `feature I<n>`; CI, Docker or deploy files → `infra I<n>`; type `check` (or nothing to change: an audit, a live check) → no story: brief `technical-team:team-qa` in `QA mode: check` (an audit: the agent of that field), and report it `checked` or `failed — not run: …` as the request defines them. End with the lines it asks for.

Empty request and no open story in the Running section of `.team/TASKS.md` → open issues in `.team/ISSUES.md`: invoke `technical-team:triage` (rank only with 5 or more `new` issues, else read it as it is) and offer the top ones; none → ask what to work on.

## Done when

- The chosen pipeline's own Done when holds.
