import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeAll } from 'vitest';
import { busCrypt, toPrefs, encSnapAddress, decSnapAddress, toRunVehicle, toVehicle, toAddress, toRider } from '../repositories/supabase/supabase.bus';

beforeAll(() => {
  process.env['FIELD_ENCRYPTION_KEY'] = Buffer.alloc(32, 2).toString('base64');
  process.env['FIELD_ENCRYPTION_KEY_ID'] = 'k1';
});

describe('bus field encryption', () => {
  it('round-trips and is bound to its row', () => {
    const ct = busCrypt.enc('24 Wynnum Rd, Carina', 'bus_addresses:address:a1');
    expect(ct).toMatch(/^v1\./);
    expect(busCrypt.dec(ct, 'bus_addresses:address:a1')).toBe('24 Wynnum Rd, Carina');
    expect(() => busCrypt.dec(ct, 'bus_addresses:address:OTHER')).toThrow();
  });
  it('tolerates plaintext and null', () => {
    expect(busCrypt.dec('plain', 'x')).toBe('plain');
    expect(busCrypt.dec(null, 'x')).toBeNull();
    expect(busCrypt.enc(null, 'x')).toBeNull();
  });
  it('bus consent form data round-trips under its own row AAD', () => {
    const ct = busCrypt.enc(JSON.stringify({ parentName: 'Alex Sample' }), 'bus_consent_forms:data:f1');
    expect(JSON.parse(busCrypt.dec(ct, 'bus_consent_forms:data:f1')!)).toEqual({ parentName: 'Alex Sample' });
    expect(() => busCrypt.dec(ct, 'bus_consent_forms:data:f2')).toThrow();
  });
  // Task D (owner, 2026-10-08): bus_run_riders.snap_address is `text not null`; busCrypt.enc('')
  // short-circuits to null (would violate that constraint), so an address-less rider's '' snap
  // address is encrypted via a one-space sentinel instead and must decrypt back to ''.
  it('snap_address round-trips an empty string via the one-space sentinel, never writing null', () => {
    const ct = encSnapAddress('', 'r1');
    expect(ct).not.toBeNull();
    expect(decSnapAddress(ct, 'r1')).toBe('');
    const normalCt = encSnapAddress('24 Wynnum Rd, Carina', 'r1');
    expect(decSnapAddress(normalCt, 'r1')).toBe('24 Wynnum Rd, Carina');
  });
});

describe('leader prefs prefGrades (int[] column, not encrypted)', () => {
  it('maps pref_grades onto prefGrades', () => {
    const row = { leader_id: 'L1', in_pool: true, own_car: null, last_own_rider_keys: [], pref_grades: [9, 10] };
    expect(toPrefs(row).prefGrades).toEqual([9, 10]);
  });
  it('defaults to [] when the column is absent (pre-migration row)', () => {
    const row = { leader_id: 'L1', in_pool: false, own_car: null, last_own_rider_keys: [] };
    expect(toPrefs(row).prefGrades).toEqual([]);
  });
});

describe('run vehicle locked (I11, migration 0034)', () => {
  const row = (over: Record<string, unknown> = {}) => ({ id: 'rv1', run_id: 'r1', vehicle_id: 'v1', owner_leader_id: null, name: 'Van',
    seats: 8, plate: null, running: true, leader_ids: [], ends_at: 'church', ends_address: null, ends_place_id: null, colour_index: 0,
    leader_snap: [], ...over });
  it('reads locked from the row', () => {
    expect(toRunVehicle(row({ locked: true })).locked).toBe(true);
    expect(toRunVehicle(row({ locked: false })).locked).toBe(false);
  });
  it('a row from before 0034 (no column) reads as unlocked', () => {
    expect(toRunVehicle(row()).locked).toBe(false);
  });
});

describe('BUS-2 charter bus (migration 0038)', () => {
  const vehicleRow = { id: 'v1', name: 'Charter', plate: null, seats: 20, pref_grades: [], ends_at: 'address', ends_address: null,
    ends_place_id: null, sort: 0, archived: false, created_at: '2026-10-18T00:00:00Z', updated_at: '2026-10-18T00:00:00Z' };
  const runVehicleRow = { id: 'rv1', run_id: 'r1', vehicle_id: 'v1', owner_leader_id: null, name: 'Charter', seats: 20, plate: null,
    running: true, leader_ids: [], ends_at: 'address', ends_address: null, ends_place_id: null, colour_index: 0, leader_snap: [] };
  const addressRow = { id: 'a1', student_id: 's1', guest_id: null, label: 'Bus drop off', address: '9 Hall St', place_id: null,
    last_used_at: '2026-10-18T00:00:00Z', created_at: '2026-10-18T00:00:00Z' };
  it('kind and vehicle_id round-trip; old rows read as car / no bus', () => {
    expect(toVehicle({ ...vehicleRow, kind: 'bus' }).kind).toBe('bus');
    expect(toVehicle({ ...vehicleRow, kind: undefined }).kind).toBe('car');
    expect(toRunVehicle({ ...runVehicleRow, kind: 'bus' }).kind).toBe('bus');
    expect(toRunVehicle(runVehicleRow).kind).toBe('car');
    expect(toAddress({ ...addressRow, vehicle_id: 'v1' }).vehicleId).toBe('v1');
    expect(toAddress({ ...addressRow }).vehicleId).toBeNull();
  });
  it('0038 is additive only', () => {
    const sql = readFileSync(join(__dirname, '..', '..', 'supabase', 'migrations', '0038_bus_charter.sql'), 'utf8');
    expect(sql).not.toMatch(/drop |rename |alter column|concurrently/i);
    expect((sql.match(/add column if not exists/gi) ?? []).length).toBe(3);
  });
});

describe('L7 0066: car log and dropped elsewhere are encrypted per row', () => {
  const rvRow = { id: 'rv1', run_id: 'r1', vehicle_id: null, owner_leader_id: null, name: 'Van', seats: 8, plate: null, running: true,
    leader_ids: [], ends_at: 'church', ends_address: null, ends_place_id: null, colour_index: 0, leader_snap: [] };
  const riderRow = { id: 'x1', run_id: 'r1', student_id: 's1', guest_id: null, address_id: null, run_vehicle_id: null, stop_order: null,
    pinned: false, added_by: 'x', added_at: '2026-10-09T00:00:00Z', snap_name: 'Sam Sample', snap_grade: 9, snap_gender: 'male',
    snap_address: ' ', snap_place_id: null, dropped_at: null, dropped_by: null, not_riding: false, no_show: false, note: null, was_guest: false };
  const log = { note: 'Mum met us', riderIds: ['x1'], warnings: [{ kind: 'alone', riderId: null, note: 'ok' }], savedAt: '2026-10-09T09:00:00.000Z', savedBy: 'Tom' };

  it('car_log round-trips under its own AAD; another row cannot read it; null stays null', () => {
    const ct = busCrypt.enc(JSON.stringify(log), 'bus_run_vehicles:car_log:rv1');
    const v = toRunVehicle({ ...rvRow, logged_at: '2026-10-09T08:00:00Z', logged_by: 'Pat', car_log: ct });
    expect([v.loggedAt, v.loggedBy, v.carLog]).toEqual(['2026-10-09T08:00:00Z', 'Pat', log]);
    expect(() => toRunVehicle({ ...rvRow, id: 'rv2', car_log: ct })).toThrow();
    expect([toRunVehicle(rvRow).loggedAt, toRunVehicle(rvRow).loggedBy, toRunVehicle(rvRow).carLog]).toEqual([null, null, null]);
  });
  it('dropped_elsewhere round-trips as note does; null reads as null', () => {
    const ct = busCrypt.enc('At the park', 'bus_run_riders:dropped_elsewhere:x1');
    expect(toRider({ ...riderRow, dropped_elsewhere: ct }).droppedElsewhere).toBe('At the park');
    expect(() => toRider({ ...riderRow, id: 'x2', dropped_elsewhere: ct })).toThrow();
    expect(toRider(riderRow).droppedElsewhere).toBeNull();
  });
});
