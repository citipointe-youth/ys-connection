# Consent hub round 2 (25 Dec 2026): the five choices Thomas approved, and Inactive profiles show their consent fields

Thomas, 25 Dec 2026, 7:40 am: "Others as you suggested. Also I said the other day 'inactive' students now have consent fields available to read. Correct that, also check across the app to make sure everywhere notes that."

**Fact (Thomas unhid them, 16 Dec 2026; 0 of 60 live rows say hidden on 25 Dec): an Inactive profile shows its consent fields.** The code reads `consentOnPage` and never assumes. The three buttons and the "hidden" hold are only the fallback for a page that really has no fields. An Inactive no contact student comes off the flow by themselves like anyone else, and stays Inactive. IA-2 in ia-log.md was judged on the old fact.

Base: YS 8e417855 (live, ysc-v237, LINK_REV 36, migration 0078), console master 722b8c51 (v2026.12.25.1, soaking). Branch feat/hub-round-2 in wt\hub-ys and wt\hub-con. LINK_REV 37 is ONE step, owned by lane C; YS ships first and tolerates rev 35 and 36 consoles.

## Lane A (console, Opus): do not contact rules
1. **Archived brother or sister (IA-1, option c).** `kinOf` (src/youth-gather.js) and 2b's `family-unread` (src/audit-plan.js, audit/server.js): an ARCHIVED sibling holds the parent text only on a known no: the console's saved form flags (consent-list.js), YS's contact state by Elvanto id (`/sync/consents`), or a refusing form of theirs on the all-time consent form list. A known no drops or holds the text exactly as a readable no does now. If any of those sources cannot be read, hold as today. A failed read (not archived), or a page with no consent fields, still holds. One rule for both callers.
2. **Audit item 8.** A consent form that is still Pending may add or tighten a do not contact flag, never lift or loosen one; only an approved form may (src/ys-link.js withForm, and every other place that lifts one). The 25 Dec rules (refusing form still listed, or a later day) stay on top. Update debug.md's "newest form wins" entry.
3. **Inactive wording, console repo.** Every comment, message, page text, tip sheet, how-to, CLAUDE.md and doc that says or implies Inactive hides consent fields: state the fact above. Leave the Demographic / Youth boxes and grade select alone (a different thing, not unhidden as far as we know). Keep the exact INACTIVE_HOLD string (YS and the Friday check key on it), with a comment that it is the fallback only.

## Lane B (both repos, Sonnet): short lists and followed people
1. **Audit item 10.** The claim's `health` gains `formsShort: { kind: 'consent'|'child'|'parent', n, last } | null` from `consent-list.short()`; YS shows it in Admin > Is it working? as one line with the fix (clear the filter on that form in Elvanto), like the other console health codes. Counts only. It clears by itself. Do not touch LINK_REV or the claim fixtures (lane C does).
2. **Audit item 12.** The people the console follows survive a restart: ids only, in a small file beside consent-list.json, loaded at start, same expiry rules as the in-memory list. A missing or broken file = today's behaviour. Check hand-over, uninstall and the folder lists that name such files.
3. **Inactive wording, YS repo**: same fact as A3, in public/index.html, src, CLAUDE.md files, docs/areas, debug.md, docs/leader-handout.md. Fix the held-text hint (index.html ~16655), which names Inactive and archived siblings: match lane A1.

## Lane C (both repos, Opus): audit item 11, and LINK_REV 37
The hub's Mismatches also lists, using the audit's own `consentMatch` tests: (i) an assumed ("Consent Not Received") date beside a real answer, with **Clear** (the audit's existing `clearNotReceived` save: read first, refuse if anything changed, one request, confirm, sent-log); (ii) a consent date beside a total refusal, no save, Open in Elvanto. A do not contact person's flag never changes. No extra Elvanto page reads beyond what the lookup already does; if that is not possible, say so and keep it bounded. One line per row, existing components, escaped. An older console: rows and button absent, nothing broken. Bump LINK_REV to 37 in both repos with fixtures (include lane B's `health.formsShort` in the claim fixture).

## Review matrix (total 3 reviewers)
| Lane | Reviewer |
|---|---|
| A + C (do not contact, Elvanto save) | one deep Opus |
| B (+ wording in both repos) | one standard Sonnet |
| After merge, once | seams + over-engineering (Opus), personal data scan by script, screenshots of the changed screens |
