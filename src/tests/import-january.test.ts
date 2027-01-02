// X2 Y2: what an import does to grades and graduates in January. These pin the behaviour from before the link route. Made-up people only.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeImportService } from '../services/import.service';
import { makeSyncService } from '../services/sync.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import {
  InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
  InMemoryLifegroupRepository, InMemoryLifegroupWeekRepository, InMemoryLifegroupAttendanceRepository, InMemoryImportRepository,
  InMemorySettingsRepository, InMemoryUserRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { computeQuad } from '../core/types/enums';
import type { Actor } from '../core/entities/user';

const ADMIN: Actor = { id: 'u-admin', role: 'admin', displayName: 'Admin', grade: null, quad: null };
const roster = JSON.parse(readFileSync(join(__dirname, 'fixtures/elvanto-link/push-roster.json'), 'utf8'));

async function setup() {
  const students = new InMemoryStudentRepository(), settings = new InMemorySettingsRepository();
  const attendance = new InMemoryServiceAttendanceRepository(), lgAttendance = new InMemoryLifegroupAttendanceRepository();
  await settings.init();
  await settings.updateSettings({ serviceMinAttendance: 1, ministryConfig: MINISTRY_CONFIG_DEFAULTS } as never);
  const imports = makeImportService(students, new InMemoryServiceSessionRepository(), attendance, new InMemoryImportRepository(), settings,
    new InMemoryLifegroupRepository(), new InMemoryLifegroupWeekRepository(), lgAttendance, new InMemoryLeaderRepository());
  const sync = makeSyncService({ link: new InMemoryLinkRepository(), settings, students, users: new InMemoryUserRepository() });
  const add = (firstName: string, grade: number) => students.save({
    id: `s-${firstName.toLowerCase()}`, firstName, lastName: 'Sample', gender: 'female', grade, quad: computeQuad(grade, 'female'),
    createdAt: '2026-02-01T00:00:00.000Z', updatedAt: '2026-02-01T00:00:00.000Z',
  } as never);
  const one = async (firstName: string) => {
    const all = (await students.findAllWithGraduated()).filter((s) => s.firstName === firstName);
    expect(all).toHaveLength(1); // never a second student
    return all[0]!;
  };
  const service = (firstName: string, grade: number | null) =>
    imports.importServiceCsv(ADMIN, [{ first_name: firstName, last_name: 'Sample', gender: 'Female', grade, '2027-01-29': true }], 'service.csv');
  const groups = (firstName: string) =>
    imports.importGroupCsv(ADMIN, { groups: [{ name: 'Grade 12 Girls', meetings: ['2027-01-27'], members: [{ first_name: firstName, last_name: 'Sample', attendance: [true] }] }] }, 'groups.csv');
  // A push time in the past: one well ahead of the clock is refused.
  const push = async (minute: number, grade: number | null) => expect(await sync.push('roster', { ...roster, takenAt: `2026-10-16T09:${minute}:00.000Z`,
    // three more in Year 9: a push with most grades blank is taken as a glitch and graduates nobody
    rows: ['Ava', 'Bea', 'Cass', 'Dee'].map((firstName, i) => ({ personId: `a0000000-0000-4000-8000-00000000000${i}`, firstName, lastName: 'Sample',
      gender: 'female', grade: i ? 9 : grade, kind: 'student' })) })).toMatchObject({ applied: true });
  return { students, attendance, lgAttendance, add, one, service, groups, push };
}

describe('January: grades and graduates through an import', () => {
  it('Year 9 stored, the file says 10: grade 10, and junior becomes senior', async () => {
    const t = await setup();
    await t.add('Ava', 9);
    expect((await t.one('Ava')).quad).toBe('g79');
    await t.service('Ava', 10);
    expect(await t.one('Ava')).toMatchObject({ id: 's-ava', grade: 10, quad: computeQuad(10, 'female') });
    expect(computeQuad(10, 'female')).not.toBe('g79');
  });

  it('Year 12 stored, blank grade in the file: the grade stays 12', async () => {
    const t = await setup();
    await t.add('Ava', 12);
    await t.service('Ava', null);
    expect(await t.one('Ava')).toMatchObject({ grade: 12, graduatedAt: null });
    await t.groups('Ava');
    expect(await t.one('Ava')).toMatchObject({ grade: 12, graduatedAt: null });
  });

  it('a graduate in a service file and on a group roll stays graduated, keeps the attendance, and is not made twice', async () => {
    const t = await setup();
    const when = '2027-01-10T00:00:00.000Z';
    await t.add('Ava', 12);
    await t.students.setGraduated('s-ava', when);
    expect(await t.service('Ava', null)).toMatchObject({ studentsAdded: 0, studentsUpdated: 1 });
    expect(await t.groups('Ava')).toMatchObject({ studentsAdded: 0, studentsUpdated: 1 });
    expect((await t.one('Ava')).graduatedAt).toBe(when);
    expect(await t.attendance.findAll()).toMatchObject([{ studentId: 's-ava', attended: true }]);
    expect(await t.lgAttendance.findAll()).toMatchObject([{ studentId: 's-ava', attended: true }]);
  });

  it.each(['service', 'groups'] as const)('after a %s import, a roster push that blanks a Year 12 graduates them, and a later grade 12 brings them back', async (kind) => {
    const t = await setup();
    await t.add('Ava', 12);
    for (const n of ['Bea', 'Cass', 'Dee']) await t.add(n, 9);
    await t.push(10, 12);
    await (kind === 'service' ? t.service('Ava', null) : t.groups('Ava'));
    await t.push(20, null);
    expect((await t.one('Ava')).graduatedAt).toBeTruthy();
    await (kind === 'service' ? t.service('Ava', null) : t.groups('Ava')); // still in next week's file
    expect((await t.one('Ava')).graduatedAt).toBeTruthy();
    await t.push(30, 12);
    expect(await t.one('Ava')).toMatchObject({ grade: 12, graduatedAt: null });
  });
});
