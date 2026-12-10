-- 0072 T10 routing cost guard (Dec 2026): Google Route Optimization shipments sent per Brisbane calendar month
-- (month = its first day). Counts only, no personal data. Additive; rollback leaves it unused.
create table if not exists routing_usage (
  month date primary key,
  shipments integer not null default 0 check (shipments >= 0),
  updated_at timestamptz not null default now()
);
alter table routing_usage enable row level security;
