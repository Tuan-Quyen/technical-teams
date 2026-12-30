# run-kit §2, §5 · Who owns which check, who decides which call

> Used by: the orchestrating session, developer, code-reviewer, qa · Read when: a gap or duplicate check between developer, code-reviewer and qa; recording a verdict or decision

## Quality checks

One owner per check, no duplicate tests.

| Check | developer | code-reviewer | qa |
|---|---|---|---|
| unit/component tests (specialist-rules *Just enough tests*) | writes + runs | reviews: meaningful, not weakened, skipped or superfluous | names gaps in `test` mode only |
| build, lint, related suites, smoke | runs before handoff, evidence in Handoff; the orchestrator re-runs them itself before any gate | trusts the orchestrator's run of the current tree | checks the evidence (entry criteria) |
| correctness, fit with the spec, the design and `ARCHITECTURE.md`, error handling, contracts, regression risk | self-check against the ACs | reviews the diff | — |
| the contract's acceptance tests (`contract.accept`) | writes them first and shows them failing, then codes | checks they test the contract, not the code | runs them in its scope |
| a fix's smoke, a feature's one E2E run, integration tests, the suite | — | — | in parallel with review, on the same diff |
| PASS / FAIL of the product | never claims it | review verdict only | final verdict |

## Who decides

The orchestrator routes and writes findings and decisions into the story verbatim; the hooks move every status from the owners' Handoffs (`workspace.md` § Statuses).

| Decision | Owner |
|---|---|
| ticket and issue status | the hooks: builder spawn and Handoff, each gate's `Verdict:` line |
| re-plan, a finding's owner ticket | pm |
| story closes | the hook, when every gate in its `gates` PASSes at the current round with no open blocking finding |
| a bug with nothing to fix (no repro, wrong premise) | the debugger shows it; the user drops the story (`team-state.mjs drop`) |
| a finding's severity, blocking, `reopened` | its finder (qa, code-reviewer, security, dba) |
| challenge outcome | finder; a spec disagreement, the spec owner or the user (`qa-loop.md`) |
| retest and regression scope | qa |
| issues (new, type, severity, area, duplicates, triage status: new, open, needs-info, duplicate, not-a-bug, wontfix) | qa |
| issue `priority` | pm (from qa's severity and ba's, architect's, security's advice) |
| the spec of a story: ACs, out of scope, risks | ba writes, the user approves |
| design, `ARCHITECTURE.md` and its decisions | architect writes, the user approves |
| the look (`DESIGN.md`), screens | the user picks the style; designer writes, the user approves |
| whether a step may write | the user: one go for the plan, then each fix round (run-kit §2 *Proceed*) |
| defer / reject a finding, accept a not-run check (`team-state.mjs accept`), a round past the cap, which non-blocking findings become issues | the user |
| pipeline, the story's `contract` and `gates` (the diff adds gates; the user's `-<gate>` → `skip`), who runs next | orchestrator |
