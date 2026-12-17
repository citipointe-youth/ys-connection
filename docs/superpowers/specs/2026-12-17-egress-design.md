# Less data from the database (egress), YS half

**Why.** Supabase bills what leaves the database. YS read whole tables on most requests (about 11 GB a month); the two apps together must fit 5 GB a month. Approved 17 Dec 2026 ("server changes"; no phone storage). Measurements: `C:\dev\egress-2026-12\REPORT.md`.

## Design
1. **Change check before a whole-table read** (`src/repositories/supabase/table-cache.ts`, `cachedTable`). One small query asks for a fingerprint of the table (row count plus a hash of every row version). Same as last time: use the rows this server instance already holds. Different: download the table again. Any writer changes the fingerprint (another instance, the console, an import, the SQL editor), so a read is exactly as fresh as before. Contact permission, deactivation and role changes need no special case.
2. **No type list per connection** (`pg-arrays.ts`, `fetch_types: false`). postgres.js downloaded about 9 KB on every new connection to learn the array types.
3. **Late-backup alert** (`LINK_REV` 33): the claim's `health.backup`, see `docs/areas/link-contract-revs.md`.

## Rules
- The fingerprint is read before the rows, so a write in between costs one more download and is never missed.
- A failed check is an error like any failed read. There is no silent old copy.
- Callers get their own copy of each row. Encrypted columns stay encrypted in memory.
- Nothing is stored on phones, on disk or in a shared cache.

## Approaches
- **Change check (chosen):** always fresh, no invalidation to forget, no new service.
- Timed cache: simpler, but contact permission could be minutes old. Against the ruling.
- `updated_at` deltas: less data after a change, but needs triggers on every table and misses deletes.
- Phone storage: not chosen on 17 Dec.

**Known limit.** One changed row downloads its whole table again. That is fine for tables of 1 MB that change on two nights a week; Camp, where people change all day, uses buckets instead.
