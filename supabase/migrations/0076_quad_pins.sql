-- 0076 (Dec 2026, quad leader PIN): Leaders Discipleship opens with a 4-digit PIN inside the shared Junior/Senior login.
-- Its own table, so the hash never travels with the account row. failed = tries since the last right PIN; 5 = locked.
create table if not exists quad_pins (
  user_id    uuid primary key references users(id) on delete cascade,
  pin_hash   text not null,
  failed     integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table quad_pins enable row level security;   -- same posture as 0002_rls.sql

-- The separate quad leader account (oversight with a quad) goes. For each quad with exactly one active shared login:
-- its ticks are copied to the shared login (a deactivated account's are not), and the entries it wrote become the shared login's, so they stay editable.
-- The stored author name stays. No account is touched here. A second run, or a database with no such accounts, changes nothing.
insert into id_check_access (leader_id, user_id)
select a.leader_id, s.id
from id_check_access a
join users o on o.id = a.user_id and o.role = 'oversight' and o.status = 'active'
join users s on s.quad = o.quad and s.role = 'quad' and s.status = 'active'
where not exists (select 1 from users t where t.quad = s.quad and t.role = 'quad' and t.status = 'active' and t.id <> s.id)
on conflict do nothing;

update id_check_entries e
set author_id = s.id
from users o
join users s on s.quad = o.quad and s.role = 'quad' and s.status = 'active'
where e.author_id = o.id and o.role = 'oversight'
  and not exists (select 1 from users t where t.quad = s.quad and t.role = 'quad' and t.status = 'active' and t.id <> s.id);
