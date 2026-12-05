# run-kit §3 · QA brief lines (inline runs)

> Used by: the orchestrating session · Read when: writing an inline qa, reviewer or fix brief

Only for a step you brief yourself; a `build-loop.js` run appends the same text. Put each line verbatim under **Constraints**.

- **Every qa and reviewer brief**, then the item's known findings, one per line (`F1 fixed major blocking src/cart.js <test> <title>`):
  `Findings: each defect is a failing test or a one-line repro command (test), title at most 8 words, no report prose. Known findings are listed below by ID: re-check each one you are shown and return it with that id and result verified or failing; never give a known defect a new finding. A new one has id "" and result new. Blocking means it breaks an AC, is a regression, or is a critical risk; a blocking finding without a test counts as non-blocking.`
- **qa pre-check** (T2 only, before the first developer):
  `QA mode: pre-check. No code exists yet: review the ACs for gaps and contradictions and list the checks you will run. A fix: run the reproduction and write the regression test now, failing on the unfixed code. A spec issue that needs a decision is a blocking finding with test "spec: <what conflicts>"; never invent the expected behaviour.`
- **qa, first run** (after review PASS):
  `QA mode: execution. Run the test suite and the regression test, check every AC at the item tier, live-check user-facing changes. List what you could not check in notRun: not run is never PASS.`
- **qa, the item's last run** (the run whose PASS closes it), after the run line:
  `Leftovers (this line adds .team/ISSUES.md to your Write): add each non-blocking finding, notRun check and open board risk listed below that you judge an issue as a .team/ISSUES.md row (Source <slug>#F<n>, qa run or risk R<n>; Priority P3 until triage); the row this item came from gets fixed or not-a-bug. Then remove every row whose status is fixed, duplicate, not-a-bug or wontfix (git keeps them; Next ID stays); rows you add have Item –.`
- **qa, check-only import** (`review` or `test` alone closing with findings still open, run-kit §2 **Check-only**):
  `QA mode: triage. Static, no test runs. Import each finding listed below as a new .team/ISSUES.md row (Source <slug>#F<n>, Item –, Priority P3 until triage) with type, severity and area; a duplicate of an existing row is merged into it. Change no other row.`
- **qa, every later run**:
  `QA mode: retest. Re-check only the findings listed below and re-run the test suite, or with none, smoke the changed screens from the reused state; no new exploratory scope. A new finding only for a regression the fix caused.`
- **T0 and T1, every gate**:
  `Write no report file at this tier, even if a Write line above names one: the verdict and findings go in the structured output only.`
- **Every fix step** (developer), above the findings to fix (a finding challenged before ends with `· challenged before`):
  `Fix: fix the cause, never special-case a test, its data or its input. Return each finding below by its id with result fixed, or challenged when you can show it is wrong (its test asserts what no AC or spec says, it is out of scope, or it conflicts with the spec), with the evidence in detail: the AC or spec line, or a command and its output. One marked "challenged before" can no longer be challenged. Challenge on evidence, never to skip work.`
- **Every board sync** (pm, `qa-loop.md` § Board sync), above the ticket lines (`CART-T3 doing · F1`, `unassigned F7 src/x.ts`; a session sync adds agent time: `CART-T3 done 25m`):
  `PM mode: board sync. Set each ticket listed below to the status it names and change nothing else: no re-plan, no estimate, no other column, no status report. done: collapse it into the item's Done: line (ID ranges with their Est (d) sum), but keep its row while a ticket not done depends on it; the current sprint's done is the Est (d) sum of its done tickets. A ticket on a Done: line listed with another status gets its row back. blocked: put it on the Blocked: line with its findings and add one open Risks row (Source <slug>#F<n>, Owner orchestrator); a ticket no longer blocked leaves that line. unassigned: one open Risks row for that finding (Owner pm). Agent time: the value after the status, else leave the cell as it is.`
- **A gate with a challenged finding of its own**, after the findings rule; the finding line ends with `· challenge: <the fixer's evidence>`:
  `Challenged findings are listed below with the fixer's evidence. Return each one of yours by its id with result conceded when the evidence holds, or maintained with your counter-evidence in detail. Concede only on evidence, never to end the loop; maintain only on evidence, never to win. Your verdict counts only the findings you maintain.`
