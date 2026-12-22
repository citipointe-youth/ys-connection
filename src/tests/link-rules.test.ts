import { describe, it, expect } from 'vitest';
import {
 nameFold, serviceDay,   brisbaneToday, addDays, weekdayOf, brisbaneHHMM, pickList, defaultService, lastMeetingDate, meetsWeekday, meetsTime, rosterPersonMatcher, dedupeKey,
  LINK_CUTOFF_DAYS, LEASE_LOST_MS, applyOutcome, autoMatch, effectiveCheckState, dobFixes, genderFixes, gradeFixes, graduations, returns, gradeGlitch, type MatchStudent, peopleFlowName, peopleFlowNames, inQuietHours, isConsentStep, flowHold,
} from '../services/link-rules';
import type { LinkServiceRow, OutboxRow, LinkRosterRow, ResultItem } from '../core/link-types';
import { readLinkSyncToken } from '../config/env';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { InMemoryStudentRepository } from '../repositories/in-memory/in-memory.repositories';
import { saveRosterFixes } from '../services/sync.service';
import type { Student } from '../core/entities/student';

const BNE = MINISTRY_CONFIG_DEFAULTS.structure; // Y3a: Brisbane's time zone and youth night, injected

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function svc(n: number, ymd: string, startsAt: string): LinkServiceRow {
  return { serviceTimeId: U(n), serviceId: U(100 + n), name: `S${n}`, startsAt, ymd, rooms: [], checkedIn: [] };
}

// ---------------- B1: time, service, dedupe ----------------

describe('link-rules time helpers', () => {
  it('brisbaneToday flips at 14:00Z', () => {
    expect(brisbaneToday(new Date('2026-10-15T13:59:00Z'), BNE.timeZone)).toBe('2026-10-15');
    expect(brisbaneToday(new Date('2026-10-15T14:00:00Z'), BNE.timeZone)).toBe('2026-10-16');
  });
  it('addDays crosses a month and a year end', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-10-16', -7)).toBe('2026-10-09');
  });
  it('weekdayOf (0 = Sunday)', () => {
    expect(weekdayOf('2026-10-16')).toBe(5);
    expect(weekdayOf('2026-10-18')).toBe(0);
  });
  it('brisbaneHHMM', () => {
    expect(brisbaneHHMM('2026-10-16T08:30:00Z', BNE.timeZone)).toBe('18:30');
    expect(brisbaneHHMM('2026-10-17T14:05:00Z', BNE.timeZone)).toBe('00:05');
  });
  it('constants', () => {
    expect(LINK_CUTOFF_DAYS).toBe(3);
    expect(LEASE_LOST_MS).toBe(3_600_000);
  });
});

describe('pickList', () => {
  it('keeps today-7 .. today, newest first, drops future and older', () => {
    const today = '2026-10-16';
    const list = pickList([
      svc(1, '2026-10-09', '2026-10-09T08:30:00Z'),
      svc(2, '2026-10-16', '2026-10-16T08:30:00Z'),
      svc(3, '2026-10-17', '2026-10-17T08:30:00Z'), // future
      svc(4, '2026-10-08', '2026-10-08T08:30:00Z'), // too old
      svc(5, '2026-10-11', '2026-10-11T00:15:00Z'),
    ], today);
    expect(list.map((s) => s.serviceTimeId)).toEqual([U(2), U(5), U(1)]);
  });
  it('same day: later start first', () => {
    const list = pickList([svc(1, '2026-10-18', '2026-10-18T00:15:00Z'), svc(2, '2026-10-18', '2026-10-18T07:00:00Z')], '2026-10-18');
    expect(list.map((s) => s.serviceTimeId)).toEqual([U(2), U(1)]);
  });
});

describe('serviceDay (D3)', () => {
  it('before 03:00 Brisbane the service day is the previous day', () => {
    expect(serviceDay(new Date('2026-10-16T14:30:00Z'), BNE.timeZone)).toBe('2026-10-16'); // Sat 00:30 Brisbane
    expect(serviceDay(new Date('2026-10-16T16:59:00Z'), BNE.timeZone)).toBe('2026-10-16'); // Sat 02:59
    expect(serviceDay(new Date('2026-10-16T17:00:00Z'), BNE.timeZone)).toBe('2026-10-17'); // Sat 03:00
    expect(serviceDay(new Date('2026-10-16T09:00:00Z'), BNE.timeZone)).toBe('2026-10-16'); // Fri 19:00
  });
});

describe('defaultService', () => {
  const fri = '2026-10-16';
  const sun = '2026-10-18';
  it('Friday with one service -> it', () => {
    expect(defaultService(fri, [svc(1, fri, '2026-10-16T08:30:00Z'), svc(9, '2026-10-09', '2026-10-09T08:30:00Z')], undefined, BNE)?.serviceTimeId).toBe(U(1));
  });
  it('Friday with two -> none', () => {
    expect(defaultService(fri, [svc(1, fri, '2026-10-16T08:30:00Z'), svc(2, fri, '2026-10-16T09:30:00Z')], undefined, BNE)).toBeNull();
  });
  it('Sunday with one 10:15 service -> it', () => {
    expect(defaultService(sun, [svc(1, sun, '2026-10-18T00:15:00Z')], undefined, BNE)?.serviceTimeId).toBe(U(1));
  });
  it('Sunday with a 10:15 and a 17:00 -> the 10:15', () => {
    expect(defaultService(sun, [svc(2, sun, '2026-10-18T07:00:00Z'), svc(1, sun, '2026-10-18T00:15:00Z')], undefined, BNE)?.serviceTimeId).toBe(U(1));
  });
  it('N12: Sunday with one service not at 10:15 -> it', () => {
    expect(defaultService(sun, [svc(2, sun, '2026-10-18T00:30:00Z')], undefined, BNE)?.serviceTimeId).toBe(U(2));
  });
  it('N12: Sunday with two services -> the one nearest now (Brisbane time of day)', () => {
    const two = [svc(1, sun, '2026-10-18T00:30:00Z'), svc(2, sun, '2026-10-18T07:00:00Z')]; // 10:30 and 17:00
    expect(defaultService(sun, two, new Date('2026-10-18T00:00:00Z'), BNE)?.serviceTimeId).toBe(U(1)); // 10:00 now
    expect(defaultService(sun, two, new Date('2026-10-18T06:00:00Z'), BNE)?.serviceTimeId).toBe(U(2)); // 16:00 now
  });
  it('a weekday -> none', () => {
    expect(defaultService('2026-10-14', [svc(1, '2026-10-14', '2026-10-14T08:30:00Z')], undefined, BNE)).toBeNull();
  });
});

describe('meetsWeekday (I2)', () => {
  it('names the weekday 0=Sun..6=Sat, or -1', () => {
    expect(meetsWeekday('Tuesday')).toBe(2);
    expect(meetsWeekday('Tues')).toBe(-1); // T-49: only full names or exact 3-letter forms
    expect(meetsWeekday('Mon 6:30 PM')).toBe(1);
    expect(meetsWeekday('Sunday')).toBe(0);
    expect(meetsWeekday('Monthly')).toBe(-1);
    expect(meetsWeekday('Sunset')).toBe(-1);
    expect(meetsWeekday('')).toBe(-1);
  });
});

describe('meetsTime (Part L)', () => {
  it('minutes after midnight, or null', () => {
    expect(meetsTime('Fri 4:30 PM')).toBe(990);
    expect(meetsTime('Tue 6:30 PM')).toBe(1110);
    expect(meetsTime('Sat 10:30 AM')).toBe(630);
    expect(meetsTime('Sun 12:00 PM')).toBe(720);
    expect(meetsTime('Sun 12:00 AM')).toBe(0);
    expect(meetsTime('')).toBeNull();
    expect(meetsTime('Fri')).toBeNull();
  });
});

describe('rosterPersonMatcher (shared from link-rules)', () => {
  const ldr = (id: string, fullName: string) => ({ id, fullName, gender: null, grades: [], active: true, createdByGrade: null,
    smsTemplate: null, createdAt: '', updatedAt: '' });
  const roster = [ros(1, 'Jo', "O'Neil", null, { kind: 'leader' })];
  it('maps a single folded-name leader', () => {
    expect(rosterPersonMatcher(roster, [ldr('a', 'jo oneil')])(ldr('a', 'jo oneil'))).toBe(U(1));
  });
  it('two same-name app leaders are both unmapped', () => {
    const two = [ldr('a', "Jo O'Neil"), ldr('b', 'Jo ONeil')];
    expect(rosterPersonMatcher(roster, two)(two[0]!)).toBeNull();
  });
});

describe('lastMeetingDate', () => {
  it('Tuesday from a Friday -> that week\'s Tuesday', () => {
    expect(lastMeetingDate('Tuesday', '2026-10-16')).toBe('2026-10-13');
    expect(lastMeetingDate('Tue 6:30 PM', '2026-10-16')).toBe('2026-10-13');
  });
  it('same weekday -> today', () => {
    expect(lastMeetingDate('Fri 7:00 PM', '2026-10-16')).toBe('2026-10-16');
  });
  it('Saturday from a Friday -> last week', () => {
    expect(lastMeetingDate('Sat', '2026-10-16')).toBe('2026-10-10');
  });
  it('no weekday -> today', () => {
    expect(lastMeetingDate('', '2026-10-16')).toBe('2026-10-16');
    expect(lastMeetingDate('7:00 PM', '2026-10-16')).toBe('2026-10-16');
  });
  it('T-49 / APP-48: only full day names or exact 3-letter forms count', () => {
    expect(lastMeetingDate('Monthly', '2026-10-16')).toBe('2026-10-16');
    expect(lastMeetingDate('Sunset group, Wed', '2026-10-16')).toBe('2026-10-14');
    expect(lastMeetingDate('Tues 6pm', '2026-10-16')).toBe('2026-10-16');
    expect(lastMeetingDate('Every WEDNESDAY night', '2026-10-16')).toBe('2026-10-14');
    expect(lastMeetingDate('Thursdays', '2026-10-16')).toBe('2026-10-15'); // a full name's plural
    expect(lastMeetingDate('Sat.', '2026-10-16')).toBe('2026-10-10');
  });
});

describe('dedupeKey (contract 5.1)', () => {
  const st = U(1), person = U(2), group = U(3), row = U(4);
  it('all six types', () => {
    expect(dedupeKey('checkIn', { serviceTimeId: st, serviceId: U(5), personId: person })).toBe(`checkIn:${st}:${person}`);
    expect(dedupeKey('checkOut', { serviceTimeId: st, personId: person })).toBe(`checkOut:${st}:${person}`);
    expect(dedupeKey('submitReport', { groupId: group, date: '2026-10-13' })).toBe(`report:${group}:2026-10-13`);
    expect(dedupeKey('editReport', { groupId: group, date: '2026-10-13', reportId: U(6) })).toBe(`report:${group}:2026-10-13`);
    expect(dedupeKey('completeStep', { rowId: row })).toBe(`complete:${row}`);
    expect(dedupeKey('firstTimerCheckIn', { serviceTimeId: st, firstName: 'Alex', lastName: 'Sample' })).toBe(`first:${st}:alex sample`);
  });
  it('first: key lower case, inner spaces folded, trimmed', () => {
    expect(dedupeKey('firstTimerCheckIn', { serviceTimeId: st, firstName: ' ALEX ', lastName: '  Sample  ' })).toBe(`first:${st}:alex sample`);
    expect(dedupeKey('firstTimerCheckIn', { serviceTimeId: st, firstName: 'Mary  Ann', lastName: 'Van  Der Berg' })).toBe(`first:${st}:mary ann van der berg`);
  });
});

// ---------------- B2: state machine, auto-match, effective state ----------------

const CONSOLE = U(900);
const OTHER = U(901);
const NOW = new Date('2026-10-16T09:00:00Z');

function row(over: Partial<OutboxRow> = {}): OutboxRow {
  return {
    id: U(1), type: 'checkIn', payload: {}, note: null, dedupeKey: 'k', serviceDate: '2026-10-16', studentId: null,
    personId: null, createdBy: U(50), leaderId: null, leaderName: 'Test', status: 'claimed', reason: null, detail: null,
    attempts: 1, retryAt: null, leaseOwner: CONSOLE, leaseUntil: '2026-10-16T09:03:00Z', resultAt: null, sentLogKey: null,
    reportId: null, createdAt: '2026-10-16T08:50:00Z', updatedAt: '2026-10-16T08:58:00Z', ...over,
  };
}
const nowIso = NOW.toISOString();

describe('applyOutcome (contract 3.3 / 5.3)', () => {
  it('null row -> unknown-id', () => {
    expect(applyOutcome(null, { id: U(1), outcome: 'already' }, CONSOLE, NOW)).toEqual({ ignored: 'unknown-id' });
  });
  it('sent stores sentLogKey, reportId, personId, resultAt', () => {
    const r = applyOutcome(row({ type: 'submitReport' }), { id: U(1), outcome: 'sent', sentLogKey: 'submitReport:lifegroup:x:20261013', reportId: U(7), personId: U(8) }, CONSOLE, NOW);
    // B2: exact match, so a stray column fails the test.
    expect(r).toEqual({ next: { status: 'sent', reason: null, detail: null, sentLogKey: 'submitReport:lifegroup:x:20261013',
      reportId: U(7), personId: U(8), resultAt: nowIso, updatedAt: nowIso } });
  });
  it('sent without personId keeps the row personId', () => {
    const r = applyOutcome(row({ personId: U(3) }), { id: U(1), outcome: 'sent', sentLogKey: 'k1' }, CONSOLE, NOW);
    expect('next' in r && r.next.personId).toBe(U(3));
  });
  it('already -> sent, reason already', () => {
    const r = applyOutcome(row(), { id: U(1), outcome: 'already' }, CONSOLE, NOW);
    expect(r).toEqual({ next: expect.objectContaining({ status: 'sent', reason: 'already', resultAt: nowIso }) });
  });
  it('refused stores reason and detail', () => {
    const r = applyOutcome(row(), { id: U(1), outcome: 'refused', reason: 'no-room', detail: 'No room.' }, CONSOLE, NOW);
    expect(r).toEqual({ next: expect.objectContaining({ status: 'refused', reason: 'no-room', detail: 'No room.', resultAt: nowIso }) });
  });
  it('unclear stores sentLogKey and detail', () => {
    const r = applyOutcome(row(), { id: U(1), outcome: 'unclear', sentLogKey: 'k2', detail: 'Maybe.' }, CONSOLE, NOW);
    expect(r).toEqual({ next: expect.objectContaining({ status: 'unclear', sentLogKey: 'k2', detail: 'Maybe.' }) });
  });
  it('retry -> pending, retryAt = now + retrySeconds, lease cleared', () => {
    const r = applyOutcome(row(), { id: U(1), outcome: 'retry', retrySeconds: 300, reason: 'awaiting-approval' }, CONSOLE, NOW);
    expect(r).toEqual({ next: expect.objectContaining({ status: 'pending', reason: 'awaiting-approval',
      retryAt: '2026-10-16T09:05:00.000Z', leaseOwner: null, leaseUntil: null }) });
  });
  it('B2 / X5: resolved from unclear by any console; reason and detail cleared, no ids', () => {
    const unclear = row({ status: 'unclear', leaseOwner: CONSOLE, reason: 'lease-lost', detail: 'Maybe.', sentLogKey: 'k9' });
    const landed = applyOutcome(unclear, { id: U(1), outcome: 'resolved', landed: true }, OTHER, NOW);
    expect(landed).toEqual({ next: { status: 'sent', reason: null, detail: null, resultAt: nowIso, updatedAt: nowIso } });
    const notLanded = applyOutcome(unclear, { id: U(1), outcome: 'resolved', landed: false }, OTHER, NOW);
    expect(notLanded).toEqual({ next: { status: 'refused', reason: 'not-landed', detail: null, resultAt: nowIso, updatedAt: nowIso } });
  });
  it('claimed row counts for the lease owner even when the lease expired', () => {
    const r = applyOutcome(row({ leaseUntil: '2026-10-16T08:00:00Z' }), { id: U(1), outcome: 'already' }, CONSOLE, NOW);
    expect('next' in r).toBe(true);
  });
  it('another console on a claimed row -> not-leased', () => {
    expect(applyOutcome(row(), { id: U(1), outcome: 'already' }, OTHER, NOW)).toEqual({ ignored: 'not-leased' });
  });
  it('a pending row -> not-leased', () => {
    expect(applyOutcome(row({ status: 'pending', leaseOwner: null }), { id: U(1), outcome: 'already' }, CONSOLE, NOW)).toEqual({ ignored: 'not-leased' });
  });
  it('same outcome on a final row -> already-final', () => {
    expect(applyOutcome(row({ status: 'sent' }), { id: U(1), outcome: 'sent', sentLogKey: 'k' }, CONSOLE, NOW)).toEqual({ ignored: 'already-final' });
    expect(applyOutcome(row({ status: 'refused', reason: 'no-room' }), { id: U(1), outcome: 'refused', reason: 'no-room' }, CONSOLE, NOW)).toEqual({ ignored: 'already-final' });
    expect(applyOutcome(row({ status: 'sent' }), { id: U(1), outcome: 'resolved', landed: true }, CONSOLE, NOW)).toEqual({ ignored: 'already-final' });
    expect(applyOutcome(row({ status: 'unclear' }), { id: U(1), outcome: 'unclear', sentLogKey: 'k' }, CONSOLE, NOW)).toEqual({ ignored: 'already-final' });
  });
  it('a different outcome on a final row -> bad-transition', () => {
    expect(applyOutcome(row({ status: 'sent' }), { id: U(1), outcome: 'refused', reason: 'no-room' }, CONSOLE, NOW)).toEqual({ ignored: 'bad-transition' });
    expect(applyOutcome(row({ status: 'cancelled' }), { id: U(1), outcome: 'sent', sentLogKey: 'k' }, CONSOLE, NOW)).toEqual({ ignored: 'bad-transition' });
    expect(applyOutcome(row({ status: 'refused', reason: 'too-old' }), { id: U(1), outcome: 'resolved', landed: true }, CONSOLE, NOW)).toEqual({ ignored: 'bad-transition' });
    expect(applyOutcome(row({ status: 'unclear' }), { id: U(1), outcome: 'sent', sentLogKey: 'k' }, CONSOLE, NOW)).toEqual({ ignored: 'bad-transition' });
  });
  it('resolved on a claimed or pending row -> bad-transition', () => {
    const item: ResultItem = { id: U(1), outcome: 'resolved', landed: true };
    expect(applyOutcome(row(), item, CONSOLE, NOW)).toEqual({ ignored: 'bad-transition' });
    expect(applyOutcome(row({ status: 'pending', leaseOwner: null }), item, CONSOLE, NOW)).toEqual({ ignored: 'bad-transition' });
  });
});

function ros(n: number, first: string, last: string, gender: 'male' | 'female' | null, over: Partial<LinkRosterRow> = {}): LinkRosterRow {
  return { personId: U(n), firstName: first, lastName: last, gender, grade: 9, kind: 'student', active: true, studentId: null,
    match: 'none', updatedAt: '2026-10-01T00:00:00Z', ...over };
}
const stu = (id: string, firstName: string, lastName: string, gender: 'male' | 'female' | 'other', grade: number | null = 9) =>
  ({ id, firstName, lastName, gender, grade });

describe('genderFixes (operator 2026-10-14)', () => {
  it("Elvanto's male/female wins only when folded first + last + grade agree; never blank, never an equal write", () => {
    const st = [stu('s1', 'Olivia', 'Faux Cook', 'other'), stu('s2', 'Ben', 'Lee', 'other', 10), stu('s3', 'Amy', 'Ng', 'female')];
    const m = (n: number, sid: string, g: 'male' | 'female' | null, first: string, last: string, over: Partial<LinkRosterRow> = {}) =>
      ros(n, first, last, g, { studentId: sid, match: 'manual', ...over });
    const fix = (r: LinkRosterRow[], c = []) => genderFixes(r, st, c).map((x) => [x.student.id, x.gender]);
    expect(fix([m(1, 's1', 'female', 'Olivia', 'Faux-Cook')])).toEqual([['s1', 'female']]); // fold, grade 9 = 9
    expect(fix([m(2, 's2', 'male', 'Ben', 'Lee')])).toEqual([]);                                  // grade 9 vs 10
    expect(fix([m(1, 's1', null, 'Olivia', 'Faux-Cook')])).toEqual([]);                      // Elvanto blank
    expect(fix([m(3, 's3', 'female', 'Amy', 'Ng')])).toEqual([]);                                 // already equal
    expect(fix([m(1, 's1', 'female', 'Olivia', 'Faux-Cook', { match: 'ignored' })])).toEqual([]);
    // an auto match made in the same push counts
    expect(genderFixes([ros(1, 'Olivia', 'Faux Cook', 'female')], st, [{ personId: U(1), studentId: 's1', match: 'auto' }])
      .map((x) => x.gender)).toEqual(['female']);
  });
});

describe('dobFixes (LINK_REV 23: Elvanto wins on DOB, A5 glitch guard)', () => {
  const NOW = new Date('2026-11-06T00:00:00Z');
  const sd = (id: string, dob: string | null) => ({ ...stu(id, 'X', 'Y', 'male'), dateOfBirth: dob });
  const m = (n: number, sid: string, over: Partial<LinkRosterRow> = {}) => ros(n, 'X', 'Y', 'male', { studentId: sid, match: 'manual', ...over });
  const fix = (r: LinkRosterRow[], dobs: [number, string][], st: ReturnType<typeof sd>[]) =>
    dobFixes(r, new Map(dobs.map(([n, d]) => [U(n), d])), st, NOW);
  it('fills a blank and overwrites a different real date (B13); equal is no write', () => {
    const st = [sd('s1', null), sd('s2', '2010-01-01'), sd('s3', '2011-05-05')];
    const out = fix([m(1, 's1'), m(2, 's2', { match: 'auto' }), m(3, 's3')], [[1, '2010-03-16'], [2, '2010-02-02'], [3, '2011-05-05']], st);
    expect(out.held).toBe(false);
    expect(out.rows.map((s) => [s.id, s.dateOfBirth])).toEqual([['s1', '2010-03-16'], ['s2', '2010-02-02']]);
  });
  it('a blank or absent incoming DOB never clears', () => {
    expect(fix([m(1, 's1'), m(2, 's2')], [[1, '']], [sd('s1', '2010-01-01'), sd('s2', '2010-01-01')]).rows).toEqual([]);
  });
  it('ignores unmatched, ignored, inactive, leader and other rows', () => {
    const st = [sd('s1', null)];
    const r = [m(1, 's1', { match: 'none' }), m(2, 's1', { match: 'ignored' }), m(3, 's1', { active: false }), m(4, 's1', { kind: 'leader' }), m(5, 's1', { kind: 'other' })];
    expect(fix(r, [1, 2, 3, 4, 5].map((n) => [n, '2010-03-16'] as [number, string]), st).rows).toEqual([]);
  });
  it('drops odd Elvanto DOBs (Review Focus 5)', () => {
    const odd = ['2010-02-30', '2027-01-01', '0000-00-00', '16/03/2010'];
    const st = odd.map((_, i) => sd(`s${i}`, null));
    expect(fix(odd.map((_, i) => m(i + 1, `s${i}`)), odd.map((d, i) => [i + 1, d] as [number, string]), st).rows).toEqual([]);
  });
  const glitch = (stored: number) => {
    const st = [...Array.from({ length: stored }, (_, i) => sd(`s${i}`, '2010-01-01')), sd('blank', null)];
    const r = [...st.map((s, i) => m(i + 1, s.id))];
    const dobs: [number, string][] = [...Array.from({ length: 21 }, (_, i) => [i + 1, '2011-02-02'] as [number, string]), [stored + 1, '2012-03-03']];
    return fix(r, dobs, st);
  };
  it('guard: 21 changes of 30 stored are held, first fills still applied', () => {
    const out = glitch(30);
    expect(out.held).toBe(true);
    expect(out.rows.map((s) => [s.id, s.dateOfBirth])).toEqual([['blank', '2012-03-03']]);
  });
  it('guard: 21 changes of 50 stored are applied', () => {
    const out = glitch(50);
    expect(out.held).toBe(false);
    expect(out.rows).toHaveLength(22);
  });
});

describe('gradeFixes (r25: YS grade follows Elvanto)', () => {
  const st = [stu('s1', 'Amy', 'Ng', 'female', 9), stu('s2', 'Ben', 'Lee', 'male', 11), stu('s3', 'Cal', 'Ro', 'male', 12)];
  const m = (n: number, sid: string, over: Partial<LinkRosterRow> = {}) => ros(n, 'X', 'Y', 'male', { studentId: sid, match: 'manual', ...over });
  const fix = (r: LinkRosterRow[], c = []) => gradeFixes(r, st, c).map((x) => [x.student.id, x.grade]);
  it('a matched student row with a different grade 6-12 takes it (auto or manual)', () => {
    expect(fix([m(1, 's1', { grade: 10 }), m(2, 's2', { grade: 12, match: 'auto' })])).toEqual([['s1', 10], ['s2', 12]]);
    expect(fix([m(1, 's1', { grade: 9 })])).toEqual([]); // already equal
    expect(gradeFixes([ros(1, 'Amy', 'Ng', 'female', { grade: 10 })], st, [{ personId: U(1), studentId: 's1', match: 'auto' }])
      .map((x) => x.grade)).toEqual([10]); // a match made in this push counts
  });
  it('never null, out of range or a fraction', () => {
    expect(fix([m(1, 's1', { grade: null }), m(2, 's2', { grade: 5 }), m(3, 's3', { grade: 13 }), m(4, 's1', { grade: 10.5 })])).toEqual([]);
  });
  it('never ignored, unmatched, ambiguous, inactive, leader or other rows', () => {
    expect(fix([m(1, 's1', { grade: 10, match: 'ignored' }), m(2, 's2', { grade: 10, match: 'none' }), m(3, 's3', { grade: 10, match: 'ambiguous' }),
      m(4, 's1', { grade: 10, active: false }), m(5, 's2', { grade: 10, kind: 'leader' }), m(6, 's3', { grade: 10, kind: 'other' })])).toEqual([]);
  });
  it('saveRosterFixes recomputes the quad and then fixes gender on the new grade (rollover)', async () => {
    const repo = new InMemoryStudentRepository();
    const base = { mobile: null, parentPhone: null, dateOfBirth: null, svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0,
      prevSvcAttended: 0, prevSvcTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: null, dataSource: null, createdAt: 'x', updatedAt: 'x' };
    const all: Student[] = [{ ...base, id: 's1', firstName: 'Amy', lastName: 'Ng', gender: 'other', grade: 9, quad: 'b79' }];
    await repo.saveMany(all);
    await saveRosterFixes(repo, [ros(1, 'Amy', 'Ng', 'female', { grade: 10, studentId: 's1', match: 'auto' })], all);
    const s = (await repo.findById('s1'))!;
    expect([s.grade, s.gender, s.quad]).toEqual([10, 'female', 'g1012']);
  });
});

describe('graduations (r25: Elvanto blanks a Year 12 grade)', () => {
  const st = [stu('s1', 'Amy', 'Ng', 'female', 12), stu('s2', 'Ben', 'Lee', 'male', 11), { ...stu('s3', 'Cal', 'Ro', 'male', 12), graduatedAt: '2026-01-01' }];
  const was = (n: number, sid: string, grade: number | null, over: Partial<LinkRosterRow> = {}) => ros(n, 'X', 'Y', null, { grade, studentId: sid, match: 'auto', ...over });
  const ids = (before: LinkRosterRow[], incoming: { personId: string; grade: number | null }[]) => graduations(before, incoming, st).map((s) => s.id);
  it('12 -> blank on a matched Year 12 graduates them', () => {
    const rest = [{ personId: U(9), grade: 10 }, { personId: U(8), grade: 9 }]; // a normal push is mostly graded (the guard skips a mostly-blank one)
    expect(ids([was(1, 's1', 12)], [{ personId: U(1), grade: null }, ...rest])).toEqual(['s1']);
    expect(ids([was(1, 's1', 12, { match: 'manual' })], [{ personId: U(1), grade: null }, ...rest])).toEqual(['s1']);
  });
  it('a grade already blank before the push never graduates (the 16 null pairs today)', () => {
    expect(ids([was(1, 's1', null)], [{ personId: U(1), grade: null }])).toEqual([]);
    expect(ids([], [{ personId: U(1), grade: null }])).toEqual([]); // no stored row
  });
  it('not from another grade, a still-graded row, a YS grade not 12, unmatched/ignored, or already graduated', () => {
    expect(ids([was(1, 's2', 11)], [{ personId: U(1), grade: null }])).toEqual([]);
    expect(ids([was(1, 's1', 12)], [{ personId: U(1), grade: 12 }])).toEqual([]);
    expect(ids([was(1, 's2', 12)], [{ personId: U(1), grade: null }])).toEqual([]); // YS says 11
    expect(ids([was(1, 's1', 12, { match: 'ignored' })], [{ personId: U(1), grade: null }])).toEqual([]);
    expect(ids([was(1, 's1', 12, { match: 'none', studentId: null })], [{ personId: U(1), grade: null }])).toEqual([]);
    expect(ids([was(1, 's3', 12)], [{ personId: U(1), grade: null }])).toEqual([]);
  });
  it('guard: over 50% blank grades in the push = a glitch, no graduations; ~14% blank still graduates', () => {
    const rows = (n: number, blank: number) => Array.from({ length: n }, (_, i) => ({ personId: U(i + 1), grade: i < blank ? null : 10, kind: 'student' }));
    const before = [was(1, 's1', 12)];
    expect(gradeGlitch(rows(10, 6))).toBe(true);
    expect(graduations(before, rows(10, 6), st)).toEqual([]);
    expect(gradeGlitch(rows(7, 1))).toBe(false);
    expect(graduations(before, rows(7, 1), st).map((s) => s.id)).toEqual(['s1']);
  });
  it('a row with no grade key (Elvanto hid the field) is unknown: never a graduation, never counted by the guard', () => {
    const rest = [{ personId: U(9), grade: 10 }, { personId: U(8), grade: 9 }];
    expect(ids([was(1, 's1', 12)], [{ personId: U(1) } as never, ...rest])).toEqual([]);
    // Unknown rows are outside the guard: 6 hidden + 1 blank of 10 is 1 blank in 4 known, not a glitch.
    const rows = [...Array.from({ length: 6 }, (_, i) => ({ personId: U(i + 20), kind: 'student' })), { personId: U(1), grade: null },
      { personId: U(2), grade: 10 }, { personId: U(3), grade: 10 }, { personId: U(4), grade: 10 }] as never[];
    expect(gradeGlitch(rows)).toBe(false);
    expect(graduations([was(1, 's1', 12)], rows, st).map((s) => s.id)).toEqual(['s1']);
  });
  it('autoMatch keeps a graduated student matched but never offers it as a new match', () => {
    const g = [{ ...stu('s1', 'Amy', 'Ng', 'female', 12), graduatedAt: '2026-01-01' }];
    expect(autoMatch([ros(1, 'Amy', 'Ng', 'female', { grade: null, studentId: 's1', match: 'auto' })], g)).toEqual([]);
    expect(autoMatch([ros(2, 'Amy', 'Ng', 'female', { grade: 7 })], g)).toEqual([]);
  });
});

describe('returns (Y7: a graduated student back in a grade)', () => {
  const grad = (id: string): MatchStudent => ({ ...stu(id, 'Amy', 'Ng', 'female', 12), graduatedAt: '2026-01-01' });
  const row = (over: Partial<LinkRosterRow> = {}) => ros(1, 'Amy', 'Ng', 'female', { grade: 11, studentId: 's1', match: 'auto', ...over });
  const rest = [{ personId: U(9), grade: 10 }, { personId: U(8), grade: 9 }];
  const ids = (r: LinkRosterRow[], grade: number | null | undefined, st = [grad('s1')], more: { personId: string; grade: number | null }[] = rest) =>
    returns(r, [{ personId: U(1), grade }, ...more], st).map((s) => s.id);
  it('an active matched student row (auto or manual) pushed in grade 6 to 12 comes back', () => {
    for (const g of [6, 11, 12]) expect(ids([row()], g)).toEqual(['s1']);
    expect(ids([row({ match: 'manual' })], 11)).toEqual(['s1']);
  });
  it('not on a blank, missing or impossible grade, whatever the stored row says', () => {
    for (const g of [null, undefined, 5, 13, 8.5]) expect([g, ids([row()], g)]).toEqual([g, []]);
    expect(returns([row()], rest, [grad('s1')])).toEqual([]); // not in this push at all
  });
  it('not archived, not a leader or other row, not an unsettled match', () => {
    expect(ids([row({ active: false })], 11)).toEqual([]);
    for (const kind of ['leader', 'other'] as const) expect(ids([row({ kind })], 11)).toEqual([]);
    for (const match of ['none', 'ignored', 'ambiguous'] as const) expect(ids([row({ match })], 11)).toEqual([]);
    expect(ids([row({ match: 'ambiguous', studentId: null })], 11, [grad('s1'), grad('s2')])).toEqual([]);
  });
  it('two students of one name, one graduated: only the one the row is matched to counts', () => {
    const two = [grad('s1'), { ...stu('s2', 'Amy', 'Ng', 'female', 11), graduatedAt: null }];
    expect(ids([row({ studentId: 's2' })], 11, two)).toEqual([]);
    expect(ids([row({ match: 'none', studentId: null })], 11, two)).toEqual([]);
  });
  it('nobody on a glitch push, and nobody who is not graduated', () => {
    const blank = Array.from({ length: 5 }, (_, i) => ({ personId: U(i + 20), grade: null }));
    expect(ids([row()], 11, [grad('s1')], blank)).toEqual([]);
    expect(ids([row()], 11, [{ ...grad('s1'), graduatedAt: null }])).toEqual([]);
  });
});

describe('B16 / X8 one name fold', () => {
  it('accents, curly quotes, spaces round a hyphen, double spaces, case, trim', () => {
    expect(nameFold('  Zo\u00eb  O\u2019Brien-  Smith ')).toBe("zoe o'brien-smith");
    expect(nameFold('Ren\u00e9e Mary - Jane')).toBe('renee mary-jane');
    expect(nameFold('Jos\u0065\u0301')).toBe('jose');
    expect(nameFold('Josh')).not.toBe(nameFold('Joshua')); // a short name still does not match a full name
  });
  it('the first-timer dedupe key uses the fold', () => {
    const st = U(4);
    expect(dedupeKey('firstTimerCheckIn', { serviceTimeId: st, firstName: 'Zo\u00eb', lastName: 'O\u2019Brien - Smith' }))
      .toBe(`first:${st}:zoe o'brien-smith`);
  });
  it('autoMatch folds both sides: curly apostrophe, accent, hyphen spaces, double spaces', () => {
    expect(autoMatch([ros(1, 'Zo\u00eb', 'O\u2019Brien', 'female'), ros(2, 'Mary  Jane', 'Lee - Ross', 'female')],
      [stu('s1', 'Zoe', "O'Brien", 'female'), stu('s2', 'Mary Jane', 'Lee-Ross', 'female')]))
      .toEqual([{ personId: U(1), studentId: 's1', match: 'auto' }, { personId: U(2), studentId: 's2', match: 'auto' }]);
  });
  it('two Josh Smiths: grade breaks the tie only when exactly one candidate grade matches', () => {
    const students = [stu('s8', 'Josh', 'Smith', 'male', 8), stu('s11', 'Josh', 'Smith', 'male', 11)];
    expect(autoMatch([ros(1, 'Josh', 'Smith', 'male', { grade: 8 }), ros(2, 'Josh', 'Smith', 'male', { grade: 11 })], students))
      .toEqual([{ personId: U(1), studentId: 's8', match: 'auto' }, { personId: U(2), studentId: 's11', match: 'auto' }]);
    expect(autoMatch([ros(1, 'Josh', 'Smith', 'male', { grade: 8 })], students))
      .toEqual([{ personId: U(1), studentId: 's8', match: 'auto' }]);
    expect(autoMatch([ros(1, 'Josh', 'Smith', 'male', { grade: 9 })], students))
      .toEqual([{ personId: U(1), studentId: null, match: 'ambiguous' }]);
    expect(autoMatch([ros(1, 'Josh', 'Smith', 'male', { grade: null })], students))
      .toEqual([{ personId: U(1), studentId: null, match: 'ambiguous' }]);
    // two roster rows in the same grade: no tie-break for either
    expect(autoMatch([ros(1, 'Josh', 'Smith', 'male', { grade: 8 }), ros(2, 'Josh', 'Smith', 'male', { grade: 8 })], students))
      .toEqual([{ personId: U(1), studentId: null, match: 'ambiguous' }, { personId: U(2), studentId: null, match: 'ambiguous' }]);
    // two students in the same grade: no tie-break
    expect(autoMatch([ros(1, 'Josh', 'Smith', 'male', { grade: 8 })], [...students, stu('s8b', 'Josh', 'Smith', 'male', 8)]))
      .toEqual([{ personId: U(1), studentId: null, match: 'ambiguous' }]);
  });
});

describe('autoMatch (contract 6)', () => {
  it('name key + equal gender, one student -> auto', () => {
    expect(autoMatch([ros(1, 'Alex', 'Sample', 'male')], [stu('s1', 'alex', 'SAMPLE', 'male')]))
      .toEqual([{ personId: U(1), studentId: 's1', match: 'auto' }]);
  });
  it('gender differs -> stays none (no change)', () => {
    expect(autoMatch([ros(1, 'Alex', 'Sample', 'female')], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
  });
  it('2026-10-14 Olivia: YS gender other (unknown) still auto-matches a female Elvanto row', () => {
    expect(autoMatch([ros(1, 'Olivia', 'Faux-Cook', 'female', { grade: 7 })], [stu('s1', 'Olivia', 'Faux-Cook', 'other', 7)]))
      .toEqual([{ personId: U(1), studentId: 's1', match: 'auto' }]);
  });
  it('blank Elvanto gender still auto-matches', () => {
    expect(autoMatch([ros(1, 'Alex', 'Sample', null)], [stu('s1', 'Alex', 'Sample', 'male')]))
      .toEqual([{ personId: U(1), studentId: 's1', match: 'auto' }]);
  });
  it('hyphen, space, apostrophe and accent folding: Faux Cook = Faux-Cook, OBrien = O’Brien', () => {
    expect(autoMatch([ros(1, 'Olivia', 'Faux Cook', 'female'), ros(2, 'Zoë', 'OBrien', 'female')],
      [stu('s1', 'Olivia', 'Faux-Cook', 'female'), stu('s2', 'Zoe', 'O’Brien', 'female')]))
      .toEqual([{ personId: U(1), studentId: 's1', match: 'auto' }, { personId: U(2), studentId: 's2', match: 'auto' }]);
  });
  it('surname alone never auto-matches', () => {
    expect(autoMatch([ros(1, 'Olivia', 'Cook', 'female', { grade: 7 })], [stu('s1', 'Liv', 'Cook', 'female', 7)])).toEqual([]);
  });
  it('a student another roster person holds is never taken', () => {
    expect(autoMatch([ros(1, 'Alex', 'Sample', 'male'), ros(2, 'Al', 'Other', 'male', { studentId: 's1', match: 'manual' })],
      [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
  });
  it('several same-name students with unknown gender: the unique grade match wins', () => {
    expect(autoMatch([ros(1, 'Sam', 'Lee', null, { grade: 8 })], [stu('s8', 'Sam', 'Lee', 'male', 8), stu('s10', 'Sam', 'Lee', 'female', 10)]))
      .toEqual([{ personId: U(1), studentId: 's8', match: 'auto' }]);
  });
  it('two students -> ambiguous', () => {
    expect(autoMatch([ros(1, 'Alex', 'Sample', 'male')], [stu('s1', 'Alex', 'Sample', 'male'), stu('s2', 'Alex', 'Sample', 'male')]))
      .toEqual([{ personId: U(1), studentId: null, match: 'ambiguous' }]);
  });
  it('two roster rows with the same key -> ambiguous (both)', () => {
    expect(autoMatch([ros(1, 'Alex', 'Sample', 'male'), ros(2, 'alex', 'sample', 'male')], [stu('s1', 'Alex', 'Sample', 'male')]))
      .toEqual([{ personId: U(1), studentId: null, match: 'ambiguous' }, { personId: U(2), studentId: null, match: 'ambiguous' }]);
  });
  it('none stays none', () => {
    expect(autoMatch([ros(1, 'Nobody', 'Here', 'male')], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
  });
  it('dead studentId reset to none', () => {
    expect(autoMatch([ros(1, 'Gone', 'Person', 'male', { studentId: 'dead', match: 'manual' })], []))
      .toEqual([{ personId: U(1), studentId: null, match: 'none' }]);
  });
  it('dead studentId reset then re-matched in the same pass', () => {
    expect(autoMatch([ros(1, 'Alex', 'Sample', 'male', { studentId: 'dead', match: 'auto' })], [stu('new', 'Alex', 'Sample', 'male')]))
      .toEqual([{ personId: U(1), studentId: 'new', match: 'auto' }]);
  });
  it('manual, auto and ignored rows never change', () => {
    const roster = [
      ros(1, 'Alex', 'Sample', 'male', { studentId: 's9', match: 'manual' }),
      ros(2, 'Bo', 'Sample', 'male', { studentId: 's8', match: 'auto' }),
      ros(3, 'Cy', 'Sample', 'male', { match: 'ignored' }),
    ];
    const students = [stu('s9', 'X', 'Y', 'male'), stu('s8', 'Z', 'W', 'male'), stu('s1', 'Alex', 'Sample', 'male'),
      stu('s2', 'Bo', 'Sample', 'male'), stu('s3', 'Cy', 'Sample', 'male')];
    expect(autoMatch(roster, students)).toEqual([]);
  });
  it('A6 / APP-11 A: a leader or other row never auto-matches; a leader auto row is released', () => {
    expect(autoMatch([ros(1, 'Sam', 'Taylor', 'male', { kind: 'leader' }), ros(2, 'Pat', 'Parent', 'female', { kind: 'other' })],
      [stu('s1', 'Sam', 'Taylor', 'male'), stu('s2', 'Pat', 'Parent', 'female')])).toEqual([]);
    expect(autoMatch([ros(1, 'Sam', 'Taylor', 'male', { kind: 'leader', studentId: 's1', match: 'auto' })], [stu('s1', 'Sam', 'Taylor', 'male')]))
      .toEqual([{ personId: U(1), studentId: null, match: 'none' }]);
  });
  it('A6 / APP-11 B: an inactive auto row is released and the new profile takes the student', () => {
    const roster = [ros(1, 'Alex', 'Sample', 'male', { active: false, studentId: 's1', match: 'auto' }), ros(2, 'Alex', 'Sample', 'male')];
    expect(autoMatch(roster, [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([
      { personId: U(1), studentId: null, match: 'none' }, { personId: U(2), studentId: 's1', match: 'auto' }]);
  });
  it('A6: an inactive row does not count towards the same-name check, and never matches', () => {
    const roster = [ros(1, 'Alex', 'Sample', 'male', { active: false }), ros(2, 'Alex', 'Sample', 'male')];
    expect(autoMatch(roster, [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([{ personId: U(2), studentId: 's1', match: 'auto' }]);
  });
  it('I-2 gap 1: an inactive DNC auto row keeps its student', () => {
    expect(autoMatch([ros(1, 'Alex', 'Sample', 'male', { active: false, studentId: 's1', match: 'auto', consent: 'contact' })],
      [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
  });
  it('I-2 gap 1: an inactive DNC row keeps its student even when an active same-name row arrives (that row stays unmatched)', () => {
    const roster = [ros(1, 'Alex', 'Sample', 'male', { active: false, studentId: 's1', match: 'auto', consent: 'contact' }), ros(2, 'Alex', 'Sample', 'male')];
    expect(autoMatch(roster, [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
    const amb = [roster[0]!, ros(2, 'Alex', 'Sample', 'male', { match: 'ambiguous' })];
    expect(autoMatch(amb, [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([{ personId: U(2), studentId: null, match: 'none' }]);
  });
  it('I-2 gap 1: a released inactive DNC row is re-found when no active row has the name', () => {
    expect(autoMatch([ros(1, 'Alex', 'Sample', 'male', { active: false, studentId: null, match: 'none', consent: 'all' })],
      [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([{ personId: U(1), studentId: 's1', match: 'auto' }]);
  });
  it('I-2 gap 1 / Y5-S2 (IA-88): a released inactive DNC row re-takes the one free student even while an active row has the same name, and that row stays unmatched', () => {
    const roster = [ros(1, 'Alex', 'Sample', 'male', { active: false, studentId: null, match: 'none', consent: 'all' }), ros(2, 'Alex', 'Sample', 'male')];
    expect(autoMatch(roster, [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([{ personId: U(1), studentId: 's1', match: 'auto' }]);
  });
  it('Y5-S2 (IA-88): a re-created student (old id dead) goes back to the DNC row, not the active same-name row', () => {
    const roster = [ros(1, 'Alex', 'Sample', 'male', { active: false, studentId: 's-old', match: 'auto', consent: 'contact' }), ros(2, 'Alex', 'Sample', 'male')];
    expect(autoMatch(roster, [stu('s2', 'Alex', 'Sample', 'male')])).toEqual([{ personId: U(1), studentId: 's2', match: 'auto' }]);
  });
  it('Y5-S2 (IA-88): the student is always held by a DNC row, also when the new active row is itself contact/all (never uncovered)', () => {
    for (const consent of ['contact', 'all'] as const) {
      const roster = [ros(2, 'Alex', 'Sample', 'male', { consent }),
        ros(1, 'Alex', 'Sample', 'male', { active: false, studentId: 's-old', match: 'auto', consent: 'contact' })];
      const ch = autoMatch(roster, [stu('s2', 'Alex', 'Sample', 'male')]);
      expect(ch).toEqual([{ personId: U(1), studentId: 's2', match: 'auto' }]);
    }
  });
  it('Y5-S2 (IA-88): an inactive DNC row the admin set to ignored does not block an active same-name row', () => {
    const roster = [ros(1, 'Alex', 'Sample', 'male', { active: false, studentId: null, match: 'ignored', consent: 'contact' }), ros(2, 'Alex', 'Sample', 'male')];
    expect(autoMatch(roster, [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([{ personId: U(2), studentId: 's1', match: 'auto' }]);
  });
  it('I-2 gap 1: a re-find never takes a student another row holds; a non-DNC inactive row is still released', () => {
    const roster = [ros(1, 'Alex', 'Sample', 'male', { active: false, match: 'none', consent: 'contact' }),
      ros(2, 'Other', 'Name', 'male', { studentId: 's1', match: 'manual' })];
    expect(autoMatch(roster, [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
    expect(autoMatch([ros(1, 'Alex', 'Sample', 'male', { active: false, studentId: 's1', match: 'auto', consent: 'ok' }),
      ros(2, 'Alex', 'Sample', 'female')], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([{ personId: U(1), studentId: null, match: 'none' }]);
  });
  // Tom 2026-12-07: a student row that dropped off the console's roster (not seen in 182 days, or no Youth demographic) still links,
  // so its consent reaches YS: exactly one free YS student with the same name, gender and grade, no ACTIVE row with the name,
  // and no other inactive student row with it. Fail closed otherwise; an active row wins.
  describe('inactive student rows (Tom 2026-12-07)', () => {
    const off = (n: number, over: Partial<LinkRosterRow> = {}) => ros(n, 'Alex', 'Sample', 'male', { active: false, ...over });
    it('links when one free student fits name, gender and grade', () => {
      expect(autoMatch([off(1)], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([{ personId: U(1), studentId: 's1', match: 'auto' }]);
      expect(autoMatch([off(1, { match: 'ambiguous' })], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([{ personId: U(1), studentId: 's1', match: 'auto' }]);
    });
    it('keeps its auto student while no active row has the name', () => {
      expect(autoMatch([off(1, { studentId: 's1', match: 'auto' })], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
    });
    it('never links on a grade, gender or name miss, a second fitting student, a held student, or a second inactive row', () => {
      expect(autoMatch([off(1)], [stu('s1', 'Alex', 'Sample', 'male', 10)])).toEqual([]);
      expect(autoMatch([off(1, { grade: null })], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
      expect(autoMatch([off(1)], [stu('s1', 'Alex', 'Sample', 'female')])).toEqual([]);
      expect(autoMatch([off(1)], [stu('s1', 'Alex', 'Sample', 'male'), stu('s2', 'Alex', 'Sample', 'male')])).toEqual([]);
      expect(autoMatch([off(1), ros(2, 'Other', 'Name', 'male', { studentId: 's1', match: 'manual' })], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
      expect(autoMatch([off(1), off(2)], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
    });
    it('never for a leader, an ignored or manual row, or a graduated student', () => {
      expect(autoMatch([off(1, { kind: 'leader' })], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
      expect(autoMatch([off(1, { match: 'ignored' })], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
      expect(autoMatch([off(1)], [{ ...stu('s1', 'Alex', 'Sample', 'male'), graduatedAt: '2026-11-01' }])).toEqual([]);
    });
    it('never while ANY roster row with the name is DNC (dnc.ts marks the unlinked student by name; a link would drop that)', () => {
      for (const kind of ['leader', 'other', 'student'] as const) for (const consent of ['contact', 'all'] as const) {
        const dnc = ros(9, 'Alex', 'Sample', 'male', { kind, active: false, consent, match: 'ignored' });
        expect(autoMatch([off(1), dnc], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
        expect(autoMatch([off(1, { studentId: 's1', match: 'auto' }), dnc], [stu('s1', 'Alex', 'Sample', 'male')]))
          .toEqual([{ personId: U(1), studentId: null, match: 'none' }]);
      }
    });
    it('an active row with the name wins, whatever order the rows come in', () => {
      expect(autoMatch([off(1), ros(2, 'Alex', 'Sample', 'male')], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([{ personId: U(2), studentId: 's1', match: 'auto' }]);
      expect(autoMatch([ros(2, 'Alex', 'Sample', 'male'), off(1)], [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([{ personId: U(2), studentId: 's1', match: 'auto' }]);
    });
  });
  it('a student already linked to another roster row is not offered again', () => {
    const roster = [ros(1, 'Other', 'Name', 'male', { studentId: 's1', match: 'manual' }), ros(2, 'Alex', 'Sample', 'male')];
    expect(autoMatch(roster, [stu('s1', 'Alex', 'Sample', 'male')])).toEqual([]);
  });
});

describe('effectiveCheckState (spec 5.2)', () => {
  const T0 = '2026-10-16T09:00:00Z';
  const T1 = '2026-10-16T09:05:00Z';
  const T2 = '2026-10-16T09:10:00Z';
  it('no rows -> mirror', () => {
    expect(effectiveCheckState({ mirrorIn: true, mirrorTakenAt: T0, rows: [] })).toEqual({ in: true });
    expect(effectiveCheckState({ mirrorIn: false, mirrorTakenAt: null, rows: [] }).in).toBe(false);
  });
  it.each(['pending', 'claimed', 'unclear'] as const)('newest %s row decides', (status) => {
    const r = row({ type: 'checkIn', status });
    expect(effectiveCheckState({ mirrorIn: false, mirrorTakenAt: T2, rows: [r] })).toEqual({ in: true });
  });
  it('sent decides only while resultAt > mirrorTakenAt', () => {
    const r = row({ type: 'checkIn', status: 'sent', resultAt: T1 });
    expect(effectiveCheckState({ mirrorIn: false, mirrorTakenAt: T0, rows: [r] }).in).toBe(true);
    expect(effectiveCheckState({ mirrorIn: false, mirrorTakenAt: T2, rows: [r] }).in).toBe(false); // the mirror decides
    expect(effectiveCheckState({ mirrorIn: false, mirrorTakenAt: null, rows: [r] }).in).toBe(true);
  });
  it('T-21 / X11: a sent row still decides while resultAt + 120 s > takenAt (clock skew)', () => {
    const r = row({ type: 'checkIn', status: 'sent', resultAt: T1 });
    expect(effectiveCheckState({ mirrorIn: false, mirrorTakenAt: '2026-10-16T09:06:59Z', rows: [r] }).in).toBe(true);
    expect(effectiveCheckState({ mirrorIn: false, mirrorTakenAt: '2026-10-16T09:07:00Z', rows: [r] }).in).toBe(false);
  });
  it('cancelled and refused are ignored', () => {
    const cancelled = row({ type: 'checkOut', status: 'cancelled' });
    const pendingIn = row({ id: U(2), type: 'checkIn', status: 'pending' });
    const s = effectiveCheckState({ mirrorIn: false, mirrorTakenAt: T0, rows: [cancelled, pendingIn] });
    expect(s.in).toBe(true);
    const refused = row({ type: 'checkIn', status: 'refused' });
    expect(effectiveCheckState({ mirrorIn: false, mirrorTakenAt: T0, rows: [refused] }).in).toBe(false); // the mirror decides
  });
  it('sent check-in, then a kiosk check-out (newer mirror says out) -> out', () => {
    const r = row({ type: 'checkIn', status: 'sent', resultAt: T1 });
    expect(effectiveCheckState({ mirrorIn: false, mirrorTakenAt: T2, rows: [r] }).in).toBe(false);
  });
  it('sent check-out, then a kiosk check-in (newer mirror says in) -> in', () => {
    const out = row({ type: 'checkOut', status: 'sent', resultAt: T1 });
    expect(effectiveCheckState({ mirrorIn: true, mirrorTakenAt: T2, rows: [out] }).in).toBe(true);
    expect(effectiveCheckState({ mirrorIn: true, mirrorTakenAt: T0, rows: [out] }).in).toBe(false);
  });
});

describe('readLinkSyncToken', () => {
  it('unset, blank or under 32 characters -> undefined', () => {
    expect(readLinkSyncToken({})).toBeUndefined();
    expect(readLinkSyncToken({ LINK_SYNC_TOKEN: '   ' })).toBeUndefined();
    expect(readLinkSyncToken({ LINK_SYNC_TOKEN: 'a'.repeat(31) })).toBeUndefined();
  });
  it('32+ characters -> trimmed token', () => {
    expect(readLinkSyncToken({ LINK_SYNC_TOKEN: ` ${'b'.repeat(32)} ` })).toBe('b'.repeat(32));
  });
});

describe('E3: the New People flow by year (no hardcoded 2026)', () => {
  const N = (y: number) => `Brisbane - Youth - New People ${y}`;
  const BNP = 'Brisbane - Youth - New People'; // Y2a: Brisbane's peopleFlowPrefix (migration 0040)
  it('picks the highest year <= this Brisbane year, else the highest; other names never match', () => {
    expect(peopleFlowName([N(2026)], '2026-10-19', BNP)).toBe(N(2026));
    expect(peopleFlowName([N(2026), N(2027)], '2026-12-15', BNP)).toBe(N(2026)); // 2027 made early: 2026 until the year turns
    expect(peopleFlowName([N(2026), N(2027)], '2027-01-01', BNP)).toBe(N(2027));
    expect(peopleFlowName([N(2026)], '2027-01-20', BNP)).toBe(N(2026)); // January, 2027 not made yet
    expect(peopleFlowName([N(2027)], '2026-12-15', BNP)).toBe(N(2027)); // only a future one: the highest
    expect(peopleFlowName(['Brisbane - Youth - Parent Consent', 'Follow up'], '2026-10-19', BNP)).toBeNull();
    // prefix like the console: a suffix still matches (never switches the gate off); the exact name wins a same-year tie
    expect(peopleFlowName(['Brisbane - Youth - New People 2026 (Term 4)'], '2026-10-19', BNP)).toBe('Brisbane - Youth - New People 2026 (Term 4)');
    expect(peopleFlowName(['Brisbane - Youth - New People 2026 old', N(2026)], '2026-10-19', BNP)).toBe(N(2026));
    expect(peopleFlowName(['Brisbane - Youth - New People 20261'], '2026-10-19', BNP)).toBeNull();
  });
  it('Y2a: custom prefix picks the right year; a blank prefix gives null', () => {
    expect(peopleFlowName(['Logan - Youth - New People 2025', 'Logan - Youth - New People 2026'], '2026-10-20', 'Logan - Youth - New People')).toBe('Logan - Youth - New People 2026');
    expect(peopleFlowName(['Brisbane - Youth - New People 2026'], '2026-10-20', 'Logan - Youth - New People')).toBeNull();
    expect(peopleFlowName(['Brisbane - Youth - New People 2026'], '2026-10-20', '')).toBeNull();
    expect(peopleFlowName(['Brisbane - Youth - New People 2026'], '2026-10-20', '   ')).toBeNull();
    // regex characters in a location name match literally
    expect(peopleFlowName(["St. Mark's (North) - Youth - New People 2026"], '2026-10-20', "St. Mark's (North) - Youth - New People")).toBe("St. Mark's (North) - Youth - New People 2026");
    expect(peopleFlowName(["StX Mark's North - Youth - New People 2026"], '2026-10-20', "St. Mark's (North) - Youth - New People")).toBeNull();
  });
  it('isConsentStep: step 0 of the picked flow only', () => {
    const r = (flowName: string, stepName: string) => ({ flowName, stepName });
    expect(isConsentStep(r(N(2027), 'Step 0 - wait'), N(2027))).toBe(true);
    expect(isConsentStep(r(N(2027), '0'), N(2027))).toBe(true);
    expect(isConsentStep(r(N(2026), 'Step 0 - wait'), N(2027))).toBe(false); // last year's flow after the changeover
    expect(isConsentStep(r(N(2027), 'Step 1 - text'), N(2027))).toBe(false);
    expect(isConsentStep(r(N(2026), 'Step 0'), null)).toBe(false);
  });
});

describe('B2: last year\'s New People step 0 is a consent step too', () => {
  const N = (y: number) => `Brisbane - Youth - New People ${y}`;
  const BNP = 'Brisbane - Youth - New People';
  const ALL = [N(2026), N(2027), 'Other 2026'];
  it('peopleFlowNames = [current, last year]; nothing below the current year gives just the current', () => {
    expect(peopleFlowNames(ALL, '2027-01-12', BNP)).toEqual([N(2027), N(2026)]);
    expect(peopleFlowNames(ALL, '2026-12-11', BNP)).toEqual([N(2026)]); // 2027 made early: current is 2026, nothing below
    expect(peopleFlowNames([N(2026)], '2027-01-12', BNP)).toEqual([N(2026)]); // January, 2027 not made yet
    expect(peopleFlowNames(ALL, '2027-01-12', '')).toEqual([]);
    expect(peopleFlowNames(['Other 2026'], '2027-01-12', BNP)).toEqual([]);
    expect(peopleFlowNames([N(2025), `${N(2025)} old`, N(2026), N(2027)], '2027-01-12', BNP)).toEqual([N(2027), N(2026)]); // last = the year just below the current's
    expect(peopleFlowNames([N(2025), `${N(2025)} old`, N(2027)], '2027-01-12', BNP)).toEqual([N(2027), N(2025)]); // same-year tie: the shortest name
  });
  it('isConsentStep takes a list: step 0 of either flow only; a string and null still work', () => {
    const r = (flowName: string, stepName: string) => ({ flowName, stepName });
    const two = [N(2027), N(2026)];
    expect(isConsentStep(r(N(2026), 'Step 0 - wait'), two)).toBe(true);
    expect(isConsentStep(r(N(2027), '0'), two)).toBe(true);
    expect(isConsentStep(r(N(2026), 'Step 1 - text'), two)).toBe(false);
    expect(isConsentStep(r('Other 2026', 'Step 0'), two)).toBe(false);
    expect(isConsentStep(r(N(2026), 'Step 0'), [])).toBe(false);
    expect(isConsentStep(r(N(2027), 'Step 0'), N(2027))).toBe(true);
    expect(isConsentStep(r(N(2026), 'Step 0'), null)).toBe(false);
  });
});

describe('B3: quiet hours 21:30 to 07:00 site time', () => {
  const at = (iso: string) => new Date(iso);
  it('inQuietHours: 21:29 no, 21:30 yes, 06:59 yes, 07:00 no (Brisbane = UTC+10); another zone follows its own clock', () => {
    expect(inQuietHours(at('2026-12-11T11:29:00Z'), 'Australia/Brisbane')).toBe(false); // 21:29
    expect(inQuietHours(at('2026-12-11T11:30:00Z'), 'Australia/Brisbane')).toBe(true);
    expect(inQuietHours(at('2026-12-11T20:59:00Z'), 'Australia/Brisbane')).toBe(true); // 06:59
    expect(inQuietHours(at('2026-12-11T21:00:00Z'), 'Australia/Brisbane')).toBe(false); // 07:00
    expect(inQuietHours(at('2026-12-11T11:30:00Z'), 'Australia/Perth')).toBe(false); // 19:30 Perth
    expect(inQuietHours(at('2026-12-11T13:30:00Z'), 'Australia/Perth')).toBe(true); // 21:30 Perth
    expect(inQuietHours(at('2026-12-11T10:30:00Z'), 'Australia/Sydney')).toBe(true); // DST: 21:30 AEDT
    expect(inQuietHours(at('2026-12-11T10:29:00Z'), 'Australia/Sydney')).toBe(false);
  });
});

// ---------------- Flow steps round (lane C): flowHold (C10, C15, C16) ----------------
describe('flowHold', () => {
  type A = Parameters<typeof flowHold>[0][number];
  const act = (status: A['status'], createdAt: string, o: Partial<A> = {}): A => ({ type: 'completeStep', status, detail: null, resultAt: null, createdAt, ...o });
  const T1 = '2026-12-01T01:00:00.000Z', T2 = '2026-12-01T02:00:00.000Z', T3 = '2026-12-01T03:00:00.000Z', T4 = '2026-12-01T04:00:00.000Z';
  it('no Complete, or only other types, is free', () => {
    expect(flowHold([], null, null)).toBeNull();
    expect(flowHold([act('pending', T1, { type: 'removeFromFlowStep' })], null, null)).toBeNull();
  });
  it('pending, claimed and unclear read updating', () => {
    for (const s of ['pending', 'claimed', 'unclear'] as const) expect(flowHold([act(s, T1)], null, null)).toBe('updating');
  });
  it('sent: updating until a flows push taken after the result, then free', () => {
    const sent = act('sent', T1, { resultAt: T2 });
    expect(flowHold([sent], null, null)).toBe('updating');
    expect(flowHold([sent], null, T1)).toBe('updating'); // push older than the result
    expect(flowHold([sent], null, T3)).toBeNull();
  });
  it('refused reads withAdmin; cancelled by DNC (not a hold once DNC lifts) and by Undo are free', () => {
    expect(flowHold([act('refused', T1)], null, T3)).toBe('withAdmin'); // a push does not free a refused row
    expect(flowHold([act('cancelled', T1, { detail: 'cancelled-by:dnc' })], null, null)).toBeNull();
    expect(flowHold([act('cancelled', T1, { detail: 'cancelled-by:abc' })], null, null)).toBeNull();
    expect(flowHold([act('cancelled', T1)], null, null)).toBeNull();
  });
  it('dismissed: kept until the next push after the dismissal, then free', () => {
    const r = act('refused', T1);
    expect(flowHold([r], T2, null)).toBe('withAdmin');
    expect(flowHold([r], T2, T1)).toBe('withAdmin');
    expect(flowHold([r], T2, T3)).toBeNull();
  });
  it('the newest Complete wins over an older refused one, and an Undo clears the hold', () => {
    expect(flowHold([act('refused', T1), act('pending', T2)], null, null)).toBe('updating');
    expect(flowHold([act('refused', T1), act('sent', T2, { resultAt: T3 })], null, T4)).toBeNull();
    expect(flowHold([act('pending', T1), act('cancelled', T2)], null, null)).toBeNull();
    expect(flowHold([act('refused', T2), act('sent', T1, { resultAt: T1 })], null, T3)).toBe('withAdmin');
  });
});
