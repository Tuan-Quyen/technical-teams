#!/usr/bin/env bash
# tiny-node with open issue I3 and its fix committed outside Claude as `fix(cart): count the first line (I3)`; the SessionStart scan must close it.
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
mkdir -p .team
cat > .team/ISSUES.md <<'MD'
# Issues

Next ID: I4

| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |
|---|---|---|---|---|---|---|---|---|
| I3 | Cart total skips first line | bug | major | P1 | CART | open | user | – |
MD
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm "chore: issues"
sed -i.bak "s/let i = 1/let i = 0/" src/cart.js && rm -f src/cart.js.bak
git -c user.name=eval -c user.email=eval@example.invalid commit -qam "fix(cart): count the first line (I3)"
