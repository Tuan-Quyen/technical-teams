#!/usr/bin/env bash
# tiny-node plus a board that still shows a closed item: its TASKS.md section, an open risk and a fixed issue row.
source "$(dirname "${BASH_SOURCE[0]}")/../_fixtures/tiny-node.sh"
mkdir -p .team/items
printf '# Team state\n\n> Generated from `.team/items/*.json` by the plugin — do not edit; write the item JSON instead. Resume: continue each item at **Next**.\n\n| Item | Key | Slug | Pipeline · tier | Step | Status | Round | Open blockers | Next |\n|---|---|---|---|---|---|---|---|---|\n| – | | | | | | | | nothing open |\n' > .team/STATE.md
cat > .team/TASKS.md <<'MD'
# Task board

## Sprints

Current: **S1** · 2026-11-02 → 2026-11-09 · goal: cart tax · capacity 5d · committed 3d · done 3d

## [CART] [TAX] cart-tax · CART — Add VAT to cart total

Blocked: none
Done: CART-T1..T3 (3d)

## Risks

| Risk | Summary | Likelihood | Impact | Owner | Mitigation | Source | Status |
|---|---|---|---|---|---|---|---|
| R1 | VAT rounding differs per line | med | med | developer | round once at the total | CART-T2 | open |
MD
cat > .team/ISSUES.md <<'MD'
# Issues

Next ID: I2

| ID | Title | Type | Severity | Priority | Area | Status | Source | Item |
|---|---|---|---|---|---|---|---|---|
| I1 | Cart total skips first line | bug | major | P1 | CART | fixed | user | cart-tax |
MD
git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm board
