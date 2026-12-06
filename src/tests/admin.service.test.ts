import { describe, it, expect } from 'vitest';
import { makeAdminService } from '../services/admin.service';
import { InMemoryNewPersonRepository } from '../repositories/in-memory/new-person.repository';
import { InMemoryNoticeRepository } from '../repositories/in-memory';
import { feedNotice } from '../core/entities/notice';
import {
  InMemoryUserRepository,
  InMemoryStudentRepository,
  InMemoryLeaderRepository,
  InMemoryConnectionRepository,
  InMemoryServiceSessionRepository,
  InMemoryServiceAttendanceRepository,
  InMemoryLifegroupRepository,
  InMemoryLifegroupWeekRepository,
  InMemoryLifegroupAttendanceRepository,
  InMemoryImportRepository,
  InMemoryAuditRepository,
  InMemoryConnectionAuditRepository,
  InMemoryLinkRepository,
} from '../repositories/in-memory';
import type { Actor } from '../core/entities/user';
import { BadRequestError, ForbiddenError } from '../core/errors/app-error';

function actor(role: string): Actor {
  return { id: 'a-test', role: role as any, displayName: 'Test', grade: null as any, quad: null as any };
}

const ADMIN = actor('admin');
const OVERSIGHT = actor('oversight');
const CONFIRM = 'I understand this cannot be undone';

async function buildService() {
  const users = new InMemoryUserRepository();
  const students = new InMemoryStudentRepository();
  const leaders = new InMemoryLeaderRepository();
  const connections = new InMemoryConnectionRepository();
  const serviceSessions = new InMemoryServiceSessionRepository();
  const serviceAttendance = new InMemoryServiceAttendanceRepository();
  const lifegroups = new InMemoryLifegroupRepository();
  const lifegroupWeeks = new InMemoryLifegroupWeekRepository();
  const lifegroupAttendance = new InMemoryLifegroupAttendanceRepository();
  const imports = new InMemoryImportRepository();
  const audit = new InMemoryAuditRepository();
  const connectionAudits = new InMemoryConnectionAuditRepository();
  await Promise.all([
    users.init(), students.init(), leaders.init(), connections.init(),
    serviceSessions.init(), serviceAttendance.init(), lifegroups.init(),
    lifegroupWeeks.init(), lifegroupAttendance.init(), imports.init(),
    audit.init(), connectionAudits.init(),
  ]);

  await connectionAudits.save({
    id: '2026', year: 2026, label: '2026 (year-to-date)',
    uploadedBy: 'Test', uploadedAt: new Date().toISOString(),
    snapshot: {
      generatedAt: new Date().toISOString(), dataStartDate: null, dataEndDate: null,
      terms: [], students: [], perTerm: {}, lgStatsByTerm: {},
      uploads: { team: [], connect: [], decision: [], flows: [] },
    },
  });

  await students.save({
    id: 's1', firstName: 'Alice', lastName: 'Smith', gender: 'female', grade: 9,
    quad: 'g79', mobile: null, parentPhone: null, dateOfBirth: null,
    svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0,
    prevSvcAttended: 0, prevSvcTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0,
    atRiskStatus: 'new', dataSource: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });

  const newPeople = new InMemoryNewPersonRepository(), notices = new InMemoryNoticeRepository();
  // Mirrors prod: link_created_students.student_id cascades on a student delete (0042).
  const link = new InMemoryLinkRepository({ studentExists: async (id) => !!(await students.findById(id)) });
  const svc = makeAdminService(
    students, leaders, connections, serviceSessions, serviceAttendance,
    lifegroups, lifegroupWeeks, lifegroupAttendance, imports, audit, connectionAudits, link, { repo: newPeople, notices },
  );
  return { svc, students, connectionAudits, link, newPeople, notices };
}

describe('Admin Service — wipe guard', () => {
  it('reset without force/confirmWipe throws BadRequestError and touches no data', async () => {
    const { svc, students } = await buildService();
    await expect(svc.reset(ADMIN)).rejects.toBeInstanceOf(BadRequestError);
    expect((await students.findAll()).length).toBe(1);
  });

  it('reset with force:true but wrong confirmWipe throws BadRequestError', async () => {
    const { svc, students } = await buildService();
    await expect(svc.reset(ADMIN, { force: true, confirmWipe: 'nope' })).rejects.toBeInstanceOf(BadRequestError);
    expect((await students.findAll()).length).toBe(1);
  });

  it('reset with force:true + correct confirmWipe wipes data', async () => {
    const { svc, students } = await buildService();
    await svc.reset(ADMIN, { force: true, confirmWipe: CONFIRM });
    expect((await students.findAll()).length).toBe(0);
  });

  it('reset also wipes connection_audits so no student data remains anywhere', async () => {
    const { svc, connectionAudits } = await buildService();
    expect((await connectionAudits.findAll()).length).toBe(1);
    await svc.reset(ADMIN, { force: true, confirmWipe: CONFIRM });
    expect((await connectionAudits.findAll()).length).toBe(0);
  });

  it('IA-115: Full Reset leaves no new_people rows and no new person feed rows', async () => {
    const { svc, newPeople, notices } = await buildService();
    const id = '00000000-0000-4000-8000-00000000000a', now = new Date();
    await newPeople.upsert({ id, firstName: 'Avery', grade: 8, gender: 'female', nameKey: 'k', createdBy: 'u', createdAt: now.toISOString(), sentAt: now.toISOString(),
      personId: null, studentId: null, matchedAt: null, returning: false, nudgedAt: null });
    await newPeople.saveLeader({ newPersonId: id, leaderId: 'L1', how: 'accept', byUser: 'u', byRole: 'quad', createdAt: now.toISOString(), letGoAt: null, connectedAt: null });
    await notices.add(feedNotice({ kind: 'newp', key: id, ref: id, recipients: ['g79'], title: 'New person', body: 'Avery, Grade 8' }, now));
    await svc.reset(ADMIN, { force: true, confirmWipe: CONFIRM });
    expect(await newPeople.findAll()).toEqual([]);
    expect(await newPeople.leadersOf([id])).toEqual([]);
    expect(await notices.findSince('2000-01-01')).toEqual([]);
  });

  it('reset also wipes connection_audit_sources (spec 2026-10-22 §5.1)', async () => {
    const { svc, connectionAudits } = await buildService();
    await connectionAudits.saveSource({ year: 2026, source: 'service', headers: ['First Name'], rows: [['Alex']], rowCount: 1,
      takenAt: '2026-10-23T11:00:00.000Z', exportedAt: '2026-10-23T11:00:00.000Z', fedAt: '2026-10-23T11:05:00.000Z', fedBy: 'console',
      lastFailedAt: null, lastFailReason: null });
    await svc.reset(ADMIN, { force: true, confirmWipe: CONFIRM });
    expect(await connectionAudits.sources(2026)).toEqual([]);
  });

  it('clearServiceGroupData without force/confirmWipe throws BadRequestError and touches no data', async () => {
    const { svc, students } = await buildService();
    await expect(svc.clearServiceGroupData(ADMIN)).rejects.toBeInstanceOf(BadRequestError);
    const [s] = await students.findAll();
    expect(s?.atRiskStatus).toBe('new');
  });

  it('clearServiceGroupData with force:true + correct confirmWipe resets student aggregates', async () => {
    const { svc, students } = await buildService();
    await svc.clearServiceGroupData(ADMIN, { force: true, confirmWipe: CONFIRM });
    const [s] = await students.findAll();
    expect(s).toBeTruthy();
    expect(s?.svcAttended).toBe(0);
  });

  it('non-admin actor is still rejected regardless of force/confirmWipe', async () => {
    const { svc } = await buildService();
    await expect(svc.reset(OVERSIGHT, { force: true, confirmWipe: CONFIRM })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

// L6 T2 (AD-B1): a Full Reset deletes every student, so no roster row may still point at one.
describe('Admin Service — Full Reset releases Elvanto matches', () => {
  const person = (personId: string) => ({ personId, firstName: 'Sample', lastName: 'Dummyton', gender: 'female' as const, grade: 9, kind: 'student' as const });
  it('Full Reset clears roster matches', async () => {
    const { svc, link } = await buildService();
    await link.addRoster([person('p1'), person('p2')]);
    await link.setMatches([{ personId: 'p1', studentId: 's1', match: 'manual' }]);
    await link.claimCreate('p1'); await link.settleCreate('p1', 's1');
    expect(await link.claimCreate('p1')).toBe(false);
    await svc.reset(ADMIN, { force: true, confirmWipe: CONFIRM });
    const rows = await link.roster();
    expect(rows.every((r) => r.studentId === null && r.match === 'none')).toBe(true);
    expect(await link.claimCreate('p1')).toBe(true);
  });
  it('an empty roster calls setMatches zero times', async () => {
    const { svc, link } = await buildService();
    let n = 0;
    const real = link.setMatches.bind(link);
    link.setMatches = async (c) => { n++; return real(c); };
    await svc.reset(ADMIN, { force: true, confirmWipe: CONFIRM });
    expect(n).toBe(0);
  });
});

describe('IA-115 order on Postgres', () => {
  it('Full Reset clears new-people feed rows BEFORE wipeData (its students cascade empties new_people, so findAll after it finds nothing)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(require('node:path').join(__dirname, '..', 'services', 'admin.service.ts'), 'utf8');
    const reset = src.slice(src.indexOf('async reset(actor, opts)'));
    expect(reset.indexOf('newPeople.repo.deleteAll()')).toBeGreaterThan(-1);
    expect(reset.indexOf('newPeople.repo.deleteAll()')).toBeLessThan(reset.indexOf('await wipeData({ includeLeaders: true })'));
  });
});
