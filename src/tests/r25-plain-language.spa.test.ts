// Leader plain-language pass (operator 2026-10-25): admin/oversight keep every technical word; leader, grade and quad
// logins get plain lines. Real functions from public/index.html.
import { describe, it, expect } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const PRE = `var S = { user: { role: 'grade' } };
  function role(r) { S.user.role = r; }
  let LINK = { status: null, red: false, flash: false, people: {}, gres: {}, fres: {}, mres: {} };
  const LK_OFFLINE_MS = 15 * 60000; let Q = [];
  function _lkQGet() { return Q; } function setQ(q) { Q = q; }
  function esc(s) { return String(s); } function icS() { return ''; }
  function _lkDay() { return 'Fri 23 Oct'; } function _lkTime() { return '7:05 pm'; } function _lkSeen() { return '7:02 pm'; } function _lkOutsideWindow() { return false; }`;
const f = loadFns(['_lkStatusText', '_lkTellAdmin', '_lkStatusHtml', '_lkStatusTone', '_lkBanner', '_lkOfflineSince', '_lkPill', '_stHtml', '_plainErr', '_lkStepBlock'],
  PRE + '\nfunction _lkPeopleFlowFound() { return true; } function _lkConsentWait() { return false; }',
  ['_lkStatusHtml', '_lkTellAdmin', '_lkBanner', '_lkPill', '_plainErr', '_lkStepBlock', 'role', 'setQ', 'LINK']);
const as = (r: string) => f.role(r);
const line = (row: any) => f._lkStatusHtml(row).replace(/<[^>]+>/g, '').trim();

describe('door status lines', () => {
  // L3 WD-X1: four states; the words are the same for every role, only a reason that sends a boss to Elvanto differs.
  const rows: [any, string, string][] = [
    [{ status: 'pending', reason: null }, 'Waiting to send', 'Waiting to send'],
    [{ status: 'claimed', reason: null }, 'Sending…', 'Sending…'],
    [{ status: 'sent', reason: null, resultAt: '2026-10-23T09:05:00Z', type: 'checkIn' }, 'Checked in', 'Checked in'] /* L5 CI-Q3: no time on door rows */,
    [{ status: 'sent', reason: 'already', type: 'checkIn' }, 'Checked in', 'Checked in'],
    [{ status: 'mirror', reason: null }, 'Checked in', 'Checked in'],
    [{ status: 'refused', reason: 'lease-lost' }, 'Not sure it saved. The admin is checking Elvanto.', "Still checking. Don't tap again. Tell the admin if it doesn't clear."],
    [{ status: 'refused', reason: 'no-room', type: 'checkIn' }, 'No check-in room found for this person. Tap again in a few minutes, or check in on the kiosk.', 'No check-in room found for this person. Tap again in a few minutes, or check in on the kiosk.'],
    [{ status: 'unclear', reason: null }, 'Not sure it saved. The admin is checking Elvanto.', "Still checking. Don't tap again. Tell the admin if it doesn't clear."],
    [{ status: 'refused', reason: 'weird-new', message: 'Elvanto said 500' }, 'Elvanto said 500', "Couldn't save. Try again, or tell the admin."],
  ];
  it('a grade, quad or leader login reads the plain line', () => {
    for (const r of ['grade', 'quad', 'leader']) { as(r); for (const [row, , plain] of rows) expect(line(row), r + ' ' + row.status).toBe(plain); }
  });
  it('admin and oversight keep the boss line', () => {
    for (const r of ['admin', 'oversight']) { as(r); for (const [row, boss] of rows) expect(line(row), r + ' ' + row.status).toBe(boss); }
  });
  it('a plain refusal message passes through; an old pending row still says Waiting to send', () => {
    as('grade');
    expect(line({ status: 'refused', reason: 'member-dup', message: 'Already in this group.' })).toBe('Already in this group.');
    f.LINK.status = { console: { online: true } };
    expect(line({ status: 'pending', reason: null, createdAt: new Date(Date.now() - 20 * 60000).toISOString() })).toBe('Waiting to send');
    f.LINK.status = null;
  });
});

describe('door banner', () => {
  const st = { console: { online: false, lastSeenAt: '2026-10-23T09:02:00Z' } };
  it('non-boss: plain, no Elvanto', () => {
    as('grade');
    expect(f._lkBanner(['checkIn'], st).replace(/<[^>]+>/g, '')).toBe('Console offline since Fri 23 Oct. Tell the admin.'); // L5 RB-Q4
  });
  it('boss: the original line', () => {
    as('admin');
    expect(f._lkBanner(['checkIn'], st).replace(/<[^>]+>/g, '')).toContain('Console offline since Fri 23 Oct. Check the console PC.'); // L5 RB-Q4
  });
});

describe('pill', () => {
  it('every role reads the same four states', () => { // L3 WD-X1: four states
    f.setQ([{ kind: 'action' }, { kind: 'action' }]);
    as('grade'); expect(f._lkPill()).toContain('2 waiting to send');
    as('admin'); expect(f._lkPill()).toContain('2 waiting to send');
    f.LINK.red = true;
    as('grade'); expect(f._lkPill()).toContain('Not sent. Tap to retry.');
    as('admin'); expect(f._lkPill()).toContain('Not sent. Tap to retry.');
    f.LINK.red = false; f.setQ([]);
    f.LINK.people = { S: { people: [{ mine: true, action: { status: 'pending' } }], leaders: [] } };
    as('quad'); expect(f._lkPill()).toContain('Waiting to send'); // L3 WD-X1
    as('oversight'); expect(f._lkPill()).toContain('Waiting to send');
    f.LINK.people = {};
  });
});

describe('API wrapper error text (_plainErr)', () => {
  it('non-boss: a 5xx or a technical code becomes plain; a 4xx business message passes', () => {
    as('grade');
    expect(f._plainErr('GET', 500, 'INTERNAL_ERROR', 'boom at line 4')).toBe("Couldn't load. Try again.");
    expect(f._plainErr('POST', 503, 'SERVICE_UNAVAILABLE', 'The service is temporarily unavailable.')).toBe("Couldn't save. Try again.");
    expect(f._plainErr('POST', 400, 'VALIDATION_ERROR', 'Validation failed')).toBe("Couldn't save. Try again.");
    expect(f._plainErr('POST', 409, 'LINK_UNAVAILABLE', 'Do this in Elvanto for now.')).toBe("Couldn't save. Try again.");
    expect(f._plainErr('POST', 409, 'LINK_BUSY_ROW', 'Something is already waiting...')).toBe('Already saving. Wait a moment.');
    expect(f._plainErr('POST', 409, 'CONFLICT', "There's already a report for that date. Edit it.")).toBe("There's already a report for that date. Edit it.");
    expect(f._plainErr('POST', 502, 'ELVANTO_UNREACHABLE', "Couldn't reach Elvanto, so nothing was sent.")).toBe("Couldn't send. Try again."); // L3 WD-X1: no "the system"
    // L3 fix S4: a setup error is not fixed by a retry; a read says load.
    expect(f._plainErr('POST', 409, 'ELVANTO_NOT_SET', 'Elvanto forms are not set up.')).toBe("Couldn't send. Tell the admin.");
    expect(f._plainErr('POST', 409, 'ELVANTO_FORM_CHANGED', 'The form changed.')).toBe("Couldn't send. Tell the admin.");
    expect(f._plainErr('GET', 502, 'ELVANTO_UNREACHABLE', 'x')).toBe("Couldn't load. Try again.");
  });
  it('boss: the server words unchanged', () => {
    as('admin');
    expect(f._plainErr('GET', 500, 'INTERNAL_ERROR', 'boom at line 4')).toBe('boom at line 4');
    expect(f._plainErr('POST', 409, 'LINK_UNAVAILABLE', 'Do this in Elvanto for now.')).toBe('Do this in Elvanto for now.');
  });
});

describe('lifegroup / flow lines', () => {
  const r = { consentStep: true, consent: 'none', notReceivedOk: false, stepName: 'Step 2' };
  it('the consent block: non-boss "Tell the admin.", boss the original', () => {
    as('leader'); expect(f._lkStepBlock(r)).toBe('Tell the admin.');
    as('admin'); expect(f._lkStepBlock(r)).toBe('Do the consent check first (New youth & consent).');
  });
  it('a lifegroup report line keeps its meaning without Elvanto for non-boss', () => {
    as('grade'); expect(line({ status: 'refused', reason: 'report-changed' })).toBe('This report changed. Reload and try again.');
    expect(line({ status: 'refused', reason: 'multi-service' })).toBe('Tell the admin.');
    as('oversight'); expect(line({ status: 'refused', reason: 'report-changed' })).toBe('This report changed in Elvanto. Reload and try again.');
  });
  it('a batch toast for a non-boss: technical lines become plain, business lines stay (L3 WD-X1: _lkTellAdmin)', () => {
    const T = (t: string) => f._lkTellAdmin(t, "Couldn't save. Try again.");
    expect(T('Still sending, try again in a minute.')).toBe('Still sending, try again in a minute.');
    expect(T('Already sent. Do it in Elvanto.')).toBe('Already sent. Tell the admin.');
    expect(T('Elvanto refused the check-out.')).toBe("Couldn't save. Try again.");
  });
});
