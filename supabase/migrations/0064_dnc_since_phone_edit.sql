-- Migration 0064: link_roster.dnc_since + the phoneEdit outbox type (LINK_REV 29, 2026-12-05, round L2). Additive.
-- dnc_since: stamped by the roster push on each change into or out of a Do Not Contact flag (contact/all); null = never DNC since 0064.
-- The outbox type CHECK is widened with phoneEdit; the list is 0060's (0061-0063 do not touch it), plus the one new type.
alter table link_roster add column if not exists dnc_since timestamptz;
alter table link_outbox drop constraint if exists link_outbox_type_check;
alter table link_outbox add constraint link_outbox_type_check check (type in ('checkIn','checkOut','submitReport','editReport',
  'completeStep','firstTimerCheckIn','addGroupMember','removeGroupMember','intakeAnswer','intakeSave','consentSave','intakeText',
  'removeFromFlowStep','consentLookup','consentFix','consentLink','recheck','busConsentCheck','doorSearch','reassignStep','intakeMark',
  'unclearMark','consentApprove','consentChoice','phoneEdit'));
