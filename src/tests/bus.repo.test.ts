import { describe, it, expect } from 'vitest';
import { InMemoryBusRepository } from '../repositories/in-memory';
import type { BusRun, BusConsentForm, BusRunVehicle, BusRunRider, BusCarLog } from '../core/entities/bus';

const run = (id: string, date: string): BusRun => ({ id, serviceDate: date, version: 0, availablePoolLeaderIds: [],
  lockBy: null, lockUntil: null, lastChangeBy: null, lastChangeAt: null, undoSnapshot: null, undoUntil: null,
  createdAt: '2026-10-01T00:00:00.000Z' });

describe('InMemoryBusRepository', () => {
  it('insertRunIfAbsent is idempotent per date', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    expect((await r.insertRunIfAbsent(run('a', '2026-10-09'))).created).toBe(true);
    const second = await r.insertRunIfAbsent(run('b', '2026-10-09'));
    expect(second.created).toBe(false);
    expect(second.run.id).toBe('a');
  });
  it('bumpRun increments version and records who', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    await r.insertRunIfAbsent(run('a', '2026-10-09'));
    const b = await r.bumpRun('a', 'Sarah', '2026-10-09T09:04:00.000Z');
    expect([b.version, b.lastChangeBy]).toEqual([1, 'Sarah']);
  });
  it('deleteGuest removes their addresses; reassign moves them to a student', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    const base = { label: 'Home', address: '1 A St, Carina', placeId: null, lastUsedAt: '2026-10-01T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' };
    await r.saveAddress({ id: 'x1', studentId: null, guestId: 'g1', ...base });
    await r.saveAddress({ id: 'x2', studentId: null, guestId: 'g2', ...base });
    await r.reassignGuestAddresses('g1', 's1');
    expect((await r.listAddresses({ studentId: 's1' })).map((a) => a.id)).toEqual(['x1']);
    await r.deleteGuest('g2');
    expect(await r.listAddresses({ guestId: 'g2' })).toEqual([]);
  });
});

describe('setStopOrder (Y5)', () => {
  it('writes only the stop order, and nothing for a row in another car, not riding, or gone', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    const row = (id: string, over: Partial<BusRunRider> = {}): BusRunRider => ({ id, runId: 'a', studentId: id, guestId: null, addressId: null, runVehicleId: 'v1',
      stopOrder: 1, pinned: true, addedBy: 'Sample', addedAt: '2026-10-09T09:00:00.000Z', snapName: 'Casey Sample', snapGrade: 9, snapGender: null, snapAddress: '1 Sample St',
      snapPlaceId: null, droppedAt: null, droppedBy: null, notRiding: false, noShow: false, note: null, wasGuest: false, droppedElsewhere: null, ...over });
    const rows = [row('r1'), row('r2', { runVehicleId: 'v2' }), row('r3', { notRiding: true })];
    for (const x of rows) await r.saveRunRider(x);
    for (const id of ['r1', 'r2', 'r3', 'gone']) await r.setStopOrder(id, 'v1', 5);
    expect(await r.getRunRider('r1')).toEqual({ ...rows[0], stopOrder: 5 });
    expect(await r.getRunRider('r2')).toEqual(rows[1]);
    expect(await r.getRunRider('r3')).toEqual(rows[2]);
    expect(await r.getRunRider('gone')).toBeNull();
  });
});

describe('run lock + undo (R2)', () => {
  it('tryLock only succeeds when unlocked or expired; release/setUndo/setPoolIds touch only their own fields', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    await r.insertRunIfAbsent(run('a', '2026-10-09'));
    const t0 = '2026-10-09T09:00:00.000Z', t30 = '2026-10-09T09:00:30.000Z';
    expect((await r.tryLock('a', 'Sarah', t0, t30))!.lockBy).toBe('Sarah');
    expect(await r.tryLock('a', 'Tom', '2026-10-09T09:00:10.000Z', '2026-10-09T09:00:40.000Z')).toBeNull();
    expect((await r.tryLock('a', 'Tom', '2026-10-09T09:00:31.000Z', '2026-10-09T09:01:01.000Z'))!.lockBy).toBe('Tom');
    await r.setPoolIds('a', ['L1']);
    expect(await r.getRun('a')).toMatchObject({ lockBy: 'Tom', availablePoolLeaderIds: ['L1'] });
    await r.setUndo('a', [{ riderId: 'x', runVehicleId: null, stopOrder: null, pinned: false }], t30);
    await r.releaseLock('a', 'Tom');
    expect(await r.getRun('a')).toMatchObject({ lockBy: null, lockUntil: null, undoUntil: t30, availablePoolLeaderIds: ['L1'] });
  });

  // I3 (controller ruling): a successful tryLock and a releaseLock must bump the run version —
  // otherwise other phones' 10s version poll never notices the lock and the
  // "<name> is generating routes…" banner only shows if someone happens to reopen the page.
  it('I3: a successful tryLock and releaseLock each bump the version; a failed tryLock does not', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    await r.insertRunIfAbsent(run('a', '2026-10-09'));
    const t0 = '2026-10-09T09:00:00.000Z', t30 = '2026-10-09T09:00:30.000Z';
    expect((await r.getRun('a'))!.version).toBe(0);
    expect((await r.tryLock('a', 'Sarah', t0, t30))!.version).toBe(1);
    expect(await r.tryLock('a', 'Tom', '2026-10-09T09:00:10.000Z', '2026-10-09T09:00:40.000Z')).toBeNull();
    expect((await r.getRun('a'))!.version).toBe(1); // the rejected tryLock changed nothing
    await r.releaseLock('a', 'Sarah');
    expect((await r.getRun('a'))!.version).toBe(2);
  });

  // M1: a generate that overran LOCK_MS must not clear a lock a second, legitimate generate has
  // since taken over — releaseLock only clears a lock the caller itself still holds.
  it('M1: releaseLock is a no-op for a caller who no longer holds the lock', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    await r.insertRunIfAbsent(run('a', '2026-10-09'));
    const t0 = '2026-10-09T09:00:00.000Z', t30 = '2026-10-09T09:00:30.000Z';
    await r.tryLock('a', 'Sarah', t0, t30); // Sarah's generate overran LOCK_MS…
    await r.tryLock('a', 'Tom', '2026-10-09T09:01:00.000Z', '2026-10-09T09:01:30.000Z'); // …Tom's legitimately took over
    await r.releaseLock('a', 'Sarah'); // Sarah's stale finally{} fires last
    expect(await r.getRun('a')).toMatchObject({ lockBy: 'Tom' }); // Tom's lock survives
    await r.releaseLock('a', 'Tom');
    expect((await r.getRun('a'))!.lockBy).toBeNull();
  });

  // Task 2: M1 above uses two different names (Sarah/Tom) — but the real prod bug is the SAME
  // leader, two devices, so bus.service.ts must never pass the bare display name as `by`. Both
  // repos already match `by` as an opaque string, so a "<name>#<token>" value (minted once per
  // generate() call) fixes this with no repo code change and no migration — proven here directly
  // against the repo, independent of bus.service.ts's own lock-by-token wiring.
  it('Task 2: a per-call token suffix on lock_by lets a stale same-NAME release miss a newer same-name lock', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    await r.insertRunIfAbsent(run('a', '2026-10-09'));
    const t0 = '2026-10-09T09:00:00.000Z', t30 = '2026-10-09T09:00:30.000Z';
    await r.tryLock('a', 'Sarah#tok1', t0, t30); // Sarah's phone A generate
    await r.tryLock('a', 'Sarah#tok2', '2026-10-09T09:01:00.000Z', '2026-10-09T09:01:30.000Z'); // Sarah's phone B takes over
    await r.releaseLock('a', 'Sarah#tok1'); // phone A's stale finally{} fires last — SAME display name as phone B
    expect(await r.getRun('a')).toMatchObject({ lockBy: 'Sarah#tok2' }); // phone B's lock survives
    await r.releaseLock('a', 'Sarah#tok2');
    expect((await r.getRun('a'))!.lockBy).toBeNull();
  });
});

const form = (id: string, sub: string, i: number, over: Partial<BusConsentForm> = {}): BusConsentForm => ({
  id, submissionId: sub, childIndex: i, submittedAt: '2026-10-21T09:15:00.000Z', year: 2026, studentId: null, guestId: null,
  first: 'Jamie', last: 'Sample', source: 'public', createdAt: '2026-10-21T09:20:00.000Z',
  data: { grade: 8, gender: 'female', mobile: '0400000001', school: 'Example High', address: { line1: '1 Test St', line2: '-', postcode: '4000', city: 'Brisbane City', state: 'QLD' },
    parentName: 'Alex Sample', parentPhone: '0400000003', pickup: true, pickupBy: '', filedBy: null }, ...over });

describe('InMemoryBusRepository drop home consent forms', () => {
  it('upsert is idempotent on (submissionId, childIndex), keeps id and owner, counts only new', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    expect(await r.upsertConsentForms([form('f1', 's1', 0), form('f2', 's1', 1)])).toBe(2);
    await r.setConsentFormOwners([{ id: 'f1', studentId: 'st1', guestId: null }]);
    expect(await r.upsertConsentForms([form('fX', 's1', 0, { first: 'Jamie-Leefake' })])).toBe(0);
    const all = await r.listConsentForms();
    expect(all).toHaveLength(2);
    expect(all.find((f) => f.childIndex === 0)).toMatchObject({ id: 'f1', studentId: 'st1', first: 'Jamie-Leefake' });
  });
  it('purge drops forms of years before the cut and old submits; guest rows move to the student', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    await r.upsertConsentForms([form('a', 's1', 0, { year: 2024 }), form('b', 's2', 0, { year: 2025, guestId: 'g1' })]);
    await r.insertConsentSubmit({ id: 'x', studentId: null, guestId: 'g1', leaderId: null, leaderName: 'Pat', submittedAt: '2024-12-01T00:00:00.000Z',
      readOutConfirmed: true, elvantoResult: 'sent', first: 'Jamie', last: 'Sample' });
    await r.purgeConsentForms(2025, '2025-01-01T00:00:00.000Z');
    expect((await r.listConsentForms()).map((f) => f.id)).toEqual(['b']);
    expect(await r.listConsentSubmits()).toHaveLength(0);
    await r.reassignGuestConsentForms('g1', 'st9');
    expect((await r.listConsentForms())[0]).toMatchObject({ studentId: 'st9', guestId: null });
  });
});

describe('L7 T1: car log, retention, lift asks (in-memory)', () => {
  const rv = (id: string, runId: string): BusRunVehicle => ({ id, runId, vehicleId: null, ownerLeaderId: null, name: 'Van', seats: 8,
    plate: null, running: true, leaderIds: [], endsAt: 'church', endsAddress: null, endsPlaceId: null, colourIndex: 0, locked: false,
    leaderSnap: [], loggedAt: null, loggedBy: null, carLog: null });
  const rider = (id: string, runId: string): BusRunRider => ({ id, runId, studentId: 's1', guestId: null, addressId: null,
    runVehicleId: null, stopOrder: null, pinned: false, addedBy: 'x', addedAt: '2026-10-01T00:00:00.000Z', snapName: 'Sam Sample',
    snapGrade: 9, snapGender: 'male', snapAddress: '', snapPlaceId: null, droppedAt: null, droppedBy: null, notRiding: false,
    noShow: false, note: null, wasGuest: false, droppedElsewhere: null });
  const log: BusCarLog = { note: 'n', riderIds: ['x1'], warnings: [{ kind: 'alone', riderId: null, note: 'ok' }], savedAt: '2026-10-09T09:00:00.000Z', savedBy: 'Tom' };

  it('saveRunVehicle after saveCarLog keeps the log even when passed nulls', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    await r.insertRunIfAbsent(run('a', '2026-10-09'));
    await r.saveRunVehicle(rv('v1', 'a'));
    await r.saveCarLog('v1', { loggedAt: '2026-10-09T08:00:00.000Z', loggedBy: 'Pat', carLog: log });
    const saved = await r.saveRunVehicle({ ...rv('v1', 'a'), leaderIds: ['L1'] });
    expect([saved.loggedAt, saved.loggedBy, saved.carLog]).toEqual(['2026-10-09T08:00:00.000Z', 'Pat', log]);
    const [read] = await r.listRunVehicles('a');
    expect([read!.leaderIds, read!.carLog]).toEqual([['L1'], log]);
  });
  it('deleteRunsBefore removes older runs with their children and keeps the cutoff date', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    await r.insertRunIfAbsent(run('old1', '2026-10-02'));
    await r.insertRunIfAbsent(run('old2', '2026-10-09'));
    await r.insertRunIfAbsent(run('keep', '2026-10-10'));
    for (const id of ['old1', 'old2', 'keep']) {
      await r.saveRunVehicle(rv(`v-${id}`, id));
      await r.saveRunRider(rider(`r-${id}`, id));
      await r.insertRunEdit({ id: `e-${id}`, runId: id, at: '2026-10-01T00:00:00.000Z', by: 'x', detail: 'd' });
      await r.insertLiftAskIfAbsent(id, 's1');
    }
    expect(await r.deleteRunsBefore('2026-10-10')).toBe(2);
    expect((await r.listRuns()).map((x) => x.id)).toEqual(['keep']);
    const all = ['old1', 'old2', 'keep'];
    expect((await r.listRunVehiclesOf(all)).map((x) => x.runId)).toEqual(['keep']);
    expect((await r.listRunRidersOf(all)).map((x) => x.runId)).toEqual(['keep']);
    expect((await r.listRunEdits(all)).map((x) => x.runId)).toEqual(['keep']);
    expect(await r.listLiftAsks('old1')).toEqual([]);
    expect(await r.listLiftAsks('keep')).toEqual([{ studentId: 's1', needsLift: false }]);
    expect(await r.deleteRunsBefore('2026-10-10')).toBe(0);
  });
  it('insertLiftAskIfAbsent claims once, also when two race', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    expect(await r.insertLiftAskIfAbsent('a', 's1')).toBe(true);
    expect(await r.insertLiftAskIfAbsent('a', 's1')).toBe(false);
    const both = await Promise.all([r.insertLiftAskIfAbsent('a', 's2'), r.insertLiftAskIfAbsent('a', 's2')]);
    expect(both.filter(Boolean)).toHaveLength(1);
  });
  it('L7 T14 (fable #5a): the same claim gets true again until the yes; another claim or none stays false', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    expect(await r.insertLiftAskIfAbsent('a', 's1', 'tabA')).toBe(true);
    expect(await r.insertLiftAskIfAbsent('a', 's1', 'tabA')).toBe(true); // the first reply was lost
    expect(await r.insertLiftAskIfAbsent('a', 's1', 'tabB')).toBe(false);
    expect(await r.insertLiftAskIfAbsent('a', 's1')).toBe(false);
    await r.setLiftNeeded('a', 's1');
    expect(await r.insertLiftAskIfAbsent('a', 's1', 'tabA')).toBe(false);
    expect(await r.listLiftAsks('a')).toEqual([{ studentId: 's1', needsLift: true }]);
  });
  it('setLiftNeeded sets needsLift, and creates the row when there is no ask (N2)', async () => {
    const r = new InMemoryBusRepository(); await r.init();
    await r.insertLiftAskIfAbsent('a', 's1');
    await r.setLiftNeeded('a', 's1');
    await r.setLiftNeeded('a', 's2');
    expect((await r.listLiftAsks('a')).sort((x, y) => x.studentId.localeCompare(y.studentId)))
      .toEqual([{ studentId: 's1', needsLift: true }, { studentId: 's2', needsLift: true }]);
  });
});
