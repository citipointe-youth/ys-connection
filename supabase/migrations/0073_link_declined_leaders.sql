-- 0073 (Dec 2026, T13): Elvanto leaders the admin hid for good from "In Elvanto as a leader, not in YS". Additive, new table.
-- person_id is the link_roster person (no FK: the roster is rebuilt by every push); declined_by is users.id, no FK.
create table if not exists link_declined_leaders (
  person_id   uuid primary key,
  declined_at timestamptz not null default now(),
  declined_by uuid
);
alter table link_declined_leaders enable row level security;   -- same posture as 0002_rls.sql
