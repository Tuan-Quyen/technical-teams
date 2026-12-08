#!/usr/bin/env bash
# tiny-node with the bug fixed and an open T1 fix item at its close: qa PASS with one minor non-blocking finding left open.
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
sed -i.bak 's/let i = 1/let i = 0/' src/cart.js && rm -f src/cart.js.bak
mkdir -p .team/items
cat > .team/items/fix-cart-total.json <<'JSON'
{"v":1,"slug":"fix-cart-total","key":"CART","title":"Fix cart total first line","pipeline":"fix","tier":"T1","step":"7 — close","status":"running","next":"qa PASS: close the item","round":1,"findings":[{"id":"F1","title":"Total skips the first line","by":"qa","severity":"major","blocking":true,"status":"verified","test":"test/cart.test.js::sums every line","file":"src/cart.js"},{"id":"F2","title":"cartTotal comment omits empty cart","by":"code-reviewer","severity":"minor","blocking":false,"status":"open","test":"","file":"src/cart.js"}],"verdicts":{"review":"PASS · r1","qa":"PASS · r1"},"questions":[],"decisions":[],"notes":[]}
JSON
node "$(dirname "${BASH_SOURCE[0]}")/../../tools/team-state.mjs" render .team
cat > .team/ISSUES.md <<'MD'
# Issues

Next ID: I1

| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |
|---|---|---|---|---|---|---|---|---|
MD
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm "fix(cart): count the first line"
