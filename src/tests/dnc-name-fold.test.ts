// 24 Dec 2026: an unlinked YS record spelled with other spaces, hyphens, apostrophes or accents missed its namesake's Do not contact flag.
// One key (link-rules dncKey) for every "is this name flagged" check. Fictional names.
import { describe, it, expect } from 'vitest';
import { makeDnc } from '../services/dnc';
import { dncTest } from '../services/hub-pick';
import { autoMatch, linkProposals } from '../services/link-rules';
import { maskDnc } from '../services/connection-audit.service';

const row = (personId: string, firstName: string, lastName: string, x: any = {}) => ({ personId, firstName, lastName, gender: 'female', grade: 9, kind: 'student', active: true,
  studentId: null, match: 'none', updatedAt: '2026-12-24T00:00:00.000Z', consent: 'contact', consentOn: null, notReceivedOn: null, ...x });
const stu = (id: string, firstName: string, lastName: string, x: any = {}) => ({ id, firstName, lastName, gender: 'female', grade: 9, mobile: '0400000001', parentPhone: '0400000002', ...x });
const PAIRS: [string, string, string, string][] = [['Jo', 'Faux Cook', 'Jo', 'Faux-Cook'], ['Jo', "O'Sample", 'Jo', 'OSample'], ['Jo', 'O’Sample', 'Jo', "O'Sample"], ['Jo Ann', 'Sample', 'Joann', 'Sample'],
  ['Jo', 'Faux–Cook', 'Jo', 'Faux-Cook'], ['Jo', 'Oʼ Sample', 'Jo', 'O`Sample'], ['ΝΙΚΟΣ', 'Sample', 'Νικος', 'Sample'],
  ['Zoë', 'Sample', 'Zoe', 'Sample'], ['Jo Van', 'Sample', 'Jo', 'Van Sample'], ['JO', ' sample', 'Jo', 'Sample']]; // the last two: what the old key caught, kept

describe('a Do not contact name counts however it is spelled', () => {
  it('dnc.ts: the unlinked record is DNC and its numbers are hidden from a leader', async () => {
    for (const [f, l, F, L] of PAIRS) {
      const dnc = makeDnc({ link: { roster: async () => [row('p1', F, L, { studentId: 's9', match: 'auto' })] } as any, students: { findAll: async () => [stu('s1', f, l), stu('s2', 'Other', 'Codeman')] } as any });
      expect([l, [...await dnc.ids()].sort()]).toEqual([l, ['s1', 's9']]); // s9 = the record the flag is linked to
      const mark = await dnc.forActor({ id: 'u', role: 'quad', quad: 'jg', gender: 'female' } as any);
      expect(mark(stu('s1', f, l), 's1')).toMatchObject({ dnc: true, mobile: null, parentPhone: null });
    }
  });
  it('the hub picker: a parent text is held for the same spellings, in both title forms', () => {
    for (const [f, l, F, L] of PAIRS) for (const title of [`${l}, ${f}`, `${f} ${l}`]) expect([title, dncTest([row('p1', F, L)] as any)({ personId: null, title } as any)]).toEqual([title, true]);
    expect(dncTest([row('p1', 'Jo', 'Sample')] as any)({ personId: null, title: 'Codeman, Jo' } as any)).toBe(false);
  });
  it('matching: a flagged name split another way is never offered, and never links by itself to an inactive row', () => {
    const off = row('p2', 'Jo', 'Van Sample', { active: false, consent: 'ok' }), dnc = row('p1', 'Jo Van', 'Sample', { kind: 'other' });
    expect(linkProposals(new Set(['s1']), [off, dnc] as any, [stu('s1', 'Jo', 'Van Sample')] as any)).toEqual([]);
    expect(autoMatch([off, dnc] as any, [stu('s1', 'Jo', 'Van Sample')] as any)).toEqual([]);
  });
  it('matching: an unlinked flagged row split another way also holds the name against an ACTIVE unflagged row', () => {
    const dnc = row('p1', 'Jo Van', 'Sample', { active: false }), open = row('p2', 'Jo', 'Van Sample', { consent: 'ok' });
    expect(autoMatch([dnc, open] as any, [stu('s1', 'Jo', 'Van Sample')] as any).filter((c) => c.studentId)).toEqual([]);
    expect(autoMatch([{ ...dnc, consent: 'ok' }, open] as any, [stu('s1', 'Jo', 'Van Sample')] as any).filter((c) => c.studentId)).toHaveLength(1);
  });
  it('Connection Audit: an unmatched person is DNC and has no phone for every spelling', () => {
    for (const [f, l, F, L] of PAIRS) expect(maskDnc([{ personId: null, id: 'u:1', firstName: f, lastName: l, phone: '0400000001' }] as any, [row('p1', F, L)] as any, false)[0]).toMatchObject({ dnc: true, phone: null });
    expect(maskDnc([{ personId: null, id: 'n:jo|sample', firstName: '', lastName: '', phone: '0400000001' }] as any, [row('p1', 'Jo', 'Sample')] as any, false)[0]).toMatchObject({ dnc: true, phone: null });
  });
  it('a link the app made itself to an inactive row also lets go once the YS name is flagged; other links stay', () => {
    const held = row('p2', 'Annie', 'Sample', { active: false, consent: 'ok', studentId: 's1', match: 'auto' }), go = (r: any[]) => autoMatch(r as any, [stu('s1', 'Ann', 'Sample')] as any).map((c) => [c.personId, c.studentId, c.match]);
    expect(go([held, row('p1', 'Ann', 'Sample')])).toEqual([['p2', null, 'none'], ['p1', 's1', 'auto']]);
    expect(go([held, row('p1', 'Ann', 'Codeman')])).toEqual([]);
    expect(go([{ ...held, active: true }, row('p1', 'Ann', 'Sample')])).toEqual([]);
  });
});
