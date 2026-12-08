import type { BusEligibility, BusGender, BusRunVehicleView, EndsAt } from '../core/entities/bus';
import type { SolveProblem, SolveResult, SolveStop } from './routing/routing-provider';

export interface Weights { targetRouteMin: number; genderWeightMin: number }

/**
 * Pool auto-fill (spec §7): leaders already on the car stay; each car under 2 leaders takes available
 * pool leaders, picking the gender that is shortest of seats for tonight's roster split. Returns
 * new leaderIds only for cars that changed. Pure — the caller decides whether to save.
 */
export function autoFillPool(cars: { id: string; seats: number; leaderIds: string[]; fixedRiders?: number; endsAt?: EndsAt; bus?: boolean }[],
  pool: { id: string; gender: BusGender }[],
  genderOf: (leaderId: string) => BusGender, need: { female: number; male: number }): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const left = [...pool];
  const lead = new Map(cars.map((c) => [c.id, [...c.leaderIds]]));
  const seatsFor = (g: 'female' | 'male') => cars.reduce((n, c) => {
    const ids = lead.get(c.id)!;
    return ids.some((id) => genderOf(id) === g) ? n + Math.max(0, c.seats - ids.length) : n;
  }, 0);
  for (const c of cars) {
    // Task 9 (owner): a car ending at a drop-off address sends its driver home — don't maroon a
    // pool leader with no ride back. Leaders already on the car by hand stay.
    if (c.endsAt === 'address' && !c.bus) continue; // BUS-2: a charter bus comes back — its leader isn't marooned
    const ids = lead.get(c.id)!;
    // Known follow-up (2026-10-06): a 2nd leader must not drop capacity below the riders
    // already fixed to this car (pinned, or any already-placed rider under Fit in) — that
    // silently bumped one of them to Unassigned.
    while (ids.length < 2 && left.length && (c.bus || c.seats - (ids.length + 1) >= (c.fixedRiders ?? 0))) { // L2: a bus is never full
      const gapF = need.female - seatsFor('female'), gapM = need.male - seatsFor('male');
      const hasF = ids.some((id) => genderOf(id) === 'female');
      const want: BusGender = gapF > gapM ? 'female' : gapM > gapF ? 'male' : !hasF ? 'female' : 'male';
      const i = Math.max(0, left.findIndex((l) => l.gender === want));
      ids.push(left.splice(i, 1)[0]!.id);
      out.set(c.id, ids);
    }
  }
  return out;
}

/** Penalty minutes for a rider in a car (spec §7). A leader with no gender covers neither.
 *  B1 (2026-10-20): preferred grades were removed; only gender costs anything. */
export function riderCost(r: { gender: BusGender; grade: number | null }, elig: BusEligibility, w: Pick<Weights, 'genderWeightMin'>): number {
  return r.gender && !elig[r.gender] ? w.genderWeightMin : 0;
}

export function endPlaceOf(endsAt: EndsAt, endsPlaceId: string | null, churchPlaceId: string): string | null {
  return endsAt === 'church' ? churchPlaceId : endsAt === 'address' ? endsPlaceId : null;
}

/** Nominal leave time. Traffic is off, so labelling local time as UTC changes no drive times. */
export function leaveIso(serviceDate: string, leaveTime: string): string { return `${serviceDate}T${leaveTime}:00.000Z`; }

export interface FleetCar { id: string; capacity: number; eligibility: BusEligibility; endPlaceId: string | null }
export interface FleetRider { id: string; placeId: string; gender: BusGender; grade: number | null; runVehicleId: string | null; pinned: boolean;
  preferCarId?: string | null } // L7 G2-4: tonight's run vehicle built from the fleet car they last rode in

/** L7 G2-4: minutes added for every car but the one a rider last rode in (gender default is 120).
 *  ponytail: a constant; look at it again after two bus nights; make it a Bus setting if tuning is asked for. */
export const HISTORY_WEIGHT_MIN = 10;

/** 'all' = everyone except pinned is free; 'fit' = already-placed riders are fixed to their car. */
export function buildFleetProblem(mode: 'all' | 'fit', cars: FleetCar[], riders: FleetRider[], churchPlaceId: string, startIso: string,
  w: Weights): { problem: SolveProblem; stopRiderIds: string[] } {
  const idx = new Map(cars.map((c, i) => [c.id, i]));
  // Task 7 (owner, replaces the old lone-girl rule): a girl may only be PLACED by the solver in
  // a car that currently has >=1 female leader — a hard constraint via allowedVehicles, not a
  // soft cost. A girl with no eligible car is left unassigned (optional:true + no allowed
  // vehicle => Google skips her). Leaders' own gender is unaffected; a pinned/fixed girl keeps
  // her car regardless (hand placement isn't enforced — spec's existing rule).
  const femaleCars = cars.map((_, i) => i).filter((i) => cars[i]!.eligibility.female);
  const stops: SolveStop[] = riders.map((r) => {
    const own = r.runVehicleId != null ? idx.get(r.runVehicleId) : undefined;
    const fixed = own !== undefined && (r.pinned || mode === 'fit');
    const allowedVehicles = fixed ? [own] : r.gender === 'female' ? femaleCars : null;
    return { point: { placeId: r.placeId }, allowedVehicles, optional: true,
      costs: cars.map((c, k) => ({ vehicle: k, cost: riderCost(r, c.eligibility, w) + (r.preferCarId && r.preferCarId !== c.id ? HISTORY_WEIGHT_MIN : 0) }))
        .filter((c) => c.cost > 0) };
  });
  return {
    problem: { startIso, targetRouteMin: w.targetRouteMin, polylines: false, stops,
      vehicles: cars.map((c) => ({ start: { placeId: churchPlaceId }, end: c.endPlaceId ? { placeId: c.endPlaceId } : null, capacity: c.capacity })) },
    stopRiderIds: riders.map((r) => r.id),
  };
}

export function buildSingleProblem(placeIds: string[], churchPlaceId: string, endPlaceId: string | null, startIso: string,
  targetRouteMin: number): SolveProblem {
  return { startIso, targetRouteMin, polylines: false,
    vehicles: [{ start: { placeId: churchPlaceId }, end: endPlaceId ? { placeId: endPlaceId } : null, capacity: placeIds.length }],
    stops: placeIds.map((p) => ({ point: { placeId: p }, allowedVehicles: null, costs: [], optional: false })) };
}

/** For each stop in drive order, the leg that would replace it if skipped (prev → next); null for a last drop with no end. */
export function skipPairs(orderedPlaceIds: string[], start: string, end: string | null): ({ from: string; to: string } | null)[] {
  return orderedPlaceIds.map((_, i) => {
    const from = i === 0 ? start : orderedPlaceIds[i - 1]!;
    const to = i === orderedPlaceIds.length - 1 ? end : orderedPlaceIds[i + 1]!;
    return to ? { from, to } : null;
  });
}
/** Detour of stop i = t(prev→i) + t(i→next) − t(prev→next) (spec §7). legsSec = [start→s1, …, sN→end?]. */
export function detours(legsSec: number[], skipSec: number[]): number[] {
  return skipSec.map((skip, i) => Math.max(0, legsSec[i]! + (legsSec[i + 1] ?? 0) - skip));
}

export function placementsFrom(result: SolveResult, stopRiderIds: string[], carIds: string[]):
  Map<string, { runVehicleId: string | null; stopOrder: number | null }> {
  const out = new Map<string, { runVehicleId: string | null; stopOrder: number | null }>();
  for (const id of stopRiderIds) out.set(id, { runVehicleId: null, stopOrder: null });
  for (const r of result.routes) r.stops.forEach((s, i) => out.set(stopRiderIds[s]!, { runVehicleId: carIds[r.vehicle]!, stopOrder: i + 1 }));
  return out;
}

// ── S5 placement guard: one rule for carry-over, Fill, Suggest and pull-back ─────────────────────────────
/** A car as the guard sees it: a vehicleViews row (known leaders only, capacity net of leaders), never raw leaderIds. */
export type GuardCar = Pick<BusRunVehicleView, 'running' | 'vehicleId' | 'kind' | 'ownerLeaderId' | 'locked' | 'capacity' | 'leaderIds'>
  & { eligibility: { female: boolean } };

/** Running fleet car that automation may use: not a bus, not a driver's own car, not locked. */
export function isFillTarget(car: GuardCar): boolean {
  return car.running && car.vehicleId != null && car.kind !== 'bus' && !car.ownerLeaderId && !car.locked;
}

/** May one more student of this gender join? `riderCount` = students in the car now. A null/unknown gender is never
 *  restricted by the girl rule (as carWarnings / buildFleetProblem), but still needs a known leader and a seat. */
export function canTake(car: GuardCar, gender: BusGender, riderCount: number): boolean {
  if (!isFillTarget(car) || car.leaderIds.length < 1 || riderCount >= car.capacity) return false;
  return gender !== 'female' || car.eligibility.female;
}

/** The "1 leader alone with 1 student" warning. `riderCount` = students AFTER the change. */
export function aloneAfter(car: GuardCar, riderCount: number): boolean {
  return car.leaderIds.length === 1 && riderCount === 1;
}

// ── FL-3 Fill empty seats: greedy, pure, no routing call ─────────────────────────────────────────────────
export interface FillStudent { id: string; gender: BusGender; grade: number | null; name: string }
type FillCar = GuardCar & { id: string; sort: number; riderGenders: BusGender[] };

/** Girls first, then the rest; youngest grade first (null last), then name. Each placement is applied virtually before the next.
 *  Per student the car is chosen by: no "1 leader alone with 1 student", then most same-gender students, then most free seats,
 *  then `sort`. No candidate = the student is left out of the result. Placed students are never inputs (they cannot move). */
export function fillSeats(cars: FillCar[], students: FillStudent[], cap = 50): { studentId: string; carId: string }[] {
  const state = cars.map((c) => ({ c, genders: [...c.riderGenders] }));
  const rank = (s: FillStudent) => (s.gender === 'female' ? 0 : 1);
  const order = [...students].sort((a, b) => rank(a) - rank(b) || (a.grade ?? 99) - (b.grade ?? 99) || a.name.localeCompare(b.name));
  const out: { studentId: string; carId: string }[] = [];
  for (const s of order) {
    if (out.length >= cap) break;
    const same = (x: (typeof state)[number]) => x.genders.filter((g) => g === s.gender).length;
    const best = state.filter((x) => canTake(x.c, s.gender, x.genders.length)).sort((a, b) => {
      const alone = Number(aloneAfter(a.c, a.genders.length + 1)) - Number(aloneAfter(b.c, b.genders.length + 1));
      return alone || same(b) - same(a) || (b.c.capacity - b.genders.length) - (a.c.capacity - a.genders.length) || a.c.sort - b.c.sort;
    })[0];
    if (!best) continue;
    best.genders.push(s.gender);
    out.push({ studentId: s.id, carId: best.c.id });
  }
  return out;
}
