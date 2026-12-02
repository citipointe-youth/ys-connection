-- Migration 0059: consent hub round (LINK_REV 27, 2026-12-02, feat/consent-hub-rev27). Additive: widens the outbox type CHECK only.
-- unclearMark = the admin's Landed / Not landed handed to the console's own sent-log; consentApprove = one child block of a consent form approved
-- or declined in Elvanto. Applied by the same Vercel build that adds the types. The list is 0057's, plus the two new types.
alter table link_outbox drop constraint if exists link_outbox_type_check;
alter table link_outbox add constraint link_outbox_type_check check (type in ('checkIn','checkOut','submitReport','editReport',
  'completeStep','firstTimerCheckIn','addGroupMember','removeGroupMember','intakeAnswer','intakeSave','consentSave','intakeText',
  'removeFromFlowStep','consentLookup','consentFix','consentLink','recheck','busConsentCheck','doorSearch','reassignStep','intakeMark',
  'unclearMark','consentApprove'));
