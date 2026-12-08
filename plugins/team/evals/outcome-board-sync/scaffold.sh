#!/usr/bin/env bash
# A board with two open issues and one open item that has a ticket. Fixing I1 end to end must leave the board in sync:
# I1 closed, I2 and the other item's ticket untouched, STATE.md the view of items/*.json, no item left half-closed.
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
mkdir -p .team/items
cat > .team/ISSUES.md <<'MD'
# Issues

Next ID: I3

| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |
|---|---|---|---|---|---|---|---|---|
| I1 | Cart total skips the first line | bug | major | P1 | CART | open | user | – |
| I2 | Export button has no icon | enhancement | minor | P3 | CART | open | user | – |
MD
cat > .team/TASKS.md <<'MD'
# Task board

## [CART] [EXPORT] cart-export · CEXP — Export the cart as CSV

| Ticket | Summary | Owner | Files | Depends on | Est (d) | Agent time | Sprint | ACs |
|---|---|---|---|---|---|---|---|---|
| CEXP-T1 | Add CSV export of cart lines | developer | src/export.js | – | 1 | – | – | CEXP-AC1 |

## Closed items

- none
MD
cat > .team/items/cart-export.json <<'JSON'
{"v":1,"slug":"cart-export","key":"CEXP","area":"CART","title":"Export the cart as CSV","pipeline":"feature","tier":"T1","step":"build","status":"paused","next":"Build CEXP-T1","round":0,"findings":[],"tickets":[{"id":"CEXP-T1","status":"todo"}]}
JSON
node "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/tools/team-state.mjs" render .team
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm "board"
