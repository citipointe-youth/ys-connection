-- 0074 (Dec 2026, End of night): the follow-up leader picked on Friday night. Additive.
-- new_people.last_name: shown on the Home list until the person is matched; cleared with first_name (on the match, or 30 days after Send).
-- new_person_leaders.how gains 'pick' (End of night); flow_at = when the pick was handed to the person's flow row (once only).
-- prompt_sends.kind gains 'newp_follow' (the Friday morning push, once per new person). The list is 0070's plus that one.
-- Each check is swapped in ONE alter statement, as 0063 and 0070 did, so there is no moment without it.
alter table new_people add column if not exists last_name text;
alter table new_person_leaders add column if not exists flow_at timestamptz;
alter table new_person_leaders drop constraint if exists new_person_leaders_how_check,
  add constraint new_person_leaders_how_check check (how in ('accept', 'assign', 'pick'));
alter table prompt_sends drop constraint if exists prompt_sends_kind_check,
  add constraint prompt_sends_kind_check
  check (kind in ('consentText', 'consentRecord', 'silent', 'dnc_lift', 'newp', 'newp_nudge', 'health', 'newp_follow'));
