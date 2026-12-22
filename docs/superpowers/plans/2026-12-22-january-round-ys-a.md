# January round, lane ys-a: alerts on the server (Y4, Y12, Y13a)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** The server says when the Elvanto lists are old, seven alerts get real words, and an ignored alert comes back when it grows.

**Architecture:** One pure function judges list age; the existing sweep, push kind and status route call it. No new table, no migration, `LINK_REV` stays 32.

**Tech Stack:** TypeScript (strict), Express, Zod, vitest; SPA = one inline script in `public/index.html`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-a`, branch `jan/ys-a`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, standard. **Runs beside:** ys-b, ys-c, ys-d, ys-e and any console lane.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Do not touch `public/` except the one line `const EL_SETUP = …` in Task 1. Merge early: lane ys-s1 waits for you.
- `src/tests/fixtures/baseline-nav.json` holds every `TEXT` code with its tier and is compared exactly. After each change of `TEXT`, run `UPDATE_BASELINE=1 npx vitest run src/tests/baseline-modules.spa.test.ts`; its diff must be only your new `serverCodes` lines. Commit it with that task.
- `error-log-text.ts` is yours alone, so you also add the text for lane ys-b's code (Task 2).

## Review Focus

- A console that sent no health report still gets its lists judged (Task 1).
- Every list missing or never taken: nothing raised, no crash (Task 1).
- An empty flows list that the console rightly stopped sending (Task 1).
- A link repo stub without `mirrorState`, as older tests have (Task 1).
- `record()` called without a count on an ignored row: stays ignored (Task 3).

---

### Task 1: Y4 server half

**Files:** Modify `src/services/console-health.ts`, `src/services/error-log-text.ts` (one entry), `src/services/error-log.service.ts` (`ErrorLogDeps`, `sweepStale` near 169), `src/services/health-alert.ts` (`makeHealthKind`), `src/services/link.service.ts` (`LinkStatus` near 114, `status()` near 1165), `public/index.html` line 9084 only, `docs/areas/error-log-reconcile.md`. Tests: `console-health.test.ts`, `error-log.test.ts`, `alert-kinds.test.ts`, `error-log-text.test.ts`, `link.service.test.ts` (or the file that already covers `status()`).

**Interfaces – Produces (lane ys-s2 reads this):**
- `STALE_LIST_MS = 12 * 3600e3`
- `staleLists(mirrors: Pick<MirrorStateRow, 'kind'|'takenAt'|'rowCount'>[], modules: MinistryConfig['modules'], console: Pick<ConsoleRow,'lastSeenAt'> | null, now: Date): { kind: MirrorKind; takenAt: string }[]`
- `LinkStatus.staleLists?: { kind; takenAt }[]`, sent to `admin` only, in the same spread as `health` and `consoleVersion`.
- Code `'console-lists-stale'`, last in `CONSOLE_HEALTH_CODES`.

Rules, in order: return `[]` when `console` is null or `lastSeenAt` is over 1 h old. Per kind skip when `takenAt` is null; `services` unless one of `checkin`, `lifegroupReport`, `flows` is on; `flows` unless `flows` is on and `rowCount > 0`. `roster` and `groups` never skip on modules. Stale means `now - takenAt > STALE_LIST_MS`. Read "on" with the module helper the services already use (a stored `admin` or `shadow` reads as on).

- [ ] **Step 1: failing tests** in `console-health.test.ts`:

```ts
describe('staleLists (Y4)', () => {
  const on = { ...MINISTRY_CONFIG_DEFAULTS.modules, checkin: 'on', flows: 'on' } as any, seen = { lastSeenAt: ago(60_000) };
  const m = (kind: string, ageMs: number | null, rowCount = 5) => ({ kind, takenAt: ageMs === null ? null : ago(ageMs), rowCount }) as any;
  const kinds = (ms: any[], mod = on, c: any = seen) => staleLists(ms, mod, c, NOW).map((x) => x.kind);
  it('11 h 59 is good, 12 h 1 min is stale', () => {
    expect(kinds([m('roster', 12 * H - 60_000)])).toEqual([]);
    expect(kinds([m('roster', 12 * H + 60_000)])).toEqual(['roster']);
  });
  it('skips: never taken, console away over 1 h, no console', () => {
    expect(kinds([m('roster', null)])).toEqual([]);
    expect(kinds([m('roster', 2 * D)], on, { lastSeenAt: ago(H + 60_000) })).toEqual([]);
    expect(kinds([m('roster', 2 * D)], on, null)).toEqual([]);
  });
  it('services and flows follow their modules; an empty flows list is never stale; roster and groups never skip', () => {
    const off = { ...on, checkin: 'off', lifegroupReport: 'off', flows: 'off' } as any, all = ['roster', 'groups', 'services', 'flows'].map((k) => m(k, 2 * D));
    expect(kinds(all, off)).toEqual(['roster', 'groups']);
    expect(kinds(all)).toEqual(['roster', 'groups', 'services', 'flows']);
    expect(kinds([m('flows', 2 * D, 0)])).toEqual([]);
  });
});
```

Set the module values in the shape `MINISTRY_CONFIG_DEFAULTS.modules` uses (booleans or `'on'`), checked in the file. In `error-log.test.ts`: a sweep with a fresh console **with `health: null`** and a 2-day-old groups list leaves one live `console-lists-stale` row; the next sweep after a fresh list clears it. In `alert-kinds.test.ts`: `makeHealthKind` returns an item with key `lists:<oldest stale takenAt>`, title `Elvanto lists are out of date`, body `Open Is it working?`; the same streak gives the same key even when a second list goes stale later; a link stub without `mirrorState` gives no item and no throw.

- [ ] **Step 2:** `npx vitest run src/tests/console-health.test.ts src/tests/error-log.test.ts src/tests/alert-kinds.test.ts` fails on the missing export.
- [ ] **Step 3: build.** `consoleHealthFlags` keeps its early return and sets the new code `false`; `sweepStale` overrides that one code with `staleLists(...).length > 0` before its loop. Add `mirrorState` to the `Partial<Pick<…>>` in `ErrorLogDeps` and to the `Pick` in `makeHealthKind` as optional. No settings dep is needed in `makeHealthKind`: `AlertCtx` already carries `modules`. Text entry: `['now', 'Elvanto lists are out of date', 'Restart the console on the church PC. Check its Elvanto login if this stays.']`. Add `'console-lists-stale'` to `EL_SETUP`.
- [ ] **Step 4: tests that change on purpose.** `console-health.test.ts` `none` gains the key. `error-log-text.test.ts` near 227: seven entries, `CONSOLE_HEALTH_CODES` list and tiers list each gain the new last item (`'now'`). The baseline fixture gains the code.
- [ ] **Step 5:** the command in Step 2 plus `src/tests/error-log-text.test.ts src/tests/admin-status.spa.test.ts` passes; `npx tsc --noEmit` and `node scripts/check-spa-syntax.js` are clean.
- [ ] **Step 6:** one paragraph in `docs/areas/error-log-reconcile.md`: the 12 h rule, the skips, the once-key.
- [ ] **Step 7:** commit the files above: `feat(alerts): old Elvanto lists raise an alert (Y4 server)`.

### Task 2: Y12 words for seven alerts, plus the C5 entry

**Files:** Modify `src/services/error-log-text.ts`; Test `src/tests/error-log-text.test.ts`.

**Interfaces – Produces:** `TEXT['recon-lifegroup-absent']`, used by lanes ys-b and ys-s2.

- [ ] **Step 1: failing test**, one row per code of the Y12 table in the spec (exact words from there), in this form, plus the C5 entry:

```ts
it.each([
  ['intake-purge-open', 'link', 'later', '1 old form was removed without being done.', '3 old forms were removed without being done.', 'Forms older than 8 weeks are removed. Check Elvanto for those families.'],
  ['recon-lifegroup-absent', 'reconcile', 'later', "1 lifegroup's report is not in the Friday file.", "3 lifegroups' reports are not in the Friday file.", "Check the group's category in Elvanto. The console reads only the categories in Sync settings."],
])('%s has its words, one and many', (code, cat, tier, one, many, line2) => {
  expect(TEXT[code]![0]).toBe(tier);
  expect(textFor(cat, code, '', null, 1).line1).toBe(one);
  expect(textFor(cat, code, '', null, 3).line1).toBe(many);
  expect(textFor(cat, code, '', null, 3).line2).toBe(line2);
});
```

The six codes without `{n}` are asserted the same way with a fixed line 1. Categories: `intake-purge-open` and `svc6m-failed` are `link`; `auto-run-*` and `NEWP_*` are `server`; `recon-*` is `reconcile` (the test above passes its category as a column).
- [ ] **Step 2:** run the file: fails. **Step 3:** add the eight entries in the file's `[tier, line1 | [one, many], line2]` form. Do not touch `COUNT_CODES`.
- [ ] **Step 4:** `npx vitest run src/tests/error-log-text.test.ts src/tests/baseline-modules.spa.test.ts` passes. **Step 5:** commit the three files: `feat(alerts): plain words for seven alerts (Y12, C5 text)`.

### Task 3: Y13a an ignored row comes back when its count grows

**Files:** Modify `src/repositories/in-memory/error-log.repository.ts` (`record`), `src/repositories/supabase/supabase.error-log.ts` (`record` upsert); Test `src/tests/error-log.test.ts`.

- [ ] **Step 1: failing test**

```ts
it('Y13: a higher live count un-ignores; equal, lower or no count does not', async () => {
  const r = new InMemoryErrorLogRepository(), ign = async () => (await r.list())[0]!.ignored;
  await r.record(entry(), 1); await r.setFlags('x', { ignored: true });
  await r.record(entry(), 1); expect(await ign()).toBe(true);
  await r.record(entry()); expect(await ign()).toBe(true);
  await r.record(entry(), 12); expect(await ign()).toBe(false);
  await r.setFlags('x', { ignored: true });
  await r.record(entry(), 3); expect(await ign()).toBe(true);
});
```

(Use the repo's own list method and `setCount` argument position.) For Supabase extend the fake-`sql` test near line 82: the upsert text contains `ignored = case when` and compares the given count with `error_log.count`.
- [ ] **Step 2:** fails. **Step 3:** in-memory: before the count is stored, `if (setCount !== undefined && setCount > old.count) old.ignored = false`. Supabase: `ignored = case when ${set}::int > error_log.count then false else error_log.ignored end` (`set` is the `setCount ?? null` already there; null compares as not true).
- [ ] **Step 4:** `npx vitest run src/tests/error-log.test.ts` passes. **Step 5:** commit the three files: `feat(alerts): an ignored alert returns when it gets worse (Y13)`.

### Lane done

`npx tsc --noEmit`, the test files named above, `node scripts/check-spa-syntax.js`. Report the changed interfaces, commit list, and anything left out.
