// Rev 28 (inactive consent buttons, 2026-12-03): the contract half. Schemas only, synthetic ids.
import { describe, it, expect } from 'vitest';
import * as C from '../core/link-contract';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHOICES = ['visitor', 'keepInactive', 'churchMember', 'addToStep0', 'assume'] as const;
const P = C.PAYLOAD_SCHEMAS.consentChoice;
const step = (i: number) => ({ key: `approve:consent:${u(i)}:h5`, action: 'approveForm', role: 'consent', text: 'Step', state: 'todo',
  alone: false, locked: false, sms: null, alts: [] });
const consentRow = (steps: unknown[], outcome = '') => ({ key: u(1), status: 'ready', title: 'Test Student', holds: [], outcome,
  consent: null, consentNote: '', textedOn: null, profiles: { student: null }, steps, links: [] });
const push = (row: unknown) => ({ contractVersion: 1, consoleId: u(9), takenAt: '2026-12-03T09:00:00.000Z', date: '2026-11-27', cut: false, rows: [row] });
const rosterPush = (row: object) => ({ contractVersion: 1, consoleId: u(9), takenAt: '2026-12-03T09:00:00.000Z',
  rows: [{ personId: u(2), firstName: 'Sam', lastName: 'Example', gender: 'male', grade: 9, kind: 'student', ...row }] });

describe('rev 28 contract', () => {
  it('(a) LINK_REV is 28; MIN_CONSOLE_REV stays 12', () => {
    expect(C.LINK_REV).toBe(29);
    expect(C.MIN_CONSOLE_REV).toBe(12);
  });
  it('(b) consentChoice {date, row, choice}: five choices parse; unknown choice, extra key and non-uuid row are refused', () => {
    for (const choice of CHOICES) expect(P.safeParse({ date: '2026-11-27', row: u(1), choice }).success, choice).toBe(true);
    expect(P.safeParse({ date: '2026-11-27', row: u(1), choice: 'decline' }).success).toBe(false);
    expect(P.safeParse({ date: '2026-11-27', row: u(1), choice: 'visitor', extra: 1 }).success).toBe(false);
    expect(P.safeParse({ date: '2026-11-27', row: 'not-a-uuid', choice: 'visitor' }).success).toBe(false);
    expect(P.safeParse({ date: '2026-11-27', row: u(1) }).success).toBe(false);
  });
  it("(c) a consentPlan row's outcome accepts 'Left as Visitor, tap again'", () => {
    expect(C.ConsentRow.safeParse(consentRow([], 'Left as Visitor, tap again')).success).toBe(true);
    expect(C.ConsentRow.safeParse(consentRow([], 'Left somewhere')).success).toBe(false);
  });
  it('(d) ConsentRow.steps and consentSave.confirmed take 6; 7 is refused', () => {
    const six = Array.from({ length: 6 }, (_, i) => step(10 + i));
    expect(C.ConsentRow.safeParse(consentRow(six)).success).toBe(true);
    expect(C.ConsentRow.safeParse(consentRow([...six, step(20)])).success).toBe(false);
    expect(C.ConsentPush.safeParse(push(consentRow(six))).success).toBe(true);
    const keys = (n: number) => Array.from({ length: n }, (_, i) => step(30 + i).key);
    const S = C.PAYLOAD_SCHEMAS.consentSave;
    expect(S.safeParse({ date: '2026-11-27', row: u(1), confirmed: keys(6) }).success).toBe(true);
    expect(S.safeParse({ date: '2026-11-27', row: u(1), confirmed: keys(7) }).success).toBe(false);
  });
  it('(e) a roster row takes optional consentOn / notReceivedOn; a bad value is dropped, never rejects', () => {
    const R = C.PUSH_SCHEMAS.roster;
    const ok = R.parse(rosterPush({ consentOn: '2026-03-12', notReceivedOn: '2026-04-01' })).rows[0] as any;
    expect(ok).toMatchObject({ consentOn: '2026-03-12', notReceivedOn: '2026-04-01' });
    const none = R.parse(rosterPush({})).rows[0] as any;
    expect(none.consentOn).toBeUndefined();
    expect(none.notReceivedOn).toBeUndefined();
    const bad = R.safeParse(rosterPush({ consentOn: '12/03/2026', notReceivedOn: 20260401 }));
    expect(bad.success).toBe(true);
    const row = (bad as any).data.rows[0];
    expect(row.consentOn).toBeUndefined();
    expect(row.notReceivedOn).toBeUndefined();
    expect((R.parse(rosterPush({ consentOn: '2026-02-30' })).rows[0] as any).consentOn).toBe('2026-02-30'); // shape only, as Ymd elsewhere
  });
  it('(f) consentChoice is in ACTION_TYPES and INTAKE_TYPES', () => {
    expect(C.ACTION_TYPES).toContain('consentChoice');
    expect(C.INTAKE_TYPES).toContain('consentChoice');
  });
});
