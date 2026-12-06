-- L5 (round 2026-12, G1): the new person record. Additive. YS only; the console never reads these tables.
-- new_people         : one row per New person request id (early form or Send). No phone, DOB, address, school, medical
--                      or parent field, ever (G1-5). name_key = sha256 hex of the folded first + last name (L5-1).
-- new_person_leaders : who accepted or was assigned; let_go_at set = let go; connected_at set = the hand-over made the
--                      connections row (only those are removed on let go).
-- Purge (L5-design 3, done by the housekeeping jobs, never by this file):
--   early form never sent       : dead on read from midnight site time; row, leader rows and its newp/newp_assign feed rows
--                                 deleted on the first housekeeping run after midnight.
--   early form discarded        : deleted at once, same deletes.
--   sent, matched               : first_name and name_key nulled in the same write as the match.
--   sent, never matched         : first_name and name_key nulled 30 days after sent_at.
--   any row                     : deleted 400 days after created_at, or with its student (on delete cascade); not while its
--                                 matched, non-returning student still reads 'waiting' (no consent mark yet).
--   newp, newp_assign feed rows : deleted by ref with a discarded or expired early record; otherwise the 30-day notices delete.
--   newp_unfinished feed row    : the 30-day notices delete (a first name outlives its expired record by up to 30 days).
create table if not exists new_people (
  id          uuid primary key,
  first_name  text,
  grade       int  not null,
  gender      text check (gender in ('male','female')),
  name_key    text,
  created_by  uuid not null,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  person_id   text,
  student_id  uuid references students(id) on delete cascade,
  matched_at  timestamptz,
  is_returning boolean not null default false,  -- not "returning": a reserved word (the 6 Dec prod build failed on it)
  nudged_at   timestamptz
);
create index if not exists new_people_created_at on new_people (created_at);
-- One roster person per unmatched record: two concurrent matches cannot both take one person (the losing step fails alone).
-- A matched record keeps its person; a later record of the same person matches again (returning).
create unique index if not exists new_people_person_id on new_people (person_id) where person_id is not null and student_id is null;
alter table new_people enable row level security;

create table if not exists new_person_leaders (
  new_person_id uuid not null references new_people(id) on delete cascade,
  leader_id     uuid not null references leaders(id) on delete cascade,
  how           text not null check (how in ('accept','assign')),
  by_user       uuid not null,
  by_role       text not null,
  created_at    timestamptz not null default now(),
  let_go_at     timestamptz,
  connected_at  timestamptz,
  primary key (new_person_id, leader_id)
);
alter table new_person_leaders enable row level security;

-- The feed kind check: 0063's six kinds plus newp_unfinished (one drop and re-add, no notices column).
alter table notices drop constraint if exists notices_kind_check,
  add constraint notices_kind_check check (kind in ('notice', 'dnc', 'dnc_lift', 'newp', 'newp_assign', 'newp_nudge', 'newp_unfinished'));
