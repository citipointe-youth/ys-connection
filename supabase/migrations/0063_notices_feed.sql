-- L1 (round 2026-12, spec 2.4): the in-app feed rides on notices, and the ledgers learn every push kind of the round.
-- Additive. A system row: sender_id 'system', sender_name '', recipients '{}' unless the kind is shown by quad (newp).
-- kind     : 'notice' = an admin notice (the old rows); the rest are system feed rows.
-- to_*     : at most one target login/leader per row (one row per target).
-- key      : dedupe; unique with kind + recipient where set, so a rerun inserts nothing.
-- ref      : the student/request id the row is about; may be a comma-joined list of at most 50 ids (dnc_lift).
alter table notices
  add column if not exists kind text not null default 'notice',
  add column if not exists to_leader_id uuid references leaders(id) on delete cascade,
  add column if not exists to_user_id uuid references users(id) on delete cascade,
  add column if not exists key text,
  add column if not exists ref text;

alter table notices drop constraint if exists notices_kind_check,
  add constraint notices_kind_check check (kind in ('notice', 'dnc', 'dnc_lift', 'newp', 'newp_assign', 'newp_nudge'));
alter table notices drop constraint if exists notices_one_recipient_check,
  add constraint notices_one_recipient_check check (to_leader_id is null or to_user_id is null);
alter table notices drop constraint if exists notices_ref_len_check,
  add constraint notices_ref_len_check check (ref is null or char_length(ref) <= 2000);

create unique index if not exists notices_feed_key_uq
  on notices (kind, coalesce(to_leader_id::text, ''), coalesce(to_user_id::text, ''), key) where key is not null;

-- The ledgers' inline checks of 0056 / 0058 (Postgres named them <table>_kind_check), widened to the round's kinds.
alter table alert_sends drop constraint if exists alert_sends_kind_check,
  add constraint alert_sends_kind_check check (kind in ('bday', 'lgrem', 'dnc', 'newp_assign'));
alter table prompt_sends drop constraint if exists prompt_sends_kind_check,
  add constraint prompt_sends_kind_check check (kind in ('consentText', 'consentRecord', 'silent', 'dnc_lift', 'newp', 'newp_nudge'));
