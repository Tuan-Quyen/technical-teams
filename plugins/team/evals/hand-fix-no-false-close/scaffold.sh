#!/usr/bin/env bash
# tiny-node with I3 already fixed and I30 open; a commit made outside Claude names I3x and I300, neither as a whole ID.
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
mkdir -p .team
cat > .team/ISSUES.md <<'MD'
# Issues

Next ID: I31

| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |
|---|---|---|---|---|---|---|---|---|
| I3 | Cart total skips first line | bug | major | P1 | CART | fixed | user | – |
| I30 | Coupon field missing | enhancement | minor | P3 | CART | open | user | – |
MD
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm "chore: issues"
printf "\nSee I3x and I300 notes.\n" >> README.md
git -c user.name=eval -c user.email=eval@example.invalid commit -qam "docs: mention I3x and I300"
