// COMP-1 / COMP-2: a phone still running the ysc-v203/v204 SPA keeps working against the round-2026-12 server.
import { describe, it, expect } from 'vitest';
import { busFixture } from './helpers/bus-fixtures';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { buildContainer } from '../container';
import { buildRoutes } from '../api/http/router';
import { addDays } from '../services/bus-logic';
import { generateId } from '../utils/id';

// Every /bus route the v204 router had (git 28d7a6dd). None may be removed or renamed.
const V204_ROUTES = ['POST /bus/google-check', 'GET /bus/run', 'GET /bus/run/cars', 'GET /bus/run/version', 'PATCH /bus/run/pool', 'POST /bus/run/own-car',
  'DELETE /bus/run/own-car', 'POST /bus/run/my-car/stops', 'POST /bus/run/my-car/optimise', 'DELETE /bus/past-riders', 'PATCH /bus/run/vehicles/:id',
  'GET /bus/search', 'GET /bus/my-car', 'GET /bus/my-logs', 'POST /bus/my-car/log', 'GET /bus/lift', 'POST /bus/lift', 'POST /bus/riders', 'PATCH /bus/riders/:id',
  'GET /bus/riders/:id/addresses', 'DELETE /bus/riders/:id/addresses/:addressId', 'GET /bus/addresses', 'DELETE /bus/riders/:id', 'POST /bus/riders/:id/move',
  'POST /bus/riders/:id/dropped', 'POST /bus/riders/:id/elsewhere', 'GET /bus/consent/status', 'POST /bus/consent/check', 'GET /bus/consent/forms',
  'GET /bus/consent/prefill', 'POST /bus/consent-form', 'POST /bus/guests', 'GET /bus/guests/pending', 'POST /bus/guests/:id/link', 'POST /bus/guests/:id/dismiss',
  'POST /bus/vehicles', 'PATCH /bus/vehicles/:id', 'PATCH /bus/leader-prefs/:leaderId', 'PATCH /bus/runs/:id/riders/:riderId', 'GET /bus/history',
  'GET /bus/places/autocomplete', 'GET /bus/places/details', 'POST /bus/run/generate', 'POST /bus/run/undo', 'POST /bus/run/unassign-all', 'GET /bus/analysis',
  'POST /bus/analysis/extra-cars', 'GET /bus/history/:runId/map', 'GET /bus/analysis/map'];

async function world() {
  const link = new InMemoryLinkRepository();
  await link.addRoster(['1', '2'].map((n) => ({ personId: `p${n}`, firstName: 'Casey', lastName: 'Sample', gender: null, grade: 9, kind: 'student' as const })));
  await link.setMatches(['1', '2'].map((n) => ({ personId: `p${n}`, studentId: `s${n}`, match: 'manual' as const })));
  const f = await busFixture({ link });
  return { ...f, link, coord: f.ctx('oversight', 'L1') };
}

describe('COMP-1 routes and calls', () => {
  it('every v204 /bus route is still registered', async () => {
    const { services } = await buildContainer();
    const have = new Set(buildRoutes(services).filter((r) => r.path.startsWith('/bus')).map((r) => `${r.method} ${r.path}`));
    expect(V204_ROUTES.filter((r) => !have.has(r))).toEqual([]);
  });

  it('a coordinator login: Generate, Unassign all, Lift (personId, lift:true) and Move still answer with the old shapes', async () => {
    const w = await world();
    const van = await w.car('Van', 8, ['L1', 'L2']);
    const jess = await w.rider('s1'); await w.rider('s2');
    expect(await w.svc.generate(w.coord, { mode: 'all' })).toMatchObject({ placed: 2, unassigned: 0 });
    expect(await w.svc.moveRider(w.coord, jess.id, { runVehicleId: van })).toBeTruthy();
    expect(await w.svc.unassignAll(w.coord)).toBeTruthy();
    // a recent rider, then the cached phone's lift prompt answer
    const { run } = await w.bus.insertRunIfAbsent({ id: generateId(), serviceDate: addDays('2026-10-09', -7), version: 0, availablePoolLeaderIds: [], lockBy: null,
      lockUntil: null, lastChangeBy: null, lastChangeAt: null, undoSnapshot: null, undoUntil: null, createdAt: '2026-01-01T00:00:00.000Z' });
    await w.bus.saveRunRider({ id: generateId(), runId: run.id, studentId: 's3', guestId: null, addressId: null, runVehicleId: null, stopOrder: null,
      pinned: false, addedBy: 'x', addedAt: '2026-01-01T00:00:00.000Z', snapName: 'Riley Kimfake', snapGrade: 10, snapGender: 'male', snapAddress: '',
      snapPlaceId: null, droppedAt: null, droppedBy: null, notRiding: false, noShow: false, note: null, wasGuest: false, droppedElsewhere: null });
    await w.link.addRoster([{ personId: 'p3', firstName: 'Casey', lastName: 'Sample', gender: null, grade: 10, kind: 'student' as const }]);
    await w.link.setMatches([{ personId: 'p3', studentId: 's3', match: 'manual' as const }]);
    await w.bus.saveAddress({ id: 'a1', studentId: 's3', guestId: null, label: 'Home', address: '1 Sample St, Testville', placeId: 'fake:a1', lastUsedAt: '2026-10-01T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' });
    expect(await w.svc.lift(w.coord, { personId: 'p3', lift: true })).toMatchObject({ ok: true });
  });

  it('COMP-2: GET /bus/run keeps every v204 field; only the ids are nulled', async () => {
    const w = await world();
    await w.car('Van', 8, ['L1']);
    await w.rider('s1');
    const v = await w.svc.getRun(w.coord);
    for (const k of ['run', 'vehicles', 'riders', 'leaders', 'availablePoolLeaderIds', 'fleet', 'canCoordinate', 'pendingNewPeople', 'pastRiders', 'onCarLeaders'])
      expect(v).toHaveProperty(k);
    for (const k of ['lastChangeBy', 'lockBy']) expect(v.run).toHaveProperty(k);
    const r = v.riders[0]!;
    for (const k of ['id', 'studentId', 'guestId', 'addressId', 'runVehicleId', 'stopOrder', 'pinned', 'name', 'grade', 'gender', 'address', 'placeId', 'consent',
      'droppedAt', 'droppedBy', 'droppedElsewhere']) expect(r).toHaveProperty(k);
    expect([r.studentId, r.guestId, r.addressId, r.placeId]).toEqual([null, null, null, null]); // PM-4, accepted
    for (const k of ['capacity', 'eligibility', 'leaderNames', 'needsFemaleLeader']) expect(v.vehicles[0]).toHaveProperty(k);
  });
});
