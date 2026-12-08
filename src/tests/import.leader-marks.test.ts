import { describe, it, expect } from 'vitest';
import { makeImportService } from '../services/import.service';
import { makeAdminService } from '../services/admin.service';
import { saturdayOf } from '../services/terms';
import { leaderQuads } from '../services/access-control';
import {
  InMemoryStudentRepository, InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
  InMemoryImportRepository, InMemorySettingsRepository, InMemoryLifegroupRepository, InMemoryLifegroupWeekRepository,
  InMemoryLifegroupAttendanceRepository, InMemoryLifegroupLeaderAttendanceRepository, InMemoryLeaderRepository,
  InMemoryConnectionRepository, InMemoryAuditRepository, InMemoryConnectionAuditRepository, InMemoryLinkRepository,
  InMemoryNoticeRepository,
} from '../repositories/in-memory';
import { InMemoryNewPersonRepository } from '../repositories/in-memory/new-person.repository';
import type { Actor } from '../core/entities/user';

const DIR: Actor = { id: 'u-dir', role: 'oversight', displayName: 'Dir', grade: null, quad: null };
const ADMIN: Actor = { id: 'u-admin', role: 'admin', displayName: 'Ad', grade: null, quad: null };
// Friday service day: two Fridays a week apart, plus a Thursday in week 1 (same bucket as the Friday).
const D1 = '2026-04-17', D1b = '2026-04-16', D2 = '2026-04-24', D3 = '2026-05-01';
const W = (d: string) => saturdayOf(d, 5);

async function harness(withRepo = true) {
  const r = {
    students: new InMemoryStudentRepository(), sessions: new InMemoryServiceSessionRepository(),
    attendance: new InMemoryServiceAttendanceRepository(), imports: new InMemoryImportRepository(),
    settings: new InMemorySettingsRepository(), lifegroups: new InMemoryLifegroupRepository(),
    lifegroupWeeks: new InMemoryLifegroupWeekRepository(), lifegroupAttendance: new InMemoryLifegroupAttendanceRepository(),
    leaders: new InMemoryLeaderRepository(), marks: new InMemoryLifegroupLeaderAttendanceRepository(),
  };
  await Promise.all(Object.values(r).map((x: any) => x.init()));
  const svc = makeImportService(r.students, r.sessions, r.attendance, r.imports, r.settings, r.lifegroups, r.lifegroupWeeks,
    r.lifegroupAttendance, r.leaders, null, undefined, undefined, withRepo ? r.marks : undefined);
  return { r, svc };
}
const youth = (attendance: (boolean | null)[]) => ({ first_name: 'Sample', last_name: 'Youth', attendance });
const lead = (first: string, attendance: (boolean | null)[]) => ({ first_name: `${first} (leader)`, last_name: 'Dummyton', attendance });
const marks = async (r: Awaited<ReturnType<typeof harness>>['r']) =>
  (await r.marks.findAll()).sort((a, b) => a.weekStart.localeCompare(b.weekStart));

describe('group import keeps leader marks', () => {
  it('writes only weeks a youth made the group run; null is skipped; false is a miss', async () => {
    const { r, svc } = await harness();
    // youth: week1 true, week2 null (group did not run), week3 false (ran)
    await svc.importGroupCsv(DIR, { groups: [{ name: 'Grade 9 Girls - Sample', meetings: [D1, D2, D3],
      members: [youth([true, null, false]), lead('Codeman', [true, true, false])] }] }, 'g.csv');
    const rows = await marks(r);
    expect(rows.map((x) => [x.weekStart, x.attended])).toEqual([[W(D1), true], [W(D3), false]]);
    const leader = (await r.leaders.findAll()).find((l) => l.fullName === 'Codeman Dummyton')!;
    expect(rows.every((x) => x.leaderId === leader.id)).toBe(true);
  });

  it('a leader null mark in a ran week is skipped, not a miss', async () => {
    const { r, svc } = await harness();
    await svc.importGroupCsv(DIR, { groups: [{ name: 'Grade 9 Girls - Sample', meetings: [D1, D2],
      members: [youth([true, true]), lead('Codeman', [null, true])] }] }, 'g.csv');
    expect((await marks(r)).map((x) => [x.weekStart, x.attended])).toEqual([[W(D2), true]]);
  });

  it('two meetings in one week bucket OR together', async () => {
    const { r, svc } = await harness();
    await svc.importGroupCsv(DIR, { groups: [{ name: 'Grade 9 Girls - Sample', meetings: [D1b, D1],
      members: [youth([true, true]), lead('Codeman', [true, false])] }] }, 'g.csv');
    expect((await marks(r)).map((x) => x.attended)).toEqual([true]);
  });

  it('the same leader tagged twice in a group ORs', async () => {
    const { r, svc } = await harness();
    await svc.importGroupCsv(DIR, { groups: [{ name: 'Grade 9 Girls - Sample', meetings: [D1],
      members: [youth([true]), lead('Codeman', [false]), lead('Codeman', [true])] }] }, 'g.csv');
    const rows = await marks(r);
    expect(rows.length).toBe(1);
    expect(rows[0]!.attended).toBe(true);
  });

  it('a second import replaces, never appends', async () => {
    const { r, svc } = await harness();
    const payload = (att: boolean) => ({ groups: [{ name: 'Grade 9 Girls - Sample', meetings: [D1],
      members: [youth([true]), lead('Codeman', [att])] }] });
    await svc.importGroupCsv(DIR, payload(true), 'a.csv');
    await svc.importGroupCsv(DIR, payload(false), 'b.csv');
    const rows = await marks(r);
    expect(rows.length).toBe(1);
    expect(rows[0]!.attended).toBe(false);
  });

  it('a group where no youth attended any week writes no leader rows', async () => {
    const { r, svc } = await harness();
    await svc.importGroupCsv(DIR, { groups: [{ name: 'Grade 9 Girls - Sample', meetings: [D1, D2],
      members: [youth([false, false]), lead('Codeman', [true, true])] }] }, 'g.csv');
    expect(await marks(r)).toEqual([]);
  });

  it('short attendance arrays and all-null attendance do not throw', async () => {
    const { r, svc } = await harness();
    await svc.importGroupCsv(DIR, { groups: [
      { name: 'Grade 9 Girls - Sample', meetings: [D1, D2, D3], members: [youth([true]), lead('Codeman', [true])] },
      { name: 'Grade 10 Girls - Sample', meetings: [D1], members: [youth([null]), lead('Codeman', [null])] },
      { name: 'Grade 11 Girls - Sample', meetings: [D1], members: [youth([true]), lead('Codeman', [])] },
    ] }, 'g.csv');
    expect((await marks(r)).length).toBe(1);
  });

  it('a name-matched existing leader keeps its id; a new leader gets the written id', async () => {
    const { r, svc } = await harness();
    await r.leaders.save({ id: 'ld-existing', fullName: 'Codeman Dummyton', gender: 'female', grades: [], active: true, createdByGrade: null, smsTemplate: null, createdAt: 'x', updatedAt: 'x' } as any);
    await svc.importGroupCsv(DIR, { groups: [{ name: 'Grade 9 Girls - Sample', meetings: [D1],
      members: [youth([true]), lead('Codeman', [true]), lead('Newperson', [false])] }] }, 'g.csv');
    const rows = await marks(r);
    const all = await r.leaders.findAll();
    expect(rows.find((x) => x.leaderId === 'ld-existing')?.attended).toBe(true);
    const fresh = all.find((l) => l.fullName === 'Newperson Dummyton')!;
    expect(rows.find((x) => x.leaderId === fresh.id)?.attended).toBe(false);
  });

  it('youth stats are identical with and without the repo, and no repo means no rows and no error', async () => {
    const payload = { groups: [{ name: 'Grade 9 Girls - Sample', meetings: [D1, D2],
      members: [youth([true, false]), lead('Codeman', [true, true])] }] };
    const a = await harness(true), b = await harness(false);
    await a.svc.importGroupCsv(DIR, payload, 'g.csv');
    await b.svc.importGroupCsv(DIR, payload, 'g.csv');
    const stat = async (h: typeof a) => (await h.r.students.findAll()).map((s) => [s.grpAttended, s.grpTotal, s.prevGrpAttended, s.prevGrpTotal]);
    expect(await stat(a)).toEqual(await stat(b));
    expect((await a.r.lifegroupAttendance.findAll()).length).toBe((await b.r.lifegroupAttendance.findAll()).length);
    expect((await marks(a.r)).length).toBe(2);
    expect((await marks(b.r)).length).toBe(0);
  });
});

describe('leader grades from group names (CR1)', () => {
  it('a leader only in a Junior-named group gets that bracket grades, so leaderQuads sees the quad', async () => {
    const { r, svc } = await harness();
    await svc.importGroupCsv(DIR, { groups: [{ name: 'Junior Girls - Sample', meetings: [D1],
      members: [youth([true]), lead('Codeman', [true])] }] }, 'g.csv');
    const l = (await r.leaders.findAll()).find((x) => x.fullName === 'Codeman Dummyton')!;
    expect([...l.grades]).toEqual([7, 8, 9]);
    expect(leaderQuads(l)).toEqual(['g79']);
  });

  it('a leader in a Grade N group keeps just that grade', async () => {
    const { r, svc } = await harness();
    await svc.importGroupCsv(DIR, { groups: [{ name: 'Grade 9 Girls - Sample', meetings: [D1],
      members: [youth([true]), lead('Codeman', [true])] }] }, 'g.csv');
    const l = (await r.leaders.findAll()).find((x) => x.fullName === 'Codeman Dummyton')!;
    expect([...l.grades]).toEqual([9]);
  });
});

describe('admin clears leader marks', () => {
  it('reset and clearServiceGroupData empty the table in memory', async () => {
    const [students, leaders, connections, sess, sAtt, lgs, weeks, lAtt, imports, audit, cAudits, marks] = [
      new InMemoryStudentRepository(), new InMemoryLeaderRepository(), new InMemoryConnectionRepository(),
      new InMemoryServiceSessionRepository(), new InMemoryServiceAttendanceRepository(), new InMemoryLifegroupRepository(),
      new InMemoryLifegroupWeekRepository(), new InMemoryLifegroupAttendanceRepository(), new InMemoryImportRepository(),
      new InMemoryAuditRepository(), new InMemoryConnectionAuditRepository(), new InMemoryLifegroupLeaderAttendanceRepository()];
    const svc = makeAdminService(students, leaders, connections, sess, sAtt, lgs, weeks, lAtt, imports, audit, cAudits,
      new InMemoryLinkRepository({ studentExists: async () => false }),
      { repo: new InMemoryNewPersonRepository(), notices: new InMemoryNoticeRepository() }, marks);
    const row = { leaderId: 'l1', lifegroupId: 'g1', weekStart: '2026-04-18', attended: true };
    await marks.saveMany([row]);
    await svc.clearServiceGroupData(ADMIN, { force: true, confirmWipe: 'I understand this cannot be undone' });
    expect(await marks.findAll()).toEqual([]);
    await marks.saveMany([row]);
    await svc.reset(ADMIN, { force: true, confirmWipe: 'I understand this cannot be undone' });
    expect(await marks.findAll()).toEqual([]);
  });
});
