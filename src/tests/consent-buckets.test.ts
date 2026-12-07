// Consent buckets (rev 30, spec 2026-12-07): the display-only split of the No consent mark list. Fictional names only.
import { describe, it, expect } from 'vitest';
import { noConsentBucket, makeDnc } from '../services/dnc';
import { makeStudentService } from '../services/student.service';
import { makeStudentController } from '../api/controllers/student.controller';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemoryStudentRepository } from '../repositories/in-memory';
import type { Actor } from '../core/entities/user';
import type { Student } from '../core/entities/student';
import type { LinkRosterRow } from '../core/link-types';

const ns = (kind: LinkRosterRow['kind'], active: boolean, personId = 'n') => ({ personId, kind, active });
const m = (kind: LinkRosterRow['kind'], active: boolean, category: string | null = null) => ({ kind, active, category });
const b = noConsentBucket;

describe('noConsentBucket (the 7-row rule, first match wins)', () => {
  it('1 leader: a leader row, or a leader namesake and no student namesake', () => {
    expect(b({ m: m('leader', true), att: 5, namesakes: [] })).toEqual({ bucket: 'leader' });
    expect(b({ m: null, att: 3, namesakes: [ns('leader', true, 'L')] })).toEqual({ bucket: 'leader', nsId: 'L' });
    expect(b({ m: null, att: 0, namesakes: [ns('leader', true), ns('student', false)] }).bucket).toBe('notSeen');
  });
  it('2 inactive: matched, active, category Inactive, nothing attended', () => {
    expect(b({ m: m('student', true, ' inactive '), att: 0, namesakes: [] }).bucket).toBe('inactive');
    expect(b({ m: m('student', true, 'Inactive'), att: 1, namesakes: [] }).bucket).toBe('needsConsent');
    expect(b({ m: m('student', false, 'Inactive'), att: 0, namesakes: [] }).bucket).toBe('notSeen');
  });
  it('3 matched, active', () => {
    expect(b({ m: m('student', true, null), att: 0, namesakes: [] }).bucket).toBe('needsConsent');
  });
  it('4/5/6/7 unmatched, inactive, attending', () => {
    expect(b({ m: null, att: 0, namesakes: [ns('student', true, 'S')] })).toEqual({ bucket: 'needsLink', nsId: 'S' });
    expect(b({ m: null, att: 0, namesakes: [ns('student', false, 'S')] })).toEqual({ bucket: 'notSeen', nsId: 'S' });
    expect(b({ m: m('student', false), att: 0, namesakes: [] }).bucket).toBe('notSeen');
    expect(b({ m: m('student', false), att: 2, namesakes: [] }).bucket).toBe('needsConsent');
    expect(b({ m: m('other', true), att: 0, namesakes: [] }).bucket).toBe('needsConsent');
    expect(b({ m: null, att: 2, namesakes: [] })).toEqual({ bucket: 'needsLink' });
    expect(b({ m: null, att: 2, namesakes: [ns('student', false, 'A'), ns('student', false, 'B')] })).toEqual({ bucket: 'needsLink' });
  });
  it('a matched student never carries nsId', () => {
    expect(b({ m: m('student', true), att: 0, namesakes: [ns('student', true, 'X')] }).nsId).toBeUndefined();
  });
});

const T0 = '2026-01-01T00:00:00.000Z';
const stu = (id: string, firstName: string, lastName: string, over: Partial<Student> = {}): Student => ({ id, firstName, lastName, gender: 'female', grade: 9, quad: 'g79',
  mobile: '0400000000', parentPhone: null, dateOfBirth: null, svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0, prevSvcAttended: 0,
  prevSvcTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: 'regular', dataSource: null, createdAt: T0, updatedAt: T0, ...over });
const push = (personId: string, firstName: string, lastName: string, over: object = {}) =>
  ({ personId, firstName, lastName, gender: 'female' as const, grade: 9, kind: 'student' as const, ...over });
const actor = (role: string): Actor => ({ id: 'u-' + role, role, displayName: role, grade: null, quad: null, gender: null, leaderId: role === 'leader' ? 'L1' : null } as Actor);

async function world() {
  const students = new InMemoryStudentRepository(); const link = new InMemoryLinkRepository();
  for (const s of [
    stu('s1', 'Sample', 'Codeman'), // unmatched, namesake "sample  codeman" odd spacing/case, a student row, active -> needsLink + nsId
    stu('s2', 'Sample', 'Dummyton', { prevGrpAttended: 1 }), // only a previous-term lifegroup count, no namesake -> needsLink
    stu('s3', 'Matched', 'Ok'), // matched, consent ok -> not unmarked
    stu('s4', 'Matched', 'Unmarked'), // matched, active, no mark -> needsConsent
    stu('s5', 'Matched', 'Inactive'), // matched, active, category Inactive -> inactive
    stu('s6', 'Grad', 'Uated'), // graduated below: never in the map
    stu('s7', 'Dnc', 'Person'), // dnc -> not unmarked
    stu('s8', 'Twin', 'Name', { svcAttended: 1 }), // namesake row matched to s9: ignored -> needsLink, no nsId
    stu('s9', 'Twin', 'Name'),
  ]) await students.save(s);
  await link.replaceMirror('roster', [
    { ...push('p-n1', 'sample ', ' codeman'), consent: 'unknown' },
    { ...push('p3', 'Matched', 'Ok'), consent: 'ok' }, push('p4', 'Matched', 'Unmarked'),
    { ...push('p5', 'Matched', 'Inactive'), category: 'Inactive' }, { ...push('p7', 'Dnc', 'Person'), consent: 'contact' },
    push('p9', 'Twin', 'Name'),
  ] as any, { takenAt: '2026-12-07T08:00:00.000Z', consoleId: 'c1' });
  await link.setMatches([{ personId: 'p3', studentId: 's3', match: 'manual' }, { personId: 'p4', studentId: 's4', match: 'manual' },
    { personId: 'p5', studentId: 's5', match: 'manual' }, { personId: 'p7', studentId: 's7', match: 'manual' }, { personId: 'p9', studentId: 's9', match: 'manual' }]);
  await students.setGraduated('s6', T0);
  const dnc = makeDnc({ link, students });
  return { students, link, dnc, svc: makeStudentService(students, undefined, { findByLeader: async () => [{ studentId: 's1' }, { studentId: 's4' }] } as any, undefined, dnc) };
}

describe('Dnc.ncMap through makeDnc', () => {
  it('s1..s9: buckets, namesake ids, attendance sum, graduated absent, keys = exactly the unmarked ids', async () => {
    const { dnc, students } = await world();
    const map = await dnc.ncMap();
    expect(map.get('s1')).toEqual({ bucket: 'needsLink', nsId: 'p-n1' });
    expect(map.get('s2')).toEqual({ bucket: 'needsLink' }); // the prev-term count alone counts as attending
    expect(map.get('s4')).toEqual({ bucket: 'needsConsent' });
    expect(map.get('s5')).toEqual({ bucket: 'inactive' });
    expect(map.get('s8')).toEqual({ bucket: 'needsLink' });
    expect(map.has('s6')).toBe(false);
    const mark = await dnc.forActor(actor('admin'));
    const unmarked = (await students.findAll()).filter((s) => mark(s, s.id).contact === 'unmarked').map((s) => s.id).sort();
    expect([...map.keys()].sort()).toEqual(unmarked);
    const counts = new Map<string, number>();
    for (const v of map.values()) counts.set(v.bucket, (counts.get(v.bucket) ?? 0) + 1);
    expect([...counts.values()].reduce((a, c) => a + c, 0)).toBe(unmarked.length);
  });
});

describe('student.service list nc', () => {
  const strip = (rows: any[]) => rows.map(({ nc: _nc, ...r }) => r);
  it('admin ?nc: unmarked rows carry nc, the rest have no nc key', async () => {
    const { svc } = await world();
    const rows = await svc.list(actor('admin'), { nc: true });
    for (const r of rows) {
      if (r.contact === 'unmarked') expect((r as any).nc).toEqual(expect.objectContaining({ bucket: expect.any(String) }));
      else expect('nc' in r).toBe(false);
    }
    expect(rows.some((r) => 'nc' in r)).toBe(true);
  });
  it('no other role, and no plain list, ever carries nc; nc=1 changes nothing else', async () => {
    const { svc } = await world();
    expect((await svc.list(actor('admin'))).some((r) => 'nc' in r)).toBe(false);
    for (const role of ['admin', 'oversight', 'leader']) {
      const plain = await svc.list(actor(role)), withNc = await svc.list(actor(role), { nc: true });
      expect(strip(withNc)).toEqual(strip(plain));
      if (role !== 'admin') expect(withNc.some((r) => 'nc' in r)).toBe(false);
    }
  });
  it('the controller passes nc from ?nc=1', async () => {
    let seen: any;
    const c = makeStudentController({ student: { list: async (_a: any, f: any) => { seen = f; return []; } } as any });
    await c.list({ ctx: actor('admin'), query: { nc: '1' }, params: {} } as any);
    expect(seen.nc).toBe(true);
    await c.list({ ctx: actor('admin'), query: {}, params: {} } as any);
    expect(seen.nc).toBe(false);
  });
});

