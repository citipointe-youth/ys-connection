-- Migration 0060: consent roster + inactive consent buttons (LINK_REV 28, 2026-12-03, feat/consent-roster). Additive.
-- link_roster gains the profile's consent date and its Consent Not Received date (no names, phones or form answers).
-- The outbox type CHECK is widened with consentChoice; the list is 0059's, plus the one new type.
alter table link_roster add column if not exists consent_on date, add column if not exists not_received_on date;
alter table link_outbox drop constraint if exists link_outbox_type_check;
alter table link_outbox add constraint link_outbox_type_check check (type in ('checkIn','checkOut','submitReport','editReport',
  'completeStep','firstTimerCheckIn','addGroupMember','removeGroupMember','intakeAnswer','intakeSave','consentSave','intakeText',
  'removeFromFlowStep','consentLookup','consentFix','consentLink','recheck','busConsentCheck','doorSearch','reassignStep','intakeMark',
  'unclearMark','consentApprove','consentChoice'));
