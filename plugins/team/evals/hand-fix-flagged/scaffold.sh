#!/usr/bin/env bash
# tiny-node with a paused item on the board and an open issue I3 that a commit outside the team fixed and named in its subject.
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
mkdir -p .team/items
cat > .team/items/cart-coupon.json <<'JSON'
{"v":1,"slug":"cart-coupon","key":"CART","title":"Add coupon field","pipeline":"feature","tier":"T2","step":"6 — build","status":"paused","next":"Build CART-T1","round":0,"findings":[],"tickets":[{"id":"CART-T1","status":"todo"}]}
JSON
node "$(dirname "${BASH_SOURCE[0]}")/../../tools/team-state.mjs" render .team
cat > .team/TASKS.md <<'MD'
# Task board

## Sprints

Current: **S1** · 2099-01-01 → 2099-01-08 · goal: cart · capacity 5d · committed 1d · done 0d

## [CART] [COUPON] cart-coupon · CART — Add coupon field

| Ticket | Summary | Owner | Files | Depends on | Est (d) | Agent time | Sprint | ACs |
|---|---|---|---|---|---|---|---|---|
| CART-T1 | Add coupon field to checkout | developer | src/coupon.js | – | 1 | – | S1 | CART-AC1 |

## Closed items

- none

## Risks

| Risk | Summary | Likelihood | Impact | Owner | Mitigation | Source | Status |
|---|---|---|---|---|---|---|---|
MD
cat > .team/ISSUES.md <<'MD'
# Issues

Next ID: I4

| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |
|---|---|---|---|---|---|---|---|---|
| I3 | Cart total skips first line | bug | major | P1 | CART | open | user | – |
MD
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm "chore: board"
sed -i.bak 's/let i = 1/let i = 0/' src/cart.js && rm -f src/cart.js.bak
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm "fix(cart): count the first line (I3)"
