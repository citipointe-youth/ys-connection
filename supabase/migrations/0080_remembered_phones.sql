-- 0080 (Dec 2026, remembered phones): one row per browser that stays signed in, so one phone can be ended on its own.
-- secret_hash = hash of the phone's cookie secret; pw = the password fingerprint at sign-in. Neither is ever sent out.
-- Additive. Rollback leaves the table and the column unused.
create table if not exists remembered_phones (
  id           uuid primary key,
  user_id      uuid not null references users(id) on delete cascade,
  secret_hash  text not null,
  pw           text not null,
  device_id    text,
  label        text not null default '',
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);
alter table remembered_phones enable row level security;   -- same posture as 0002_rls.sql
create index if not exists remembered_phones_user_idx on remembered_phones (user_id);

-- The phone an alert subscription was made on, so removing that phone can stop its alerts.
alter table notice_push_subscriptions
  add column if not exists phone_id uuid references remembered_phones(id) on delete set null;
