import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MINISTRY_CONFIG_DEFAULTS, mergeMinistryConfig, DEFAULT_CONSENT_DECLARATION } from '../core/ministry-config';
import { can } from '../services/access-control';
import type { Actor } from '../core/entities/user';
import { currentRunDate, localDay, isServiceDay, addDays, eligibilityOf, capacityOf, nameMatches, suburbOf, riderKey, phoneKey, phoneMatches, suburbOnly, tidyName, carWarnings, chipOrder, latestRides, retentionCutoff, BUS_LOG_YEARS, RECENT_RIDE_DAYS } from '../services/bus-logic';

const A = (role: string): Actor => ({ id: 'x', role: role as any, displayName: 'X', grade: null as any, quad: null as any });

describe('bus config defaults', () => {
  it('module off, no ministry-specific values', () => {
    expect(MINISTRY_CONFIG_DEFAULTS.modules.busMinistry).toBe(false);
    expect(MINISTRY_CONFIG_DEFAULTS.labels.busMinistry).toBe('Drop Home Ministry');
    expect(MINISTRY_CONFIG_DEFAULTS.busMinistry).toEqual({
      churchAddress: '', churchPlaceId: '', leaveTime: '21:00',
      targetRouteMin: 45, prefWeightMin: 10, genderWeightMin: 120,
      detourMin: 10, detourPct: 20, coordinatorLeaderIds: [],
      // bus consent (spec 2026-10-22): the drafted declaration is the one deliberate default (G1 approves it)
      consentDeclaration: DEFAULT_CONSENT_DECLARATION, consentLastChecked: '', consentLastNew: 0,
      suggestMinSaveMin: 5, suggestMax: 3, // SG-1
    });
  });
  it('merges a partial busMinistry patch', () => {
    const m = mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { busMinistry: { leaveTime: '20:30' } });
    expect(m.busMinistry.leaveTime).toBe('20:30');
    expect(m.busMinistry.targetRouteMin).toBe(45);
  });
});

describe('T7 Drop Home Ministry label', () => {
  it('a stored old default reads as the new text, a custom label is kept', () => {
    const old = mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { labels: { busMinistry: 'Bus Ministry' } });
    expect(old.labels.busMinistry).toBe('Drop Home Ministry');
    expect(mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { labels: { busMinistry: 'Rides' } }).labels.busMinistry).toBe('Rides');
  });
  it('the SPA L() maps the old default too (a settings blob cached before the rename)', () => {
    const src = readFileSync(join(__dirname, '../../public/index.html'), 'utf8');
    const m = /const DEFAULT_LABELS[\s\S]*?\nfunction L\(key\) \{[\s\S]*?\n\}\n/.exec(src);
    expect(m).not.toBeNull();
    const mk = (v: string) => new Function('S', m![0] + '; return L("busMinistry");')({ settings: { ministryConfig: { labels: { busMinistry: v } } } });
    expect(mk('Bus Ministry')).toBe('Drop Home Ministry');
    expect(mk('')).toBe('Drop Home Ministry');
    expect(mk('Rides')).toBe('Rides');
  });
});

describe('bus RBAC', () => {
  it('matches the spec matrix', () => {
    // Student leader (2026-12): a leader has bus:lift only (the drop-home request), no Bus screen
    expect(['leader', 'quad', 'oversight', 'admin'].map((r) => can(A(r), 'bus:use'))).toEqual([false, true, true, true]);
    expect(['leader', 'quad', 'oversight', 'admin'].map((r) => can(A(r), 'bus:roster'))).toEqual([false, true, true, true]); // PM-1
    expect(['leader', 'quad', 'oversight', 'admin'].map((r) => can(A(r), 'bus:coordinate'))).toEqual([false, true, true, true]);
    expect(['leader', 'quad', 'oversight', 'admin'].map((r) => can(A(r), 'bus:lift'))).toEqual([true, true, true, true]);
    expect(can(A('checkin'), 'bus:use')).toBe(false); // the check-in login holds bus:lift only
    expect(['leader', 'quad', 'oversight', 'admin'].map((r) => can(A(r), 'bus:analysis'))).toEqual([false, false, true, true]);
  });
});

describe('currentRunDate (Friday = 5)', () => {
  it('Wednesday → coming Friday', () => expect(currentRunDate('2026-10-07T15:00', 5)).toBe('2026-10-09'));
  it('Friday evening → today', () => expect(currentRunDate('2026-10-09T19:05', 5)).toBe('2026-10-09'));
  it('Saturday 00:40 → still last night (drivers out late)', () => expect(currentRunDate('2026-10-10T00:40', 5)).toBe('2026-10-09'));
  it('Saturday 06:00 → next Friday', () => expect(currentRunDate('2026-10-10T06:00', 5)).toBe('2026-10-16'));
  it('works for a Sunday ministry', () => expect(currentRunDate('2026-10-07T10:00', 0)).toBe('2026-10-11'));
});
describe('eligibility + capacity', () => {
  it('from leader genders', () => {
    expect(eligibilityOf(['male'])).toEqual({ male: true, female: false, unknown: false });
    expect(eligibilityOf(['male', 'female'])).toEqual({ male: true, female: true, unknown: false });
    expect(eligibilityOf([null])).toEqual({ male: false, female: false, unknown: true });
    expect(eligibilityOf([])).toEqual({ male: false, female: false, unknown: true });
  });
  it('capacity never negative', () => { expect(capacityOf(12, 2)).toBe(10); expect(capacityOf(1, 3)).toBe(0); });
});
describe('names + suburb', () => {
  it('token prefix match, any order, accent-insensitive', () => {
    expect(nameMatches('kim ril', 'Riley', 'Kim')).toBe(true);
    expect(nameMatches('zoe', 'Zoë', 'Ng')).toBe(true);
    expect(nameMatches('ril x', 'Riley', 'Kim')).toBe(false);
  });
  it('Y8: folded text: apostrophes, accents, spaces and two-word names; still starts-with only', () => {
    for (const [q, f, l] of [['obrien', 'Sam', "O'Brien"], ['o brien', 'Sam', "O'Brien"], ["o'brien", 'Sam', 'O\u2019Brien'], ['sam obr', 'Sam', "O'Brien"],
      ['zoe', 'Zoë', 'Sample'], ['mary jane s', 'Mary Jane', 'Sample'], ['maryjane', 'Mary-Jane', 'Sample'], ['sample mary', 'Mary Jane', 'Sample']] as const)
      expect(nameMatches(q, f, l), q).toBe(true);
    for (const [q, f, l] of [['jane', 'Mary Jane', 'Sample'], ['brien', 'Sam', "O'Brien"], ["'-", 'Sam', "O'Brien"], ['  ', 'Sam', 'Sample']] as const)
      expect(nameMatches(q, f, l), q).toBe(false);
  });
  it('suburb from a Google-style address', () => {
    expect(suburbOf('24 Wynnum Rd, Carina QLD 4152, Australia')).toBe('Carina');
    expect(suburbOf('12 Smith St')).toBe('12 Smith St');
  });
  it('rider key', () => expect(riderKey({ studentId: null, guestId: 'g1' })).toBe('g:g1'));
});
describe('phone matching (Task 2: guest↔student suggestions)', () => {
  it('leading 0 / 61 / +61 all normalise to the same key', () => {
    expect(phoneKey('0412 345 678')).toBe('412345678');
    expect(phoneKey('61412345678')).toBe('412345678');
    expect(phoneKey('+61 412 345 678')).toBe('412345678');
  });
  it('matches across formats, ignores short/garbage numbers', () => {
    expect(phoneMatches('0412345678', '+61 412 345 678')).toBe(true);
    expect(phoneMatches('0412345678', '0498765432')).toBe(false);
    expect(phoneMatches(null, null)).toBe(false);
    expect(phoneMatches('12345', '12345')).toBe(false); // too short to be real
  });
});
describe('suburbOnly (strict: blank when unsure, never a street)', () => {
  it('spec table', () => {
    expect(suburbOnly('Unit 3, 24 Wynnum Rd, Carina QLD 4152, Australia')).toBe('Carina');
    expect(suburbOnly('24 Wynnum Rd Carina QLD 4152')).toBe('');
    expect(suburbOnly('24 Wynnum Rd')).toBe('');
    expect(suburbOnly(' ')).toBe('');
  });
  it('normal Places address', () => expect(suburbOnly('8 Smith St, Carina QLD 4152, Australia')).toBe('Carina'));
  it('state is case-sensitive: lower-case state is unsure', () => expect(suburbOnly('8 Smith St, carina qld 4152')).toBe(''));
  it('multi-word suburb', () => expect(suburbOnly('8 Smith St, Mount Gravatt East QLD 4122, Australia')).toBe('Mount Gravatt East'));
  it('a part with a street word is rejected', () => expect(suburbOnly('Wynnum Rd QLD 4178')).toBe(''));
  // T11: the Places autocomplete text the app stores has no postcode (repo fixture
  // routing.google-requests.test.ts: '24 Wynnum Rd, Carina QLD, Australia').
  it.each([
    ['24 Wynnum Rd, Carina QLD, Australia', 'Carina'],
    ['3/24 Wynnum Rd, Carina QLD, Australia', 'Carina'],
    ['Wynnum Rd, Carina QLD, Australia', 'Carina'],
    ['Unit 3, 24 Wynnum Rd, Carina QLD, Australia', 'Carina'],
    ['8 Smith St, Mount Gravatt East QLD, Australia', 'Mount Gravatt East'],
    ['12 Hawken Dr, St Lucia QLD 4067, Australia', 'St Lucia'],
    ['12 Hawken Dr, St Lucia QLD, Australia', 'St Lucia'],
    ['5 Caxton St, Petrie Terrace QLD, Australia', 'Petrie Terrace'],
    ['5 Caxton St, Petrie Terrace QLD 4000, Australia', 'Petrie Terrace'],
  ])('no-postcode and street-word suburbs: %s -> %s', (addr, want) => expect(suburbOnly(addr)).toBe(want));
  it.each([
    '24 Wynnum Rd Carina QLD',
    'Wynnum Rd QLD',
    'Shop 2, Wynnum Rd QLD 4178, Australia',
    'Lot 4 QLD, Australia',
    '24 QLD, Australia',
    'St Kilda Rd QLD, Australia',
    'Australia',
  ])('never a number or a street: %s -> ""', (addr) => expect(suburbOnly(addr)).toBe(''));
});

describe('tidyName (I10)', () => {
  it.each([
    ['john', 'John'], ['SMITH', 'Smith'], ["o'brien", "O'Brien"], ['O’NEIL', 'O’Neil'], ['mary-jane', 'Mary-Jane'],
    ['mcdonald', 'McDonald'], ['MCKENZIE', 'McKenzie'], ['zoë', 'Zoë'], ['DeShawn', 'DeShawn'], ['  ann   lee ', 'Ann Lee'],
  ])('%s -> %s', (input, out) => expect(tidyName(input)).toBe(out));
});

describe('trip dates (BUS-1)', () => {
  it('localDay: before 06:00 is the previous day', () => {
    expect(localDay('2026-10-10T00:40')).toBe('2026-10-09');
    expect(localDay('2026-10-14T19:00')).toBe('2026-10-14');
  });
  it('isServiceDay: Friday=5', () => {
    expect(isServiceDay('2026-10-09', 5)).toBe(true);
    expect(isServiceDay('2026-10-14', 5)).toBe(false);
  });
  it('addDays crosses months', () => { expect(addDays('2026-10-30', 3)).toBe('2026-11-02'); });
});

describe('L7 T2: carWarnings, latestRides, retentionCutoff', () => {
  const rd = (id: string, gender: 'male' | 'female' | null = 'male', consentOk = true) => ({ id, gender, consentOk });
  it('carWarnings: alone, female, consent; bus exempt from the first two; fixed order; nothing else', () => {
    expect(carWarnings({ adults: 1, femaleAdult: false, bus: false }, [rd('a')])).toEqual([{ kind: 'alone', riderId: null }]);
    expect(carWarnings({ adults: 2, femaleAdult: false, bus: false }, [rd('a')])).toEqual([]);
    expect(carWarnings({ adults: 2, femaleAdult: false, bus: false }, [rd('a', 'female')])).toEqual([{ kind: 'female', riderId: null }]);
    expect(carWarnings({ adults: 2, femaleAdult: true, bus: false }, [rd('a', 'female')])).toEqual([]);
    expect(carWarnings({ adults: 1, femaleAdult: false, bus: true }, [rd('a', 'female', false)])).toEqual([{ kind: 'consent', riderId: 'a' }]);
    expect(carWarnings({ adults: 2, femaleAdult: true, bus: false }, [rd('b', 'male', false), rd('a', 'male', false)]))
      .toEqual([{ kind: 'consent', riderId: 'b' }, { kind: 'consent', riderId: 'a' }]);
    expect(carWarnings({ adults: 1, femaleAdult: false, bus: false }, [rd('a', 'female', false)]).map((w) => w.kind))
      .toEqual(['alone', 'female', 'consent']);
    expect(carWarnings({ adults: 3, femaleAdult: true, bus: false }, [])).toEqual([]);
  });
  it('latestRides: latest ride per rider; notRiding / noShow skipped; fleet car vs own car / bus / no car', () => {
    const runs = [{ id: 'r1', serviceDate: '2026-10-02' }, { id: 'r2', serviceDate: '2026-10-09' }];
    const vehicles = [{ id: 'f1', vehicleId: 'V1', kind: 'car' as const }, { id: 'f2', vehicleId: 'V1', kind: 'car' as const },
      { id: 'own', vehicleId: null, kind: 'car' as const }, { id: 'bus', vehicleId: 'B1', kind: 'bus' as const }];
    const r = (runId: string, studentId: string | null, runVehicleId: string | null, x: { notRiding?: boolean; noShow?: boolean; guestId?: string } = {}) =>
      ({ runId, studentId, guestId: x.guestId ?? null, runVehicleId, notRiding: x.notRiding ?? false, noShow: x.noShow ?? false });
    const m = latestRides(runs, [
      r('r1', 's1', 'f1'), r('r2', 's1', 'own'),           // latest = own car
      r('r2', 's2', 'f2'), r('r1', 's2', 'bus'),           // latest = fleet car
      r('r2', 's3', 'f2', { notRiding: true }), r('r1', 's3', 'bus'),
      r('r2', 's4', 'f2', { noShow: true }),
      r('r2', null, null, { guestId: 'g1' }),               // no car still counts
      r('r1', 's5', 'bus'),
    ], vehicles);
    expect(m.get('s:s1')).toEqual({ date: '2026-10-09', fleetVehicleId: null });
    expect(m.get('s:s2')).toEqual({ date: '2026-10-09', fleetVehicleId: 'V1' });
    expect(m.get('s:s3')).toEqual({ date: '2026-10-02', fleetVehicleId: null });
    expect(m.has('s:s4')).toBe(false);
    expect(m.get('g:g1')).toEqual({ date: '2026-10-09', fleetVehicleId: null });
    expect(m.get('s:s5')).toEqual({ date: '2026-10-02', fleetVehicleId: null });
  });
  it('latestRides fleetOnly: a newer own-car ride after an older fleet ride returns the fleet car; default unchanged', () => {
    const runs = [{ id: 'r1', serviceDate: '2026-10-02' }, { id: 'r2', serviceDate: '2026-10-09' }];
    const vehicles = [{ id: 'f1', vehicleId: 'V1', kind: 'car' as const }, { id: 'own', vehicleId: null, kind: 'car' as const }, { id: 'bus', vehicleId: 'B1', kind: 'bus' as const }];
    const r = (runId: string, studentId: string, runVehicleId: string | null) => ({ runId, studentId, guestId: null, runVehicleId, notRiding: false, noShow: false });
    const rows = [r('r1', 's1', 'f1'), r('r2', 's1', 'own'), r('r1', 's2', 'bus'), r('r2', 's3', null)];
    expect(latestRides(runs, rows, vehicles).get('s:s1')).toEqual({ date: '2026-10-09', fleetVehicleId: null });
    const m = latestRides(runs, rows, vehicles, true);
    expect(m.get('s:s1')).toEqual({ date: '2026-10-02', fleetVehicleId: 'V1' });
    expect(m.has('s:s2')).toBe(false); // a bus ride is not a fleet car
    expect(m.has('s:s3')).toBe(false); // no car at all
  });
  it('retentionCutoff: same date three years back; 29 Feb clamps to 28 Feb', () => {
    expect(BUS_LOG_YEARS).toBe(3);
    expect(RECENT_RIDE_DAYS).toBe(56);
    expect(retentionCutoff('2029-10-09')).toBe('2026-10-09');
    expect(retentionCutoff('2028-02-29')).toBe('2025-02-28');
    expect(retentionCutoff('2029-03-01')).toBe('2026-03-01');
  });
});

// BB-5: chip order
describe('chipOrder (BB-5)', () => {
  const r = (name: string, gender: 'male' | 'female' | null, grade: number | null) => ({ name, gender, grade });
  it('girls first, then guys, then unknown; youngest first; null grade last; then name', () => {
    const out = chipOrder([r('Sam L', 'male', 9), r('Sample H', 'female', 10), r('Dummyton K', 'female', 8), r('Dummyton W', 'male', 8), r('Sample T', 'female', null), r('Amy Q', 'female', 8), r('Kit Z', null, 7), r('Bob B', 'male', null)]);
    expect(out.map((x) => x.name)).toEqual(['Amy Q', 'Dummyton K', 'Sample H', 'Sample T', 'Dummyton W', 'Sam L', 'Bob B', 'Kit Z']);
  });
  it('never throws on null gender or null grade, and does not mutate the input', () => {
    const inp = [r('B', null, null), r('A', null, null)];
    expect(chipOrder(inp).map((x) => x.name)).toEqual(['A', 'B']);
    expect(inp.map((x) => x.name)).toEqual(['B', 'A']);
    expect(chipOrder([])).toEqual([]);
  });
});
