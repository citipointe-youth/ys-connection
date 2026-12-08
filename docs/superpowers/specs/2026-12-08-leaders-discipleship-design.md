# Leaders Discipleship: design (approved 8 Dec 2026)

Status: **APPROVED by Thomas, 8 Dec 2026.** Every ruling below is settled. Don't ask about any of it again.
Prototype (layout and flow only; the app's real look wins): https://claude.ai/artifact/PxcCQqHo8pxYNtccgpmTtM (v5), source `C:\dev\leaders-disc\proto\leaders-discipleship-proto.html`. The prototype uses made-up sample data.

## 1. What changes, in one paragraph
The YS **ID Checks** module is renamed **Leaders Discipleship**. It gets three tabs: **ID Checks** (today's feature plus an overview), **Leaders Gifts** (new: a leaders x 20 spiritual gifts matrix fed by a new Gifts section in the ID check) and **Lifegroups** (new: a leaders x lifegroups matrix showing how many lifegroup reports each leader was marked attending). Admin and oversight can filter each tab by the four groups.

## 2. Code it touches today (as of master 5dbad179)
- Question bank: `src/core/id-check-questions.ts` (sections faith, form, family, finances, fruit, general; keys are permanent).
- Entity: `src/core/entities/id-check.ts` (`IdCheckAnswer = { asked, note }`, content is encrypted JSON).
- Service and repos: `src/services/id-check.service.ts`, `id-check-rhythm.ts`, `src/repositories/supabase/supabase.id-checks.ts` (the only encryption seam).
- SPA: `public/index.html` blocks `/* ── ID CHECKS MODULE ── */` to `/* ── END ID CHECKS ── */` (`_icListHtml`, `_icEditHtml`, `_icGridHtml`, export). Page keys are in `PAGE_MODULE`.
- Area doc: `docs/areas/id-checks.md`. Original spec: `docs/superpowers/specs/2026-10-30-oversight-id-checks-design.md`.
- Lifegroup import: `src/services/import.service.ts` around line 680. It **drops leaders' attendance marks** ("leaders are not youth attendees"). Leaders are found by the "(leader)" tag. The lifegroup entities are in `src/core/entities/attendance.ts`. Stats are in `lifegroup-stats.service.ts`.
- Quad helpers: `quadGrades`, `quadGender`, `_quadOf`, `_isQO`, `_seesAll` (SPA), plus `access-control.ts` on the server.

## 3. Shell and naming
- 3.1 The menu entry "ID Checks" becomes **Leaders Discipleship**. It stays in the same place, with the same module toggle (`modules.idChecks`). Keep the module key, routes and page keys so no settings migration is needed. Only the labels change.
- 3.2 At the top is a segmented control with three tabs: **ID Checks | Leaders Gifts | Lifegroups**.
- 3.3 Who sees it: admin and every oversight login, as today. Quad logins (the shared Jnr/Snr phones) and leaders see nothing.
- 3.4 **Group filter buttons** on all three tabs: `All · Jnr Girls · Jnr Guys · Snr Girls · Snr Guys`. These short labels must fit on one line at 390 px. Admin and all-quad oversight get the buttons. A quad oversight login gets no buttons and sees only its own group, with the line "Jnr Girls only (your group)." A leader's group comes from their gender and grades (`quadGrades`/`quadGender`). A leader whose grades span Jnr and Snr shows under both.
- 3.5 **Oversight initials:** each leader row on all three tabs shows small initials chips for every login ticked for that leader in the existing tick grid (Assign leaders). The viewer's own chip is highlighted. Initials come from the login's display name.

## 4. ID Checks tab
- 4.1 **All leaders are listed** (ruling 8 Dec). Admin and all-quad oversight see every active leader. Quad oversight sees every leader in its group. Each row shows: name, group pill, initials chips, status pill (Overdue / Due soon / Never / On track, as today), and **"Last check 14 Nov"** or "Never checked" (ruling: last check, not a planned date).
- 4.2 **Notes still need a tick** (30 Oct ruling, unchanged). A row not ticked for the viewer shows 🔒 and can't be opened. Tapping it shows the toast "Notes need a tick for you. Ask the admin." The leader page, editor, export and every `/id-checks/leaders/:id` read still follow the tick-only rule.
- 4.3 This **changes the 30 Oct "the API never confirms who has records" rule** for the list only. The overview now shows every in-scope leader's name, status, last-check date and initials to admin and oversight. Notes, answers and history stay tick-only. Record this in `docs/areas/id-checks.md` and the security doc.
- 4.4 "Assign leaders" (the tick grid) stays admin-only and unchanged.
- 4.5 **Section order** in the editor, export and read view: **Faith, Form, Fruit, Gifts (new), Finances, Family/Friends, General.** Reorder `ID_CHECK_SECTIONS` only. Keys never change.
- 4.6 **Gifts section** (key `gifts`, title `GIFTS`, subtitle: builder's choice, prototype uses "what God has given them"). It has three questions with keys `gifts01` to `gifts03`:
  1. "What primary gifts do you believe God has given you?" with the hint line "What do you find easy? What frustrates you when it's done poorly?"
  2. "What secondary gifts do you believe God has given you?" with the hint line "Weaker, still more, specific season."
  3. "What gifts are you believing for, praying for, seeking more in?"
- 4.7 Each gift question keeps the usual **Asked tick and note box**, and adds a **multi-select dropdown**: a closed field shows the picked gifts as coloured tags; open, it shows the gifts as toggle chips under LOVE / WORD / POWER headings. Picking a gift ticks Asked (like typing a note does today).
- 4.8 A gift can be **primary or secondary, not both**. In the other list it shows disabled ("Already primary"). "Seeking" may overlap with either.
- 4.9 Data: `IdCheckAnswer` gets an optional `picks: string[]` of gift keys, stored inside the existing encrypted content. "Answered" (`_icAnswered`, `_icExportAnswered`) also counts non-empty picks. The export prints the picks by name. "Last time" shows the last picks.

## 5. Leaders Gifts tab
- 5.1 The matrix has leaders down the side (sticky name column with initials) and the 20 gifts across, under the group headings LOVE / WORD / POWER. Each group has its own colour.
- 5.2 **Cell marks are dots** (ruling): primary = filled dot, secondary = half-filled dot, seeking (only) = dashed empty circle. **Has it and seeking more** = the filled or half dot inside a dashed ring. This applies to both primary and secondary. There's a legend above the matrix.
- 5.3 Taps: **leader name** shows only the columns for that leader's gifts (the row is highlighted). **Gift heading** shows only the leaders with that gift, sorted primary, then secondary, then seeking. **LOVE / WORD / POWER heading** shows only that group's columns. A "✕" chip clears it.
- 5.4 The footer row "Held (P+S)" counts each gift's primary and secondary holders in the current filter. A 0 is shown in red, because a missing gift is the point of the overview.
- 5.5 Leaders with no gift answers yet sit at the bottom, greyed, labelled "no answers yet".
- 5.6 **Source:** each leader's **newest check with gift answers**, finished or in progress (ruling).
- 5.7 **Visibility (ruling):** gift **picks** are shown to admin and all oversight for every leader in scope (quad oversight sees only its group), **whether or not they are ticked**. Gift **notes** follow the tick rule and never appear on this tab. So the server must return **picks only** (leader id, three lists of gift keys, the date of the check they came from). It must never return notes or any other answer. This is the auth/PII seam of the round: decrypting on the server for a non-ticked viewer has to be pinned by tests.
- 5.8 **Gift list:** the draft below is a placeholder. **Thomas replaces it at the gate after the plan is reviewed (see the build prompt). Don't build before that.** Gift keys are permanent once shipped (same rule as the question keys). Keep the list in one module (e.g. `src/core/spiritual-gifts.ts`) as `{ key, name, group: 'love'|'word'|'power' }`.
  - Draft, LOVE: Serving, Helps, Giving, Mercy, Hospitality, Leadership, Administration, Shepherding.
  - Draft, WORD: Teaching, Prophecy, Wisdom, Knowledge, Encouragement, Evangelism.
  - Draft, POWER: Faith, Healing, Miracles, Discernment, Tongues, Interpretation.

## 6. Lifegroups tab
- 6.1 Purpose: as the ministry moves to fewer lifegroups with more leaders each, show which leaders attend which lifegroups and catch leaders who miss a lot.
- 6.2 **New data (ruling: leaders are marked reliably in the Elvanto reports):** the lifegroup import stops throwing away leaders' marks. Store a row for each leader, lifegroup and week (attended true/false) in a new table. It is rebuilt on each lifegroup import the same way the youth attendance is (the import clears and recreates lifegroups). Leaders are matched the same way the import already finds or creates them (the "(leader)" tag, then name). This is the data-migration part of the round. The builder must check the real report format with a count-only look or a sample file before planning, and must not guess.
- 6.3 The matrix has leaders down the side (name, initials) and lifegroups across. Each cell is **attended / met**, e.g. `7/9`: reports where the leader was marked attending, over the weeks that group met (the existing "group ran" rule) while the leader was on its roll. A cell is empty if the leader was never on that group's report. Cell colour: green 75% and over, amber 50-74%, red under 50%.
- 6.4 The **Overall** column shows the weeks the leader attended any of their groups, over the weeks any of their groups met. Count weeks once, not once per group (the prototype double-counts, so fix that).
- 6.5 **Flag (ruling): missed 3 or more in a row.** Take the leader's most recent meeting weeks across all their groups, newest first. Count the weeks in a row where they weren't marked attending in any of their groups. At 3 or more, the row gets ⚠ plus a red pill "missed last N".
- 6.6 Sort buttons: **Name** or **Lowest first** (flagged leaders first, then lowest Overall).
- 6.7 **Window (ruling): a term picker**, This term by default and Last term, using the app's existing terms (`services/terms.ts`).
- 6.8 Footer row per lifegroup: leaders on the roll / average leaders at a meeting (e.g. `3 / 2.1`).
- 6.9 Taps: a leader shows only their groups. A lifegroup shows only its leaders.
- 6.10 **Visits between Jnr and Snr (ruling 8 Dec):** a Snr leader may turn up at a Jnr group, and the other way round. With a group filter on (or for a quad oversight login), the rows are that group's leaders **plus** any leader who attended one of its lifegroups (shown with their own group badge). The columns are that group's lifegroups **plus** any other lifegroup a listed leader attended (header in grey italics). Counts never depend on the filter. The filter only picks which rows and columns show.
- 6.11 Who sees it: admin and all oversight (quad oversight sees its own group, including visitors as in 6.10). Attendance only; nothing from ID checks except the initials chips.

## 7. Out of scope
Changes to the tick grid, ID check rhythm and due dates, notifications or reminders about the flag, any leader-facing view, and editing leader attendance in the app (the reports are the source).

## 8. Small calls made in the prototype (builder may refine, keep the intent)
Leaders with no gift answers go at the bottom. The legend sits above the matrix. Sticky name column 132 px. Group pill shortened (JG/JB/SG/SB) inside matrix rows when "All" is selected. Compact UI throughout (no 44 px rule).
