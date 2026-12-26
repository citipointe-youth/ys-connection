// Rev 28 (2026-12-03), lane YE: the consent dates on link_roster (migration 0060, both repos) and the consentStatus lookup.
// The roster-storage cases that run on both repos live in helpers/link-repo-suite.ts ("rev 28: roster stores ...").
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ACTION_TYPES, PUSH_SCHEMAS } from '../core/link-contract';
import { LATEST_MIGRATION } from '../core/schema-version';
import { makeDnc } from '../services/dnc';
import { makeStudentService } from '../services/student.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemoryStudentRepository } from '../repositories/in-memory';
import type { LinkRosterRow } from '../core/link-types';
import type { Actor } from '../core/entities/user';
import type { Student } from '../core/entities/student';

const ROOT = join(__dirname, '..', '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');
const flat = (s: string) => s.replace(/\s+/g, ' ');
const fx = (f: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'elvanto-link', f), 'utf8'));

describe('migration 0060 (rev 28)', () => {
  const sql = read('supabase', 'migrations', '0060_link_rev28.sql');
  it('0060 is still a migration file (LATEST_MIGRATION has moved on)', () => {
    expect(readdirSync(join(ROOT, 'supabase', 'migrations'))).toContain('0060_link_rev28.sql');
  });
  it('adds the two date columns, additively', () => {
    expect(flat(sql)).toContain('alter table link_roster add column if not exists consent_on date, add column if not exists not_received_on date');
    expect(sql).not.toMatch(/(drop table|drop column|rename|alter column)/i);
  });
  it('widens the outbox type check to every contract type, consentChoice included', () => {
    const at = sql.indexOf('add constraint link_outbox_type_check'), check = sql.slice(at, sql.indexOf('));', at) + 2);
    expect([...check.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(ACTION_TYPES.filter((t) => t !== 'phoneEdit' && t !== 'rosterRefresh' && t !== 'profileSet' && t !== 'consentClear').sort()); // 0064 (rev 29) adds phoneEdit, 0078 (rev 36) the next two, 0079 (rev 37) consentClear
    expect(check).toContain("'consentChoice'");
  });
});

describe('Supabase SQL text (rev 28)', () => {
  const src = read('src', 'repositories', 'supabase', 'supabase.link.ts');
  it('the roster build writes both dates and replaces them (an absent key stores null)', () => {
    const f = flat(src);
    expect(f).toContain('consent_on: p.consentOn ?? null');
    expect(f).toContain('not_received_on: p.notReceivedOn ?? null');
    const cond = "tx`(${!anyDates} or ((excluded.consent is null or excluded.consent = 'unknown') and link_roster.consent in ('contact', 'all')))`";
    expect(f).toContain(cond); // one fragment, used by both date columns
    expect(f).toContain('const consentOn = tx`case when ${keepDates} then link_roster.consent_on else excluded.consent_on end`');
    expect(f).toContain('const notReceivedOn = tx`case when ${keepDates} then link_roster.not_received_on else excluded.not_received_on end`');
    // written and compared (is this row changed?) from the same fragments
    expect(f).toContain('consent = ${consent}, consent_on = ${consentOn}, not_received_on = ${notReceivedOn},');
    expect(f).toContain('excluded.kind, ${consent}, ${consentOn}, ${notReceivedOn})');
  });
});

describe('roster push schema (rev 28)', () => {
  it('the rev-28 and rev-27 roster fixtures both parse', () => {
    const r28 = PUSH_SCHEMAS.roster.parse(fx('push-roster-rev28.json')).rows;
    expect(r28[0]).toMatchObject({ consentOn: '2026-03-12', notReceivedOn: '2026-04-01' });
    expect(r28[1]).not.toHaveProperty('consentOn');
    expect(PUSH_SCHEMAS.roster.safeParse(fx('push-roster.json')).success).toBe(true);
  });
});

// ---- contact (L2: replaces consentStatus) ----
const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const row = (studentId: string | null, over: Partial<LinkRosterRow> = {}): LinkRosterRow => ({
  personId: 'p-' + studentId, firstName: 'Test', lastName: 'Student', gender: 'female', grade: 9, kind: 'student', active: true,
  studentId, match: 'auto', updatedAt: hoursAgo(1), consent: 'ok', consentOn: null, notReceivedOn: null, ...over });
const repoWith = (rows: LinkRosterRow[]) => ({ link: { roster: async () => rows } });

describe('contact (the roster side of design 1.1)', () => {
  const status = (rows: LinkRosterRow[], id: string) => makeDnc(repoWith(rows)).contact(id, NOW);
  it('flag all or contact is dnc, whatever the dates; the dates still read', async () => {
    expect(await status([row('s1', { consent: 'all', consentOn: '2026-03-12' })], 's1')).toMatchObject({ state: 'dnc', consentOn: '2026-03-12', byName: false });
    expect((await status([row('s1', { consent: 'contact' })], 's1')).state).toBe('dnc');
  });
  it('flag ok is ok, with or without a delivered date', async () => {
    expect(await status([row('s1', { consentOn: '2026-03-12', notReceivedOn: '2026-02-01' })], 's1')).toMatchObject({ state: 'ok', consentOn: '2026-03-12', notReceivedOn: '2026-02-01' });
    expect((await status([row('s1', { consent: 'ok' })], 's1')).state).toBe('ok');
  });
  it('seam I1: flag unknown (or missing) with a Not Received date is assumed', async () => {
    expect(await status([row('s1', { consent: 'unknown', notReceivedOn: '2026-02-01' })], 's1')).toMatchObject({ state: 'assumed', notReceivedOn: '2026-02-01' });
    expect((await status([row('s1', { consent: null, notReceivedOn: '2026-02-01' })], 's1')).state).toBe('assumed');
  });
  it('flag unknown (or missing), or no roster row, is unmarked', async () => {
    expect((await status([row('s1', { consent: 'unknown', consentOn: '2026-03-12' })], 's1')).state).toBe('unmarked');
    expect((await status([row('s1', { consent: null })], 's1')).state).toBe('unmarked');
    expect(await status([row('s1')], 's9')).toEqual({ state: 'unmarked', until: null, consentOn: null, notReceivedOn: null, dncSince: null, asOf: null, stale: false, byName: false });
  });
  it('an inactive matched row still counts', async () => {
    expect((await status([row('s1', { active: false, consent: 'all' })], 's1')).state).toBe('dnc');
  });
  it('asOf is the row updatedAt; stale only past 27 hours', async () => {
    const fresh = await status([row('s1', { updatedAt: hoursAgo(26.9) })], 's1');
    expect(fresh).toMatchObject({ asOf: hoursAgo(26.9), stale: false });
    expect((await status([row('s1', { updatedAt: hoursAgo(27.1) })], 's1')).stale).toBe(true);
  });
  it('reuses the one cached roster read', async () => {
    let reads = 0;
    const dnc = makeDnc({ link: { roster: async () => { reads++; return [row('s1', { consent: 'all' })]; } } });
    await dnc.ids(); await dnc.contact('s1', NOW); await dnc.contact('s2', NOW); await dnc.roster();
    expect(reads).toBe(1);
  });
});

describe('GET /students/:id carries contactDetail (no consentStatus)', () => {
  const T0 = '2026-01-01T00:00:00.000Z';
  const stu: Student = { id: 'sX01', firstName: 'Test', lastName: 'Student', gender: 'female', grade: 9, quad: 'g79', mobile: null, parentPhone: null,
    dateOfBirth: null, svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0, prevSvcAttended: 0, prevSvcTotal: 0,
    prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: 'regular', dataSource: null, createdAt: T0, updatedAt: T0 };
  const admin = { id: 'u-admin', role: 'admin', displayName: 'admin', grade: null, quad: null, gender: null, leaderId: null } as Actor;
  it('the student detail has contactDetail from the matched roster row', async () => {
    const students = new InMemoryStudentRepository(); await students.save(stu);
    const link = new InMemoryLinkRepository();
    await link.replaceMirror('roster', [{ personId: 'p1', firstName: 'Test', lastName: 'Student', gender: 'female', grade: 9, kind: 'student',
      consent: 'ok', consentOn: '2026-03-12' }], { takenAt: '2026-12-03T08:00:00.000Z', consoleId: 'c1' });
    await link.setMatches([{ personId: 'p1', studentId: 'sX01', match: 'manual' }]);
    const svc = makeStudentService(students, undefined, undefined, undefined, makeDnc({ link, students }));
    const got = await svc.get(admin, 'sX01');
    expect(got.contactDetail).toMatchObject({ state: 'ok', consentOn: '2026-03-12', notReceivedOn: null, stale: false });
    expect(got.contactDetail.asOf).toEqual(expect.any(String));
    expect(got.contact).toBe('ok');
    expect('consentStatus' in got).toBe(false);
  });
  it('merge review I-3: a leader gets no dncSince or byName; admin and oversight do', async () => {
    const students = new InMemoryStudentRepository(); await students.save(stu);
    const link = new InMemoryLinkRepository();
    await link.replaceMirror('roster', [{ personId: 'p1', firstName: 'Test', lastName: 'Student', gender: 'female', grade: 9, kind: 'student',
      consent: 'all', consentOn: null }], { takenAt: '2026-12-03T08:00:00.000Z', consoleId: 'c1' });
    await link.setMatches([{ personId: 'p1', studentId: 'sX01', match: 'manual' }]);
    const conn = { findByLeader: async () => [{ studentId: 'sX01' }] } as any;
    const svc = makeStudentService(students, undefined, conn, undefined, makeDnc({ link, students }));
    const leader = { ...admin, id: 'u-l', role: 'leader', leaderId: 'L1' } as Actor;
    expect((await svc.get(admin, 'sX01')).contactDetail).toMatchObject({ state: 'dnc', dncSince: expect.any(String) });
    expect((await svc.get({ ...admin, role: 'oversight' } as Actor, 'sX01')).contactDetail.dncSince).toEqual(expect.any(String));
    expect((await svc.get(leader, 'sX01')).contactDetail).toMatchObject({ state: 'dnc', dncSince: null, byName: false });
  });
  it('a student with no roster row reads unmarked', async () => {
    const students = new InMemoryStudentRepository(); await students.save(stu);
    const svc = makeStudentService(students, undefined, undefined, undefined, makeDnc({ link: new InMemoryLinkRepository(), students }));
    expect((await svc.get(admin, 'sX01')).contactDetail.state).toBe('unmarked');
  });
});

describe('GET /students/:id carries contactDetail.category (rev 30)', () => {
  const T0 = '2026-01-01T00:00:00.000Z';
  const stu: Student = { id: 'sX01', firstName: 'Test', lastName: 'Student', gender: 'female', grade: 9, quad: 'g79', mobile: null, parentPhone: null,
    dateOfBirth: null, svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0, prevSvcAttended: 0, prevSvcTotal: 0,
    prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: 'regular', dataSource: null, createdAt: T0, updatedAt: T0 };
  const as = (role: string) => ({ id: 'u-' + role, role, displayName: role, grade: null, quad: role === 'quad' ? 'g79' : null, gender: null, leaderId: role === 'leader' ? 'L1' : null } as Actor);
  it('admin and oversight see the matched row category (inactive row too); quad and leader get null', async () => {
    const students = new InMemoryStudentRepository(); await students.save(stu);
    const link = new InMemoryLinkRepository();
    await link.replaceMirror('roster', [{ personId: 'p1', firstName: 'Test', lastName: 'Student', gender: 'female', grade: 9, kind: 'student', category: 'Church Member' }],
      { takenAt: '2026-12-07T08:00:00.000Z', consoleId: 'c1' });
    await link.setMatches([{ personId: 'p1', studentId: 'sX01', match: 'manual' }]);
    await link.replaceMirror('roster', [], { takenAt: '2026-12-07T09:00:00.000Z', consoleId: 'c1' }); // p1 now inactive
    const conn = { findByLeader: async () => [{ studentId: 'sX01' }] } as any;
    const svc = makeStudentService(students, undefined, conn, undefined, makeDnc({ link, students }));
    expect((await svc.get(as('admin'), 'sX01')).contactDetail.category).toBe('Church Member');
    expect((await svc.get(as('oversight'), 'sX01')).contactDetail.category).toBe('Church Member');
    expect((await svc.get(as('leader'), 'sX01')).contactDetail.category).toBeNull();
    expect((await svc.get(as('quad'), 'sX01')).contactDetail.category).toBeNull();
  });
});
