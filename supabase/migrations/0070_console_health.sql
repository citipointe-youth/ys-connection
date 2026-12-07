-- Rev 32 (admin handover, 2026-12-08): the console reports its own health in every claim (outcomes, codes and times only).
-- Additive. One jsonb column on the console row; a claim without it (an older console) keeps the stored value.
alter table link_console add column if not exists health jsonb;

-- The health push is claimed once per key in prompt_sends. The kind list is 0063's, plus 'health'. Drop and add are ONE alter statement
-- (as 0063 did), so there is no moment without the check; "if exists" so a clean DB or a rerun does not fail.
alter table prompt_sends drop constraint if exists prompt_sends_kind_check,
  add constraint prompt_sends_kind_check
  check (kind in ('consentText', 'consentRecord', 'silent', 'dnc_lift', 'newp', 'newp_nudge', 'health'));
