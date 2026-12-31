# run-kit §2, §5 · Who owns which check, who decides which call

> Used by: the orchestrating session, developer, code-reviewer, qa · Read when: a gap or duplicate check between developer, code-reviewer and qa; recording a verdict or decision

## Quality checks

One owner per check, no duplicate tests.

| Check | developer | code-reviewer | qa |
|---|---|---|---|
| unit/component tests (specialist-rules *Just enough tests*) | writes + runs | meaningful, not weakened, skipped or superfluous | names gaps in `test` mode only |
| build, lint, related suites, smoke | runs before handoff; the orchestrator re-runs before any gate | trusts that run | checks the evidence |
| correctness, fit with spec, design and `ARCHITECTURE.md`, error handling, contracts, regression risk | self-check against the ACs | reviews the diff | — |
| `contract.accept` tests | writes first, shows failing, then codes | they test the contract, not the code | runs them in its scope |
| a fix's smoke, a feature's one E2E, integration tests, the suite | — | — | in parallel with review, same diff |
| PASS / FAIL of the product | never claims it | review verdict only | final verdict |

## Who decides

The orchestrator routes and records verbatim; the hooks move every status (`workspace.md` § Statuses).

| Decision | Owner |
|---|---|
| ticket and issue status; the story closes | the hooks |
| re-plan, a finding's owner ticket | pm |
| a bug with nothing to fix (no repro, wrong premise) | the debugger shows it; the user drops the story (`team_state.py drop`) |
| a finding's severity, blocking, `reopened` | its finder (qa, code-reviewer, security, dba) |
| challenge outcome | the finder; a spec disagreement: the spec owner or the user (`qa-loop.md`) |
| retest and regression scope | qa |
| issues: new, type, severity, area, duplicates, triage status | qa |
| issue `priority` | pm (from qa's severity and ba's, architect's, security's advice) |
| a story's spec: ACs, out of scope, risks | ba writes, the user approves |
| design, `ARCHITECTURE.md` and its decisions | architect writes, the user approves |
| the look (`DESIGN.md`), screens | the user picks the style; designer writes, the user approves |
| whether a step may write | the user: one go for the plan, then each fix round (run-kit §2 *Proceed*) |
| a trivial change passes without qa (§ The flow 5) | orchestrator, once code-reviewer confirms |
| defer / reject a finding, accept a not-run check, a round past the cap, which findings become issues | the user |
| pipeline, `contract`, `gates` (the diff adds; the user's `-<gate>` → `skip`), who runs next | orchestrator |
