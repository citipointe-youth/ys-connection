-- Migration 0061: svc6m is worked out once, when the console's consentPlan push is ingested (2026-12-03, fix/svc6m-at-ingest). Additive.
-- GET /link/intake no longer reads the roster and attendance on every poll. null = not known (also every row pushed before this).
alter table link_intake_rows add column if not exists svc6m integer;
