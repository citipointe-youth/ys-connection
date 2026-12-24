-- 0079 (25 Dec 2026, consent hub round 2, LINK_REV 37). Additive: the outbox type CHECK is 0078's list plus consentClear.
alter table link_outbox drop constraint if exists link_outbox_type_check;
alter table link_outbox add constraint link_outbox_type_check check (type in ('checkIn','checkOut','submitReport','editReport',
  'completeStep','firstTimerCheckIn','addGroupMember','removeGroupMember','intakeAnswer','intakeSave','consentSave','intakeText',
  'removeFromFlowStep','consentLookup','consentFix','consentLink','recheck','busConsentCheck','doorSearch','reassignStep','intakeMark',
  'unclearMark','consentApprove','consentChoice','phoneEdit','rosterRefresh','profileSet','consentClear'));
