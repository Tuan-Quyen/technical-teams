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

Read `${CLAUDE_PLUGIN_ROOT}/agents/team-orchestrator.md` and follow it: resume or classify (§1–§2), then run the chosen pipeline with its bookkeeping (§3–§6).

Empty request and no open story in the Running section of `.team/TASKS.md` → open issues in `.team/ISSUES.md`: follow `${CLAUDE_PLUGIN_ROOT}/commands/triage.md` (rank only with 5 or more `new` issues, else read it as it is) and offer the top ones; none → ask what to work on.

## Done when

- The chosen pipeline's own Done when holds.
