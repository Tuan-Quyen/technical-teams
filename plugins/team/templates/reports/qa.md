Verdict: PENDING | PASS | PASS (not run: <ACs or checks>) | FAIL · r<round>

# <slug> — QA

> **T2 only.** Below T2 qa writes no file: verdict and findings go in its reply. Owner: **team-qa**. The pre-check writes the scope and the AC list; later runs update only the AC status.
> Findings live in the story `.team/stories/<KEY>.json` (`F1`, `F2`…): reference them by ID here, never copy their detail. The verdict that counts is the Handoff's `- Verdict:` line; the first line here mirrors it. Current truth only: rewrite in place, no per-run history.
> **Budget:** ≤ 120 lines, every line ≤ 300 characters, cells ≤ 25 words.

## Scope
- Mode: smoke | feature (E2E) — <the screen, function or flows in scope>
- Pre-check: approved | blocked: <finding IDs with test `spec: …` → owner>
- Environments, data, tools: <…>
- Exit: every AC checked · no open blocking finding · suite green · no skipped or weakened test

## ACs
| AC | Test (file::name / live step) | Status |
|---|---|---|
| CART-AC1 | <tests/…::name> | pass / fail (F1) / not run |

## Non-blocking and separate
- This story's non-blocking findings: <F IDs in one line, or "none"> — no issue unless the user picks it
- Noticed (out of scope, crash or data loss only): <one line each, or "none">

## Residual risk
- <untested area or risk, or "none">

## Decision log
- <YYYY-MM-DD · decision (e.g. scope change and who agreed) · why>, or "none"
