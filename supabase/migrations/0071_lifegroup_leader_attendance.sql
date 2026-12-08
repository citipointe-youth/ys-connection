-- Leaders Discipleship (spec 2026-12-08-leaders-discipleship-spec §6.2): leader marks from the group report.
-- Additive. Rebuilt by every lifegroup import; emptied with the lifegroups by cascade.
create table if not exists lifegroup_leader_attendance (
  leader_id    uuid not null references leaders(id)    on delete cascade,
  lifegroup_id uuid not null references lifegroups(id) on delete cascade,
  week_start   date not null,   -- same week bucket as lifegroup_weeks.week_start (saturdayOf with the service day)
  attended     boolean not null,
  primary key (leader_id, lifegroup_id, week_start)
);
alter table lifegroup_leader_attendance enable row level security;   -- same posture as 0002_rls.sql
