-- Car log (G2-1, G2-3, G2-11): one log per car per night, on the BUS-1 run vehicle row.
alter table bus_run_vehicles
  add column if not exists logged_at timestamptz,   -- first save, server clock; null = no car log
  add column if not exists logged_by text,          -- leader name (plaintext, as dropped_by / added_by are)
  add column if not exists car_log text;            -- encrypted JSON (BusCarLog), AAD bus_run_vehicles:car_log:<id>
-- Dropped elsewhere (G2-12): free text for tonight; no address row is written.
alter table bus_run_riders
  add column if not exists dropped_elsewhere text;  -- encrypted, AAD bus_run_riders:dropped_elsewhere:<id>
-- Tonight's needs-a-lift asks (G2-5, G2-10): ids only. One row = "the door asked about this student tonight".
create table if not exists bus_lift_asks (
  run_id uuid not null references bus_runs(id) on delete cascade,
  student_id uuid not null,                         -- no FK: same rule as bus_run_riders
  asked_at timestamptz not null default now(),
  needs_lift boolean not null default false,
  claim text,                                       -- the asking phone's random per-tab id (a lost reply asks again; no PII)
  primary key (run_id, student_id)
);
alter table bus_lift_asks enable row level security;
