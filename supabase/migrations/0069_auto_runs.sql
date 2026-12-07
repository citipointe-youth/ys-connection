-- 0069 auto-run (Dec 2026): one row per (kind, plan date) for the Friday auto-save and auto-record runs. Additive.
create table if not exists auto_runs (
  kind text not null check (kind in ('save', 'record')),
  date date not null,                        -- the plan date
  state text not null check (state in ('noticed','warned','running','saved','done','skipped','missed','failed')),
  noticed_at timestamptz,                   -- T-30 look push tick
  warned_at timestamptz,                     -- T-15 go push tick
  lease_until timestamptz,                   -- one tick works a run at a time
  ids uuid[] not null default '{}',          -- the PLANNED outbox ids, written before link.batch (max 50 + 50)
  counts jsonb not null default '{}',        -- {picked, saved, texted, refused, left}; counts only
  by_user uuid,                              -- who skipped (users.id, no FK)
  updated_at timestamptz not null default now(),
  primary key (kind, date)
);
alter table auto_runs enable row level security;
