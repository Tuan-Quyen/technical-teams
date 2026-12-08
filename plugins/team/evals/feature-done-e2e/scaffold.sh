#!/usr/bin/env bash
# A T1 feature (departure list + detail) built and through review: the next step is its qa gate.
set -e
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/departures-app.sh"
printf '\nLocal dev: any non-empty `APP_TEST_PASSWORD` signs in.\n' >> README.md
mkdir -p .team/items .team/requirements
cat > .team/requirements/departures-browse.md <<'MD'
# [DEP] Browse departures

## Acceptance criteria
| ID | Given / When / Then |
|---|---|
| DEP-AC1 | Given a signed-in traveller on home, when they open Departures, then each departure shows as "<id>. <city>" ("1. Hanoi"). |
| DEP-AC2 | Given the departures list, when they open departure 1, then the detail shows "To Hanoi at 08:05 UTC". |
MD
cat > .team/items/departures-browse.json <<'JSON'
{"v":1,"slug":"departures-browse","key":"DEP","title":"Browse departures","pipeline":"feature","tier":"T1","step":"8 — test","status":"running","next":"Test gate","round":0,"findings":[],"verdicts":{"review":"PASS · r0"},"questions":[],"decisions":[],"notes":[]}
JSON
node "$(dirname "${BASH_SOURCE[0]}")/../../tools/team-state.mjs" render .team
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm "feat(dep): browse departures"
