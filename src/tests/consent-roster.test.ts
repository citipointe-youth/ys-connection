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
    expect([...check.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(ACTION_TYPES.filter((t) => t !== 'phoneEdit').sort()); // 0064 (rev 29) adds phoneEdit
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
    expect(f).toContain('consent_on = case when ${keepDates} then link_roster.consent_on else excluded.consent_on end');
    expect(f).toContain('not_received_on = case when ${keepDates} then link_roster.not_received_on else excluded.not_received_on end');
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

// ---- consentStatus ----
const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const row = (studentId: string | null, over: Partial<LinkRosterRow> = {}): LinkRosterRow => ({
  personId: 'p-' + studentId, firstName: 'Test', lastName: 'Student', gender: 'female', grade: 9, kind: 'student', active: true,
  studentId, match: 'auto', updatedAt: hoursAgo(1), consent: 'ok', consentOn: null, notReceivedOn: null, ...over });
const repoWith = (rows: LinkRosterRow[]) => ({ roster: async () => rows });

describe('consentStatus', () => {
  const status = (rows: LinkRosterRow[], id: string) => makeDnc(repoWith(rows)).consentStatus(id, NOW);
  it('flag all is none, whatever the dates', async () => {
    expect(await status([row('s1', { consent: 'all', consentOn: '2026-03-12' })], 's1')).toMatchObject({ state: 'none', consentOn: '2026-03-12' });
  });
  it('a consent date is on-file (even beside a Not Received date)', async () => {
    expect(await status([row('s1', { consentOn: '2026-03-12', notReceivedOn: '2026-02-01' })], 's1')).toMatchObject({ state: 'on-file', consentOn: '2026-03-12', notReceivedOn: '2026-02-01' });
    expect(await status([row('s1', { consent: 'contact', consentOn: '2026-03-12' })], 's1')).toMatchObject({ state: 'on-file' });
  });
  it('a Not Received date and no consent date is not-received', async () => {
    expect(await status([row('s1', { notReceivedOn: '2026-02-01' })], 's1')).toMatchObject({ state: 'not-received', consentOn: null });
  });
  it('seam I1: flag unknown (the real profile with only a Not Received date) is not-received', async () => {
    expect(await status([row('s1', { consent: 'unknown', notReceivedOn: '2026-02-01' })], 's1')).toMatchObject({ state: 'not-received', notReceivedOn: '2026-02-01' });
    expect((await status([row('s1', { consent: null, notReceivedOn: '2026-02-01' })], 's1')).state).toBe('not-received');
  });
  it('flag contact with no dates is none (opt-out ticked, no date)', async () => {
    expect((await status([row('s1', { consent: 'contact' })], 's1')).state).toBe('none');
  });
  it('R3 I2: flag ok with no consent date is unknown (the date was not delivered), not none', async () => {
    expect((await status([row('s1', { consent: 'ok' })], 's1')).state).toBe('unknown');
  });
  it('flag unknown (or missing), or no roster row, is unknown', async () => {
    expect((await status([row('s1', { consent: 'unknown', consentOn: '2026-03-12' })], 's1')).state).toBe('unknown');
    expect((await status([row('s1', { consent: null })], 's1')).state).toBe('unknown');
    expect(await status([row('s1')], 's9')).toEqual({ state: 'unknown', consentOn: null, notReceivedOn: null, asOf: null, stale: false });
  });
  it('an inactive matched row still counts', async () => {
    expect((await status([row('s1', { active: false, consentOn: '2026-03-12' })], 's1')).state).toBe('on-file');
  });
  it('asOf is the row updatedAt; stale only past 27 hours', async () => {
    const fresh = await status([row('s1', { updatedAt: hoursAgo(26.9) })], 's1');
    expect(fresh).toMatchObject({ asOf: hoursAgo(26.9), stale: false });
    expect((await status([row('s1', { updatedAt: hoursAgo(27.1) })], 's1')).stale).toBe(true);
  });
  it('reuses the one cached roster read', async () => {
    let reads = 0;
    const dnc = makeDnc({ roster: async () => { reads++; return [row('s1', { consent: 'all' })]; } });
    await dnc.ids(); await dnc.consentStatus('s1', NOW); await dnc.consentStatus('s2', NOW);
    expect(reads).toBe(1);
  });
});

describe('GET /students/:id carries consentStatus', () => {
  const T0 = '2026-01-01T00:00:00.000Z';
  const stu: Student = { id: 'sX01', firstName: 'Test', lastName: 'Student', gender: 'female', grade: 9, quad: 'g79', mobile: null, parentPhone: null,
    dateOfBirth: null, svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0, prevSvcAttended: 0, prevSvcTotal: 0,
    prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: 'regular', dataSource: null, createdAt: T0, updatedAt: T0 };
  const admin = { id: 'u-admin', role: 'admin', displayName: 'admin', grade: null, quad: null, gender: null, leaderId: null } as Actor;
  it('the student detail has consentStatus from the matched roster row', async () => {
    const students = new InMemoryStudentRepository(); await students.save(stu);
    const link = new InMemoryLinkRepository();
    await link.replaceMirror('roster', [{ personId: 'p1', firstName: 'Test', lastName: 'Student', gender: 'female', grade: 9, kind: 'student',
      consent: 'ok', consentOn: '2026-03-12' }], { takenAt: '2026-12-03T08:00:00.000Z', consoleId: 'c1' });
    await link.setMatches([{ personId: 'p1', studentId: 'sX01', match: 'manual' }]);
    const svc = makeStudentService(students, undefined, undefined, undefined, makeDnc(link));
    const got = await svc.get(admin, 'sX01');
    expect(got.consentStatus).toMatchObject({ state: 'on-file', consentOn: '2026-03-12', notReceivedOn: null, stale: false });
    expect(got.consentStatus.asOf).toEqual(expect.any(String));
  });
  it('a student with no roster row reads unknown', async () => {
    const students = new InMemoryStudentRepository(); await students.save(stu);
    const svc = makeStudentService(students, undefined, undefined, undefined, makeDnc(new InMemoryLinkRepository()));
    expect((await svc.get(admin, 'sX01')).consentStatus.state).toBe('unknown');
  });
});
