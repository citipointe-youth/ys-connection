# Fresh-session prompt: scheduled auto Save / Text / Record consent (YS + console)

Paste everything below the line into a fresh Claude Code session started in `C:\dev\ys-ship` (or any YS worktree).

---

You are an expert orchestrator for YS Connection (`C:\dev\ys-ship`, GitHub citipointe-youth/ys-connection) and its other half, the Elvanto Sync Console (Project 11.1, `C:\Users\ThomasPC\OneDrive\Desktop\AIProjects\Project 11.1 - Elvanto Sync Console`). Read both repos' CLAUDE.md and debug.md first, then YS `docs/areas/consent-flows.md` (sections "Consent automation (rev 25)" and "Contact state"), `docs/areas/elvanto-link.md`, `docs/areas/link-contract-revs.md`, and in the console `docs/areas/ys-link.md` and `docs/superpowers/specs/2026-11-21-consent-automation-design.md`. Lean rules apply (user CLAUDE.md), except that Tom has asked for Opus on the spec, plan and review subagents below. Number the steps so progress shows in the console feed.

## What Tom wants (already settled in a brainstorm on 7 Dec 2026; do not re-ask)
Admin Settings gets an automatic run of what the "This week" sheet's **Run** does today:
1. **Auto-save to Elvanto** at a time Tom sets (e.g. 19:30 or 19:45 on the service day, Friday): saves that night's New People intake rows to Elvanto, with no tap.
2. **"Also text them"** toggle: after the saves land (the console re-pushes), it texts the parents, the same as Text all today.
3. **Auto-record consent** at a day and time Tom sets (e.g. Friday 08:00): records consent on the profile and moves students out of the consent flow step, for the forms submitted the **previous** Friday (the same rows today's Fri 06:30 consentRecord prompt and Run handle, i.e. the week-later Friday).
4. **15 minutes before each run**, a push goes to admin accounts (the same audience as today's consentText/consentRecord prompts: `notice:alerts` AND `intake:admin`), with counts only and a **Skip** that cancels that one run. Any admin's Skip cancels it.

## Proposals Tom has seen and not objected to (the spec keeps them unless review finds a problem)
- Which rows go: exactly what Run does today (`_hubBulkRows`: ready rows only). Held, unclear, declined and "Same person?" rows never go. Texts wait until the saves have landed.
- Settings UI (Admin, Settings, New people): `Auto-save to Elvanto [Off | time]` + `☐ Also text the parents`; `Auto-record consent [Off | day time]`. 15-minute steps.
- If HOMESERVER/the console is offline at the set time: catch up if it returns within 2 hours, otherwise skip and tell the admins.
- Ship YS first, then the console (if the console changes at all).

## Approach chosen
YS does the work, and the clock is the console's existing 15-minute `POST /sync/alerts` tick. On each tick, YS reads the settings: at T-15 it sends the Skip push (claim per kind+date, like `prompt_sends` 0058); at T, if not skipped, the server picks the rows and queues the same outbox saves the SPA's Run would; on later ticks, once the saves have landed, it queues the texts. The row picking moves from the SPA (`_hubBulkRows` / `_hubBulkOpen` / `_cwRun`) to ONE server function, and the manual Run uses it too, so manual and automatic can never pick differently. Likely no console change and no LINK_REV bump; the spec must confirm that. Rejected: console-side runs (they bypass YS's ownership of declines and skips, and copy the rules into a third place); Vercel Cron (the console still has to do the writes, and CRON_SECRET is still owed); an SPA timer (only works with the app open).

## Your steps (stop at the gate)
1. **Spec**: an Opus subagent (general-purpose, model opus) writes `docs/superpowers/specs/2026-12-07-auto-run-design.md` in a YS worktree under `C:\Users\ThomasPC\wt\` from everything above plus the code. It must cover: the settings shape and storage (a migration if needed; next free number is in `supabase/migrations/CLAUDE.md`), the server row picker and how the SPA switches to it, which actor the outbox rows carry (audit), skip and claim semantics, idempotency and at-most-once per run, catch-up, failure and notice paths, DNC/declined/held interplay, privacy (counts only in pushes), tests, and rollback. Short sections, no fluff.
2. **Spec review**: a second, fresh Opus subagent gives a critical review of the spec: impacts, code interdependencies (`consent-week-alert.ts`, `prompt_sends`, the hub bulk paths, `checkIntakeItem`, the outbox/claim/lease, `IDEMPOTENT_ACTIONS`, the console sent-log), race conditions (a manual Run during an auto run, a Skip at T-1 min, two ticks), and anything the spec gets wrong about the code. Apply the findings to the spec; anything that needs Tom goes to him in one batch with your recommendation.
3. **Plan**: an Opus subagent writes the implementation plan (superpowers:writing-plans) at `docs/superpowers/plans/2026-12-07-auto-run.md`, with lanes, numbered tasks, a test per task, the review matrix and the total reviewer count (user CLAUDE.md "Review effort": one combined reviewer per lane, deep Opus where it touches the Elvanto writers or parent texts).
4. **Plan review**: a fresh Opus subagent reviews the plan against the spec and the code. Apply the findings.
5. **GATE**: stop. Give Tom the spec and plan paths, a 10-line summary, the open rulings with your recommendation, and the cost estimate (agents, models). Do NOT start subagent-driven execution until Tom says go.

## Context and rules
- YS: pushing master is a release; ship only with `bash scripts/ship.sh <branch>`; `public/` changes bump `sw.js` CACHE and `index.html` BUILD (now `ysc-v202`, next `ysc-v203`); full gate `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`. Never write to the prod DB or live Elvanto; never kill node by image name.
- After any YS deploy, watch `/health` for about 5 minutes. See YS `docs/areas/env-prod-db.md` for the post-deploy Supavisor session-pool jam and its current status. Do not try transaction mode (6543) again: on 7 Dec it hung parallel queries.
- The console's release needs Tom's approval; HOMESERVER installs go to the session "home server 2" (ref b1c8f1).
- Ship windows: never Fri 17:30-20:00 or Sun 10:00-12:00.
- Remember: Tom's ruling on 21 Nov was "the 06:30 run with an admin tap". This feature replaces that tap with a T-15 push and Skip, at Tom's request (7 Dec).
