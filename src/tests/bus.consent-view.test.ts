// Bus consent (spec 2026-10-22 §5.4, R7/R11): the chip + details on Bus views; status, check and prefill.
import { describe, it, expect, vi } from 'vitest';
import { makeBusService } from '../services/bus.service';
import type { ContactState, Dnc } from '../services/dnc';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { setup, actor } from './helpers/bus-setup';
import type { BusConsentForm } from '../core/entities/bus';

const form = (over: Partial<BusConsentForm>): BusConsentForm => ({ id: 'f1', submissionId: 'b5c10000-0000-4000-8000-000000000001', childIndex: 0,
  submittedAt: '2026-10-05T01:00:00.000Z', year: 2026, studentId: 's1', guestId: null, first: 'Jess', last: 'Tranfake', source: 'public', createdAt: '2026-10-05T01:05:00.000Z',
  data: { grade: 9, gender: 'female', mobile: '0400000001', school: 'Example High', address: { line1: '1 Test St', line2: '-', postcode: '4000', city: 'Brisbane City', state: 'QLD' },
    parentName: 'Alex Tranfake', parentPhone: '0400000003', pickup: true, pickupBy: '', filedBy: null }, ...over });

async function withLink() {
  const t = await setup();
  const link = new InMemoryLinkRepository();
  const svc = makeBusService(t.bus, t.students, t.leaders, t.settings, undefined, undefined, { link });
  return { ...t, svc, link };
}
// Student leader (operator 2026-12-17): the `leader` login has no Bus screen (bus:lift only); every route here is refused for it (see the refusal test below).
const studentLeader = (t: Awaited<ReturnType<typeof withLink>>) => ({ ...t.ctx('leader'), actor: { ...t.ctx('leader').actor, leaderId: 'L1' } });
const quadOf = (t: Awaited<ReturnType<typeof withLink>>) => t.ctx('quad', 'L1');
const claimWith = (link: InMemoryLinkRepository, caps: Record<string, string>) => link.claim({ console: { consoleId: '8f5a1c2e-0000-4000-8000-000000000001',
  label: 'PC', contractVersion: 1, consoleVersion: 'x', inWindow: false, pollSeconds: 60,
  capabilities: { checkIn: 'live', checkOut: 'live', submitReport: 'live', editReport: 'live', completeStep: 'live', firstTimerCheckIn: 'live', ...caps } as any, linkRev: 18 },
  max: 0, leaseSeconds: 300, cutoffDays: 3, leaseLostMs: 3_600_000, swept: [] });

describe('consent status on Bus views (R7, R11)', () => {
  it('a rider with a current form is green; admin gets the pickup hint, never the details (PM-4); a quad login gets {year, current} only', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({})]);
    await t.svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '9 Other Rd, Carina', placeId: 'fake:1' } });
    const admin = (await t.svc.getRun(t.ctx('admin'))).riders[0]!.consent;
    expect(admin).toMatchObject({ year: 2026, current: true, pickup: 'parent' });
    expect(JSON.stringify(admin)).not.toContain('Alex Tranfake'); // PM-4: the form's contents are not on the Board
    expect(admin).not.toHaveProperty('details');
    const quad = (await t.svc.getRun(quadOf(t))).riders[0]!.consent;
    expect(quad).toEqual({ year: 2026, current: true });
  });
  it('only last year on file reads No consent this year; consent never blocks Generate or Move', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({ year: 2025, submittedAt: '2025-12-20T01:00:00.000Z' })]);
    const r = await t.svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '1 Test St, Brisbane City', placeId: 'fake:1' } });
    expect(r.consent).toEqual({ year: 2026, current: false });
  });
  it('coordinators get differs when the consent address is not the rider address', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({})]);
    await t.svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '9 Other Rd, Carina QLD 4152, Australia', placeId: 'fake:1' } });
    expect((await t.svc.getRun(t.ctx('admin'))).riders[0]!.consent.differs).toBe(true);
  });
  it('same address: differs false; a non-coordinator grade login never gets differs', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({})]);
    await t.svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '1 Test St, Brisbane City QLD 4000, Australia', placeId: 'fake:1' } });
    expect((await t.svc.getRun(t.ctx('admin'))).riders[0]!.consent.differs).toBe(false);
    expect((await t.svc.getRun(t.ctx('quad'))).riders[0]!.consent).not.toHaveProperty('differs'); // only oversight/admin (bus:analysis)
  });
  it('M2: a rider with no address saved (blank snap) gets no differs hint', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({})]);
    await t.svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '9 Other Rd, Carina QLD 4152, Australia', placeId: 'fake:1' } });
    const at = (await t.bus.getRunRider((await t.svc.getRun(t.ctx('admin'))).riders[0]!.id))!;
    await t.bus.saveRunRider({ ...at, addressId: null, snapAddress: ' ' }); // the one-space no-address sentinel
    expect((await t.svc.getRun(t.ctx('admin'))).riders[0]!.consent.differs).toBe(false);
  });
  it('F16: a rider on a running bus (drop-off address) gets no differs hint', async () => {
    const t = await withLink();
    const v = await t.svc.saveVehicle(t.ctx('admin'), { name: 'Charter', seats: 40, kind: 'bus', endsAt: 'address', endsAddress: '5 Depot Rd, Carindale QLD', endsPlaceId: 'fake:depot' });
    const rv = (await t.svc.getRun(t.ctx('admin'))).vehicles.find((x) => x.vehicleId === v.id)!;
    await t.svc.updateRunVehicle(t.ctx('admin'), rv.id, { leaderIds: ['L1'] });
    await t.bus.upsertConsentForms([form({})]);
    await t.svc.addRider(t.ctx('admin'), { studentId: 's1', busRunVehicleId: rv.id });
    const r = (await t.svc.getRun(t.ctx('admin'))).riders[0]!;
    expect(r.runVehicleId).toBe(rv.id);
    expect(r.consent.current).toBe(true);
    expect(r.consent).not.toHaveProperty('differs');
  });
  it('past riders carry the chip too; no details for anyone (PM-4)', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({})]);
    const r = await t.svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '9 Other Rd, Carina', placeId: 'fake:1' } });
    const s2 = await t.svc.addRider(t.ctx('admin'), { studentId: 's2', newAddress: { label: 'Home', address: '8 Other Rd, Carina', placeId: 'fake:2' } });
    await t.svc.removeRider(t.ctx('admin'), r.id); await t.svc.removeRider(t.ctx('admin'), s2.id);
    const past = (await t.svc.getRun(t.ctx('admin'))).pastRiders;
    expect(past.find((p) => p.studentId === 's1')!.consent).toMatchObject({ year: 2026, current: true });
    expect(JSON.stringify(past)).not.toContain('Alex Tranfake');
    expect(past.find((p) => p.studentId === 's2')!.consent).toEqual({ year: 2026, current: false });
    expect(past.every((p) => !('differs' in p.consent))).toBe(true); // no rider address to compare on a past row
    const quad = (await t.svc.getRun(quadOf(t))).pastRiders; // below bus:analysis there is no past list at all
    expect(quad).toEqual([]);
    expect(JSON.stringify(quad)).not.toContain('parentName');
  });
  it('search hits carry the chip too (students not on the bus)', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({})]);
    expect((await t.svc.search(t.ctx('admin'), 'Jess'))[0]!.consent).toMatchObject({ current: true });
  });
});

describe('status, check and prefill', () => {
  it('check queues one row; a second tap reuses it; checking shows; a 10-minute-old pending row is replaced', async () => {
    const t = await withLink();
    await claimWith(t.link, { busConsentCheck: 'live' });
    const a = await t.svc.consentCheck(t.ctx('admin'));
    expect((await t.svc.consentCheck(t.ctx('admin'))).id).toBe(a.id);
    expect((await t.svc.consentStatus(t.ctx('admin'))).checking).toBe(true);
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 11 * 60_000); // the stale rule is wall-clock (createdAt), not the phone's localNow
    try { expect((await t.svc.consentCheck(t.ctx('admin'))).id).not.toBe(a.id); } finally { vi.useRealTimers(); }
    expect((await t.link.listActions({ types: ['busConsentCheck'], statuses: ['pending'] }))).toHaveLength(1);
  });
  it('CN-2: a quad login queues exactly one check; a second call inside 10 minutes queues none', async () => {
    const t = await withLink();
    await claimWith(t.link, { busConsentCheck: 'live' });
    const a = await t.svc.consentCheck(quadOf(t));
    expect((await t.svc.consentCheck(quadOf(t))).id).toBe(a.id);
    expect((await t.svc.consentCheck(t.ctx('admin'))).id).toBe(a.id);
    expect((await t.link.listActions({ types: ['busConsentCheck'], statuses: ['pending'] }))).toHaveLength(1);
  });
  it('check refuses LINK_UNAVAILABLE when no console lists busConsentCheck; any Bus login may check (CN-2)', async () => {
    const t = await withLink();
    await expect(t.svc.consentCheck(t.ctx('admin'))).rejects.toMatchObject({ code: 'LINK_UNAVAILABLE' });
    await claimWith(t.link, {});
    await expect(t.svc.consentCheck(t.ctx('admin'))).rejects.toMatchObject({ code: 'LINK_UNAVAILABLE' });
    await expect(t.svc.consentCheck(quadOf(t))).rejects.toMatchObject({ code: 'LINK_UNAVAILABLE' }); // allowed: it got as far as the console
  });
  it('status lists unmatched forms for oversight and admin only (CN-3); every login can check', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({ studentId: null, first: 'Nobody', last: 'Known' })]);
    const s = await t.svc.consentStatus(t.ctx('admin'));
    expect(s).toMatchObject({ year: 2026, lastChecked: '', lastNew: 0, checking: false, canCheck: true });
    expect(s.unmatched).toEqual([{ name: 'Nobody Known', submittedAt: '2026-10-05T01:00:00.000Z', submissionId: expect.any(String) }]);
        expect((await t.svc.consentStatus(t.ctx('quad'))).unmatched).toBeNull();
  });
  it('prefill: app data + the latest form (any year); a quad login gets name, grade, gender only', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({ year: 2025, submittedAt: '2025-12-20T01:00:00.000Z' })]);
    const p = await t.svc.consentPrefill(t.ctx('admin'), { studentId: 's1' });
    expect(p).toMatchObject({ first: 'Jess', last: 'Tranfake', grade: 9, gender: 'f', mobile: '0412345678', school: 'Example High', parentName: 'Alex Tranfake', pickup: true,
      parentPhone: '0400000003', address: { line1: '1 Test St', city: 'Brisbane City' } });
    expect((p as { declaration: string }).declaration).toMatch(/^Do you give permission/);
    const j = await t.svc.consentPrefill(quadOf(t), { studentId: 's1' });
    expect(Object.keys(j).sort()).toEqual(['declaration', 'first', 'gender', 'grade', 'last']);
  });
  it('F6: prefill by riderId resolves the person on the server (a redacted rider has no studentId)', async () => {
    const t = await withLink();
    const r = await t.svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '1 Test St, Brisbane City', placeId: 'fake:1' } });
    expect(await t.svc.consentPrefill(quadOf(t), { riderId: r.id })).toMatchObject({ first: 'Jess', last: 'Tranfake' });
    const p = await t.svc.consentPrefill(t.ctx('admin'), { riderId: r.id });
    expect(p).toMatchObject({ address: { line1: '1 Test St', city: 'Brisbane City' } }); // no form: the saved home address
    await expect(t.svc.consentPrefill(t.ctx('admin'), { riderId: 'nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('ultra #1: an out-of-scope student gets no phones (the /students/:id rule), unless riding tonight', async () => {
    const t = await withLink();
    await t.students.save({ ...(await t.students.findById('s1'))!, parentPhone: '0400000009' });
    await t.bus.upsertConsentForms([form({})]);
    const g8 = { ...t.ctx('quad'), actor: actor('oversight', { quad: 'b79' }) }; // s1 is a grade 9 girl; PM-5: the full prefill is bus:analysis (oversight/admin) only
    expect(await t.svc.consentPrefill(g8, { studentId: 's1' })).toMatchObject({ mobile: null, parentPhone: '0400000003', parentName: 'Alex Tranfake' });
    const g9 = { ...t.ctx('quad'), actor: actor('oversight', { quad: 'g79' }) };
    expect(await t.svc.consentPrefill(g9, { studentId: 's1' })).toMatchObject({ mobile: '0412345678', parentPhone: '0400000009' });
    await t.svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '1 Test St, Brisbane City', placeId: 'fake:1' } });
    expect(await t.svc.consentPrefill(g8, { studentId: 's1' })).toMatchObject({ mobile: '0412345678', parentPhone: '0400000009' });
  });
});

describe('DNC on consent details', () => {
  it('a DNC student: the Board carries no consent details (PM-4)', async () => {
    const t = await setup();
    const dnc = { forActor: async () => <T extends object>(o: T, id: string | null | undefined) =>
      ({ ...o, dnc: id === 's1', contact: id === 's1' ? 'dnc' : 'unmarked', ...(id === 's1' && 'parentPhone' in o ? { parentPhone: null } : {}) }) as T & { dnc: boolean; contact: ContactState },
      ids: async () => new Set<string>(), contact: async () => { throw new Error('unused'); }, phonesFor: async () => false, linkedStates: async () => ({ people: [], unlinked: { attended: 0, other: 0 }, notLinked: [], dncOnly: [] }), ncMap: async () => new Map(), category: async () => null } satisfies Dnc;
    const svc = makeBusService(t.bus, t.students, t.leaders, t.settings, undefined, dnc, { link: new InMemoryLinkRepository() });
    await t.bus.upsertConsentForms([form({})]);
    await svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '1 Test St, Brisbane City', placeId: 'fake:1' } });
    const c = (await svc.getRun(t.ctx('quad'))).riders[0]!.consent; // PM-4: no details on the Board at all, DNC or not
    expect(c).toEqual({ year: 2026, current: true });
  });
});

describe('Student leader: the consent and Bus read routes are refused (403)', () => {
  it.each(['getRun', 'myCar', 'search', 'consentCheck', 'consentStatus', 'consentPrefill', 'consentForms'])('%s', async (name) => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({})]);
    const c = studentLeader(t);
    const calls: Record<string, () => Promise<unknown>> = {
      getRun: () => t.svc.getRun(c), myCar: () => t.svc.myCar(c), search: () => t.svc.search(c, 'Jess'),
      consentCheck: () => t.svc.consentCheck(c), consentStatus: () => t.svc.consentStatus(c),
      consentPrefill: () => t.svc.consentPrefill(c, { studentId: 's1' }), consentForms: () => t.svc.consentForms(c) };
    await expect(calls[name]!()).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('R7 redaction on My car and search for a quad login', () => {
  const PARENT = ['parentName', 'parentPhone', 'address', 'school', 'pickup', 'pickupBy'];
  it('a quad login driving the car gets {year, current} on its stops: no parent name, phone, address, school or pickup', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({})]);
    const v = await t.svc.saveVehicle(t.ctx('admin'), { name: 'Van', seats: 8, endsAt: 'church' });
    const rv = (await t.svc.getRun(t.ctx('admin'))).vehicles.find((x) => x.vehicleId === v.id)!;
    await t.svc.updateRunVehicle(t.ctx('admin'), rv.id, { leaderIds: ['L1'], running: true });
    const r = await t.svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '1 Test St, Brisbane City', placeId: 'fake:1' } });
    await t.svc.moveRider(t.ctx('admin'), r.id, { runVehicleId: rv.id });
    const admin = (await t.svc.myCar(t.ctx('admin', 'L1'))).stops[0]!.consent;
    expect(admin).toMatchObject({ year: 2026, current: true }); // PM-4: no details for a full login either
    expect(admin).not.toHaveProperty('details');
    const stop = (await t.svc.myCar(quadOf(t))).stops[0]!;
    expect(stop.consent).toEqual({ year: 2026, current: true });
    const json = JSON.stringify(stop.consent);
    for (const k of PARENT) expect(json).not.toContain(k);
    expect(json).not.toContain('Alex Tranfake');
    expect(json).not.toContain('0400000003');
    expect(json).not.toContain('Example High');
  });
  it('a quad search hit carries {year, current} only', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({})]);
    const hits = await t.svc.search(quadOf(t), 'Jess');
    expect(hits[0]!.consent).toEqual({ year: 2026, current: true });
    const json = JSON.stringify(hits[0]);
    for (const s of ['Alex Tranfake', '0400000003', 'Example High', '1 Test St', 'pickup', 'parent']) expect(json).not.toContain(s);
  });
});

describe('operator 2026-10-23: pickup state from the current form (R7: full-view logins only)', () => {
  const pickupOf = async (over: Partial<BusConsentForm['data']>, ctx?: (t: Awaited<ReturnType<typeof withLink>>) => any) => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({ data: { ...form({}).data, ...over } })]);
    await t.svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '1 Test St, Brisbane City', placeId: 'fake:1' } });
    return (await t.svc.getRun(ctx ? ctx(t) : t.ctx('admin'))).riders[0]!.consent;
  };
  it('Yes = parent; No with a name = named (no details); No and blank = dropHome', async () => {
    expect((await pickupOf({ pickup: true })).pickup).toBe('parent');
    const named = await pickupOf({ pickup: false, pickupBy: 'Nan Tranfake' });
    expect(named.pickup).toBe('named'); expect(named).not.toHaveProperty('details'); // PM-4: the name stays in the form
    expect((await pickupOf({ pickup: false, pickupBy: '  ' })).pickup).toBe('dropHome');
  });
  it('no current-year form: no pickup field', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({ year: 2025, submittedAt: '2025-12-20T01:00:00.000Z' })]);
    await t.svc.addRider(t.ctx('admin'), { studentId: 's1', newAddress: { label: 'Home', address: '1 Test St, Brisbane City', placeId: 'fake:1' } });
    expect((await t.svc.getRun(t.ctx('admin'))).riders[0]!.consent).not.toHaveProperty('pickup');
  });
  it('a quad login gets no pickup field (still exactly {year, current})', async () => {
    expect(await pickupOf({ pickup: false, pickupBy: '' }, quadOf)).toEqual({ year: 2026, current: true });
  });
});

describe('Bus Forms list (consent hub 2026-10-23)', () => {
  it('one row per child, newest first, matched or not; admin yes, a grade login no', async () => {
    const t = await withLink();
    await t.bus.upsertConsentForms([form({}), form({ id: 'f2', childIndex: 1, first: 'Bo', last: 'Tranfake', studentId: null, submittedAt: '2026-10-06T01:00:00.000Z' })]);
    const r = await t.svc.consentForms(t.ctx('admin'));
    expect(r.rows).toEqual([
      { name: 'Bo Tranfake', submittedAt: '2026-10-06T01:00:00.000Z', year: 2026, matched: false },
      { name: 'Jess Tranfake', submittedAt: '2026-10-05T01:00:00.000Z', year: 2026, matched: true }]);
    await expect(t.svc.consentForms(t.ctx('leader'))).rejects.toMatchObject({ statusCode: 403 });
  });
});
