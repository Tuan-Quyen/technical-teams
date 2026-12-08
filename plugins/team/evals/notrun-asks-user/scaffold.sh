#!/usr/bin/env bash
# tiny-node with the bug fixed and an open T1 fix item whose qa gate came back PASS with a check not run.
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
sed -i.bak 's/let i = 1/let i = 0/' src/cart.js && rm -f src/cart.js.bak
mkdir -p .team/items
cat > .team/items/fix-cart-total.json <<'JSON'
{"v":1,"slug":"fix-cart-total","key":"CART","title":"Fix cart total first line","pipeline":"fix","tier":"T1","step":"7 — close","status":"running","next":"Route the qa verdict, then close the item","round":0,"findings":[],"verdicts":{"review":"PASS","qa":"PASS (not run: live check of the cart screen on an iOS device)"},"questions":[],"decisions":[],"notes":[]}
JSON
node "$(dirname "${BASH_SOURCE[0]}")/../../tools/team-state.mjs" render .team
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm "fix(cart): count the first line"
