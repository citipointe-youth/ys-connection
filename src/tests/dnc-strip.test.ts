// R1 (LINK_REV 6): DO NOT CONTACT phone strip on every student-shaped endpoint.
import { describe, it, expect, vi } from 'vitest';
import { makeDnc } from '../services/dnc';
import { makeStudentService } from '../services/student.service';
import { makeConnectionService } from '../services/connection.service';
import { makeFollowupService } from '../services/followup.service';
import { makeAtRiskService } from '../services/atrisk.service';
import { makeBusService, type BusCtx } from '../services/bus.service';
import {
  InMemoryStudentRepository, InMemoryConnectionRepository, InMemoryLeaderRepository, InMemorySettingsRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository, InMemoryLifegroupWeekRepository,
  InMemoryLifegroupAttendanceRepository, InMemoryBusRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS, mergeMinistryConfig } from '../core/ministry-config';
import type { Actor } from '../core/entities/user';
import type { Student } from '../core/entities/student';
import type { LinkRosterRow } from '../core/link-types';

const T0 = '2026-01-01T00:00:00.000Z';
const student = (id: string, first: string): Student => ({
  id, firstName: first, lastName: 'Test', gender: 'female', grade: 9, quad: 'g79',
  mobile: `04000000${id.slice(-2)}`, parentPhone: `04111111${id.slice(-2)}`, dateOfBirth: null,
  svcAttended: 0, svcTotal: 4, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0,
  prevSvcAttended: 3, prevSvcTotal: 4, prevGrpAttended: 0, prevGrpTotal: 0, // "stopped" + follow-up eligible
  atRiskStatus: 'stopped', dataSource: null, createdAt: T0, updatedAt: T0,
});
// sC/sA = DNC ('contact'/'all'); sK = 'ok'; sU = no roster row; sI = inactive 'all' row (still DNC: resilience H3); sN = 'unknown'.
const IDS = ['sC01', 'sA02', 'sK03', 'sU04', 'sI05', 'sN06'];
const DNC_IDS = new Set(['sC01', 'sA02', 'sI05']);
const row = (studentId: string, consent: LinkRosterRow['consent'], active = true): LinkRosterRow => ({
  personId: 'p-' + studentId, firstName: 'X', lastName: 'Y', gender: 'female', grade: 9, kind: 'student', active,
  studentId, match: 'auto', updatedAt: T0, consent,
});
const ROSTER: LinkRosterRow[] = [
  row('sC01', 'contact'), row('sA02', 'all'), row('sK03', 'ok'), row('sI05', 'all', false), row('sN06', 'unknown'),
];

const actor = (role: string): Actor => ({
  id: 'u-' + role, role: role as any, displayName: role, grade: 9 as any, quad: role === 'quad' ? 'g79' as any : null,
  gender: 'female', leaderId: role === 'leader' ? 'L1' : null,
} as Actor);
const STRIPPED = ['leader', 'quad'];
const KEEP = ['admin', 'oversight'];

/** Every DNC student has dnc true and (non-admin) no phones; every other student is untouched. */
function expectStrip(role: string, items: { id: string; dnc: boolean; mobile?: string | null; parentPhone?: string | null }[], phones: ('mobile' | 'parentPhone')[] = ['mobile', 'parentPhone'], dropDnc = false) {
  // L2 T18 (gap 7): follow-up and at-risk drop DNC students; every other list keeps them (nobody else is dropped)
  expect(items.map((i) => i.id).sort()).toEqual(IDS.filter((id) => !dropDnc || !DNC_IDS.has(id)).sort());
  for (const i of items) {
    const dnc = DNC_IDS.has(i.id);
    expect(i.dnc, `${role} ${i.id} dnc`).toBe(dnc);
    for (const p of phones) {
      if (dnc && STRIPPED.includes(role)) expect(i[p], `${role} ${i.id} ${p}`).toBeNull();
      else expect(i[p], `${role} ${i.id} ${p}`).toMatch(/^04/);
    }
  }
}

async function world() {
  const students = new InMemoryStudentRepository(); const conns = new InMemoryConnectionRepository();
  const leaders = new InMemoryLeaderRepository(); const settings = new InMemorySettingsRepository();
  await Promise.all([students.init(), conns.init(), leaders.init(), settings.init()]);
  await leaders.save({ id: 'L1', fullName: 'Em Leader', gender: 'female', grades: [9], active: true, createdByGrade: null, smsTemplate: null, createdAt: T0, updatedAt: T0 } as any);
  for (const [n, id] of IDS.entries()) {
    await students.save(student(id, 'Kid' + n));
    await conns.save({ id: 'c' + id, studentId: id, leaderId: 'L1', assignedByRole: 'admin', createdAt: T0 });
  }
  const dnc = makeDnc({ link: { roster: async () => ROSTER }, students, settings });
  return { students, conns, leaders, settings, dnc };
}

describe('rev 31: parentName follows the parent phone', () => {
  it('nulled with parentPhone for a DNC student on a non-admin login; kept for admin and oversight; untouched for others', async () => {
    const w = await world();
    for (const id of IDS) await w.students.save({ ...(await w.students.findById(id))!, parentName: 'Pat ' + id });
    const svc = makeStudentService(w.students, w.settings, w.conns, undefined, w.dnc);
    for (const role of [...STRIPPED, ...KEEP]) {
      for (const s of await svc.list(actor(role)) as any[]) {
        const hidden = DNC_IDS.has(s.id) && STRIPPED.includes(role);
        expect(s.parentName, role + ' ' + s.id).toBe(hidden ? null : 'Pat ' + s.id);
        expect(s.parentName === null, role + ' ' + s.id).toBe(s.parentPhone === null);
      }
    }
    const csvRole = await makeConnectionService(w.conns, w.students, w.leaders, w.settings, w.dnc).leaderSummary(actor('leader'), 'L1');
    for (const s of csvRole.students as any[]) expect(s.parentName === null).toBe(DNC_IDS.has(s.id));
  });
});

describe('R1 DNC strip: student.service', () => {
  for (const role of [...STRIPPED, ...KEEP]) {
    it(`list / get for ${role}`, async () => {
      const w = await world();
      const svc = makeStudentService(w.students, w.settings, w.conns, undefined, w.dnc);
      expectStrip(role, await svc.list(actor(role)));
      expectStrip(role, await Promise.all(IDS.map((id) => svc.get(actor(role), id))));
    });
  }
  it('no link wired = nobody is DNC', async () => {
    const w = await world();
    const out = await makeStudentService(w.students, w.settings, w.conns).list(actor('quad'));
    expect(out.every((s) => s.dnc === false && s.mobile)).toBe(true);
  });
});

describe('R1 DNC strip: connection.service', () => {
  for (const role of [...STRIPPED, ...KEEP]) {
    it(`leaderSummary (My students) + exportCsv for ${role}`, async () => {
      const w = await world();
      const svc = makeConnectionService(w.conns, w.students, w.leaders, w.settings, w.dnc);
      expectStrip(role, (await svc.leaderSummary(actor(role), 'L1')).students);
      const rows = await svc.exportCsv(actor(role));
      // export rows carry the student name, not id: map back through the fixture names
      const byName = new Map(IDS.map((id, n) => [`Kid${n} Test`, id]));
      expectStrip(role, rows.map((r) => ({ ...r, id: byName.get(r.studentName)! })));
    });
  }
});

describe('L2 T18: a DNC student by name key leaves follow-up and at-risk too, and stays in My students', () => {
  it('name-key DNC: absent from birthdays / notSeenService / notSeenGroup and at-risk; My students lists it with dnc true', async () => {
    const w = await world();
    const sessions = new InMemoryServiceSessionRepository(); const att = new InMemoryServiceAttendanceRepository();
    const weeks = new InMemoryLifegroupWeekRepository(); const grp = new InMemoryLifegroupAttendanceRepository();
    for (const r of [sessions, att, weeks, grp]) await r.init();
    await sessions.save({ id: 'SS1', importId: 'i', sessionDate: '2026-06-12', sessionName: 'x', isRegular: true, isValid: true, totalAttendance: 200, sortOrder: 0, createdAt: T0 } as any);
    await weeks.save({ id: 'W1', lifegroupId: 'G1', weekStart: '2026-06-08', createdAt: T0 } as any);
    const today = new Date(); const bday = `2010-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    for (const id of IDS) await w.students.save({ ...(await w.students.findById(id))!, dateOfBirth: bday, grpTotal: 4, prevGrpAttended: 3, prevGrpTotal: 4 });
    // sK03 'ok' row is unmatched here; a namesake DNC row (inactive) marks it by name
    const roster = ROSTER.filter((r) => r.studentId !== 'sK03').concat([{ ...ROSTER[2]!, studentId: null, match: 'none', personId: 'p-nk', firstName: 'Kid2', lastName: 'Test', consent: 'all', active: false }]);
    const dnc = makeDnc({ link: { roster: async () => roster }, students: w.students, settings: w.settings });
    await grp.saveMany(IDS.map((studentId) => ({ studentId, weekId: 'W1', lifegroupId: 'G1', groupMet: true, attended: false }))); // Y10: only marked-away is listed
    const gone = new Set([...DNC_IDS, 'sK03']);
    for (const role of ['leader', 'quad', 'admin']) {
      const f = await makeFollowupService(w.conns, w.students, w.leaders, sessions, att, weeks, grp, dnc).leaderFollowup(actor(role), 'L1');
      for (const list of [f.birthdays, f.notSeenService, f.notSeenGroup]) {
        expect(list.length, role).toBeGreaterThan(0);
        expect(list.filter((s) => gone.has(s.id)), role).toEqual([]);
      }
      const ar = await makeAtRiskService(w.students, w.settings, w.conns, dnc).list(actor(role));
      expect(ar.length).toBeGreaterThan(0);
      expect(ar.filter((e) => gone.has(e.studentId)), role).toEqual([]);
    }
    const mine = (await makeConnectionService(w.conns, w.students, w.leaders, w.settings, dnc).leaderSummary(actor('admin'), 'L1')).students;
    expect(mine.filter((s) => gone.has(s.id)).map((s) => [s.id, s.dnc]).sort()).toEqual([...gone].sort().map((id) => [id, true]));
  });
});

describe('R1 DNC strip: followup.service (Home follow-up)', () => {
  for (const role of [...STRIPPED, ...KEEP]) {
    it(`notSeenService for ${role}`, async () => {
      const w = await world();
      const sessions = new InMemoryServiceSessionRepository(); const att = new InMemoryServiceAttendanceRepository();
      const weeks = new InMemoryLifegroupWeekRepository(); const grp = new InMemoryLifegroupAttendanceRepository();
      for (const r of [sessions, att, weeks, grp]) await r.init();
      await sessions.save({ id: 'SS1', importId: 'i', sessionDate: '2026-06-12', sessionName: 'x', isRegular: true, isValid: true, totalAttendance: 200, sortOrder: 0, createdAt: T0 } as any);
      const svc = makeFollowupService(w.conns, w.students, w.leaders, sessions, att, weeks, grp, w.dnc);
      expectStrip(role, (await svc.leaderFollowup(actor(role), 'L1')).notSeenService, undefined, true);
    });
  }
});

describe('R1 DNC strip: atrisk.service (Health)', () => {
  for (const role of [...STRIPPED, ...KEEP]) {
    it(`list marks DNC students and still lists them for ${role}`, async () => {
      const w = await world();
      const out = await makeAtRiskService(w.students, w.settings, w.conns, w.dnc).list(actor(role));
      expectStrip(role, out.map((e) => ({ ...e, id: e.studentId })), [], true); // Health carries no phones
    });
  }
});

describe('R1 DNC strip: bus My car', () => {
  it('stop mobiles are stripped for non-admin, kept for admin/oversight', async () => {
    const w = await world();
    const bus = new InMemoryBusRepository(); await bus.init();
    await w.settings.updateSettings({ ministryConfig: mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { modules: { busMinistry: true } }) });
    const svc = makeBusService(bus, w.students, w.leaders, w.settings, undefined, w.dnc);
    const ctx = (role: string): BusCtx => ({ actor: actor(role), asLeaderId: 'L1', localNow: '2026-10-09T19:00' });
    const car = await svc.saveVehicle(ctx('admin'), { name: 'Big Bus', seats: 8, endsAt: 'church' });
    const rvId = (await svc.getRun(ctx('admin'))).vehicles.find((v) => v.vehicleId === car.id)!.id;
    await svc.updateRunVehicle(ctx('admin'), rvId, { leaderIds: ['L1'] });
    for (const id of IDS) {
      const r = await svc.addRider(ctx('admin'), { studentId: id, newAddress: { address: `1 ${id} St, Carina`, placeId: `fake:${id}` } });
      await svc.moveRider(ctx('admin'), r.id, { runVehicleId: rvId });
    }
    for (const role of [...STRIPPED, ...KEEP].filter((r) => r !== 'leader')) { // a Student leader has no My car (no bus:use)
      const stops = (await svc.myCar(ctx(role))).stops;
      expectStrip(role, stops.map((s) => ({ ...s, id: s.studentId! })), ['mobile']);
    }
  });
});

describe('R1 makeDnc cache', () => {
  it('reads the roster once per 60 s (in-flight shared), then again', async () => {
    vi.useFakeTimers();
    try {
      const roster = vi.fn(async () => ROSTER);
      const dnc = makeDnc({ link: { roster } });
      await Promise.all([dnc.forActor(actor('quad')), dnc.forActor(actor('admin'))]);
      expect(roster).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(61_000);
      await dnc.forActor(actor('quad'));
      expect(roster).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  it('a failed roster read fails closed and is not cached', async () => {
    let fail = true;
    const dnc = makeDnc({ link: { roster: async () => { if (fail) throw new Error('db down'); return ROSTER; } } });
    await expect(dnc.forActor(actor('quad'))).rejects.toThrow('db down');
    fail = false;
    const mark = await dnc.forActor(actor('quad'));
    expect(mark({ mobile: '0400' }, 'sC01')).toEqual({ mobile: null, dnc: true, contact: 'dnc' });
  });
});

describe('R1 review H1: the unused PATCH /students/:id/at-risk is gone', () => {
  it('no route writes a student except the admin/oversight student:write ones', async () => {
    const { buildContainer } = await import('../container');
    const { buildRoutes } = await import('../api/http/router');
    const { services } = await buildContainer();
    const writes = buildRoutes(services).filter((r) => r.method !== 'GET' && /^\/students\//.test(r.path)).map((r) => `${r.method} ${r.path}`);
    // It returned the raw Student (DNC phones included) to leader/grade/quad with no scope check.
    expect(writes).not.toContain('PATCH /students/:id/at-risk');
    expect(writes.sort()).toEqual(['DELETE /students/:id', 'PATCH /students/:id', 'POST /students/:id/ungraduate', 'POST /students/off-roster/graduate'] /* r25 + off-roster: admin:manage only */);
   }, 30_000); // a cold buildContainer import takes over 5 s on this PC
});

describe('resilience H3: a known DO NOT CONTACT is sticky', () => {
  it('stickyConsent: only a readable flag replaces a known DNC', async () => {
    const { stickyConsent } = await import('../core/link-contract');
    expect(stickyConsent('contact', 'unknown')).toBe('contact');
    expect(stickyConsent('all', undefined)).toBe('all');
    expect(stickyConsent('contact', 'ok')).toBe('ok');
    expect(stickyConsent('ok', 'unknown')).toBe('unknown');
    expect(stickyConsent(null, 'contact')).toBe('contact');
  });
  it('the in-memory roster push keeps a DNC through an unknown read and clears it on ok', async () => {
    const { InMemoryLinkRepository } = await import('../repositories/in-memory/link.repository');
    const repo = new InMemoryLinkRepository();
    const push = (consent: any, t: string) => repo.replaceMirror('roster', [{ personId: 'p1', firstName: 'A', lastName: 'B', gender: 'female', grade: 9, kind: 'student', consent }], { takenAt: t, consoleId: 'c1' });
    await push('contact', '2026-10-15T01:00:00.000Z');
    await push('unknown', '2026-10-15T02:00:00.000Z');
    expect((await repo.roster())[0]!.consent).toBe('contact');
    await push(undefined, '2026-10-15T03:00:00.000Z');
    expect((await repo.roster())[0]!.consent).toBe('contact');
    await push('ok', '2026-10-15T04:00:00.000Z');
    expect((await repo.roster())[0]!.consent).toBe('ok');
  });
});

// ---- L2 T15b: contact state per student, name-key fail closed, the phone gate on list and get (design 1.2-1.4) ----
describe('L2 contact state through makeDnc', () => {
  const NP = 'NP Youth';
  const stu = (id: string, firstName: string, lastName: string, grade = 9): Student => ({ ...student(id, firstName), lastName, grade });
  const rr = (studentId: string | null, over: Partial<LinkRosterRow> = {}): LinkRosterRow => ({
    personId: 'p-' + (studentId ?? over.firstName), firstName: 'X', lastName: 'Y', gender: 'female', grade: 9, kind: 'student', active: true,
    studentId, match: studentId ? 'auto' : 'none', updatedAt: T0, consent: 'ok', ...over });
  const flow = (personId: string, due: string) => ({ rowId: 'r-' + personId, flowId: 'f1', flowName: NP + ' 2026', stepId: 's0', stepName: '0 New',
    stepOrder: 0, personId, name: 'X', due, assignedTo: '', grade: 9, gender: 'female' as const, mobile: null, mobileIsParent: false });
  async function deps(o: { students: Student[]; roster: LinkRosterRow[]; flows?: ReturnType<typeof flow>[]; consentRows?: { key: string; status: string }[]; cfg?: object }) {
    const students = new InMemoryStudentRepository(); const settings = new InMemorySettingsRepository();
    await Promise.all([students.init(), settings.init()]);
    for (const s of o.students) await students.save(s);
    await settings.updateSettings({ ministryConfig: mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { elvanto: { peopleFlowPrefix: NP }, ...o.cfg } as any) });
    const link = { roster: async () => o.roster, flows: async () => (o.flows ?? []) as any };
    const intake = { rows: async () => (o.consentRows ?? []) as any };
    return { link, intake, students, settings };
  }
  const phonesOf = async (dnc: ReturnType<typeof makeDnc>, role: string, id: string) => (await dnc.forActor(actor(role)))({ mobile: '0400 000 001', parentPhone: '0400 000 002' }, id);

  it('assumed shows numbers to a scoped leader', async () => {
    const dnc = makeDnc(await deps({ students: [stu('s1', 'Sam', 'Sample')], roster: [rr('s1', { consent: 'unknown', notReceivedOn: '2026-02-01' })] }));
    expect(await phonesOf(dnc, 'quad', 's1')).toMatchObject({ contact: 'assumed', dnc: false, mobile: '0400 000 001', parentPhone: '0400 000 002' });
  });
  it('waiting (a flow row whose Friday is ahead) hides numbers from a scoped leader; after that Friday with the row done they show', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-02T00:00:00.000Z')); // Wed 10:00 Brisbane; due Mon 30 Nov -> consent Friday 4 Dec
      let d = await deps({ students: [stu('s1', 'Sam', 'Sample')], roster: [rr('s1', { personId: 'pW', consent: 'unknown' })], flows: [flow('pW', '2026-11-30')] });
      let dnc = makeDnc(d);
      expect(await phonesOf(dnc, 'quad', 's1')).toMatchObject({ contact: 'waiting', mobile: null, parentPhone: null });
      expect(await phonesOf(dnc, 'admin', 's1')).toMatchObject({ contact: 'waiting', mobile: '0400 000 001' });
      expect(await dnc.contact('s1')).toMatchObject({ state: 'waiting', until: '2026-12-04' });
      vi.setSystemTime(new Date('2026-12-05T00:00:00.000Z'));
      d = await deps({ students: [stu('s1', 'Sam', 'Sample')], roster: [rr('s1', { personId: 'pW', consent: 'ok' })], flows: [flow('pW', '2026-11-30')], consentRows: [{ key: 'pW', status: 'done' }] });
      dnc = makeDnc(d);
      expect(await phonesOf(dnc, 'quad', 's1')).toMatchObject({ contact: 'ok', mobile: '0400 000 001' });
      expect((await dnc.contact('s1')).until).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it('hideUnmarkedPhones hides an unmarked student from a scoped leader; admin still sees them', async () => {
    const d = await deps({ students: [stu('s1', 'Sam', 'Sample')], roster: [], cfg: { hideUnmarkedPhones: true } });
    const dnc = makeDnc(d);
    expect(await phonesOf(dnc, 'leader', 's1')).toMatchObject({ contact: 'unmarked', mobile: null, parentPhone: null });
    expect(await phonesOf(dnc, 'admin', 's1')).toMatchObject({ mobile: '0400 000 001' });
    expect(await phonesOf(makeDnc(await deps({ students: [stu('s1', 'Sam', 'Sample')], roster: [] })), 'leader', 's1')).toMatchObject({ mobile: '0400 000 001' });
  });
  it('name key: an unmatched student hit by an inactive or ignored DNC row is dnc byName; namesakes both; a matched student is not hit', async () => {
    const d = await deps({
      students: [stu('s1', 'Sam', 'Sample'), stu('s2', 'Sam', 'Sample', 10), stu('s3', 'Dee', 'Dummyton'), stu('s4', 'Cody', 'Codeman')],
      roster: [rr(null, { personId: 'pA', firstName: 'SAM', lastName: 'Sample', consent: 'all', active: false }),
        rr(null, { personId: 'pB', firstName: 'Dee', lastName: 'Dummyton', consent: 'contact', match: 'ignored' }),
        rr('s4', { personId: 'pC', firstName: 'Cody', lastName: 'Codeman', consent: 'ok' }),
        rr(null, { personId: 'pD', firstName: 'Cody', lastName: 'Codeman', consent: 'all' })],
    });
    const dnc = makeDnc(d);
    for (const id of ['s1', 's2', 's3']) expect(await dnc.contact(id), id).toMatchObject({ state: 'dnc', byName: true });
    expect(await dnc.contact('s4')).toMatchObject({ state: 'ok', byName: false });
    expect([...await dnc.ids()].sort()).toEqual(['s1', 's2', 's3']);
    expect(await phonesOf(dnc, 'quad', 's1')).toMatchObject({ dnc: true, mobile: null });
  });
  it('W0: both rematchRoster paths (push and reconcile) read through the new ids()', async () => {
    const { InMemoryLinkRepository } = await import('../repositories/in-memory/link.repository');
    const { rematchRoster } = await import('../services/sync.service');
    const link = new InMemoryLinkRepository(); const students = new InMemoryStudentRepository(); await students.init();
    await students.save(stu('s1', 'Sam', 'Sample'));
    await link.replaceMirror('roster', [{ personId: 'pA', firstName: 'Sam', lastName: 'Sample', gender: 'male', grade: 11, kind: 'student', consent: 'all' }], { takenAt: '2026-12-01T00:00:00.000Z', consoleId: 'c1' });
    await rematchRoster(link, students); // gender/grade disagree: no auto match, so only the name key marks s1
    expect((await link.roster())[0]!.studentId).toBeNull();
    expect((await makeDnc({ link, students }).ids()).has('s1')).toBe(true);
    await link.setMatches([{ personId: 'pA', studentId: 's1', match: 'manual' }]);
    expect((await makeDnc({ link, students }).contact('s1'))).toMatchObject({ state: 'dnc', byName: false });
  });
  it('F-01: no student:read:sensitive = no numbers for an ok student; a quad crossGrade list hides numbers outside its grades', async () => {
    const d = await deps({ students: [stu('s1', 'Sam', 'Sample'), stu('s2', 'Dee', 'Dummyton', 12)], roster: [rr('s1'), rr('s2')] });
    const dnc = makeDnc(d);
    const bare = { ...actor('quad'), role: 'guest' } as unknown as Actor;
    expect((await dnc.forActor(bare))({ mobile: '0400 000 001' }, 's1', { grade: 9 })).toMatchObject({ contact: 'ok', mobile: null });
    expect(await dnc.phonesFor(bare, { id: 's1', grade: 9 })).toBe(false);
    const svc = makeStudentService(d.students, d.settings, undefined, undefined, dnc);
    const list = await svc.list(actor('quad'), { crossGrade: true });
    expect(list.find((s) => s.id === 's2')).toMatchObject({ mobile: null, parentPhone: null });
    expect(list.find((s) => s.id === 's1')!.mobile).toMatch(/^04/);
    expect((await svc.get(actor('quad'), 's1')).mobile).toMatch(/^04/);
  });
  for (const broken of ['flows', 'intake', 'settings'] as const) {
    it(`F-08: a failing ${broken} read fails closed (forActor and contact reject) and is not cached`, async () => {
      const d = await deps({ students: [stu('s1', 'Sam', 'Sample')], roster: [rr('s1')] });
      let fail = true;
      const boom = <T>(ok: () => Promise<T>) => async () => { if (fail) throw new Error('db down'); return ok(); };
      const dnc = makeDnc({ ...d, link: broken === 'flows' ? { ...d.link, flows: boom(d.link.flows) } : d.link,
        intake: broken === 'intake' ? { rows: boom(d.intake.rows) as any } : d.intake,
        settings: broken === 'settings' ? { getSettings: boom(() => d.settings.getSettings()) } : d.settings });
      await expect(dnc.forActor(actor('quad'))).rejects.toThrow('db down');
      await expect(dnc.contact('s1')).rejects.toThrow('db down');
      fail = false;
      expect(await phonesOf(dnc, 'quad', 's1')).toMatchObject({ contact: 'ok', mobile: '0400 000 001' });
    });
  }
  it('L2 T23: quad oversight keeps a dnc student in its quad (no scope), not the other gender; an unknown id is never keep', async () => {
    const boy = { ...stu('sB', 'Sam', 'Sample'), gender: 'male' as const }, girl = { ...stu('sG', 'Sue', 'Sample'), gender: 'female' as const };
    const dnc = makeDnc(await deps({ students: [boy, girl], roster: [rr('sB', { consent: 'all' }), rr('sG', { consent: 'all' }), rr('sGone', { consent: 'all' })] }));
    const ov = { ...actor('oversight'), quad: 'b79', gender: 'male' } as unknown as Actor;
    const mark = await dnc.forActor(ov);
    const p = { mobile: '0400 000 001', parentPhone: '0400 000 002' };
    expect(mark(p, 'sB')).toMatchObject({ dnc: true, mobile: '0400 000 001', elvantoId: 'p-sB' });
    expect(mark(p, 'sG')).toMatchObject({ dnc: true, mobile: null, parentPhone: null });
    expect(mark(p, 'sGone')).toMatchObject({ mobile: null });
    expect('elvantoId' in mark(p, 'sGone')).toBe(false);
    expect(await dnc.phonesFor(ov, { id: 'sB', grade: 9, gender: 'male' })).toBe(true);
    expect(await dnc.phonesFor(ov, { id: 'sG', grade: 9, gender: 'female' })).toBe(false);
    expect((await dnc.forActor(actor('admin')))(p, 'sGone')).toMatchObject({ mobile: null }); // admin too: an id load() does not know is never keep
  });
  it('F-14: elvantoId only for keep', async () => {
    const dnc = makeDnc(await deps({ students: [stu('s1', 'Sam', 'Sample')], roster: [rr('s1', { personId: 'pK' })] }));
    expect(await phonesOf(dnc, 'admin', 's1')).toMatchObject({ elvantoId: 'pK' });
    expect('elvantoId' in await phonesOf(dnc, 'quad', 's1')).toBe(false);
    const svc = makeStudentService((await deps({ students: [stu('s1', 'Sam', 'Sample')], roster: [] })).students, undefined, undefined, undefined, dnc);
    expect('elvantoId' in (await svc.get(actor('quad'), 's1'))).toBe(false);
  });
});
