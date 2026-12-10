import { makeBusService, type BusCtx, type BusServiceExt } from '../../services/bus.service';
import { generateId } from '../../utils/id';
import { InMemoryBusRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemorySettingsRepository, InMemoryConnectionRepository } from '../../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS, mergeMinistryConfig } from '../../core/ministry-config';
import { FakeRoutingProvider } from '../../services/routing/fake-routing-provider';
import type { RoutingProvider, SolveProblem, MapPath, MapMarker, RoutePoint } from '../../services/routing/routing-provider';
import type { Actor } from '../../core/entities/user';
import type { Student } from '../../core/entities/student';
import type { Leader } from '../../core/entities/leader';

export const FRI_7PM = '2026-10-09T19:00';
const T = '2026-01-01T00:00:00.000Z';

/** Wraps a provider (default: fake) and records exactly what would be sent to Google. */
export function recordingRouting(inner: RoutingProvider = new FakeRoutingProvider()) {
  const calls = { solve: [] as SolveProblem[], autocomplete: [] as { input: string; session: string }[],
    matrix: 0, matrixCalls: [] as { from: RoutePoint; to: RoutePoint }[][], map: [] as { paths: MapPath[]; markers: MapMarker[] }[], route: [] as RoutePoint[][] };
  const provider: RoutingProvider = {
    name: 'fake',
    solve: (p, s) => { calls.solve.push(p); return inner.solve(p, s); },
    autocomplete: (i, t, s) => { calls.autocomplete.push({ input: i, session: t }); return inner.autocomplete(i, t, s); },
    matrix: (pairs, s) => { calls.matrix++; calls.matrixCalls.push(pairs); return inner.matrix(pairs, s); },
    staticMap: (paths, markers, s) => { calls.map.push({ paths, markers }); return inner.staticMap(paths, markers, s); },
    route: (points, s) => { calls.route.push(points); return inner.route(points, s); },
    addressDetails: (id, t, s) => inner.addressDetails(id, t, s),
  };
  return { provider, calls };
}

/** Fake provider with some methods replaced. */
export function stubRouting(over: Partial<Pick<RoutingProvider, 'solve' | 'autocomplete' | 'matrix' | 'staticMap' | 'route' | 'addressDetails'>>): RoutingProvider {
  const f = new FakeRoutingProvider();
  return {
    name: 'fake',
    solve: over.solve ?? ((p, s) => f.solve(p, s)),
    autocomplete: over.autocomplete ?? ((a, b, s) => f.autocomplete(a, b, s)),
    matrix: over.matrix ?? ((p, s) => f.matrix(p, s)),
    staticMap: over.staticMap ?? ((p, m, s) => f.staticMap(p, m, s)),
    route: over.route ?? ((p, s) => f.route(p, s)),
    addressDetails: over.addressDetails ?? ((id, t, s) => f.addressDetails(id, t, s)),
  };
}

const student = (id: string, first: string, last: string, grade: number, gender: 'male' | 'female', mobile: string | null = null): Student => ({
  id, firstName: first, lastName: last, gender, grade, quad: null, mobile, parentPhone: null, dateOfBirth: null,
  svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0,
  prevSvcAttended: 0, prevSvcTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0,
  atRiskStatus: null, dataSource: null, createdAt: T, updatedAt: T,
});
const leader = (id: string, name: string, gender: 'male' | 'female' | null): Leader => ({
  id, fullName: name, gender, grades: [], active: true, createdByGrade: null, smsTemplate: null, createdAt: T, updatedAt: T,
});

export async function busFixture(opts: { routing?: RoutingProvider; churchPlaceId?: string; link?: BusServiceExt['link']; routingUsage?: BusServiceExt['routingUsage'] } = {}) {
  const bus = new InMemoryBusRepository(); const students = new InMemoryStudentRepository();
  const leaders = new InMemoryLeaderRepository(); const settings = new InMemorySettingsRepository();
  const connections = new InMemoryConnectionRepository(); // empty unless a test connects someone
  await Promise.all([bus.init(), students.init(), leaders.init(), settings.init(), connections.init()]);
  await settings.updateSettings({ ministryConfig: mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, {
    modules: { busMinistry: true, busConsentForm: true, busCharter: 'on' }, // CB-1: charter tests assume the switch is on; the off tests turn it off
    busMinistry: { churchAddress: '1 Church St, Testville', churchPlaceId: opts.churchPlaceId ?? 'fake:church' },
  }) });
  await students.save(student('s1', 'Jess', 'Tranfake', 9, 'female', '0412345678'));
  await students.save(student('s2', 'Sam', 'Odefake', 8, 'male', '0499888777'));
  await students.save(student('s3', 'Riley', 'Kimfake', 10, 'male'));
  await students.save(student('s4', 'Mia', 'Leefake', 9, 'female'));
  await leaders.save(leader('L1', 'Tom', 'male'));
  await leaders.save(leader('L2', 'Sarah', 'female'));
  await leaders.save(leader('L3', 'Amy', 'female'));
  await leaders.save(leader('L4', 'Ben', 'male'));
  const svc = makeBusService(bus, students, leaders, settings, opts.routing ?? new FakeRoutingProvider(), undefined,
    { ...(opts.link ? { link: opts.link } : {}), ...(opts.routingUsage ? { routingUsage: opts.routingUsage } : {}) });
  const ctx = (role: string, asLeaderId: string | null = null): BusCtx => ({
    actor: { id: 'u-' + role, role, displayName: role.toUpperCase(), grade: null, quad: null, leaderId: null } as unknown as Actor,
    asLeaderId, localNow: FRI_7PM });
  const admin = ctx('admin');
  /** A fleet vehicle running tonight with these leaders. Returns the run-vehicle id. */
  async function car(name: string, seats: number, leaderIds: string[],
    extra: { prefGrades?: number[]; endsAt?: 'church' | 'last_drop' | 'address' } = {}): Promise<string> {
    const v = await svc.saveVehicle(admin, { name, seats, prefGrades: extra.prefGrades ?? [], endsAt: extra.endsAt ?? 'church' });
    const rv = (await svc.getRun(admin)).vehicles.find((x) => x.vehicleId === v.id)!;
    await svc.updateRunVehicle(admin, rv.id, { leaderIds });
    return rv.id;
  }
  async function rider(studentId: string, placeId: string | null = `fake:${studentId}`) {
    // Task 2 (owner): a brand-new address now requires a real placeId — a null placeId here
    // means "simulate a saved address with no map pin" (the noAddressPin feature, for data that
    // predates that requirement), so save it directly via the repo and reuse it by addressId.
    if (placeId === null) {
      const addr = await bus.saveAddress({ id: generateId(), studentId, guestId: null, label: 'Home',
        address: `${studentId} Test St, Testville`, placeId: null, lastUsedAt: T, createdAt: T });
      return svc.addRider(admin, { studentId, addressId: addr.id });
    }
    return svc.addRider(admin, { studentId, newAddress: { label: 'Home', address: `${studentId} Test St, Testville`, placeId } });
  }
  /** PM-4: the Board view is redacted for every login, so a test that needs the raw row (ids, snapped address, place) reads tonight's riders here. */
  async function rows(c: BusCtx = admin) {
    const run = (await svc.getRun(c)).run;
    return (await bus.listRunRiders(run.id)).filter((r) => !r.notRiding).map((r) => ({ id: r.id, studentId: r.studentId, guestId: r.guestId, addressId: r.addressId,
      runVehicleId: r.runVehicleId, stopOrder: r.stopOrder, pinned: r.pinned, name: r.snapName, grade: r.snapGrade, gender: r.snapGender,
      address: r.snapAddress, placeId: r.snapPlaceId, droppedAt: r.droppedAt, droppedBy: r.droppedBy, droppedElsewhere: r.droppedElsewhere }));
  }
  return { svc, bus, students, leaders, settings, connections, ctx, admin, car, rider, rows };
}
