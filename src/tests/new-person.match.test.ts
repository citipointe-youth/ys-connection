// L5 T7 (high risk, per-task reviewed): match new people to roster students and hand over connections (L5-design 5.6, 5.7, IA-101).
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeNewPersonService } from '../services/new-person.service';
import { makeSyncService } from '../services/sync.service';
import { nameKeyHash, planMatches } from '../services/new-person-rules';
import { InMemoryNewPersonRepository } from '../repositories/in-memory/new-person.repository';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import {
  InMemoryConnectionRepository, InMemoryLeaderRepository, InMemoryNoticeRepository, InMemorySettingsRepository, InMemoryStudentRepository,
  InMemoryUserRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { RateLimiter } from '../utils/rate-limiter';
import type { NewPerson } from '../core/entities/new-person';
import type { LinkRosterRow } from '../core/link-types';
import type { Actor } from '../core/entities/user';
import type { Leader } from '../core/entities/leader';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const R1 = u(1), R2 = u(2), P1 = u(101), P2 = u(102), P3 = u(103), S1 = u(201), S2 = u(202);
const NOW = new Date('2026-12-04T09:00:00Z'); // Fri 19:00 Brisbane
const OLD = '2026-01-01T00:00:00.000Z', LATER = '2026-12-05T00:00:00.000Z';
const QG79: Actor = { id: 'u-qg79', role: 'quad', displayName: 'Q', grade: null, quad: 'g79' };
const ADMIN: Actor = { id: 'u-admin', role: 'admin', displayName: 'A', grade: null, quad: null };
const OALL: Actor = { id: 'u-oall', role: 'oversight', displayName: 'O', grade: null, quad: null };

const rec = (o: Partial<NewPerson> = {}): NewPerson => ({ id: R1, firstName: 'Avery', grade: 8, gender: 'f', nameKey: nameKeyHash('Avery', 'Sample'),
  createdBy: QG79.id, createdAt: NOW.toISOString(), sentAt: NOW.toISOString(), personId: null, studentId: null, matchedAt: null,
  returning: false, nudgedAt: null, ...o });
const row = (o: Partial<LinkRosterRow> = {}): LinkRosterRow => ({ personId: P1, firstName: 'Avery', lastName: 'Sample', gender: 'female', grade: 8,
  kind: 'student', active: true, studentId: null, match: 'none', updatedAt: OLD, ...o } as LinkRosterRow);

describe('L5 T7 planMatches', () => {
  it('one candidate: the person, then its student', () => {
    expect(planMatches([rec()], [row()], [], new Set())).toEqual([{ id: R1, personId: P1 }]);
    expect(planMatches([rec()], [row({ studentId: S1 })], [{ id: S1, createdAt: LATER }], new Set()))
      .toEqual([{ id: R1, personId: P1, studentId: S1, returning: false }]);
  });
  it('two same-name: the grade breaks the tie', () => {
    expect(planMatches([rec()], [row(), row({ personId: P2, grade: 9 })], [], new Set())).toEqual([{ id: R1, personId: P1 }]);
  });
  it('two same-name same-grade = no step (stays on the admin list)', () => {
    expect(planMatches([rec()], [row(), row({ personId: P2 })], [], new Set())).toEqual([]);
  });
  it('inactive and non-student rows are ignored', () => {
    expect(planMatches([rec()], [row({ active: false }), row({ personId: P2, kind: 'leader' }), row({ personId: P3 })], [], new Set()))
      .toEqual([{ id: R1, personId: P3 }]);
  });
  it('a gender misfit is ignored; a blank roster gender fits', () => {
    expect(planMatches([rec()], [row({ gender: 'male' })], [], new Set())).toEqual([]);
    expect(planMatches([rec()], [row({ gender: null })], [], new Set())).toEqual([{ id: R1, personId: P1 }]);
  });
  it('a person taken by another record is skipped', () => {
    expect(planMatches([rec()], [row()], [], new Set([P1]))).toEqual([]);
  });
  it('IA-101: a Yr 11 namesake (only candidate) for a Yr 8 record = no step', () => {
    expect(planMatches([rec()], [row({ grade: 11 })], [], new Set())).toEqual([]);
  });
  it('IA-101: a null-grade roster row still matches', () => {
    expect(planMatches([rec()], [row({ grade: null })], [], new Set())).toEqual([{ id: R1, personId: P1 }]);
  });
  it('two pending records with one name key: one step (taken grows in the loop)', () => {
    expect(planMatches([rec(), rec({ id: R2 })], [row()], [], new Set())).toEqual([{ id: R1, personId: P1 }]);
  });
  it('a record with no name key and no person makes no step; a found person needs no key', () => {
    expect(planMatches([rec({ nameKey: null, firstName: null })], [row()], [], new Set())).toEqual([]);
    expect(planMatches([rec({ nameKey: null, firstName: null, personId: P1 })], [row({ studentId: S1 })], [{ id: S1, createdAt: OLD }], new Set()))
      .toEqual([{ id: R1, studentId: S1, returning: true }]);
  });
  it('returning by createdAt: an older student is returning, a newer one is not', () => {
    const r = rec({ personId: P1 });
    expect(planMatches([r], [row({ studentId: S1 })], [{ id: S1, createdAt: OLD }], new Set())[0]!.returning).toBe(true);
    expect(planMatches([r], [row({ studentId: S1 })], [{ id: S1, createdAt: LATER }], new Set())[0]!.returning).toBe(false);
  });
  it('a roster student id with no student yet = no student step', () => {
    expect(planMatches([rec({ personId: P1 })], [row({ studentId: S1 })], [], new Set())).toEqual([]);
  });
});

const leader = (id: string): Leader => ({ id, fullName: `Sam ${id}`, gender: 'female', grades: [7, 8, 9], active: true,
  createdByGrade: null, smsTemplate: null, createdAt: OLD, updatedAt: OLD } as Leader);
const student = (id: string, first: string, createdAt: string) => ({ id, firstName: first, lastName: 'Sample', gender: 'female', grade: 8,
  quad: 'g79', mobile: null, parentPhone: null, dateOfBirth: null, svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0,
  prevSvcAttended: 0, prevSvcTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: null, dataSource: null, createdAt, updatedAt: createdAt });
const CONSOLE = u(601);
const push = (rows: unknown[]) => ({ takenAt: NOW.toISOString(), consoleId: CONSOLE, rows });

async function setup() {
  const settings = new InMemorySettingsRepository();
  await settings.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, newYouthForms: 'on', notices: 'on' } } } as any);
  const repo = new InMemoryNewPersonRepository(), notices = new InMemoryNoticeRepository(), leaders = new InMemoryLeaderRepository();
  const connections = new InMemoryConnectionRepository(), students = new InMemoryStudentRepository(), link = new InMemoryLinkRepository({ now: () => NOW });
  for (const l of [leader('L1'), leader('L2'), leader('L3')]) await leaders.save(l);
  const errorLog = { record: vi.fn(async () => {}) };
  const svc = makeNewPersonService({ repo, settings, leaders, connections, students, link, users: new InMemoryUserRepository(), dnc: { contact: async () => ({ state: 'unmarked' }) as never, forActor: async () => ((o: object) => o) as never }, serviceSessions: { findValid: async () => [] }, notices, alerts: { run: async () => ({}) as never }, errorLog,
    limiter: new RateLimiter(60, 3_600_000), now: () => NOW });
  /** A roster row for Avery Sample (grade 8, female), matched to student `sid` when given. */
  const seed = async (sid?: string, createdAt = OLD) => {
    await link.replaceMirror('roster', [{ personId: P1, firstName: 'Avery', lastName: 'Sample', gender: 'female', grade: 8, kind: 'student' }], push([]) as never);
    if (sid) { await students.save(student(sid, 'Avery', createdAt) as never); await link.setMatches([{ personId: P1, studentId: sid, match: 'auto' }]); }
  };
  return { svc, repo, connections, students, link, errorLog, seed };
}
const SENT = { id: R1, firstName: 'Avery', lastName: 'Sample', grade: 8, gender: 'f' as const, by: QG79.id };
const lrow = (leaderId: string, o: Record<string, unknown> = {}) => ({ newPersonId: R1, leaderId, how: 'accept' as const, byUser: QG79.id,
  byRole: 'quad', createdAt: NOW.toISOString(), letGoAt: null, connectedAt: null, ...o });

describe('L5 T7 rematch and hand-over', () => {
  it('onSent matches a returning person in the same call; name and key go in the same patch; card reads the student name', async () => {
    const h = await setup();
    await h.seed(S1);
    await h.svc.onSent(SENT);
    expect(await h.repo.findById(R1)).toMatchObject({ personId: P1, studentId: S1, returning: true, firstName: null, nameKey: null, matchedAt: NOW.toISOString() });
    await h.students.save({ ...student(S1, 'Ava', OLD) } as never); // the student's name now differs: the card follows the student
    const card = await h.svc.accept(QG79, R1, { leaderId: 'L1' });
    expect(card).toMatchObject({ firstName: 'Ava', state: 'matched', returning: true });
  });

  it('person found before the student exists, then the student step on the next run (not returning)', async () => {
    const h = await setup();
    await h.seed();
    await h.svc.onSent(SENT);
    expect(await h.repo.findById(R1)).toMatchObject({ personId: P1, studentId: null, nameKey: nameKeyHash('Avery', 'Sample') });
    await h.students.save(student(S1, 'Avery', LATER) as never);
    await h.link.setMatches([{ personId: P1, studentId: S1, match: 'manual' }]);
    await h.svc.rematch();
    expect(await h.repo.findById(R1)).toMatchObject({ studentId: S1, returning: false, firstName: null, nameKey: null });
  });

  it('hand-over: live rows only, assignedByRole = byRole, an existing pair is skipped (connectedAt null), idempotent', async () => {
    const h = await setup();
    await h.seed();
    await h.svc.onSent(SENT);
    await h.repo.saveLeader(lrow('L1'));
    await h.repo.saveLeader(lrow('L2', { how: 'assign', byRole: 'oversight' }));
    await h.repo.saveLeader(lrow('L3', { letGoAt: NOW.toISOString() }));
    await h.students.save(student(S1, 'Avery', LATER) as never);
    await h.connections.save({ id: u(900), studentId: S1, leaderId: 'L1', assignedByRole: 'admin', createdAt: OLD });
    await h.link.setMatches([{ personId: P1, studentId: S1, match: 'manual' }]);
    await h.svc.rematch();
    await h.svc.rematch();
    const cs = await h.connections.findByStudent(S1);
    expect(cs.map((c) => [c.leaderId, c.assignedByRole]).sort()).toEqual([['L1', 'admin'], ['L2', 'oversight']]);
    const rows = await h.repo.leadersOf([R1]);
    expect(rows.find((r) => r.leaderId === 'L1')!.connectedAt).toBeNull();
    expect(rows.find((r) => r.leaderId === 'L2')!.connectedAt).toBe(NOW.toISOString());
    expect(rows.find((r) => r.leaderId === 'L3')!.connectedAt).toBeNull();
  });

  it('accept and assign on a matched record hand over that one row', async () => {
    const h = await setup();
    await h.seed(S1);
    await h.svc.onSent(SENT);
    await h.svc.accept(QG79, R1, { leaderId: 'L1' });
    await h.svc.assign(OALL, R1, { leaderId: 'L2' });
    expect((await h.connections.findByStudent(S1)).map((c) => [c.leaderId, c.assignedByRole]).sort()).toEqual([['L1', 'quad'], ['L2', 'oversight']]);
  });

  it('rematch(loaded) makes no roster or student read; empty findPending makes no roster read', async () => {
    const h = await setup();
    const roster = vi.spyOn(h.link, 'roster'), all = vi.spyOn(h.students, 'findAllWithGraduated');
    await h.svc.rematch();
    expect(roster).not.toHaveBeenCalled();
    await h.repo.upsert(rec());
    await h.svc.rematch({ roster: [row({ studentId: S1 })], students: [{ id: S1, createdAt: OLD }] });
    expect(roster).not.toHaveBeenCalled();
    expect(all).not.toHaveBeenCalled();
    expect(await h.repo.findById(R1)).toMatchObject({ personId: P1, studentId: S1 });
  });

  it('rematch never throws: a failing read records a count-only code', async () => {
    const h = await setup();
    await h.repo.upsert(rec());
    vi.spyOn(h.link, 'roster').mockRejectedValue(new Error('down'));
    await expect(h.svc.rematch()).resolves.toBeUndefined();
    expect(h.errorLog.record).toHaveBeenCalledWith({ category: 'server', code: 'NEWP_MATCH_FAILED', route: 'new-people', count: 1 });
  });

  it('link: sets the person, then the student step; another record\'s person = 409; non-admin = 403', async () => {
    const h = await setup();
    await h.seed(S1);
    await h.repo.upsert(rec({ nameKey: nameKeyHash('Avery', 'Other') })); // no automatic match
    await h.repo.upsert(rec({ id: R2, nameKey: null, firstName: null, personId: P2 }));
    await expect(h.svc.link(QG79, R1, { personId: P1 })).rejects.toMatchObject({ statusCode: 403 });
    await expect(h.svc.link(ADMIN, R1, { personId: P2 })).rejects.toMatchObject({ statusCode: expect.any(Number) });
    const card = await h.svc.link(ADMIN, R1, { personId: P1 });
    expect(card).toMatchObject({ state: 'matched', firstName: 'Avery' });
    expect(await h.repo.findById(R1)).toMatchObject({ personId: P1, studentId: S1, nameKey: null });
  });

  it('link: a roster person held by another record = 409', async () => {
    const h = await setup();
    await h.seed();
    await h.repo.upsert(rec({ nameKey: null }));
    await h.repo.upsert(rec({ id: R2, nameKey: null, personId: P1 }));
    await expect(h.svc.link(ADMIN, R1, { personId: P1 })).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('L5 T7 callers', () => {
  const FIX = join(__dirname, 'fixtures/elvanto-link');
  it('roster push calls rematch once, with the roster and students it already read when it read them', async () => {
    const link = new InMemoryLinkRepository(), settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository();
    await settings.init();
    const rematch = vi.fn(async () => {});
    const sync = makeSyncService({ link, settings, students, users: new InMemoryUserRepository(), newPeople: { rematch } });
    await sync.push('roster', JSON.parse(readFileSync(join(FIX, 'push-roster.json'), 'utf8')));
    expect(rematch).toHaveBeenCalledTimes(1);
  });
});
