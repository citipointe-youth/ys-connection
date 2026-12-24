-- 0078 (25 Dec 2026, consent hub round, LINK_REV 36). Additive.
-- steps_left: does the family's Save still have a step to do (Save all / Text all). parent_id: the parent's Elvanto person. null = pushed before this.
alter table link_intake_rows add column if not exists steps_left boolean;
alter table link_intake_rows add column if not exists parent_id text;
-- The outbox type CHECK: 0064's list plus the two rev 36 types.
alter table link_outbox drop constraint if exists link_outbox_type_check;
alter table link_outbox add constraint link_outbox_type_check check (type in ('checkIn','checkOut','submitReport','editReport',
  'completeStep','firstTimerCheckIn','addGroupMember','removeGroupMember','intakeAnswer','intakeSave','consentSave','intakeText',
  'removeFromFlowStep','consentLookup','consentFix','consentLink','recheck','busConsentCheck','doorSearch','reassignStep','intakeMark',
  'unclearMark','consentApprove','consentChoice','phoneEdit','rosterRefresh','profileSet'));
