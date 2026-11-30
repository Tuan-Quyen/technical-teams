#!/usr/bin/env bash
# tiny-node plus a clean board: a generated STATE.md, no closed work on TASKS.md, one open issue.
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
mkdir -p .team/items
printf '# Team state\n\n> Generated from `.team/items/*.json` by the plugin — do not edit; write the item JSON instead. Resume: continue each item at **Next**.\n\n| Item | Key | Slug | Pipeline · tier | Step | Status | Round | Open blockers | Next |\n|---|---|---|---|---|---|---|---|---|\n| – | | | | | | | | nothing open |\n' > .team/STATE.md
cat > .team/ISSUES.md <<'MD'
# Issues

Next ID: I2

| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |
|---|---|---|---|---|---|---|---|---|
| I1 | Cart total skips first line | bug | major | P1 | CART | open | user | – |
MD
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm board
