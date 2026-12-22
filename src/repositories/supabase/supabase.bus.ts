import type { SqlClient } from './client';
import { toIso } from './client';
import { isEncrypted, decryptField, maybeEncrypt, encryptField } from '../../utils/field-crypto';
import type { IBusRepository } from '../interfaces/entity-repositories';
import type { BusVehicle, BusLeaderPrefs, BusGuest, BusAddress, BusRun, BusRunVehicle, BusRunVehicleWrite, BusRunRider,
  BusOwnCar, EndsAt, BusGender, BusConsentForm, BusConsentSubmit, BusUndoEntry, BusRunEdit, BusCarLog } from '../../core/entities/bus';

export const busCrypt = {
  enc: (v: string | null | undefined, aad: string): string | null => maybeEncrypt(v, aad),
  dec: (v: unknown, aad: string): string | null => (v == null ? null : isEncrypted(v) ? decryptField(v, aad) : String(v)),
};
const iso = (v: unknown) => (v == null ? null : toIso(v));
// Task D (owner, 2026-10-08): bus_run_riders.snap_address is `text not null`, and
// maybeEncrypt('') short-circuits to null (field-crypto's deliberate "never store ciphertext of
// nothing" rule) — which would violate that NOT NULL constraint for a rider whose current address
// was just deleted (snapAddress: ''). Rather than a migration, encrypt a one-space sentinel for
// that one case and decrypt it back to '' here — invisible outside this file.
const EMPTY_SNAP_ADDRESS = ' ';
export function encSnapAddress(v: string, id: string): string {
  return v === '' ? encryptField(EMPTY_SNAP_ADDRESS, `bus_run_riders:snap_address:${id}`) : busCrypt.enc(v, `bus_run_riders:snap_address:${id}`)!;
}
export function decSnapAddress(v: unknown, id: string): string {
  const d = busCrypt.dec(v, `bus_run_riders:snap_address:${id}`)!;
  return d === EMPTY_SNAP_ADDRESS ? '' : d;
}

export function toVehicle(r: Record<string, any>): BusVehicle {
  return { id: r.id, name: r.name, plate: r.plate ?? null, seats: r.seats, prefGrades: r.pref_grades ?? [],
    endsAt: r.ends_at as EndsAt,
    endsAddress: busCrypt.dec(r.ends_address, `bus_vehicles:ends_address:${r.id}`),
    endsPlaceId: busCrypt.dec(r.ends_place_id, `bus_vehicles:ends_place_id:${r.id}`),
    sort: r.sort, archived: r.archived, createdAt: toIso(r.created_at), updatedAt: toIso(r.updated_at), kind: r.kind ?? 'car' };
}
function ownCarOut(o: BusOwnCar | null, leaderId: string): unknown {
  if (!o) return null;
  return { ...o, endsAddress: busCrypt.enc(o.endsAddress, `bus_leader_prefs:own_car_address:${leaderId}`),
    endsPlaceId: busCrypt.enc(o.endsPlaceId, `bus_leader_prefs:own_car_place:${leaderId}`) };
}
function ownCarIn(o: any, leaderId: string): BusOwnCar | null {
  if (!o) return null;
  return { ...o, endsAddress: busCrypt.dec(o.endsAddress, `bus_leader_prefs:own_car_address:${leaderId}`),
    endsPlaceId: busCrypt.dec(o.endsPlaceId, `bus_leader_prefs:own_car_place:${leaderId}`) };
}
export function toPrefs(r: Record<string, any>): BusLeaderPrefs {
  return { id: r.leader_id, inPool: r.in_pool,
    ownCar: ownCarIn(r.own_car, r.leader_id), lastOwnRiderKeys: r.last_own_rider_keys ?? [], prefGrades: r.pref_grades ?? [] };
}
function toGuest(r: Record<string, any>): BusGuest {
  return { id: r.id, firstName: r.first_name, lastName: r.last_name, grade: r.grade ?? null, gender: (r.gender ?? null) as BusGender,
    phone: busCrypt.dec(r.phone, `bus_guests:phone:${r.id}`), linkedStudentId: r.linked_student_id ?? null,
    dismissed: r.dismissed, createdAt: toIso(r.created_at), lastRiddenAt: iso(r.last_ridden_at) };
}
export function toAddress(r: Record<string, any>): BusAddress {
  return { id: r.id, studentId: r.student_id ?? null, guestId: r.guest_id ?? null, label: r.label,
    address: busCrypt.dec(r.address, `bus_addresses:address:${r.id}`)!,
    placeId: busCrypt.dec(r.place_id, `bus_addresses:place_id:${r.id}`),
    lastUsedAt: toIso(r.last_used_at), createdAt: toIso(r.created_at), vehicleId: r.vehicle_id ?? null };
}
function toRun(r: Record<string, any>): BusRun {
  return { id: r.id, serviceDate: typeof r.service_date === 'string' ? r.service_date.slice(0, 10) : toIso(r.service_date).slice(0, 10),
    version: r.version, availablePoolLeaderIds: r.available_pool_leader_ids ?? [],
    lockBy: r.lock_by ?? null, lockUntil: iso(r.lock_until), lastChangeBy: r.last_change_by ?? null,
    lastChangeAt: iso(r.last_change_at), undoSnapshot: r.undo_snapshot ?? null, undoUntil: iso(r.undo_until),
    createdAt: toIso(r.created_at) };
}
export function toRunVehicle(r: Record<string, any>): BusRunVehicle {
  return { id: r.id, runId: r.run_id, vehicleId: r.vehicle_id ?? null, ownerLeaderId: r.owner_leader_id ?? null,
    name: r.name, seats: r.seats, plate: r.plate ?? null, running: r.running, leaderIds: r.leader_ids ?? [],
    endsAt: r.ends_at as EndsAt,
    endsAddress: busCrypt.dec(r.ends_address, `bus_run_vehicles:ends_address:${r.id}`),
    endsPlaceId: busCrypt.dec(r.ends_place_id, `bus_run_vehicles:ends_place_id:${r.id}`),
    colourIndex: r.colour_index, leaderSnap: r.leader_snap ?? [], locked: r.locked ?? false, kind: r.kind ?? 'car',
    loggedAt: iso(r.logged_at), loggedBy: r.logged_by ?? null, carLog: carLogIn(r.car_log, r.id) };
}
const carLogIn = (v: unknown, id: string): BusCarLog | null => {
  const t = busCrypt.dec(v, `bus_run_vehicles:car_log:${id}`);
  return t == null ? null : (JSON.parse(t) as BusCarLog);
}
export function toRider(r: Record<string, any>): BusRunRider {
  return { id: r.id, runId: r.run_id, studentId: r.student_id ?? null, guestId: r.guest_id ?? null,
    addressId: r.address_id ?? null, runVehicleId: r.run_vehicle_id ?? null, stopOrder: r.stop_order ?? null,
    pinned: r.pinned, addedBy: r.added_by, addedAt: toIso(r.added_at),
    snapName: busCrypt.dec(r.snap_name, `bus_run_riders:snap_name:${r.id}`)!,
    snapGrade: r.snap_grade ?? null, snapGender: (r.snap_gender ?? null) as BusGender,
    snapAddress: decSnapAddress(r.snap_address, r.id),
    snapPlaceId: busCrypt.dec(r.snap_place_id, `bus_run_riders:snap_place_id:${r.id}`),
    droppedAt: iso(r.dropped_at), droppedBy: r.dropped_by ?? null,
    notRiding: r.not_riding ?? false, noShow: r.no_show ?? false, wasGuest: r.was_guest ?? false,
    note: busCrypt.dec(r.note, `bus_run_riders:note:${r.id}`),
    droppedElsewhere: busCrypt.dec(r.dropped_elsewhere, `bus_run_riders:dropped_elsewhere:${r.id}`) };
}
function toEdit(r: Record<string, any>): BusRunEdit {
  return { id: r.id, runId: r.run_id, at: toIso(r.at), by: r.by, detail: busCrypt.dec(r.detail, `bus_run_edits:detail:${r.id}`) ?? '' };
}
export function toConsentForm(r: Record<string, any>): BusConsentForm {
  return { id: r.id, submissionId: r.submission_id, childIndex: Number(r.child_index), submittedAt: toIso(r.submitted_at), year: Number(r.year),
    studentId: r.student_id ?? null, guestId: r.guest_id ?? null, first: r.first, last: r.last,
    data: JSON.parse(busCrypt.dec(r.data, `bus_consent_forms:data:${r.id}`) ?? '{}'), source: r.source, createdAt: toIso(r.created_at) };
}

export class SupabaseBusRepository implements IBusRepository {
  constructor(private sql: SqlClient) {}
  private j(v: unknown) { return this.sql.json(v as Parameters<typeof this.sql.json>[0]); }

  async init(): Promise<void> {}

  async listVehicles() { return (await this.sql`select * from bus_vehicles order by sort, name`).map(toVehicle); }
  async getVehicle(id: string) { const r = await this.sql`select * from bus_vehicles where id = ${id}`; return r[0] ? toVehicle(r[0]) : null; }
  async saveVehicle(v: BusVehicle) {
    const r = await this.sql`
      insert into bus_vehicles (id, name, plate, seats, pref_grades, ends_at, ends_address, ends_place_id, sort, archived, created_at, updated_at, kind)
      values (${v.id}, ${v.name}, ${v.plate}, ${v.seats}, ${this.j(v.prefGrades)}, ${v.endsAt},
        ${busCrypt.enc(v.endsAddress, `bus_vehicles:ends_address:${v.id}`)}, ${busCrypt.enc(v.endsPlaceId, `bus_vehicles:ends_place_id:${v.id}`)},
        ${v.sort}, ${v.archived}, ${v.createdAt}, ${v.updatedAt}, ${v.kind ?? 'car'})
      on conflict (id) do update set name = excluded.name, plate = excluded.plate, seats = excluded.seats,
        pref_grades = excluded.pref_grades, ends_at = excluded.ends_at, ends_address = excluded.ends_address,
        ends_place_id = excluded.ends_place_id, sort = excluded.sort, archived = excluded.archived, updated_at = excluded.updated_at, kind = excluded.kind
      returning *`;
    return toVehicle(r[0]!);
  }

  async listLeaderPrefs() { return (await this.sql`select * from bus_leader_prefs`).map(toPrefs); }
  async getLeaderPrefs(id: string) { const r = await this.sql`select * from bus_leader_prefs where leader_id = ${id}`; return r[0] ? toPrefs(r[0]) : null; }
  async saveLeaderPrefs(p: BusLeaderPrefs) {
    const r = await this.sql`
      insert into bus_leader_prefs (leader_id, in_pool, own_car, last_own_rider_keys, pref_grades)
      values (${p.id}, ${p.inPool}, ${p.ownCar ? this.j(ownCarOut(p.ownCar, p.id)) : null}, ${this.j(p.lastOwnRiderKeys)}, ${p.prefGrades})
      on conflict (leader_id) do update set in_pool = excluded.in_pool,
        own_car = excluded.own_car, last_own_rider_keys = excluded.last_own_rider_keys, pref_grades = excluded.pref_grades
      returning *`;
    return toPrefs(r[0]!);
  }

  async listGuests() { return (await this.sql`select * from bus_guests order by created_at desc`).map(toGuest); }
  async getGuest(id: string) { const r = await this.sql`select * from bus_guests where id = ${id}`; return r[0] ? toGuest(r[0]) : null; }
  async saveGuest(g: BusGuest) {
    const r = await this.sql`
      insert into bus_guests (id, first_name, last_name, grade, gender, phone, linked_student_id, dismissed, created_at, last_ridden_at)
      values (${g.id}, ${g.firstName}, ${g.lastName}, ${g.grade}, ${g.gender}, ${busCrypt.enc(g.phone, `bus_guests:phone:${g.id}`)},
        ${g.linkedStudentId}, ${g.dismissed}, ${g.createdAt}, ${g.lastRiddenAt})
      on conflict (id) do update set first_name = excluded.first_name, last_name = excluded.last_name, grade = excluded.grade,
        gender = excluded.gender, phone = excluded.phone, linked_student_id = excluded.linked_student_id,
        dismissed = excluded.dismissed, last_ridden_at = excluded.last_ridden_at
      returning *`;
    return toGuest(r[0]!);
  }
  async deleteGuest(id: string) { await this.sql`delete from bus_guests where id = ${id}`; } // addresses cascade

  async listAddresses(o: { studentId?: string; guestId?: string }) {
    const r = o.studentId
      ? await this.sql`select * from bus_addresses where student_id = ${o.studentId} order by last_used_at desc`
      : await this.sql`select * from bus_addresses where guest_id = ${o.guestId ?? null} order by last_used_at desc`;
    return r.map(toAddress);
  }
  async listAllAddresses() { return (await this.sql`select * from bus_addresses`).map(toAddress); }
  async getAddress(id: string) { const r = await this.sql`select * from bus_addresses where id = ${id}`; return r[0] ? toAddress(r[0]) : null; }
  async saveAddress(a: BusAddress) {
    const r = await this.sql`
      insert into bus_addresses (id, student_id, guest_id, label, address, place_id, last_used_at, created_at, vehicle_id)
      values (${a.id}, ${a.studentId}, ${a.guestId}, ${a.label}, ${busCrypt.enc(a.address, `bus_addresses:address:${a.id}`)},
        ${busCrypt.enc(a.placeId, `bus_addresses:place_id:${a.id}`)}, ${a.lastUsedAt}, ${a.createdAt}, ${a.vehicleId ?? null})
      on conflict (id) do update set student_id = excluded.student_id, guest_id = excluded.guest_id, label = excluded.label,
        address = excluded.address, place_id = excluded.place_id, last_used_at = excluded.last_used_at, vehicle_id = excluded.vehicle_id
      returning *`;
    return toAddress(r[0]!);
  }
  async deleteAddress(id: string) { await this.sql`delete from bus_addresses where id = ${id}`; }
  async deleteAddressesOf(o: { studentId?: string; guestId?: string }) {
    if (o.studentId) await this.sql`delete from bus_addresses where student_id = ${o.studentId}`;
    else await this.sql`delete from bus_addresses where guest_id = ${o.guestId ?? null}`;
  }
  async reassignGuestAddresses(guestId: string, studentId: string) {
    await this.sql`update bus_addresses set student_id = ${studentId}, guest_id = null where guest_id = ${guestId}`;
  }

  async getRunByDate(d: string) { const r = await this.sql`select * from bus_runs where service_date = ${d}`; return r[0] ? toRun(r[0]) : null; }
  async getRun(id: string) { const r = await this.sql`select * from bus_runs where id = ${id}`; return r[0] ? toRun(r[0]) : null; }
  async listRuns() { return (await this.sql`select * from bus_runs order by service_date desc`).map(toRun); }
  async insertRunIfAbsent(run: BusRun) {
    const ins = await this.sql`
      insert into bus_runs (id, service_date, version, available_pool_leader_ids, created_at)
      values (${run.id}, ${run.serviceDate}, 0, ${this.j(run.availablePoolLeaderIds)}, ${run.createdAt})
      on conflict (service_date) do nothing returning *`;
    if (ins[0]) return { run: toRun(ins[0]), created: true };
    return { run: (await this.getRunByDate(run.serviceDate))!, created: false };
  }
  async bumpRun(id: string, by: string, at: string) {
    const r = await this.sql`update bus_runs set version = version + 1, last_change_by = ${by}, last_change_at = ${at} where id = ${id} returning *`;
    return toRun(r[0]!);
  }

  async listRunVehicles(runId: string) { return (await this.sql`select * from bus_run_vehicles where run_id = ${runId} order by colour_index`).map(toRunVehicle); }
  async saveRunVehicle(v: BusRunVehicleWrite) {
    const r = await this.sql`
      insert into bus_run_vehicles (id, run_id, vehicle_id, owner_leader_id, name, seats, plate, running, leader_ids, ends_at, ends_address, ends_place_id, colour_index, leader_snap, locked, kind)
      values (${v.id}, ${v.runId}, ${v.vehicleId}, ${v.ownerLeaderId}, ${v.name}, ${v.seats}, ${v.plate}, ${v.running}, ${this.j(v.leaderIds)},
        ${v.endsAt}, ${busCrypt.enc(v.endsAddress, `bus_run_vehicles:ends_address:${v.id}`)},
        ${busCrypt.enc(v.endsPlaceId, `bus_run_vehicles:ends_place_id:${v.id}`)}, ${v.colourIndex}, ${this.j(v.leaderSnap)}, ${v.locked ?? false}, ${v.kind ?? 'car'})
      on conflict (id) do update set name = excluded.name, seats = excluded.seats, plate = excluded.plate, running = excluded.running,
        leader_ids = excluded.leader_ids, ends_at = excluded.ends_at, ends_address = excluded.ends_address,
        ends_place_id = excluded.ends_place_id, colour_index = excluded.colour_index, leader_snap = excluded.leader_snap, locked = excluded.locked, kind = excluded.kind
      returning *`;
    return toRunVehicle(r[0]!);
  }
  async deleteRunVehicle(id: string) { await this.sql`delete from bus_run_vehicles where id = ${id}`; } // riders' run_vehicle_id → null (FK set null)

  async listRunRiders(runId: string) { return (await this.sql`select * from bus_run_riders where run_id = ${runId} order by added_at`).map(toRider); }
  async getRunRider(id: string) { const r = await this.sql`select * from bus_run_riders where id = ${id}`; return r[0] ? toRider(r[0]) : null; }
  async saveRunRider(x: BusRunRider) {
    const r = await this.sql`
      insert into bus_run_riders (id, run_id, student_id, guest_id, address_id, run_vehicle_id, stop_order, pinned, added_by, added_at,
        snap_name, snap_grade, snap_gender, snap_address, snap_place_id, dropped_at, dropped_by,
        not_riding, no_show, note, was_guest, dropped_elsewhere)
      values (${x.id}, ${x.runId}, ${x.studentId}, ${x.guestId}, ${x.addressId}, ${x.runVehicleId}, ${x.stopOrder}, ${x.pinned},
        ${x.addedBy}, ${x.addedAt}, ${busCrypt.enc(x.snapName, `bus_run_riders:snap_name:${x.id}`)}, ${x.snapGrade}, ${x.snapGender},
        ${encSnapAddress(x.snapAddress, x.id)}, ${busCrypt.enc(x.snapPlaceId, `bus_run_riders:snap_place_id:${x.id}`)},
        ${x.droppedAt}, ${x.droppedBy}, ${x.notRiding}, ${x.noShow}, ${busCrypt.enc(x.note, `bus_run_riders:note:${x.id}`)}, ${x.wasGuest},
        ${busCrypt.enc(x.droppedElsewhere, `bus_run_riders:dropped_elsewhere:${x.id}`)})
      on conflict (id) do update set student_id = excluded.student_id, guest_id = excluded.guest_id, address_id = excluded.address_id,
        run_vehicle_id = excluded.run_vehicle_id, stop_order = excluded.stop_order, pinned = excluded.pinned,
        snap_name = excluded.snap_name, snap_grade = excluded.snap_grade, snap_gender = excluded.snap_gender,
        snap_address = excluded.snap_address, snap_place_id = excluded.snap_place_id,
        dropped_at = excluded.dropped_at, dropped_by = excluded.dropped_by,
        not_riding = excluded.not_riding, no_show = excluded.no_show, note = excluded.note, was_guest = excluded.was_guest,
        dropped_elsewhere = excluded.dropped_elsewhere
      returning *`;
    return toRider(r[0]!);
  }
  async setStopOrder(id: string, runVehicleId: string, n: number) {
    await this.sql`update bus_run_riders set stop_order = ${n} where id = ${id} and run_vehicle_id = ${runVehicleId} and not_riding = false`;
  }
  async deleteRunRider(id: string) { await this.sql`delete from bus_run_riders where id = ${id}`; }
  async listRunRidersOf(ids: string[]) {
    return ids.length ? (await this.sql`select * from bus_run_riders where run_id = any(${ids}::uuid[]) order by added_at`).map(toRider) : [];
  }
  async listRunVehiclesOf(ids: string[]) {
    return ids.length ? (await this.sql`select * from bus_run_vehicles where run_id = any(${ids}::uuid[]) order by colour_index`).map(toRunVehicle) : [];
  }
  async listRunEdits(ids: string[]) {
    return ids.length ? (await this.sql`select * from bus_run_edits where run_id = any(${ids}::uuid[]) order by at desc`).map(toEdit) : [];
  }
  async insertRunEdit(e: BusRunEdit) {
    await this.sql`insert into bus_run_edits (id, run_id, at, by, detail)
      values (${e.id}, ${e.runId}, ${e.at}, ${e.by}, ${busCrypt.enc(e.detail, `bus_run_edits:detail:${e.id}`)})`;
  }

  async listConsentForms() { return (await this.sql`select * from bus_consent_forms`).map(toConsentForm); }
  async upsertConsentForms(rows: BusConsentForm[]) {
    let added = 0;
    for (const f of rows) {
      const r = await this.sql`
        insert into bus_consent_forms (id, submission_id, child_index, submitted_at, year, student_id, guest_id, first, last, data, source, created_at)
        values (${f.id}, ${f.submissionId}, ${f.childIndex}, ${f.submittedAt}, ${f.year}, ${f.studentId}, ${f.guestId}, ${f.first}, ${f.last},
          ${busCrypt.enc(JSON.stringify(f.data), `bus_consent_forms:data:${f.id}`)}, ${f.source}, ${f.createdAt})
        on conflict (submission_id, child_index) do nothing returning id`;
      if (r.length) { added++; continue; }
      const [old] = await this.sql`select id from bus_consent_forms where submission_id = ${f.submissionId} and child_index = ${f.childIndex}`;
      await this.sql`update bus_consent_forms set submitted_at = ${f.submittedAt}, year = ${f.year}, first = ${f.first}, last = ${f.last},
        data = ${busCrypt.enc(JSON.stringify(f.data), `bus_consent_forms:data:${old!.id}`)} where id = ${old!.id}`;
    }
    return added;
  }
  async setConsentFormOwners(changes: { id: string; studentId: string | null; guestId: string | null }[]) {
    for (const ch of changes) await this.sql`update bus_consent_forms set student_id = ${ch.studentId}, guest_id = ${ch.guestId} where id = ${ch.id}`;
  }
  async purgeConsentForms(beforeYear: number, submitsBefore: string) {
    await this.sql`delete from bus_consent_forms where year < ${beforeYear}`;
    await this.sql`delete from bus_consent_submits where submitted_at < ${submitsBefore}`;
  }
  async reassignGuestConsentForms(guestId: string, studentId: string) {
    await this.sql`update bus_consent_forms set student_id = ${studentId}, guest_id = null where guest_id = ${guestId}`;
  }
  async insertConsentSubmit(s: BusConsentSubmit) {
    // leader_id is a plain uuid (no FK): a leader can be deleted and the audit stays.
    await this.sql`insert into bus_consent_submits (id, student_id, guest_id, leader_id, leader_name, submitted_at, read_out_confirmed, elvanto_result, name)
      values (${s.id}, ${s.studentId}, ${s.guestId}, ${s.leaderId}, ${s.leaderName}, ${s.submittedAt}, true, ${s.elvantoResult},
        ${busCrypt.enc(`${s.first}|${s.last}`, `bus_consent_submits:name:${s.id}`)})`;
  }
  async listConsentSubmits() {
    return (await this.sql`select * from bus_consent_submits`).map((r): BusConsentSubmit => {
      const [first = '', last = ''] = (busCrypt.dec(r.name, `bus_consent_submits:name:${r.id}`) ?? '|').split('|');
      return { id: r.id, studentId: r.student_id ?? null, guestId: r.guest_id ?? null, leaderId: r.leader_id ?? null, leaderName: r.leader_name,
        submittedAt: toIso(r.submitted_at), readOutConfirmed: true, elvantoResult: r.elvanto_result, first, last };
    });
  }

  async tryLock(id: string, by: string, nowIso: string, untilIso: string) {
    // I3: bump the version so other phones' 10s version poll notices the lock and shows
    // "<name> is generating routes…" instead of staying on a stale, unlocked-looking view.
    const r = await this.sql`update bus_runs set lock_by = ${by}, lock_until = ${untilIso}, version = version + 1
      where id = ${id} and (lock_until is null or lock_until <= ${nowIso}) returning *`;
    return r[0] ? toRun(r[0]) : null;
  }
  async releaseLock(id: string, by: string) { // I3 (version bump) + M1 (only clear a lock `by` still holds)
    await this.sql`update bus_runs set lock_by = null, lock_until = null, version = version + 1 where id = ${id} and lock_by = ${by}`;
  }
  async setUndo(id: string, snap: BusUndoEntry[] | null, until: string | null) {
    await this.sql`update bus_runs set undo_snapshot = ${snap ? this.j(snap) : null}, undo_until = ${until} where id = ${id}`;
  }
  async setPoolIds(id: string, ids: string[]) {
    await this.sql`update bus_runs set available_pool_leader_ids = ${this.j(ids)} where id = ${id}`;
  }

  async saveCarLog(id: string, v: { loggedAt: string; loggedBy: string | null; carLog: BusCarLog }) {
    await this.sql`update bus_run_vehicles set logged_at = ${v.loggedAt}, logged_by = ${v.loggedBy},
      car_log = ${busCrypt.enc(JSON.stringify(v.carLog), `bus_run_vehicles:car_log:${id}`)} where id = ${id}`;
  }
  async deleteRunsBefore(serviceDate: string) { // children cascade from bus_runs (0011, 0014, 0066)
    return (await this.sql`delete from bus_runs where service_date < ${serviceDate} returning id`).length;
  }
  async listLiftAsks(runId: string) {
    return (await this.sql`select student_id, needs_lift from bus_lift_asks where run_id = ${runId}`)
      .map((r) => ({ studentId: r['student_id'] as string, needsLift: r['needs_lift'] as boolean }));
  }
  async insertLiftAskIfAbsent(runId: string, studentId: string, claim: string | null = null) {
    // L7 T14 (fable #5a): the no-op update returns the row only for the same claim, still unanswered.
    return (await this.sql`insert into bus_lift_asks (run_id, student_id, claim) values (${runId}, ${studentId}, ${claim})
      on conflict (run_id, student_id) do update set claim = bus_lift_asks.claim
      where bus_lift_asks.claim = excluded.claim and not bus_lift_asks.needs_lift returning 1`).length === 1;
  }
  async setLiftNeeded(runId: string, studentId: string) {
    await this.sql`insert into bus_lift_asks (run_id, student_id, needs_lift) values (${runId}, ${studentId}, true)
      on conflict (run_id, student_id) do update set needs_lift = true`;
  }
  async clearLiftNeeded(runId: string, studentId: string) {
    await this.sql`update bus_lift_asks set needs_lift = false where run_id = ${runId} and student_id = ${studentId}`;
  }
}
