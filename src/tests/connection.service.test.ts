import { describe, it, expect, beforeEach } from 'vitest';
import { makeConnectionService } from '../services/connection.service';
import { makeStudentService } from '../services/student.service';
import { makeLeaderService } from '../services/leader.service';
import {
  InMemoryStudentRepository,
  InMemoryLeaderRepository,
  InMemoryConnectionRepository,
  InMemorySettingsRepository,
} from '../repositories/in-memory';
import type { Actor } from '../core/entities/user';
import { BadRequestError, ForbiddenError, ConflictError } from '../core/errors/app-error';

function actor(role: string, opts: { grade?: number; quad?: string; gender?: 'male' | 'female' } = {}): Actor {
  return { id: 'a-test', role: role as any, displayName: 'Test', grade: (opts.grade ?? null) as any, quad: (opts.quad ?? null) as any, gender: opts.gender ?? null };
}

const ADMIN = actor('admin');
const G79 = actor('quad', { quad: 'g79' });

async function buildServices() {
  const studentRepo = new InMemoryStudentRepository();
  const leaderRepo = new InMemoryLeaderRepository();
  const connRepo = new InMemoryConnectionRepository();
  const settingsRepo = new InMemorySettingsRepository();
  await studentRepo.init();
  await leaderRepo.init();
  await connRepo.init();
  await settingsRepo.init();

  const studentSvc = makeStudentService(studentRepo);
  const leaderSvc = makeLeaderService(leaderRepo);
  const connSvc = makeConnectionService(connRepo, studentRepo, leaderRepo, settingsRepo);

  // Seed a student in grade 9 female
  const student = await studentSvc.create(ADMIN, {
    firstName: 'Alice', lastName: 'Smith', gender: 'female', grade: 9,
  });
  // Seed a student in grade 8 female (for cross-grade test)
  const student2 = await studentSvc.create(ADMIN, {
    firstName: 'Beth', lastName: 'Jones', gender: 'female', grade: 8,
  });
  // Seed a student grade 9 male
  const student3 = await studentSvc.create(ADMIN, {
    firstName: 'Carlos', lastName: 'Lee', gender: 'male', grade: 9,
  });
  // Seed a female leader
  const leaderF = await leaderSvc.create(ADMIN, {
    fullName: 'Emma Leader', gender: 'female', grades: [9],
  });
  // Seed a male leader
  const leaderM = await leaderSvc.create(ADMIN, {
    fullName: 'James Leader', gender: 'male', grades: [9],
  });

  return { studentSvc, leaderSvc, connSvc, student, student2, student3, leaderF, leaderM };
}

describe('Connection Service', () => {
  // leaderSummary must carry dateOfBirth so My Students shows it without a
  // separate, role-scoped /students lookup (which misses cross-grade students).
  it('leaderSummary includes dateOfBirth for connected students', async () => {
    const { connSvc, studentSvc, leaderSvc } = await buildServices();
    const stud = await studentSvc.create(ADMIN, {
      firstName: 'Dee', lastName: 'Bee', gender: 'female', grade: 9, dateOfBirth: '2009-05-05',
    });
    const leader = await leaderSvc.create(ADMIN, { fullName: 'Lead Er', gender: 'female', grades: [9] });
    await connSvc.assign(ADMIN, { studentId: stud.id, leaderId: leader.id });
    const summary = await connSvc.leaderSummary(ADMIN, leader.id);
    const row = summary.students.find((s) => s.id === stud.id);
    expect(row?.dateOfBirth).toBe('2009-05-05');
  });

  // Connect Setup's "Export" button — grouped by leader, own grade/gender per
  // row (not the leader's), plus DOB/mobile/parent mobile for leader visibility.
  it('exportCsv carries per-row leader + student details, sorted by leader then student name', async () => {
    const { connSvc, studentSvc, leaderSvc } = await buildServices();
    const stud = await studentSvc.create(ADMIN, {
      firstName: 'Zoe', lastName: 'Adams', gender: 'female', grade: 9,
      dateOfBirth: '2009-05-05', mobile: '0412 345 678', parentPhone: '0423 456 789',
    });
    const leader = await leaderSvc.create(ADMIN, { fullName: 'Priya Leader', gender: 'female', grades: [9, 10] });
    await connSvc.assign(ADMIN, { studentId: stud.id, leaderId: leader.id });

    const rows = await connSvc.exportCsv(ADMIN);
    const row = rows.find((r) => r.studentName === 'Zoe Adams');
    expect(row).toMatchObject({
      leaderName: 'Priya Leader',
      leaderGrade: '9; 10',
      leaderGender: 'female',
      studentGrade: 9,
      studentGender: 'female',
      dateOfBirth: '2009-05-05',
      mobile: '0412 345 678',
      parentPhone: '0423 456 789',
    });
    expect(row).not.toHaveProperty('svcAttended');
    expect(row).not.toHaveProperty('grpAttended');
  });

  // TC23 — admin can connect any student to any leader
  it('TC23: admin can connect', async () => {
    const { connSvc, student, leaderF } = await buildServices();
    const conn = await connSvc.assign(ADMIN, { studentId: student.id, leaderId: leaderF.id });
    expect(conn.studentId).toBe(student.id);
    expect(conn.leaderId).toBe(leaderF.id);
  });

  // TC24 — grade login can connect own-grade student to same-gender leader

  // TC25 — cross-grade connection allowed when genders match

  // TC26 — cross-grade connection rejected when genders mismatch

  // TC27 — duplicate connection is rejected
  it('TC27: duplicate connection rejected', async () => {
    const { connSvc, student, leaderF } = await buildServices();
    await connSvc.assign(ADMIN, { studentId: student.id, leaderId: leaderF.id });
    await expect(connSvc.assign(ADMIN, { studentId: student.id, leaderId: leaderF.id }))
      .rejects.toThrow(ConflictError);
  });

  // TC28 — unassign removes connection
  it('TC28: unassign removes connection', async () => {
    const { connSvc, student, leaderF } = await buildServices();
    await connSvc.assign(ADMIN, { studentId: student.id, leaderId: leaderF.id });
    await connSvc.unassign(ADMIN, student.id, leaderF.id);
    const remaining = await connSvc.listByStudent(ADMIN, student.id);
    expect(remaining).toHaveLength(0);
  });

  // TC29 — quad login cannot write connections (no connection:write)
  // Note: quad DOES have connection:write per spec, so this should succeed
  it('TC29: quad can connect students in their scope', async () => {
    const { connSvc, student, leaderF } = await buildServices();
    // student is female grade 9 — in g79 scope? No — g79 is grades 7-9. Let's verify.
    const conn = await connSvc.assign(G79, { studentId: student.id, leaderId: leaderF.id });
    expect(conn).toBeDefined();
  });

  // TC30 — leader summary returns correct students
  it('TC30: leaderSummary returns assigned students', async () => {
    const { connSvc, student, student3, leaderF, leaderM } = await buildServices();
    await connSvc.assign(ADMIN, { studentId: student.id, leaderId: leaderF.id });
    await connSvc.assign(ADMIN, { studentId: student3.id, leaderId: leaderM.id });
    const summary = await connSvc.leaderSummary(ADMIN, leaderF.id);
    expect(summary.students).toHaveLength(1);
    expect(summary.students[0]?.fullName).toBe('Alice Smith');
  });
});

describe('F3 (review 2026-10-16): listByStudent is scoped like GET /students/:id', () => {
  it('quad login: other bracket 403, own bracket ok; oversight any', async () => {
    const { connSvc, studentSvc, leaderSvc, student } = await buildServices();
    const senior = await studentSvc.create(ADMIN, { firstName: 'Sen', lastName: 'Ior', gender: 'female', grade: 11 });
    const lead = await leaderSvc.create(ADMIN, { fullName: 'Any', gender: 'female', grades: [9, 11] });
    await connSvc.assign(ADMIN, { studentId: senior.id, leaderId: lead.id });
    await connSvc.assign(ADMIN, { studentId: student.id, leaderId: lead.id });
    await expect(connSvc.listByStudent(G79, senior.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await connSvc.listByStudent(G79, student.id)).toHaveLength(1);
    expect(await connSvc.listByStudent(actor('oversight'), senior.id)).toHaveLength(1);
  });
});

describe('BK-B1: a quad login connects and removes in its own quad only', () => {
  const OVERSIGHT = actor('oversight');
  async function seniors() {
    const b = await buildServices();
    const boy = await b.studentSvc.create(ADMIN, { firstName: 'Sam', lastName: 'Dummyton', gender: 'male', grade: 11 });
    const guy = await b.leaderSvc.create(ADMIN, { fullName: 'Codeman Leader', gender: 'male', grades: [11] });
    return { ...b, boy, guy };
  }
  it('BK-B1: a quad cannot connect outside its quad', async () => {
    const { connSvc, boy, guy } = await seniors();
    await expect(connSvc.assign(G79, { studentId: boy.id, leaderId: guy.id })).rejects.toBeInstanceOf(ForbiddenError);
  });
  it('BK-B1: a quad cannot remove a connection outside its quad', async () => {
    const { connSvc, boy, guy } = await seniors();
    await connSvc.assign(ADMIN, { studentId: boy.id, leaderId: guy.id });
    await expect(connSvc.unassign(G79, boy.id, guy.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await connSvc.listByStudent(ADMIN, boy.id)).some((c) => c.leaderId === guy.id)).toBe(true);
  });
  it('BK-B1: an in-quad pair and an oversight login still connect and remove', async () => {
    const { connSvc, student, leaderF, boy, guy } = await seniors();
    await connSvc.assign(G79, { studentId: student.id, leaderId: leaderF.id });
    await connSvc.unassign(G79, student.id, leaderF.id);
    await connSvc.assign(OVERSIGHT, { studentId: boy.id, leaderId: guy.id });
    await connSvc.unassign(OVERSIGHT, boy.id, guy.id);
  });
  it('BK-B1: a quad with an in-quad student but an out-of-quad leader is refused', async () => {
    const { connSvc, student, guy } = await seniors();
    await expect(connSvc.assign(G79, { studentId: student.id, leaderId: guy.id })).rejects.toBeInstanceOf(ForbiddenError);
  });
});
