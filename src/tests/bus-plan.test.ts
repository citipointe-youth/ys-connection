import { describe, it, expect } from 'vitest';
import { autoFillPool, riderCost, endPlaceOf, leaveIso, buildFleetProblem, buildSingleProblem, placementsFrom, skipPairs, detours, HISTORY_WEIGHT_MIN, isFillTarget, canTake, aloneAfter, fillSeats, type GuardCar, type FleetCar } from '../services/bus-plan';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';

const W = { targetRouteMin: 45, genderWeightMin: 120, prefWeightMin: 10 };
const mixed = { female: true, male: true, unknown: false };
const boysOnly = { female: false, male: true, unknown: false };
const unknown = { female: false, male: false, unknown: true };

describe('autoFillPool', () => {
  it('review L2: a full (or over-full) bus still gets a pool leader — a bus is never full', () => {
    const out = autoFillPool([{ id: 'b', seats: 3, leaderIds: [], fixedRiders: 4, bus: true, endsAt: 'address' }],
      [{ id: 'P', gender: 'male' }], () => 'male', { female: 0, male: 4 });
    expect(out.get('b')).toEqual(['P']);
  });
  const g: Record<string, 'male' | 'female'> = { M1: 'male', F1: 'female', F3: 'female', M2: 'male' };
  it('keeps leaders already on the car and picks pool leaders so girl/boy seats match the roster', () => {
    const out = autoFillPool(
      [{ id: 'A', seats: 10, leaderIds: ['M1'] }, { id: 'B', seats: 8, leaderIds: [] }],
      [{ id: 'F1', gender: 'female' }, { id: 'M2', gender: 'male' }, { id: 'F3', gender: 'female' }],
      (id) => g[id] ?? null, { female: 8, male: 4 });
    expect(out.get('A')).toEqual(['M1', 'F1']);
    expect(out.get('B')).toEqual(['F3', 'M2']);
  });
  it('leaves cars with 2 leaders alone and does nothing with an empty pool', () => {
    expect(autoFillPool([{ id: 'A', seats: 8, leaderIds: ['M1', 'F1'] }], [{ id: 'F3', gender: 'female' }], (id) => g[id] ?? null, { female: 1, male: 1 }).size).toBe(0);
    expect(autoFillPool([{ id: 'A', seats: 8, leaderIds: [] }], [], () => null, { female: 1, male: 1 }).size).toBe(0);
  });
  // Known follow-up (2026-10-06): a 2nd leader must not bump a rider already fixed to the car.
  it('does not add a 2nd leader if it would drop capacity below the riders already fixed to the car', () => {
    const blocked = autoFillPool([{ id: 'A', seats: 4, leaderIds: ['M1'], fixedRiders: 3 }],
      [{ id: 'F1', gender: 'female' }], (id) => g[id] ?? null, { female: 1, male: 0 });
    expect(blocked.size).toBe(0);
    const ok = autoFillPool([{ id: 'A', seats: 4, leaderIds: ['M1'], fixedRiders: 2 }],
      [{ id: 'F1', gender: 'female' }], (id) => g[id] ?? null, { female: 1, male: 0 });
    expect(ok.get('A')).toEqual(['M1', 'F1']);
  });
  // Task 9 (owner): a car ending at a drop-off address sends its driver home — a pool leader
  // added there would be stranded. Leaders already on it (hand-assigned) are untouched.
  it('never adds a pool leader to a car ending at an address; a church/last_drop car still fills', () => {
    const endsAtAddress = autoFillPool(
      [{ id: 'A', seats: 8, leaderIds: ['M1'], endsAt: 'address' }],
      [{ id: 'F1', gender: 'female' }], (id) => g[id] ?? null, { female: 1, male: 0 });
    expect(endsAtAddress.size).toBe(0);
    const endsAtChurch = autoFillPool(
      [{ id: 'A', seats: 8, leaderIds: ['M1'], endsAt: 'church' }],
      [{ id: 'F1', gender: 'female' }], (id) => g[id] ?? null, { female: 1, male: 0 });
    expect(endsAtChurch.get('A')).toEqual(['M1', 'F1']);
    // endsAt omitted entirely (older callers) behaves like 'church'/'last_drop' — still fills.
    const noEndsAt = autoFillPool([{ id: 'A', seats: 8, leaderIds: ['M1'] }],
      [{ id: 'F1', gender: 'female' }], (id) => g[id] ?? null, { female: 1, male: 0 });
    expect(noEndsAt.get('A')).toEqual(['M1', 'F1']);
  });
});

describe('riderCost', () => {
  it('gender penalty when leaders do not cover the rider; unknown-gender leaders cover neither', () => {
    expect(riderCost({ gender: 'female', grade: null }, boysOnly, W)).toBe(120);
    expect(riderCost({ gender: 'male', grade: null }, boysOnly, W)).toBe(0);
    expect(riderCost({ gender: 'male', grade: null }, unknown, W)).toBe(120);
    expect(riderCost({ gender: null, grade: null }, unknown, W)).toBe(0);
  });
});

describe('fleet problem', () => {
  const cars: FleetCar[] = [
    { id: 'A', capacity: 5, eligibility: boysOnly, endPlaceId: 'C' },
    { id: 'B', capacity: 3, eligibility: mixed, endPlaceId: null },
  ];
  const r = (id: string, extra: object = {}) => ({ id, placeId: 'P' + id, gender: 'female' as const, grade: 9, runVehicleId: null, pinned: false, ...extra });
  it('pins, fit mode, penalties, ends and labels', () => {
    const { problem, stopRiderIds } = buildFleetProblem('all', cars,
      [r('1'), r('2', { runVehicleId: 'B', pinned: true }), r('3', { runVehicleId: 'A' })], 'C', '2026-10-09T21:00:00.000Z', W);
    expect(stopRiderIds).toEqual(['1', '2', '3']);
    expect(problem.vehicles).toEqual([{ start: { placeId: 'C' }, end: { placeId: 'C' }, capacity: 5 }, { start: { placeId: 'C' }, end: null, capacity: 3 }]);
    // Task 7 (owner): all riders here are girls (r()'s default gender) and only car B (mixed)
    // has a female leader, so a non-fixed girl's allowedVehicles is hard-restricted to [1] —
    // not null — even though 'all' mode would otherwise leave her free.
    expect(problem.stops[0]).toEqual({ point: { placeId: 'P1' }, allowedVehicles: [1],
      costs: [{ vehicle: 0, cost: 120 }], optional: true });
    expect(problem.stops[1]!.allowedVehicles).toEqual([1]);   // pinned → its car (fixed wins over the gender rule)
    expect(problem.stops[2]!.allowedVehicles).toEqual([1]);   // placed but not pinned → still hard-restricted to female-eligible cars
    const fit = buildFleetProblem('fit', cars, [r('3', { runVehicleId: 'A' })], 'C', '2026-10-09T21:00:00.000Z', W);
    expect(fit.problem.stops[0]!.allowedVehicles).toEqual([0]); // placed → fixed in 'fit' (fixed wins over the gender rule too)
  });
  // Task 7 (owner, replaces the old lone-girl rule): a non-fixed girl may only be placed in a
  // car that currently has >=1 female leader — a hard constraint, not a soft cost.
  describe('female-leader hard constraint', () => {
    it('a free girl is restricted to female-eligible cars; a free boy is unrestricted', () => {
      const girl = buildFleetProblem('all', cars, [r('1', { gender: 'female' })], 'C', '2026-10-09T21:00:00.000Z', W);
      expect(girl.problem.stops[0]!.allowedVehicles).toEqual([1]); // only car B (mixed) has a female leader
      const boy = buildFleetProblem('all', cars, [r('1', { gender: 'male' })], 'C', '2026-10-09T21:00:00.000Z', W);
      expect(boy.problem.stops[0]!.allowedVehicles).toBeNull();
    });
    it('a girl is left unassignable (empty allowedVehicles) when no car has a female leader', () => {
      const allBoysCars: FleetCar[] = [{ id: 'A', capacity: 5, eligibility: boysOnly, endPlaceId: 'C' }];
      const { problem } = buildFleetProblem('all', allBoysCars, [r('1', { gender: 'female' })], 'C', '2026-10-09T21:00:00.000Z', W);
      expect(problem.stops[0]!.allowedVehicles).toEqual([]);
      expect(problem.stops[0]!.optional).toBe(true); // Google skips her rather than erroring
    });
    it('a pinned/fixed girl keeps her car even if it has no female leader (hand placement is not enforced)', () => {
      const allBoysCars: FleetCar[] = [{ id: 'A', capacity: 5, eligibility: boysOnly, endPlaceId: 'C' }];
      const { problem } = buildFleetProblem('all', allBoysCars, [r('1', { gender: 'female', runVehicleId: 'A', pinned: true })], 'C', '2026-10-09T21:00:00.000Z', W);
      expect(problem.stops[0]!.allowedVehicles).toEqual([0]);
    });
  });
  describe('L7 T6 (G2-4): last fleet car ridden', () => {
    const three: FleetCar[] = [...cars, { id: 'D', capacity: 4, eligibility: mixed, endPlaceId: null }];
    it('every car except the preferred one costs HISTORY_WEIGHT_MIN more, on top of any gender cost', () => {
      const { problem } = buildFleetProblem('all', three, [r('1', { preferCarId: 'B' })], 'C', '2026-10-09T21:00:00.000Z', W);
      expect(problem.stops[0]!.costs).toEqual([{ vehicle: 0, cost: 120 + HISTORY_WEIGHT_MIN }, { vehicle: 2, cost: HISTORY_WEIGHT_MIN }]);
    });
    it('no preference: costs unchanged; a girl\'s allowedVehicles never change', () => {
      const plain = buildFleetProblem('all', three, [r('1')], 'C', '2026-10-09T21:00:00.000Z', W).problem.stops[0]!;
      const pref = buildFleetProblem('all', three, [r('1', { preferCarId: 'A' })], 'C', '2026-10-09T21:00:00.000Z', W).problem.stops[0]!;
      expect(plain.costs).toEqual([{ vehicle: 0, cost: 120 }]);
      expect(pref.allowedVehicles).toEqual(plain.allowedVehicles);
      expect(buildFleetProblem('all', three, [r('1', { preferCarId: null })], 'C', '2026-10-09T21:00:00.000Z', W).problem.stops[0]!.costs).toEqual(plain.costs);
    });
    it('is far smaller than the gender weight', () => {
      expect(HISTORY_WEIGHT_MIN).toBeLessThan(MINISTRY_CONFIG_DEFAULTS.busMinistry.genderWeightMin);
    });
  });
  it('single-car problem must place every stop', () => {
    const p = buildSingleProblem(['a', 'b'], 'C', null, '2026-10-09T21:00:00.000Z', 45);
    expect(p.vehicles).toEqual([{ start: { placeId: 'C' }, end: null, capacity: 2 }]);
    expect(p.stops.every((s) => !s.optional && s.allowedVehicles === null)).toBe(true);
  });
  it('placements: 1-based order per car, skipped riders unassigned', () => {
    const m = placementsFrom({ routes: [{ vehicle: 1, stops: [2, 0], legsSec: [], totalSec: 0, polyline: null, legPolylines: [] }], skipped: [1] },
      ['x', 'y', 'z'], ['A', 'B']);
    expect(Object.fromEntries(m)).toEqual({ x: { runVehicleId: 'B', stopOrder: 2 }, y: { runVehicleId: null, stopOrder: null }, z: { runVehicleId: 'B', stopOrder: 1 } });
  });
  it('ends and leave time', () => {
    expect([endPlaceOf('church', null, 'C'), endPlaceOf('last_drop', 'X', 'C'), endPlaceOf('address', 'X', 'C'), endPlaceOf('address', null, 'C')])
      .toEqual(['C', null, 'X', null]);
    expect(leaveIso('2026-10-09', '21:00')).toBe('2026-10-09T21:00:00.000Z');
  });
});

describe('detours', () => {
  it('skip legs: prev → next, none for the last drop when the route ends there', () => {
    expect(skipPairs(['a', 'b'], 'C', 'C')).toEqual([{ from: 'C', to: 'b' }, { from: 'a', to: 'C' }]);
    expect(skipPairs(['a', 'b'], 'C', null)).toEqual([{ from: 'C', to: 'b' }, null]);
  });
  it('detour = in + out − skip; the last drop with no end costs its inbound leg', () => {
    expect(detours([600, 300, 900], [700, 700])).toEqual([200, 500]);
    expect(detours([600, 300], [700, 0])).toEqual([200, 300]);
  });
});

describe('BUS-2 autoFillPool', () => {
  it('a bus ending at an address still takes a pool leader', () => {
    const out = autoFillPool([{ id: 'B', seats: 20, leaderIds: [], endsAt: 'address', bus: true }],
      [{ id: 'P1', gender: 'female' }], () => 'female', { female: 0, male: 0 });
    expect(out.get('B')).toEqual(['P1']);
  });
});

describe('S5 placement guard', () => {
  const car = (o: Partial<GuardCar> = {}): GuardCar => ({ running: true, vehicleId: 'V1', kind: 'car', ownerLeaderId: null, locked: false,
    capacity: 4, eligibility: { female: true }, leaderIds: ['L1'], ...o });
  it('girl needs a female leader; null gender is never restricted', () => {
    expect(canTake(car(), 'female', 0)).toBe(true);
    expect(canTake(car({ eligibility: { female: false } }), 'female', 0)).toBe(false);
    expect(canTake(car({ eligibility: { female: false } }), 'male', 0)).toBe(true);
    expect(canTake(car({ eligibility: { female: false } }), null, 0)).toBe(true);
  });
  it('needs a known leader and a free seat, even for a null gender', () => {
    expect(canTake(car({ leaderIds: [] }), 'male', 0)).toBe(false);
    expect(canTake(car({ leaderIds: [] }), null, 0)).toBe(false);
    expect(canTake(car(), 'male', 3)).toBe(true);
    expect(canTake(car(), 'male', 4)).toBe(false);
    expect(canTake(car({ capacity: 0 }), null, 0)).toBe(false);
  });
  it('isFillTarget: running fleet car only, no bus, no own car, not locked', () => {
    expect(isFillTarget(car())).toBe(true);
    expect(isFillTarget(car({ ownerLeaderId: 'L9' }))).toBe(false);
    expect(isFillTarget(car({ locked: true }))).toBe(false);
    expect(isFillTarget(car({ kind: 'bus' }))).toBe(false);
    expect(isFillTarget(car({ vehicleId: null }))).toBe(false);
    expect(isFillTarget(car({ running: false }))).toBe(false);
    expect(canTake(car({ locked: true }), 'male', 0)).toBe(false);
    expect(canTake(car({ kind: 'bus' }), 'male', 0)).toBe(false);
  });
  it('aloneAfter: exactly 1 leader and exactly 1 student', () => {
    expect(aloneAfter(car(), 1)).toBe(true);
    expect(aloneAfter(car({ leaderIds: ['L1', 'L2'] }), 1)).toBe(false);
    expect(aloneAfter(car(), 2)).toBe(false);
    expect(aloneAfter(car({ leaderIds: [] }), 1)).toBe(false);
  });
});

describe('FL-3 fillSeats', () => {
  const car = (id: string, o: Partial<GuardCar & { sort: number; riderGenders: ('male' | 'female' | null)[] }> = {}) => ({ id, sort: 0, riderGenders: [] as ('male' | 'female' | null)[],
    running: true, vehicleId: 'V' + id, kind: 'car' as const, ownerLeaderId: null, locked: false, capacity: 4, eligibility: { female: true }, leaderIds: ['L1', 'L2'], ...o });
  const st = (id: string, gender: 'male' | 'female' | null, grade: number | null, name = id) => ({ id, gender, grade, name });
  it('empty inputs give []', () => {
    expect(fillSeats([], [st('a', 'male', 9)])).toEqual([]);
    expect(fillSeats([car('A')], [])).toEqual([]);
  });
  it('a girl never goes to a car without a female leader; she stays out of the result', () => {
    expect(fillSeats([car('A', { eligibility: { female: false } })], [st('g', 'female', 9), st('b', 'male', 9)])).toEqual([{ studentId: 'b', carId: 'A' }]);
  });
  it('null gender and null grade never throw; null grade goes last; girls first, youngest first, then name', () => {
    const r = fillSeats([car('A', { capacity: 2 })], [st('x', null, null), st('b', 'male', 8, 'Bo'), st('g', 'female', 10), st('a', 'male', 8, 'Al')]);
    expect(r.map((p) => p.studentId)).toEqual(['g', 'a']); // two seats: the girl, then the youngest guy by name
    expect(fillSeats([car('A')], [st('x', null, null)])).toEqual([{ studentId: 'x', carId: 'A' }]);
  });
  it('avoids a single leader alone with one student when another car works', () => {
    const r = fillSeats([car('A', { leaderIds: ['L1'], sort: 0 }), car('B', { leaderIds: ['L2'], sort: 1, riderGenders: ['male', 'male'] })], [st('s', 'male', 9)]);
    expect(r).toEqual([{ studentId: 's', carId: 'B' }]);
  });
  it('prefers the same-gender car, then most free seats, then sort', () => {
    expect(fillSeats([car('A', { riderGenders: ['female'] }), car('B', { riderGenders: ['male'] })], [st('s', 'male', 9)])).toEqual([{ studentId: 's', carId: 'B' }]);
    expect(fillSeats([car('A', { capacity: 3, riderGenders: ['male'] }), car('B', { capacity: 5, riderGenders: ['male'] })], [st('s', 'male', 9)])).toEqual([{ studentId: 's', carId: 'B' }]);
    expect(fillSeats([car('A', { sort: 2 }), car('B', { sort: 1 })], [st('s', 'male', 9)])).toEqual([{ studentId: 's', carId: 'B' }]);
  });
  it('applies each placement before the next and stops at the cap', () => {
    const many = Array.from({ length: 60 }, (_, i) => st('s' + String(i).padStart(2, '0'), 'male', 9));
    expect(fillSeats([car('A', { capacity: 100 })], many)).toHaveLength(50);
    expect(fillSeats([car('A', { capacity: 2 })], many)).toHaveLength(2);
  });
  it('a bus, an own car and a locked car are never targets', () => {
    expect(fillSeats([car('A', { kind: 'bus' }), car('B', { ownerLeaderId: 'L9' }), car('C', { locked: true })], [st('s', 'male', 9)])).toEqual([]);
  });
});
