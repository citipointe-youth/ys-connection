# January round: plan index

> **For agentic workers:** this file is for the main session that runs the round (superpowers:subagent-driven-development, with the changes below). A builder reads **only its own lane file**, the spec sections named there, and `C:\dev\review-2026-12-22\accept\RULES.md`.

**Goal:** the faults a leader or the admin would meet on the first youth nights of 2027 are gone, in two go-lives per app.

**Spec:** `docs/superpowers/specs/2026-12-22-january-round-design.md`, commit f1fa040c or later. **Rulings:** `C:\dev\review-2026-12-22\RULINGS.md`. **Approved pictures:** `C:\dev\review-2026-12-22\proto\ys` and `proto\console`.

**Code:** YS `C:\Users\ThomasPC\wt\ys-jan`, console `C:\Users\ThomasPC\wt\con-jan`, both on `feat/jan-round`. No migration. `LINK_REV` does not change. The two apps can go live in either order.

## 1. Dates

| When | What |
|---|---|
| Wed 20 Jan 2027 | Part 1 live, both apps |
| Fri 22 Jan | the console's one real Friday on part 1 (C1, C3, C4) |
| Fri 29 Jan | first youth night (assumed) |
| before the first 2027 digest | C16 live |
| after the first youth night | the rest of part 2 |

If part 1 runs short, drop in this order: Y29 with Y17, Y39, Y21, Y13, C13. Never drop Y3, Y4, Y5, Y8, Y10, Y15 or C1.

## 2. Lanes

File names: `2026-12-22-january-round-<lane>.md`. Worktree `C:\Users\ThomasPC\wt\<lane>`, branch `jan/<lane>`. Every lane is sized for one agent, well under 150k tokens with its reading.

| Lane | Items | Tasks | Builder | Lane reviewer | Starts |
|---|---|---|---|---|---|
| **YS part 1** | | | | | |
| (running) `jan/y42-shots` | Y42 | | started already | main session | **in progress, merges first** |
| ys-a | Y4 server, Y12, Y13 server | 3 | Sonnet high | Sonnet standard | wave 1 |
| ys-b | C9, C5 server, C4 (YS half) | 2 | Sonnet high | Sonnet standard | wave 1 |
| ys-c | Y3 server, Y10, Y29 | 3 | Sonnet high | Sonnet standard | wave 1 |
| ys-d | Y15 server, Y22, Y8 list, Y7, Y28 test | 4 | Opus medium | **Opus deep** | wave 1 |
| ys-e | Y5 server, Y19, Y21 server, Y36, Y8 Drop Home | 4 | Opus medium | **Opus deep** | wave 1, only builder in `bus.service.ts` |
| ys-s1 | Y8, Y17, Y15 and Y29 client, Y11, Y14, Y6 | 6 | Sonnet high | Sonnet deep | after y42-shots and ys-a merged; only builder in `index.html` |
| ys-s2 | Y4 row, C5 sheet, Y13 client, Y3 client, Y25 | 6 | Sonnet high | Sonnet standard | after a, b, c, s1 merged |
| ys-s3 | Y5, Y18, Y39, Y21, Y9 screens | 4 | Sonnet high | Sonnet deep | after e and s2 merged |
| ys-9 | N1, `ysc-v228`, `CLAUDE.md` | 2 | Sonnet medium | none, the gates | last, in `wt\ys-jan` |
| **Console part 1** | | | | | |
| `jan/con-shots` | picture script | | done | main session | **merged** (0ca83a89) |
| con-a | C4, C1 server, C2 "To YS" | 4 | Opus medium | **Opus deep** | wave 1 |
| con-b | C6, with the older-no rule | 2 | Opus medium | **Opus deep** | wave 1 |
| con-c | C2, C13 | 3 | Sonnet high | Sonnet standard | wave 1 |
| con-d | C1 client, C3 lines, C5 words | 3 | Sonnet high | Sonnet deep | wave 1, only builder in `phone-sync.js` |
| con-e | C3 server, Health words, C23 mail path | 2 | Sonnet high | Sonnet standard | after con-a, b, c merged |
| con-f | C23, C5 guide words | 2 | Sonnet medium | Haiku light | after con-a, b, c merged |
| **YS part 2** | | | | | |
| ys-p1 | Y33 | 1 | Sonnet medium | Haiku light | YS part 1 is live |
| ys-p2 | Y26, Y38, Y23 | 4 | Sonnet high | Sonnet standard | after ys-p1 |
| ys-p3 | Y43, second `ysc` number | 4 | Opus medium | Sonnet deep | after ys-p2, alone in YS |
| **Console part 2** | | | | | |
| con-p1 | C16 | 1 | Sonnet high | Sonnet standard | console part 1 is live |
| con-p2 | C10 server, C14 | 2 | Opus medium | **Opus deep** | with con-p1 |
| con-p3 | C12, C10 line | 2 | Sonnet high | Sonnet standard | with con-p1; only builder in `phone-sync.js` |
| con-p4 | C7 | 2 | Sonnet high | Sonnet deep | after con-p3 merged |

**Totals: 22 builders, 21 lane reviewers.**

**Places** (ceilings: 4 Opus, 6 Sonnet, 8 Haiku, 10 in all). Wave 1 is ys-a, b, c, d, e and con-a, b, c, d: 4 Opus and 5 Sonnet. ys-s1 takes the sixth Sonnet place, or the one ys-a leaves, as soon as `jan/y42-shots` (the picture script) and ys-a (one line of `index.html`) are merged; review and merge ys-a first. A reviewer takes the place its builder left. con-e and con-f go in as soon as con-a, b and c are merged. con-d takes its pictures after con-a is merged.

**Contracts between lanes that run together.** A builder codes to the lane file and does not wait:

| From | To | What |
|---|---|---|
| ys-a | ys-s2 | `staleLists` in the admin status reply |
| ys-b | ys-s2 | `absent` names in the reconcile reply |
| ys-c | ys-s2 | `leaderActive` on each connection row |
| ys-e | ys-s3 | `restore: true` on the move, `kept: true` on the lift |
| con-c | con-a | `lastGoodCheck` in `update-state.json` |
| con-a | con-d | `friday`, `fridays`, `mail` in `/api/status` |
| con-p2 | con-p3 | `settingsFromBackup` in `/api/status` |

**No two live lanes share a file.** In YS, ys-s1 waits for ys-a, and `docs/areas/error-log-reconcile.md` is ys-a's until ys-s2. `src/tests/fixtures/baseline-nav.json` is ys-a's in wave 1, then the screen lanes' in turn. In the console, con-e and con-f wait for con-a, b and c, and in part 2 `gui/server.js` is con-p2's alone.

## 3. Running a lane

```bash
# YS (console: con-jan, con-<x>, and the console's node_modules)
git -C /c/Users/ThomasPC/wt/ys-jan worktree add -b jan/ys-a C:/Users/ThomasPC/wt/ys-a feat/jan-round
cmd //c "mklink /J C:\Users\ThomasPC\wt\ys-a\node_modules C:\Users\ThomasPC\src\ys-connection\node_modules"
```

Console target: `C:\Users\ThomasPC\OneDrive\Desktop\AIProjects\Project 11.1 - Elvanto Sync Console\node_modules` (put it in quotes). Before a worktree is removed, take the junction off first with `cmd //c "rmdir <worktree>\node_modules"`: never a recursive delete.

1. Builder prompt: "Build lane `<path of the lane file>`." Set model and effort from the table.
2. When it reports: one lane reviewer gets the lane file, the spec sections and `git diff feat/jan-round...jan/<lane>`, with the depth in the table. It reviews correctness, robustness, and the lane's Review Focus lines. The main session runs `/ponytail-review` on the same diff itself (not a counted reviewer).
3. Findings go back to the same builder while it is under about 190k tokens of context, else to a fresh Sonnet high fixer with the findings and the diff range. The reviewer checks the fix once.
4. Merge into `feat/jan-round` with `--no-ff`. Do not push.

**The consent reviewer (con-b) also gets** `C:\dev\review-2026-12-22\reviewer-only\consent-trial.patch`: a trial build of the same rule, to compare with. The builder is not told about it.

**Must pass before a lane goes to review:** con-b: `accept\consent.js` in full. ys-c, ys-d, ys-e, ys-s3, ys-p3: `accept\access.test.ts`, their own `[AFTER]` checks and every `[NOW]` check. The main session runs both files again on `feat/jan-round` after the last merge of each part: all green. If a lane reports a new route or a detail newly shown to a login, the main session, not the builder, decides whether the table in the access file changes.

**Merge order**
- YS part 1: y42-shots, ys-a, ys-b, ys-c, ys-d, ys-e, ys-s1, then ys-s2, ys-s3, ys-9.
- Console part 1: con-c, con-a, con-b, con-e, con-f, con-d.
- YS part 2: ys-p1, ys-p2, ys-p3. Console part 2: con-p1, con-p2, con-p3, con-p4.

**Full suites: one at a time on this PC, main session only.** YS and console suites never run together; targeted tests in lanes may run beside one. Run each in the background.
- YS: `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`. After the wave 1 merge, after ys-s3, after the gate fixes.
- Console: `npm test -- --jobs 6` (about 9 minutes). After the last merge of a part, and after the gate fixes.

## 4. Gates, once per go-live part, after its last lane is merged

| # | Gate | Who |
|---|---|---|
| 1 | Seam review: `/code-review high` on the part's whole diff. Look first at the contracts in section 2 | Opus medium |
| 2 | Thermonuclear quality pass: read `~/.claude/skills/thermo-nuclear-code-quality-review/SKILL.md`, apply it to the diff | Sonnet high |
| 3 | `/ponytail-review` on changed files only | main session |
| 4 | One capture run, sections 5 and 6 | one Sonnet high capture agent |
| 5 | End-to-end UI review of every picture | one Sonnet high reviewer |
| 6 | Impeccable on the changed screens, from the same pictures | one Sonnet high reviewer |
| 7 | Personal-data scan of the diff, the fixtures, the new tests and the pictures | Haiku |
| 8 | Fix batch, the pictures it changes taken again, then the full suite, both acceptance files and `superpowers:verification-before-completion` | main session, one Sonnet fixer |

A thermo finding that adds a helper or a module must pass the ponytail ladder first. Deletion wins ties.

**Reviewers in total: 21 in lanes and 5 per part (gates 1, 2, 5, 6, 7), 20 in four parts: 41.** The lanes hold 66 tasks, so about one lane reviewer to three tasks.

## 5. Pictures: how

- YS: `node scripts/screenshot-run.js <outDir> [--only=screen[,screen]:width] [--login=admin|qo|quad] [--widths=390,430,820,1280]`. Memory mode, demo people, port 4296: one run at a time. The layout check must report 0.
- Console: `node spike/shoot-console.js <outDir>`, widths 390, 820, 1280, made-up data, files `<screen>--<state>--<width>.png`. Its clock is Tue 9 Feb 2027, so every date differs from the ones below; the words do not.
- BEFORE sets: `C:\dev\review-2026-12-22\shots\ys-before` and `shots\console-before`. AFTER sets: `shots\ys-after-1`, `shots\console-after-1`, then `-2`. Lanes keep their own small sets in `shots\<lane>`.
- Light theme only: neither app has a dark one.
- Many states need a tap or a prepared record that no script step makes (`shots\ys-gaps.md`, `shots\console-gaps.md`). They carry **W** below: the capture agent reaches them in the walks of section 6, on the local memory-mode app (YS) or the script's own offline console, and saves each as `walk-<journey>-<nn>-<screen>--<width>.png`. It commits nothing.
- The reviewer opens **every** picture, AFTER beside BEFORE and beside the approved one, and answers per picture: exact words, one line per row, nothing cut or covered, buttons no bigger than before, nothing changed that should not have, and does the next screen follow from this one. Findings: `file, what is wrong, spec item`. The approved pictures show looks; where words differ, the spec wins.

## 6. The end-to-end UI review list

Phone is 390 px. All people invented.

### YS part 1 (phone for all; admin screens also at 1280; Drop Home Board and Students also at 820)

| Screen and state | Login | Exact words | Approved picture |
|---|---|---|---|
| Is it working?, lists fresh; a list 2 days old (`admin-working-stale`) | admin | "Elvanto lists" · "Up to date"; "Lifegroups 2 days old" | y4-a, y4-a2 |
| its sheet (`admin-working-stale-sheet`), and the Error log row **W** | admin | "Elvanto lists are out of date" | y4-a2 |
| "Didn't reach the app": a leader ticked in their own group is not there **W** | admin | no such row | none |
| A lifegroup left out, row and sheet **W** | admin | "1 lifegroup's report is not in the Friday file."; sheet "Lifegroups not in the Friday file" | c5-after (console) for tone only |
| Error log with the seven new codes **W** | admin | the table in spec Y12 | y12-a |
| Ignored row back at a higher count; dismissed Home line back **W** | admin | today's words | none |
| No grade or gender: line, sheet (`admin-nograde-sheet`) | admin | "3 students have no grade or gender"; chips "No grade", "No gender" | y25-a, y25-a2 |
| Start of year (`admin-startyear`) | admin | "0 of 7 done"; "Set quad leader PINs and names", "Tick leaders nobody looks after", "Check Student leader accounts"; "Keep last year's lifegroups active in Elvanto until Term 1 ends." | y6-a |
| Import refused, lifegroup file with nobody ticked **W** | admin | "Nothing was changed. This file has nobody ticked in it, …" (spec C4) | none |
| Home and Connect counts with an inactive leader's student **W** | admin, Junior/Senior | the student is under "Students not Connected" | none |
| Home, Follow Up, "Not at a lifegroup" **W** | Junior/Senior | only the student marked away | none |
| Home and Connect failed (`home-followup-failed`, `connect-failed`) | Junior/Senior | "Could not load." "Try again" | y11-a |
| Searches for O'Brien, Zoë and Mary Jane on Students, Connect, "Add students", Check-in, Board **W** | Junior/Senior | the student is found by `obrien`, `zoe`, `mary jane` | none |
| Connect "Add students" with other grades; Birthdays **W** | Junior/Senior | no birth date or at-risk mark on a student outside the group | before set |
| New person, send not confirmed: card, result, toast **W** | Junior/Senior, check-in | "… Tell the admin before sending again."; toast "Tell the admin" | y14-a |
| Board: tray (`bus-tray`), Undo (`bus-undo`) | Junior/Senior | "Not coming tonight"; "Sophia C is not coming tonight" | y5-a, y5-a2 |
| My car: two cars (`mycar-pills`), log saved (`mycar-logged`), one car **W** | Junior/Senior | the car names as buttons; "Log & navigate"; "Navigate · log saved 9:31" | y18-**b**, y39-a |
| Edit car, switch off on a car that has driven **W** | admin | "This car has already driven tonight" | none |
| Add a car (`bus-addcar`), Edit car **W** | admin | "Total seats, leaders included", 5 | y9-a |
| Address given at the door for a rider (`checkin-kept`) | admin, then check-in **W** | "Already on tonight's list. To change tonight's stop, search Zara on the Board."; "Already on tonight's list. Tell a Drop Home leader to change tonight's stop." | y21-a |
| Board search on a unit address **W** | admin | "Carina", never the street | none |

**Journeys (each step is a picture)**
1. **Drop Home night**, Junior/Senior: check in, ask for a drop home, Board, tap a student, "Not coming tonight", Undo, off again, My car, change car, change back, "Log & navigate", the button after. Then admin tries to turn that car off.
2. **New person**, check-in login then Junior/Senior: form, send, not confirmed, "Tell the admin", Home card.
3. **Consents**, admin: Consents, a held row, Is it working?.
4. **Start of year**, admin: the seven rows, each button lands on its page, back.
5. **Sign-in**, Junior/Senior: sign in, the session ends (an expired token), sign in again, back on the same page with the waiting tick sent. The times themselves are proved by the access file, not by a picture.
6. **Weak signal**, Junior/Senior: Home and Connect with a failed read, "Try again", then the page; typing in Students while it redraws.

### Console part 1 (admin; 390 and 1280, Home also 820)

| Screen and state | Exact words | Approved picture |
|---|---|---|
| Home, good Friday | today's words; pill "Ready" | c1-after |
| Home, failed Friday; and with a later check | "No. Last Friday's sync didn't go through."; pill "Last run failed"; "Last Friday: failed Fri, 18 Dec, 9:14 pm."; "Sat, 19 Dec, 10:05 am · Check only" above "Fri, 18 Dec, 9:14 pm · Failed" | c1-after, c1s-after |
| Home, problems | "It ran, with problems."; pill "Last run had warnings" | c1w-after |
| Home, no Friday for weeks (missed) | "No Friday sync since Fri 27 Nov."; pill "Ready" | c1-after for layout |
| Home, alert email refused / wrong sender / no Gmail | the three lines in spec C3, with "Set", "Open", "Open" | c3-after, c3-sender, c3-net |
| the landing of each of those buttons **W** | the row or field in view, focused | none |
| Home, pop-up check timed out | amber with Fix, "Run now" on | before set |
| Sync page history | "Check only" | none |
| Health: all fine, updater stuck, not installed, waiting 4 days, a check after a failed Friday | "can't reach GitHub, no update check since …"; "Update … not installed (node-upgrade-needed)"; "Update … approved, waiting for a quiet time since …"; "Checked when this PC was set up."; the weekly row still says "failed" | c2-after |
| Sync settings, the two lifegroup fields and their help | "Youth and location filters", "Lifegroup categories" | c5-after, c5-after-filters |

**Journeys:** Home on a good Friday, a failed Friday, a missed Friday, each followed to the screen its button opens and back. New youth list, a held "Two consent forms" row, a held "Unsure consent form" row, a "No contact" row and "Consent on file" (C6, one picture each, **W**).

### YS part 2 (phone; Youth Setup and Trends also 1280)

| Screen | Login | Exact words | Approved picture |
|---|---|---|---|
| Board chips, tray, search, new-people card, past logs **W**; Flows and Check-in pills **W** | admin, Junior/Senior | "Gr 8"; "Yr 8" for a location that says Year | y33-a |
| Home numbers, Trends, Connection Audit | admin | "Guys" | y33-a |
| Leaders Discipleship (`idchecks-due`) | admin | "Due 14 Mar" | none |
| New person asked first (`newperson-keep`) | check-in, Junior/Senior | "Keep it or discard it?", "You have a half-finished form for Sam Dummyton.", "Keep it", "Discard" | y38-a |
| Youth Setup (`setup-lgrem-pause`) | admin | "Pause lifegroup reminders until" | y23-a |
| every Drop Home screen after Y43 | admin, Junior/Senior | no difference from the picture before | the lane's before set |

**Journeys:** 1 and 2 of part 1 again.

### Console part 2 (admin; 390 and 1280, search also 820)

| Screen | Exact words | Approved picture |
|---|---|---|
| Home, unclear save; parent text; after an answer | "1 save may not have reached Elvanto. Check that person in Elvanto."; "Form approved", "Form still pending" (not the picture's words) | c12-after |
| New youth, unclear save while read-only | both answers, no save button | c12-after for tone |
| Home, settings file damaged | "The settings file was damaged. The last good copy is in use." "Open" | none |
| Search: typing, picked, no matches, phone box, phone landing, long card scrolled | "Search"; "Alerts sent to · Sync settings"; "No matches" | c7-a-type, c7-a-pick, c7-a-phone, c7-a-phonepick, c7-a-long, c7-jump-after |

**Journeys:** search on a computer and on a phone, the same setting picked twice, a page picked, a pick with unsaved changes; Home's unclear save answered with "no", then that step offered again in New youth.

## 7. Going live

Builders and reviewers never ship. **Tom says yes to each of the four go-lives separately.** Never on a Friday 17:30-20:00 or a Sunday 10:00-12:00, Queensland time. Docs are committed before each one.

**YS part 1**
1. Main session: gates done, `feat/jan-round` rebased on `origin/master` if it moved, `bash scripts/ship.sh --dry-run feat/jan-round`.
2. Tom: yes. Then `/ship`.
3. Check: the build log says "Database up to date", `/sw.js` line 1 shows the new number, `/health` answers. No new route, so nothing else to curl.
4. Tom, **the same day**, because counts drop on day one (Y3): sends this with Notices to the four Junior/Senior logins. Claude does not send it.

   > **What's new in the app**
   > 1. On youth night you stay signed in until midnight.
   > 2. Drop home: tap a student, then "Not coming tonight", to take them off the list.
   > 3. Drop home: swap your car with the buttons on My car.
   > 4. "Connected" now counts active leaders only, so your number may drop.
   > 5. "Not At A Lifegroup Last Week" now lists only students marked away, so it may be shorter.
5. Tom, once, when it suits: the saved cars' seat numbers mean total seats, leaders included (Y9). Prayers off in Youth Setup > Modules, after "Export prayers first?" (Y28).

**Console part 1**
1. Main session: gates done. Read `scripts/release.sh` before using it: an option it does not know is ignored, and it then signs and pushes a real release. `RELEASE_DRY=1` for the trial.
2. Tom: yes, by Wed 20 Jan, so the church PC has waited out its delay and installed it before Fri 22 Jan.
3. The church PC installs it by itself. Check Home there shows the new version, and "Verify" beside the email password once (C3).
4. Fri 22 Jan, after the run: Home, the Friday email and YS "Is it working?" say the same thing.
5. If the upload is refused as half empty and the drop is real (groups archived together, a shorter date range): Tom runs it by hand from Home; that sets the new count (C4).
6. Updater emails start with the release **after** this one (C2): the church PC's old updater installs this one.

**YS part 2:** as part 1, without the message. Then Tom sets "Pause lifegroup reminders until" if meetings are paused (Y23).

**Console part 2:** as part 1. If the first 2027 digest comes before the rest is ready, con-p1 goes out alone, with its own gates and its own yes. After it is live, answer one waiting unclear save from Home, if there is one.

**Rollback:** no data has to be changed back.
- YS: Vercel Instant Rollback to the build before; then builds stop going live by themselves until one is promoted by hand. Students brought back by Y7 stay back. Walk-ins taken off stay as not-riding rows. A saved Y23 date is dropped by old code, so reminders run again.
- Console: the previous release tag, by the steps in `docs/update-runbook.md` and `DEPLOY.md`, on the church PC. `check`, `rowCount`, `lastGoodCheck` and `config.json.bak` are ignored by old code. Consent already recorded in Elvanto is not undone.

## 8. Risks to watch

| Risk | What holds it |
|---|---|
| C6: more families are held in the first weeks | intended; each hold says how to clear it. Tell Tom at the go-live |
| C6: test dates | Elvanto dates in fixtures are dd/mm/yyyy; a wrong format passes for the wrong reason |
| C4: a real drop of over half stops every Friday until run by hand | the failure email says why; step 5 above |
| C2: no updater email from this release | step 6 above |
| C1, C3, C4 have one real Friday before youth night | console part 1 by 20 Jan; step 4 above |
| Y3: numbers drop on day one | the message goes the same day |
| Y15: a shared phone can stay signed in up to 24 h, once a week | log out works; an account turned off is out within a minute |
| C16: a current student with no grade leaves the digest | accepted; Y25 lists them |
| `index.html`, `bus.service.ts`, `phone-sync.js` | one builder at a time each, by the table in section 2 |

## 9. Every spec item and where it is built

| Item | Lane, task | Item | Lane, task |
|---|---|---|---|
| Y3 | ys-c 1, ys-s2 4 | Y29 | ys-c 3, ys-s1 2 |
| Y4 | ys-a 1, ys-s2 1 | Y33 | ys-p1 1 |
| Y5 | ys-e 1 and 2, ys-s3 1 | Y36 | ys-e 4 |
| Y6 | ys-s1 5 | Y38 | ys-p2 2 |
| Y7 | ys-d 3 | Y39 | ys-s3 2 |
| Y8 | ys-d 2, ys-e 4, ys-s1 1 | Y42 | `jan/y42-shots`, in progress |
| Y9 | ys-s3 3 | Y43 | ys-p3 1 to 3 |
| Y10 | ys-c 2 | N1 | ys-9 1; sent by Tom |
| Y11 | ys-s1 3 | C1 | con-a 2 and 3, con-d 1 |
| Y12 | ys-a 2 | C2 | con-c 1 to 3, con-a 4 |
| Y13 | ys-a 3, ys-s2 3 | C3 | con-e 1 and 2, con-d 2 |
| Y14 | ys-s1 4 | C4 | con-a 1, ys-b 2 |
| Y15 | ys-d 1, ys-s1 2 | C5 | ys-b 1, ys-a 2, ys-s2 2, con-d 3, con-f 1 |
| Y17 | ys-s1 2 | C6 | con-b 1 and 2 |
| Y18 | ys-s3 2 | C7 | con-p4 1 and 2 |
| Y19 | ys-e 3 | C9 | ys-b 1 |
| Y21 | ys-e 4, ys-s3 3 | C10 | con-p2 1, con-p3 2 |
| Y22 | ys-d 2 | C12 | con-p3 1 and 2 |
| Y23 | ys-p2 3 | C13 | con-c 3 |
| Y25 | ys-s2 5 | C14 | con-p2 2 |
| Y26 | ys-p2 1 | C16 | con-p1 1 |
| Y28 | ys-d 4 (one test), Tom's switch | C23 | con-f 1 and 2, con-e 2 |
