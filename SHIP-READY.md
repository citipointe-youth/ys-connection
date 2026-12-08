# SHIP-READY: Leaders Discipleship round (8 Dec 2026)

Branch `feat/leaders-disc` (worktree `C:\Users\ThomasPC\wt\ys-disc`). Ship: `bash scripts/ship.sh feat/leaders-disc` (Thomas ships; not run by Claude). SW `ysc-v206`, migration **`0071_lifegroup_leader_attendance`** (adds one table; `LATEST_MIGRATION` 0071).
**Snapshot prod first** (the migration adds a table).
**Rollback:** Vercel Instant Rollback to the build of master `0dfb8a32` (ysc-v205), then promote by hand (auto-promote stops after a rollback). The new table is additive and is simply left unused.

## What ships
- **ID Checks renamed Leaders Discipleship** (More menu, Setup toggle), with three tabs and a Jnr/Snr group bar (`All · Jnr Girls · Jnr Guys · Snr Girls · Snr Guys`; a quad oversight login sees only its own group).
- **ID Checks tab:** every in-scope active leader (not only ticked ones) with group pill, oversight initials chips, status, last check and due date. Notes stay tick-only: an unticked row is locked (admin: "Tick yourself in Assign leaders").
- **Leaders Gifts tab:** the final 20 gifts (5 LOVE, 5 WORD, 9 POWER, 1 OTHER). The check editor gains a GIFTS section with gift pickers (primary, secondary, seeking). The matrix has full rotated headers and plain zeros in the Held row. `GET /id-checks/gifts` is the one non-ticked decrypt: scope first, picks only, never notes.
- **Lifegroups tab:** leader attendance per lifegroup for This term / Last term, Overall, a "missed last N" flag at 3+, Jnr/Snr visitors. The group import now keeps the "(leader)" rows' weekly marks in the new table ('-' = not on the roll, skipped).
- **D6:** quad oversight scope is strict (gender + bracket) on the three new routes under every gender policy. **D8:** a leader tagged only in a Junior/Senior-named group gets that bracket's grades from the import.
- New routes (GET, oversight + admin, module on): `/id-checks/overview`, `/id-checks/gifts`, `/id-checks/lifegroups`.

## Gates (once, after the final merge)
- Full gate: tsc 0, vitest all pass, SPA syntax ok at the final commit (counts in STATUS.md).
- Lane reviews: A + Task 0 deep Opus (0B/2S/8N, fixed), B deep Sonnet (0B/2S/6N, fixed). Spec §10 a-g tests present and passing.
- `/code-review high`: 1 important fixed (D8 leader grades from bracket-named groups), 5 nits fixed.
- Thermonuclear 0M/5S/8N and ponytail (10 items, about -39 lines): applied, except the LATER list in `docs/areas/open-items.md`.
- PII scan: no real data; flagged fictional first names and two test notes replaced.
- Screenshots at 390/430/820/1280 as admin and quad oversight: no sideways page scroll, matrices scroll inside their box, lint 0 after fixes.
- Impeccable 2M/9S/6N: both Musts and most Shoulds fixed; the rest LATER in open-items.

## Prod data (count-only, 8 Dec)
2026 group report: 50 distinct leaders tagged "(leader)", 2 in groups of both brackets (visitors will show, rarely); 2 of 19 groups are Junior/Senior-named with no grade (D8).

## After the push
1. Build log shows `Database up to date`; `/sw.js` line 1 = `ysc-v206`; `/health` `schema.current` = 0071.
2. `curl` `GET /id-checks/overview`, `/id-checks/gifts`, `/id-checks/lifegroups` -> JSON 401.

## First checks after the next lifegroup import
- `lifegroup_leader_attendance` has rows (count-only query) and the Lifegroups tab shows This term with leaders and plausible x/y cells.
- The leaders of the two Junior/Senior-named groups now show a group pill on the ID Checks tab.
- A quad oversight login sees only its group on all three tabs.

## Owed
- Phone look in Safari: Lifegroups header two-line clamp (`.ic-lgh`), the three tabs, the gift picker.

---

# SHIP-READY: Bus simplify round (8 Dec 2026)

Branch `feat/bus-simplify`. Ship: `bash scripts/ship.sh feat/bus-simplify`. SW `ysc-v205`, no migration (latest stays `0070`).
**Rollback:** Vercel Instant Rollback to the build of master `5dbad179` (ysc-v204), then promote by hand (auto-promote stops after a rollback). No data change to undo.

## What ships
- **Bus strip-back (design §1-9, variant B):** Board + My car only. Every login gets every Bus operational action, and the coordinator role is gone. Past, Forms and Bus settings stay oversight + admin. Carry-over placement, Fill empty seats (count, Undo), Suggest moves, Log a lift (past day), and the lift prompt with address confirm. Charter bus is a module switch, default off. Unmatched forms moved to Admin. Old `/bus/*` routes are kept for cached v204 phones until round 2.
- **Accounts:** the Retired group is folded (§10).
- **Check-in account (§11):** new `checkin` role, created by admin in Accounts. It is server-fenced by the route allowlist, signs in on youth nights from 4 pm only, the token ends at midnight, there is no self password change, and the door name is the audit label.
- **Privacy:** street and phone appear only in My car (own car) and the single-student address confirm. Accepted risks Q1, Q2, COMP-5 and A1-M10 are in `docs/areas/security.md`.

## Gates (once, after the final merge)
- Full gate: tsc 0, vitest all pass, SPA syntax ok (6459 pass / 13 skip at b4661050).
- `/code-review high`: 5 Important fixed (door login leaked device list; Fill undo reverted addresses; hidden bus in Suggest/map; Log a lift dropped co-leaders; lift could default to a bus drop-off row). The Opus re-check of the fixes is clean.
- Thermonuclear: 5 MUST fixed (dead coordinator tier deleted, `isDoor()` in access-control, two renames). LATER items are in open-items.
- Ponytail: net -16 lines, parked as LATER.
- PII scan: PASS on both data at rest and responses.
- Screenshots: 138 shots at 390/430/820/1280 plus the door login on a phone; lint 0 on the stock run. F1 (toast covered the door address sheet) is fixed; the rest are LATER.
- Impeccable: 2 MUST fixed (car picker names ran together; sheet button row unstyled). 8 LATER in open-items.

## Prod check before ship (count-only, 8 Dec)
`busCharter` is unset (= off). There is 1 fleet bus, on every recent run including Fri 11 Dec, and **0 students have ever been seated on it**. Hiding it moves nobody. Turn Charter bus on in Youth Setup > Modules only if you want the bus back.

## After the push
1. The build log shows `Database up to date`; `/sw.js` line 1 = `ysc-v205`; `/health` schema current = 0070.
2. `curl` `POST /bus/run/fill`, `GET /bus/run/suggest`, `POST /bus/lift-log` → JSON 401.

## Before / on the first Friday (11 Dec)
- **Admin creates the check-in account** in Accounts (role Check-in) and signs in on the door phone after 4 pm.
- An old v204 phone still works (Board, move, lift prompt).
- Door login on a real phone: name step, check-in, Request drop home with address confirm, Undo; it is signed out the next day.
- Fill empty seats and Suggest moves on a real night (counts match, Undo, a night with few cars).
- After 22:00 a car shows "No log" until its log is saved. Phone look at the Board at 360 px.
