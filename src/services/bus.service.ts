import { z } from 'zod';
import { typedName } from '../core/validation/text';
import { generateId } from '../utils/id';
import { can, isDoor, liftOnly, canAccessGrade, studentRecordVisible, type Action } from './access-control';
import { AppError, BadRequestError, ConflictError, ForbiddenError, ModuleDisabledError, NotFoundError } from '../core/errors/app-error';
import { currentRunDate, localDay, addDays, isServiceDay, eligibilityOf, capacityOf, nameMatches, normName, tidyName, riderKey, carWarnings, latestRides, RECENT_RIDE_DAYS, retentionCutoff, BUS_LOG_YEARS, suburbOf, suburbOnly, streetOf, phoneMatches, PURGE_DAYS, BUS_CAR_COLOURS } from './bus-logic';
import { brisbaneToday, effectiveCheckState, serviceDay } from './link-rules';
import { newest } from './console-health';
import { canTake, aloneAfter, fillSeats, isFillTarget, autoFillPool, buildFleetProblem, buildSingleProblem, endPlaceOf, leaveIso, placementsFrom, skipPairs, detours, type FleetCar } from './bus-plan';
import { FakeRoutingProvider } from './routing/fake-routing-provider';
import { assertRoutingBudget, brisbaneMonth, shipmentsOf } from './routing/routing-guard';
import type { IRoutingUsageRepository } from '../repositories/interfaces/routing-usage.repository';
import { routingDeadline, RoutingError, type RoutingProvider, type PlaceSuggestion, type PlaceAddress, type SolveProblem, type SolveResult,
  type MapImage, type MapMarker, type MapPath } from './routing/routing-provider';
import { decodePolyline, thinPolyline } from './routing/polyline';
import { markerLabel, ROUTE_MAX_INTERMEDIATES } from './routing/google-requests';
import type { IBusRepository, IStudentRepository, ILeaderRepository, ISettingsRepository } from '../repositories/interfaces/entity-repositories';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import { LinkOpenDuplicate, LinkUnavailable } from '../core/errors/link-errors';
import { consentView, latestForm, sameAddress } from './bus-consent';
import type { Actor } from '../core/entities/user';
import { makeDnc, type Dnc } from './dnc';
import { createLogger } from '../utils/logger';
import type { MinistryConfig } from '../core/ministry-config';
import type { BusRun, BusRunRider, BusRunVehicle, BusRunVehicleWrite, BusRunVehicleView, BusRiderView, BusSearchHit, BusGender, BusConsentForm,
  BusLeaderView, BusAddress, BusRunView, MyCarView, PendingGuestView, BusOwnCar, BusVehicle, BusGenerateResult,
  BusConsentView, BusAnalysisView, BusExtraCarsView, BusExtraCarsCar, BusPastRiderView, BusHistoryView, BusHistoryNight, BusHistoryRide, VehicleKind, BusWarning, BusCarLogView, BusMyLogsView, BusSuggestView, BusSuggestMove } from '../core/entities/bus';

// tripDate (BUS-1): optional ?date= for the own-car / my-car endpoints (Trip logging); see tripRunIfAny.
export interface BusCtx { actor: Actor; asLeaderId: string | null; localNow: string; tripDate?: string | null;
  /** T10: admin only; this one request may go past the monthly free routing limit (the SPA asks first). */
  routingOverride?: boolean }

/** Read-only All cars view (October rework C). Allow-listed fields only: no ids, streets, phones or consent. */
export interface BusCarsView {
  cars: { name: string; colourIndex: number; leaderNames: string[];
          stops: { stop: number | null; name: string; grade: number | null; suburb: string; dropped: boolean }[] }[];
  unassigned: number;
}

export interface BusService {
  getRun(ctx: BusCtx): Promise<BusRunView>;
  carsView(ctx: BusCtx): Promise<BusCarsView>;
  getVersion(ctx: BusCtx): Promise<{ runId: string | null; version: number }>;
  search(ctx: BusCtx, q: string): Promise<BusSearchHit[]>;
  riderAddresses(ctx: BusCtx, riderId: string): Promise<AddrOut[]>;
  personAddresses(ctx: BusCtx, who: { studentId?: string; guestId?: string }): Promise<AddrOut[]>;
  deleteRiderAddress(ctx: BusCtx, riderId: string, addressId: string): Promise<void>;
  deletePastRider(ctx: BusCtx, who: { studentId?: string; guestId?: string }): Promise<void>;
  saveMyCarStops(ctx: BusCtx, input: unknown): Promise<BusRunVehicleView>;
  optimiseMyCar(ctx: BusCtx): Promise<BusRunVehicleView & { optimised: boolean }>;
  addRider(ctx: BusCtx, input: unknown): Promise<BusRiderView>;
  updateRider(ctx: BusCtx, riderId: string, input: unknown): Promise<BusRiderView>;
  removeRider(ctx: BusCtx, riderId: string): Promise<void>;
  createGuest(ctx: BusCtx, input: unknown): Promise<BusSearchHit>;
  saveVehicle(ctx: BusCtx, input: unknown): Promise<BusVehicle>;
  updateRunVehicle(ctx: BusCtx, runVehicleId: string, input: unknown): Promise<BusRunVehicleView & { pulledBack?: number; note?: string }>;
  setPool(ctx: BusCtx, input: unknown): Promise<void>;
  setLeaderPrefs(ctx: BusCtx, leaderId: string, input: unknown): Promise<void>;
  /** `skipped`: riders already in another car/bus on that night — named back, never moved (review B). */
  saveOwnCar(ctx: BusCtx, input: unknown): Promise<BusRunVehicleView & { skipped: { name: string; car: string }[] }>;
  removeOwnCar(ctx: BusCtx, ownerLeaderId?: string | null): Promise<void>;
  moveRider(ctx: BusCtx, riderId: string, input: unknown): Promise<BusRiderView & { reordered: boolean; reorderLimit?: boolean }>;
  setDropped(ctx: BusCtx, riderId: string, input: unknown): Promise<BusRiderView>;
  /** L7 G2-12: free text "dropped elsewhere" for that night; no address row, snapAddress unchanged. */
  setElsewhere(ctx: BusCtx, riderId: string, input: unknown): Promise<BusRiderView>;
  myCar(ctx: BusCtx): Promise<MyCarView>;
  /** L7 T-5: the driver's car log for their car tonight (or ?date= trip); a finished bus night is refused. */
  saveCarLog(ctx: BusCtx, input: unknown): Promise<MyCarView>;
  /** L7 G2-5/G2-10: door ids of tonight's recent riders not yet riding or asked. Ids only. Empty off a bus night. */
  liftCandidates(ctx: BusCtx): Promise<{ personIds: string[] }>;
  /** S3: the newest home address of ONE student or guest, for the confirm sheet. No view logging (accepted, CI-12). */
  logLift(ctx: BusCtx, input: unknown): Promise<{ ok: true; runVehicleId: string; skipped: { name: string; car: string }[] }>;
  liftAddress(ctx: BusCtx, q: { personId?: string; studentId?: string; guestId?: string }): Promise<LiftAddressView>;
  /** Claim (no `lift`): `ask` true for exactly one caller per student per night. Yes (`lift: true`): tonight's Unassigned. */
  lift(ctx: BusCtx, input: unknown): Promise<{ ask: boolean } | { ok: true; placed?: 'car' | 'needs'; carName?: string; kept?: true }>;
  pendingGuests(ctx: BusCtx): Promise<PendingGuestView[]>;
  linkGuest(ctx: BusCtx, guestId: string, input: unknown): Promise<void>;
  dismissGuest(ctx: BusCtx, guestId: string): Promise<void>;
  linkGuestsAfterImport(): Promise<{ linked: number }>;
  history(ctx: BusCtx, from?: string): Promise<BusHistoryView>;
  myLogs(ctx: BusCtx): Promise<BusMyLogsView>;
  /** L7 G2-9 housekeeping (busRetention): deletes runs older than BUS_LOG_YEARS with everything under them. Returns the run count. */
  purgeOldRuns(now: Date): Promise<number>;
  editPastRider(ctx: BusCtx, runId: string, riderId: string, input: unknown): Promise<{ ok: true }>;
  autocomplete(ctx: BusCtx, q: string, session: string): Promise<PlaceSuggestion[]>;
  placeDetails(ctx: BusCtx, placeId: string, session: string): Promise<PlaceAddress>;
  generate(ctx: BusCtx, input: unknown): Promise<BusGenerateResult>;
  undo(ctx: BusCtx): Promise<void>;
  unassignAll(ctx: BusCtx): Promise<{ unassigned: number }>;
  fillEmptySeats(ctx: BusCtx): Promise<{ placed: number; undoUntil: string | null }>;
  analysis(ctx: BusCtx): Promise<BusAnalysisView>;
  suggest(ctx: BusCtx): Promise<BusSuggestView>;
  extraCars(ctx: BusCtx, input: unknown): Promise<BusExtraCarsView>;
  analysisMap(ctx: BusCtx): Promise<MapImage>;
  /** T10: Google Route Optimization shipments counted this Brisbane month (admin header line). */
  routingUsed(): Promise<number>;
  pastRunMap(ctx: BusCtx, runId: string): Promise<MapImage>;
  // Bus consent via the Elvanto form (spec 2026-10-22 §5.4/§5.6).
  consentStatus(ctx: BusCtx): Promise<BusConsentStatus>;
  consentCheck(ctx: BusCtx): Promise<{ id: string }>;
  consentForms(ctx: BusCtx): Promise<{ rows: { name: string; submittedAt: string; year: number; matched: boolean }[] }>;
  /** F6: riderId is resolved to the person on the server (a redacted junior view carries no studentId/guestId). */
  consentPrefill(ctx: BusCtx, q: { riderId?: string; studentId?: string; guestId?: string }): Promise<Record<string, unknown>>;
  /** POST /bus/consent-form: files the Elvanto drop home consent form for one child (R2: the read-out tick is required). */
  consentSubmit(ctx: BusCtx, input: unknown): Promise<Awaited<ReturnType<BusConsentSender['sendBusConsent']>>>;
}

/** S3 / 12.2: what the address-confirm sheet reads. `address` = the newest HOME address (a bus drop-off row is never offered). */
export interface LiftAddressView { name: string; grade: number | null; gender: BusGender;
  address: { id: string; label: string; address: string; placeId: string | null } | null; checkedIn: boolean }
export interface BusConsentStatus { year: number; lastChecked: string; lastNew: number; checking: boolean; canCheck: boolean;
  unmatched: { name: string; submittedAt: string; submissionId: string }[] | null }
/** F4 (pre-flight): structural, so this lane needs no NewYouthService type; Task 10 wires the real one. */
export type BusConsentSender = { sendBusConsent(actor: Actor, input: unknown): Promise<{ result: 'sent' | 'failed' | 'unconfirmed' | 'skipped';
  dropoff: string | null; queued?: boolean; repeat?: boolean }> };
export interface BusServiceExt { link?: Pick<ILinkRepository, 'insertAction' | 'listActions' | 'cancelPending' | 'listConsoles' | 'roster' | 'services' | 'mirrorState'>; newYouth?: BusConsentSender;
  routingUsage?: IRoutingUsageRepository } // T10: absent = nothing counted, never blocked
type ConsentFn = (who: { studentId: string | null; guestId: string | null }, at?: Pick<BusRunRider, 'snapAddress' | 'runVehicleId'>) => BusConsentView;

/** BUS-2: one mapper for the three saved-address lists. A bus row (vehicleId) reads as "Bus drop off" — never a street. */
const addrOut = (a: BusAddress) => ({ id: a.id, label: a.label, suburb: a.vehicleId ? 'Bus drop off' : suburbOf(a.address),
  street: a.vehicleId ? 'Bus drop off' : streetOf(a.address), vehicleId: a.vehicleId ?? null });
type AddrOut = ReturnType<typeof addrOut>;

const NewAddress = z.object({ label: z.string().max(40).default(''), address: z.string().min(3).max(200), placeId: z.string().max(300).nullable().default(null) });
// BUS-2: where = exactly one of a saved address, a new address, or a running bus ("Bus drop off").
const Where = { addressId: z.string().min(1).optional(), newAddress: NewAddress.optional(), busRunVehicleId: z.string().min(1).optional(),
  consentFormId: z.string().min(1).optional() }; // spec 2026-10-22 bus consent §5.7: the consent form address (resolved to newAddress first)
const oneWhere = (v: { addressId?: string; newAddress?: unknown; busRunVehicleId?: string; consentFormId?: string }) =>
  [v.addressId, v.newAddress, v.busRunVehicleId, v.consentFormId].filter((x) => x !== undefined).length === 1;
const AddRider = z.object({
  studentId: z.string().min(1).optional(), guestId: z.string().min(1).optional(), ...Where,
}).refine((v) => !!v.studentId !== !!v.guestId, 'Choose a student or add a new student')
  .refine(oneWhere, 'Choose an address');
const UpdateRider = z.object(Where).refine(oneWhere, 'Choose an address');
const NAME_RE = /^[^<>"]+$/; // C2: no raw <, > or " — prevents stored XSS via phoneLink()'s onclick attribute
const PHONE_CHARS_RE = /^[0-9 +()-]*$/;
// Task 5 (owner): phone is now optional on a New Person — an omitted/blank value stores as
// null (no phone at all is a real case: a walk-in with no number given). If one IS given, it
// must still look like a phone (digits/space/+/()/- only) and have >=8 digits once those
// separators are stripped, or the add is rejected with "Check the phone number".
const NewGuest = z.object({
  firstName: typedName(60).refine((v) => NAME_RE.test(v), 'Invalid name').transform(tidyName), // I10: "harper" -> "Harper"
  lastName: typedName(60).refine((v) => NAME_RE.test(v), 'Invalid name').transform(tidyName),
  grade: z.number().int().nullable(), gender: z.enum(['male', 'female']),
  phone: z.string().trim().max(20).nullable().optional()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine((v) => v === null || (PHONE_CHARS_RE.test(v) && v.replace(/[\s+()-]/g, '').length >= 8), 'Check the phone number'),
});
const BUS_NEEDS_DROP = 'A bus needs its drop-off address';
const BUS_NOT_RUNNING = "That bus isn't running tonight";
const NO_BUS_NO_HOME = 'Add a home address for the student first'; // simplicity: one message for "no bus, no home"
/** Step-6 thermo #8: lift tells "no bus, no home" apart by type, never by the message text. */
class NoBusNoHomeError extends BadRequestError {}
/** BUS-2: a person's most recently used home (non-bus) address. */
const latestHome = (owned: BusAddress[]) => owned.filter((a) => !a.vehicleId).sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))[0];
/** BUS-2: a charter bus (one drop-off, never solved, no gender rule). Absent kind = car. */
const isBus = (v: { kind?: VehicleKind }) => v.kind === 'bus';
const EndsFields = { endsAt: z.enum(['church', 'last_drop', 'address']), endsAddress: z.string().max(200).nullable().default(null), endsPlaceId: z.string().max(300).nullable().default(null) };
const SaveVehicle = z.object({ id: z.string().optional(), requestId: z.string().uuid().optional(), name: z.string().trim().min(1).max(40), plate: z.string().max(12).nullable().default(null),
  seats: z.number().int().min(1).max(60), prefGrades: z.array(z.number().int()).default([]), ...EndsFields,
  // M2: optional, so an old cached SPA (no kind) can't demote a bus; saveVehicle resolves it from the prior row.
  sort: z.number().int().default(0), archived: z.boolean().default(false), kind: z.enum(['car', 'bus']).optional() });
const UpdateRunVehicle = z.object({ running: z.boolean().optional(), leaderIds: z.array(z.string()).optional(), locked: z.boolean().optional(),
  endsAt: EndsFields.endsAt.optional(), endsAddress: z.string().max(200).nullable().optional(), endsPlaceId: z.string().max(300).nullable().optional() });
const SetPool = z.object({ availableLeaderIds: z.array(z.string()) });
// B1 (2026-10-20): prefGrades (here and on SaveVehicle) is still accepted and stored so an old
// cached SPA never gets a 400, but the planner no longer reads it. Plain ints, no
// min/max (the grade range itself is ministry-config-driven, not a fixed Zod bound).
const LeaderPrefsIn = z.object({ inPool: z.boolean().optional(),
  prefGrades: z.array(z.number().int()).optional() });
// Own-car "add someone" (owner, 2026-10-07): a login without bus:roster can still add a
// brand-new rider into THEIR OWN car — same shapes addRider/createGuest already validate, just
// bundled onto the own-car save so one bus:use-gated call does both (see placeRider below).
const OwnCarNewRider = z.object({
  studentId: z.string().min(1).optional(), guestId: z.string().min(1).optional(), newPerson: NewGuest.optional(),
  addressId: z.string().min(1).optional(), newAddress: NewAddress.optional(),
}).refine((v) => [v.studentId, v.guestId, v.newPerson].filter((x) => x !== undefined).length === 1, 'Choose a student or add a new student')
  .refine((v) => !(v.addressId && v.newAddress), 'Choose one address'); // BUS-1: none = no address (trip logging)
const OwnCarIn = z.object({ car: z.object({ name: z.string().trim().min(1).max(40), seats: z.number().int().min(2).max(15),
  plate: z.string().max(12).nullable().default(null), ...EndsFields }), riderIds: z.array(z.string()),
  newRiders: z.array(OwnCarNewRider).default([]) });
// Y5: restore = the Undo of "Not coming tonight": only with it may the row be "not riding".
const MoveIn = z.object({ runVehicleId: z.string().nullable().optional(), unpin: z.boolean().optional(), restore: z.boolean().optional() })
  .refine((v) => v.unpin === true || v.runVehicleId !== undefined, 'runVehicleId required');
// Task A (owner, 2026-10-08): "Edit my car" reorder/remove — riderIds is the NEW order of
// everyone staying, removeIds is who's coming off (their union must equal the car's current
// riders exactly, checked in the handler, not here).
const MyCarStopsIn = z.object({ riderIds: z.array(z.string()), removeIds: z.array(z.string()) });
const LinkIn = z.object({ studentId: z.string().min(1) });
const DroppedIn = z.object({ dropped: z.boolean(), at: z.string().datetime().optional() });
const ElsewhereIn = z.object({ note: z.string().trim().max(200).nullable() });
// S2 (12.1): addressId / newAddress / undo are optional; `lift` stays z.literal(true) (a lift:false body is a 400 and is never sent).
const LiftIn = z.object({ personId: z.string().min(1).max(40), lift: z.literal(true).optional(), claim: z.string().min(8).max(64).optional(),
  addressId: z.string().min(1).max(80).optional(), newAddress: NewAddress.optional(), undo: z.literal(true).optional() })
  .refine((v) => !(v.addressId && v.newAddress), 'Choose an address');
const LiftLogIn = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Bad date'), studentIds: z.array(z.string().min(1).max(80)).min(1, 'Add at least one student').max(15),
  driverLeaderId: z.string().min(1).max(80).optional(), note: z.string().trim().max(500).default('') });
const CarLogIn = z.object({
  note: z.string().trim().max(500).default(''),
  warnings: z.array(z.object({ kind: z.enum(['alone', 'female', 'consent']), riderId: z.string().nullable().default(null),
    note: z.string().trim().max(300) })).max(30).default([]),
  base: z.string().max(40).nullable().optional(), // fable #3: savedAt the draft was made from (null = no log yet); absent = not checked
});
// Past-night correction (oversight/admin): every field optional; only what actually changes is logged.
const EditPastIn = z.object({
  runVehicleId: z.string().min(1).nullable().optional(), droppedAt: z.string().datetime().nullable().optional(),
  noShow: z.boolean().optional(), notRiding: z.boolean().optional(),
  note: z.string().trim().max(300).nullable().optional(), reason: z.string().trim().max(200).default(''),
});
const GenerateIn = z.object({ mode: z.enum(['all', 'fit']) });
const ExtraCarsIn = z.object({ count: z.number().int().min(1).max(2), seats: z.number().int().min(3).max(15) });
// generate() makes one Google solve plus per-rider writes. GENERATE_SOLVE_BUDGET_MS is that solve's
// deadline; LOCK_MS sits comfortably above it plus the writes (the Vercel function's maxDuration is 60s).
const GENERATE_SOLVE_BUDGET_MS = 30_000;
const LOCK_MS = 55_000;
const UNDO_MS = 120_000;
const SESSION_RE = /^[A-Za-z0-9-]{8,36}$/;
const PLACE_ID_RE = /^[A-Za-z0-9_:-]{1,300}$/; // Google place ids (and the fake provider's)
const NO_CHURCH = 'Set the church address in Drop home settings first';
const GENERATE_FAILED = "Couldn't reach Google Maps — nothing changed. Try again, or move students by hand.";
const MAP_FAILED = 'Could not draw the map';
const SEARCH_FAILED = 'Address search is unavailable right now — try again in a minute.';
/** M3: a real calendar day (Date.parse rolls 2026-02-30 to 2 March, which Postgres would then refuse). */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const realDate = (d: string) => DATE_RE.test(d) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const SUGGEST_TOO_BIG = 'Too many students and stops to check at once. Move students by hand.';
const ANALYSIS_FAILED = "Couldn't reach Google Maps — try again in a minute.";
const MAP_MAX_POINTS = 120; // per route, keeps the Static Maps URL far under its 16k limit
const PAST_RIDERS_CAP = 100;

function routingFailed(err: unknown, message = GENERATE_FAILED): AppError {
  console.error('[bus] routing failed:', err instanceof Error ? err.message : err);
  return new AppError('ROUTING_FAILED', message, 502);
}
// Task 4 (owner): a genuine network/5xx/timeout failure still gets the generic "can't reach
// Google" message above — this only fires when Google named a SPECIFIC placeId it (and Place
// Details) couldn't locate, which is a bad saved address, not an outage. Maps it back to the
// rider/vehicle/church it belongs to for a fixable message. Never logs the decrypted address —
// only the name/label and the opaque placeId.
interface BadPlaceContext { riders: { snapPlaceId: string | null; snapName: string }[]; cars: { name: string; endPlaceId: string | null }[]; churchPlaceId: string | null }
function badPlaceLabel(placeId: string, ctx: BadPlaceContext): string | null {
  if (ctx.churchPlaceId && placeId === ctx.churchPlaceId) return 'the church address';
  const r = ctx.riders.find((x) => x.snapPlaceId === placeId);
  if (r) return `${r.snapName}'s address`;
  const v = ctx.cars.find((c) => c.endPlaceId === placeId);
  if (v) return `${v.name} end address`;
  return null;
}
function routingFailedFor(err: unknown, fallbackMessage: string, ctx: BadPlaceContext): AppError {
  if (err instanceof RoutingError && err.badPlaceId) {
    const label = badPlaceLabel(err.badPlaceId, ctx);
    if (label) {
      console.error('[bus] routing failed: Google cannot locate a saved address (placeId only, never logged)');
      return new AppError('ROUTING_BAD_ADDRESS', `Google can't locate ${label}. Pick it again from the suggestions.`, 422);
    }
  }
  return routingFailed(err, fallbackMessage);
}
const lockActive = (run: BusRun) => !!run.lockUntil && Date.parse(run.lockUntil) > Date.now();
// Task 2: lock_by stores "<display name>#<random token>" per generate() call, not the bare
// display name — so a stale generate's `finally` can only ever release the lock IT took, never a
// later generate held under the SAME display name (same account, two devices). Both repos already
// match `by` as an opaque string, so this needs no repo change and no migration — just mint a
// token here and strip it everywhere the name is shown.
const lockToken = (name: string) => `${name}#${generateId()}`;
const lockName = (by: string | null): string | null => (by ? by.split('#')[0]! : null);
const lockConflict = (run: BusRun) => new ConflictError(`${lockName(run.lockBy) ?? 'Someone'} is generating routes…`);

const nowIso = () => new Date().toISOString();
const genderOf = (g: string | null | undefined): BusGender => (g === 'male' || g === 'female' ? g : null);
// Names of a car's leaders: the snapshot first (survives a deleted leader), live name as fallback.
const leaderNamesOf = (v: BusRunVehicle, live: Map<string, string>): string[] => {
  const snap = new Map(v.leaderSnap.map((l) => [l.id, l.name]));
  return v.leaderIds.map((id) => snap.get(id) ?? live.get(id)).filter((n): n is string => !!n);
};
const clockAt = (iso: string, tz: string) => new Date(iso).toLocaleTimeString('en-AU', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true });
// A soft-removed ("not riding") rider keeps the row but loses any car/stop.
const OFF_CAR = { runVehicleId: null, stopOrder: null, pinned: false } as const;
const SEAT_KEYS = ['snapAddress', 'snapPlaceId', 'runVehicleId', 'stopOrder', 'pinned'] as const;
/** BUS-2: a bus rider with nowhere to go: no address, no map pin, Unassigned. */
const NO_SEAT = { snapAddress: '', snapPlaceId: null, ...OFF_CAR };
// Task 8: startIso labels local leave time as literal UTC (see leaveIso in bus-plan.ts) — read
// the clock back the same way (UTC getters), or this would double-shift by the server's TZ.
const hhmmAt = (startIso: string, addSec: number): string => new Date(Date.parse(startIso) + addSec * 1000).toISOString().slice(11, 16);

// M1: a bare schema.parse(input) throws ZodError, which the global error middleware maps to the
// generic "Validation failed" — unhelpful for a refine() message like "Choose a student or a new
// person". Bus routes parse through this instead so the caller sees the first real issue.
const log = createLogger('bus');

function parseIn<T>(schema: { parse: (v: unknown) => T }, input: unknown): T {
  try {
    return schema.parse(input);
  } catch (err) {
    if (err instanceof z.ZodError) throw new BadRequestError(err.issues[0]?.message ?? 'Invalid input');
    throw err;
  }
}

export function makeBusService(bus: IBusRepository, students: IStudentRepository,
  leaders: ILeaderRepository, settingsRepo: ISettingsRepository,
  routing: RoutingProvider = new FakeRoutingProvider(),
  dnc: Dnc = makeDnc(), ext: BusServiceExt = {}): BusService { // R1: optional; absent = nobody is DNC

  async function cfg(): Promise<MinistryConfig> { return (await settingsRepo.getSettings()).ministryConfig; }
  const routingUsage: Pick<IRoutingUsageRepository, 'get'> = ext.routingUsage ?? { get: async () => 0 };
  /** T10: run before every routing.solve; throws ROUTING_LIMIT / ROUTING_LIMIT_CONFIRM (see routing-guard). Only Google costs money:
   *  the fake provider is never guarded. A failed usage read throws (fail-closed). */
  const budget = async (ctx: BusCtx, shipments: number) => {
    if (routing.name === 'google') await assertRoutingBudget(routingUsage, ctx.actor, !!ctx.routingOverride, shipments);
  };

  // I4: once the real Google provider is live, a "fake:" place ID (only ever produced by the
  // dev/test fallback provider) must never be persisted — Google 400s on it with no clue why.
  // Task 2 (owner): `required` rejects a null/missing placeId too — a brand-new address (rider,
  // vehicle/own-car end address) must come from a real suggestion, not be typed/left blank. An
  // EXISTING saved address (looked up by addressId) never goes through this check at all.
  function assertRealPlaceId(placeId: string | null | undefined, required = false): void {
    if (routing.name === 'google' && placeId?.startsWith('fake:'))
      throw new BadRequestError('That address needs to be re-picked from the search results');
    if (required && !placeId) throw new BadRequestError('Pick the address from the suggestions list');
  }

  /** Module gate (no visibility setting since 2026-10-09 — every login sees Bus). Returns the settings. */
  async function gate(ctx: BusCtx, action: Action): Promise<MinistryConfig> {
    const c = await cfg();
    if (!c.modules.busMinistry) throw new ModuleDisabledError('Drop Home Ministry');
    if (!can(ctx.actor, action)) throw new ForbiddenError(`Role '${ctx.actor.role}' cannot perform '${action}'`);
    return c;
  }
  /** Public consent form module (modules.busConsentForm, resolved off when Bus or Live Elvanto link is off): chips, Forms tab, check, prefill, submit. */
  async function gateConsent(ctx: BusCtx, action: Action): Promise<MinistryConfig> {
    const c = await gate(ctx, action);
    if (!c.modules.busConsentForm) throw new ModuleDisabledError('Public consent form');
    return c;
  }
  /** The suburb-only rider every login gets on the Board (PM-4) (name + suburb; no ids, place or street). */
  function redactRider(r: BusRiderView): BusRiderView {
    return { id: r.id, studentId: null, guestId: null, addressId: null,
      runVehicleId: r.runVehicleId, stopOrder: r.stopOrder, pinned: r.pinned,
      name: r.name, grade: r.grade, gender: r.gender, address: suburbOnly(r.address), placeId: null,
      // pickup + differs are only ever set for an oversight/admin login (consentCtx); never the form's contents
      consent: { year: r.consent.year, current: r.consent.current, ...(r.consent.pickup ? { pickup: r.consent.pickup } : {}), ...(r.consent.formId ? { formId: r.consent.formId } : {}), ...(r.consent.differs !== undefined ? { differs: r.consent.differs } : {}) },
      droppedAt: r.droppedAt, droppedBy: r.droppedBy, droppedElsewhere: null, // L7: free text may hold an address
      ...(r.noHome !== undefined ? { noHome: r.noHome } : {}) } as BusRiderView;
  }
  /** F4 (review 2026-10-16): a driver's end address is their home. Hidden on every car but your own. */
  function hideEnds<T extends { endsAddress: string | null; endsPlaceId: string | null }>(v: T, own = false): T {
    // PM-4: a driver's end address is their home: hidden on every car but your own. A charter bus drop-off is a venue, not a home (CB-3 shows it).
    return !own && (v as { kind?: VehicleKind }).kind !== 'bus' ? { ...v, endsAddress: null, endsPlaceId: null } : v;
  }
  function selfLeaderId(ctx: BusCtx): string | null {
    // A leader-role login is locked to its own record; everyone else self-identifies (spoofable by design — spec §4).
    // CI-3: the door login never self-identifies, so ?as= cannot lend it a coordinator's reach (and its label is its door name).
    if (isDoor(ctx.actor)) return null;
    return ctx.actor.role === 'leader' ? ctx.actor.leaderId ?? null : ctx.asLeaderId;
  }

  async function whoLabel(ctx: BusCtx): Promise<string> {
    const me = selfLeaderId(ctx);
    if (me) { const l = await leaders.findById(me); if (l) return l.fullName; }
    return ctx.actor.displayName;
  }

  /** Every tonight read goes through this: "not riding" rows are history only, never roster. */
  async function ridingOf(runId: string): Promise<BusRunRider[]> {
    return (await bus.listRunRiders(runId)).filter((r) => !r.notRiding);
  }

  /** Saves a run car and refreshes its leaderSnap (leaders that no longer exist keep their old snapshot entry). */
  async function saveRV(v: Omit<BusRunVehicleWrite, 'leaderSnap'> & { leaderSnap?: BusRunVehicle['leaderSnap'] }, pool?: { id: string; fullName: string; gender: string | null }[]): Promise<BusRunVehicle> {
    const live = new Map((pool ?? await leaders.findAll()).map((l) => [l.id, l]));
    const old = new Map((v.leaderSnap ?? []).map((l) => [l.id, l]));
    const leaderSnap = v.leaderIds.flatMap((id) => {
      const l = live.get(id);
      if (l) return [{ id, name: l.fullName, gender: genderOf(l.gender) }];
      const o = old.get(id);
      return o ? [o] : [];
    });
    return bus.saveRunVehicle({ ...v, leaderSnap });
  }

  async function purgeGuests(): Promise<void> {
    const cutoff = Date.now() - PURGE_DAYS * 86_400_000;
    for (const g of await bus.listGuests()) {
      if (g.linkedStudentId) continue;
      const last = Date.parse(g.lastRiddenAt ?? g.createdAt);
      if (last < cutoff) await bus.deleteGuest(g.id);
    }
  }

  /** Get (or create) the run for ctx.localNow. New runs copy the previous run's fleet setup. */
  async function ensureRun(ctx: BusCtx, c: MinistryConfig): Promise<BusRun> {
    const date = currentRunDate(ctx.localNow, c.structure.serviceDayOfWeek);
    const existing = await bus.getRunByDate(date);
    if (existing) return existing;
    // BUS-1: a trip-only (bare) run has no fleet cars, so carry over from the last night that did.
    // ponytail: one listRunVehicles per earlier run until a fleet car is found (1-2 reads in practice;
    // a church with no fleet scans every run once a week) — batch it if that ever shows up.
    let prev: BusRun | null = null, prevVehicles: BusRunVehicle[] = [];
    for (const r of (await bus.listRuns()).filter((r) => r.serviceDate < date)) { // newest first
      const vs = await bus.listRunVehicles(r.id);
      if (vs.some((v) => v.vehicleId)) { prev = r; prevVehicles = vs; break; }
    }
    // I7: a prev run's leaderIds/availablePoolLeaderIds can name a leader who's since been
    // deactivated (e.g. a New Year reset) — only carry forward leaders still active, or the
    // new run opens with stale "Leader" chips, wrong capacity and unknown gender.
    const activeList = await leaders.findActive();
    const activeIds = new Set(activeList.map((l) => l.id));
    const { run, created } = await bus.insertRunIfAbsent({
      id: generateId(), serviceDate: date, version: 0,
      availablePoolLeaderIds: (prev?.availablePoolLeaderIds ?? []).filter((id) => activeIds.has(id)),
      lockBy: null, lockUntil: null, lastChangeBy: null, lastChangeAt: null, undoSnapshot: null, undoUntil: null, createdAt: nowIso(),
    });
    if (!created) return run;
    const fleet = (await bus.listVehicles()).filter((v) => !v.archived);
    for (const [i, v] of fleet.entries()) {
      const before = prevVehicles.find((p) => p.vehicleId === v.id);
      // Leaders carry over from last week's car; a vehicle new since then starts with none.
      const leaderIds = (before ? before.leaderIds : []).filter((id) => activeIds.has(id));
      await saveRV({
        id: generateId(), runId: run.id, vehicleId: v.id, ownerLeaderId: null, name: v.name, seats: v.seats, plate: v.plate,
        running: before ? before.running : true, leaderIds,
        endsAt: v.endsAt, endsAddress: v.endsAddress, endsPlaceId: v.endsPlaceId, colourIndex: i, locked: false, kind: v.kind ?? 'car',
      }, activeList);
    }
    return run;
  }

  function isPast(run: BusRun, ctx: BusCtx, c: MinistryConfig): boolean {
    return run.serviceDate < currentRunDate(ctx.localNow, c.structure.serviceDayOfWeek);
  }
  // Writes always target the current night (ensureRun never returns a past run);
  // a rider/car id from a finished night therefore fails its runId check → 404.
  const writableRun = ensureRun;
  /** BUS-1 Trip logging: the run for ctx.tripDate. Absent/current → tonight (ensureRun). Other dates → that
   *  date's run, created bare (no fleet) when `create`. Window today-14..today+7; a later bus night is refused. */
  async function tripRunIfAny(ctx: BusCtx, c: MinistryConfig, create = false): Promise<BusRun | null> {
    const d = ctx.tripDate, dow = c.structure.serviceDayOfWeek;
    const cur = currentRunDate(ctx.localNow, dow);
    if (!d || d === cur) return ensureRun(ctx, c);
    if (!realDate(d)) throw new BadRequestError('Bad date');
    const today = localDay(ctx.localNow);
    if (d < addDays(today, -14) || d > addDays(today, 7)) throw new BadRequestError('Pick a date in the last 14 days or the next 7');
    // A bare run made early for a later bus night would stop ensureRun copying the fleet into it.
    if (d > cur && isServiceDay(d, dow)) throw new BadRequestError("That's a later drop home night — log it on the night");
    const existing = await bus.getRunByDate(d);
    if (existing || !create) return existing;
    return (await bus.insertRunIfAbsent({ id: generateId(), serviceDate: d, version: 0, availablePoolLeaderIds: [],
      lockBy: null, lockUntil: null, lastChangeBy: null, lastChangeAt: null, undoSnapshot: null, undoUntil: null, createdAt: nowIso() })).run;
  }
  /** tripRunIfAny that always has a run (creates a bare one), for the trip writes. */
  const tripRunForWrite = async (ctx: BusCtx, c: MinistryConfig): Promise<BusRun> => (await tripRunIfAny(ctx, c, true))!;
  async function touch(ctx: BusCtx, run: BusRun): Promise<void> {
    await bus.bumpRun(run.id, await whoLabel(ctx), nowIso());
  }

  const CHECK_STALE_MS = 10 * 60_000; // Review Focus 5: a check nobody claimed for 10 min no longer holds the button
  /** One consent loader per request: the forms, the year, who sees details, the DNC mark. `runId` lets a coordinator's
   *  differs hint skip riders on a bus (their address is the bus drop-off, not home: pre-flight F16). */
  async function consentCtx(ctx: BusCtx, c: MinistryConfig, runId?: string): Promise<ConsentFn> {
    if (!c.modules.busConsentForm) return () => ({ year: 0, current: false }); // module off: no chip, no details, no forms read
    // PM-4: the form's contents never ride a Board view (details stripped below); oversight/admin still get the pickup + differs hints computed from it.
    const full = can(ctx.actor, 'bus:analysis'), coord = full && can(ctx.actor, 'bus:coordinate');
    const [forms, rvs] = await Promise.all([bus.listConsentForms(),
      coord && runId ? bus.listRunVehicles(runId) : Promise.resolve([] as BusRunVehicle[])]);
    const onBus = new Set(rvs.filter(isBus).map((v) => v.id));
    const year = Number(ctx.localNow.slice(0, 4)); // R4: localNow is the phone's local time in the site zone
    return (who, at) => {
      const v = consentView(forms, who, year, full);
      if (coord && v.details && at && !(at.runVehicleId && onBus.has(at.runVehicleId))) v.differs = !!at.snapAddress.trim() && !sameAddress(v.details.address, at.snapAddress); // M2: no address saved = no hint
      if (v.details) { v.formId = v.details.formId; delete v.details; } // PM-4
      return v;
    };
  }

  /** R8: the person's own consent form -> an ordinary new address, geocoded through the Places path (never stored as a form link). */
  async function consentWhere<T extends { consentFormId?: string }>(v: T, owner: { studentId?: string | null; guestId?: string | null }) {
    if (!v.consentFormId) return v;
    if (!(await cfg()).modules.busConsentForm) throw new ModuleDisabledError('Public consent form');
    const f = (await bus.listConsentForms()).find((x) => x.id === v.consentFormId
      && (owner.studentId ? x.studentId === owner.studentId : !!owner.guestId && x.guestId === owner.guestId));
    if (!f) throw new NotFoundError('That consent form is not this student\'s');
    const a = f.data.address, text = `${a.line1}, ${a.city} ${a.state} ${a.postcode}`.replace(/\s+/g, ' ').trim();
    let hit: PlaceSuggestion | undefined;
    try { hit = (await routing.autocomplete(text, generateId(), routingDeadline()))[0]; } catch (err) { throw routingFailed(err, SEARCH_FAILED); }
    if (!hit) throw new AppError('CONSENT_ADDRESS_UNMATCHED', "We couldn't find that address. Pick it from the list.", 422, { text });
    const { consentFormId: _drop, ...rest } = v;
    return { ...rest, newAddress: { label: 'Consent form', address: hit.text, placeId: hit.placeId } };
  }

  /** Queue one busConsentCheck for the newest console (reuses a fresh open row; replaces a stale pending one). No role check. */
  async function queueCheck(ctx: BusCtx): Promise<{ id: string }> {
    if (!ext.link) throw new LinkUnavailable();
    const con = newest(await ext.link.listConsoles());
    if (!con || (con.capabilities.busConsentCheck ?? 'off') === 'off') throw new LinkUnavailable();
    for (const r of await ext.link.listActions({ types: ['busConsentCheck'], statuses: ['pending', 'claimed'] })) {
      if (Date.now() - Date.parse(r.createdAt) < CHECK_STALE_MS) return { id: r.id };
      if (r.status === 'pending') await ext.link.cancelPending(r.id); // never claimed: an old or offline console
    }
    try {
      const row = await ext.link.insertAction({ id: generateId(), type: 'busConsentCheck', payload: {}, note: null, dedupeKey: 'bcc',
        serviceDate: ctx.localNow.slice(0, 10), studentId: null, personId: null, createdBy: ctx.actor.id,
        leaderId: selfLeaderId(ctx), leaderName: await whoLabel(ctx) });
      return { id: row.id };
    } catch (e) {
      if (e instanceof LinkOpenDuplicate) return { id: String(e.extra?.existingId) };
      throw e;
    }
  }

  /** PM-4: every rider a write returns goes out redacted (name, grade, gender, suburb; never a street, phone, parent or consent detail). */
  async function riderOut(ctx: BusCtx, c: MinistryConfig, r: BusRunRider): Promise<BusRiderView> {
    return redactRider(riderView(r, await consentCtx(ctx, c, r.runId)));
  }
  function riderView(r: BusRunRider, cv?: ConsentFn): BusRiderView {
    return { id: r.id, studentId: r.studentId, guestId: r.guestId, addressId: r.addressId, runVehicleId: r.runVehicleId,
      stopOrder: r.stopOrder, pinned: r.pinned, name: r.snapName, grade: r.snapGrade, gender: r.snapGender,
      address: r.snapAddress, placeId: r.snapPlaceId,
      consent: cv ? cv(r, r) : { year: 0, current: false },
      droppedAt: r.droppedAt, droppedBy: r.droppedBy, droppedElsewhere: r.droppedElsewhere };
  }

  /** `ridersIn`: the caller's own ridingOf(runId) read, so one request reads the riders once. */
  async function vehicleViews(runId: string, past = false, ridersIn?: Promise<BusRunRider[]>, rvsIn?: BusRunVehicle[]): Promise<BusRunVehicleView[]> {
    const [all, riders] = await Promise.all([leaders.findAll(), ridersIn ?? ridingOf(runId)]);
    const byId = new Map(all.map((l) => [l.id, l]));
    // I7: count/name only leaders that still exist — a leader deleted mid-run must not show
    // as a "Leader" placeholder chip with an unknown-gender eligibility, or be deducted from
    // capacity at all.
    return (rvsIn ?? await bus.listRunVehicles(runId)).map((v) => {
      const leaderIds = v.leaderIds.filter((id) => byId.has(id));
      const eligibility = eligibilityOf(leaderIds.map((id) => genderOf(byId.get(id)?.gender ?? null)));
      // Task 7 (owner): replaces the old "Only 1 girl" chip — flags a car holding >=1 girl
      // rider with no female leader. Hand placement (Move) doesn't enforce the hard rule, so
      // this is purely informational for the run view. The same rule as carWarnings' 'female'.
      const hasGirl = riders.some((r) => r.runVehicleId === v.id && r.snapGender === 'female');
      const { carLog: _log, loggedBy: _by, ...row } = v; // L7 3.5: the log's content stays off shared views
      return {
        ...row, leaderIds, capacity: capacityOf(v.seats, leaderIds.length), eligibility,
        // A finished night names who drove from the snapshot, so a since-deleted leader still shows.
        leaderNames: past ? leaderNamesOf(v, new Map(all.map((l) => [l.id, l.fullName]))) : leaderIds.map((id) => byId.get(id)!.fullName),
        needsFemaleLeader: hasGirl && !eligibility.female && !isBus(v), // BUS-2: no gender rule on a bus
        noLog: false, // buildView sets it (needs the clock)
      };
    });
  }

  async function buildView(ctx: BusCtx, c: MinistryConfig, run: BusRun): Promise<BusRunView> {
    const ridersP = ridingOf(run.id);
    const [vehicles, riders, active, prefs, fleet] = await Promise.all([
      vehicleViews(run.id, isPast(run, ctx, c), ridersP), ridersP, leaders.findActive(), bus.listLeaderPrefs(), bus.listVehicles(),
    ]);
    const prefBy = new Map(prefs.map((p) => [p.id, p]));
    const leaderViews: BusLeaderView[] = active.map((l) => ({ id: l.id, name: l.fullName, gender: genderOf(l.gender),
      inPool: prefBy.get(l.id)?.inPool ?? false,
      prefGrades: prefBy.get(l.id)?.prefGrades ?? [] }));
    const seesPending = can(ctx.actor, 'bus:analysis');
    const cv = await consentCtx(ctx, c, run.id);
    const charter = c.modules.busCharter === 'on';
    // CB-3: charter off hides the buses and shows their riders in Needs a car (view only, no data changes).
    const hidden = new Set(charter ? [] : vehicles.filter(isBus).map((v) => v.id));
    const plan = fillPlan(vehicles, riders, charter, await hiddenBusNoHome(vehicles, riders, charter));
    const fillable = isPast(run, ctx, c) ? 0 : plan.picks.length;
    // D7: over = an earlier day, or tonight from 22:00 (and until 06:00, when localDay still reads the previous evening).
    const hour = Number(ctx.localNow.slice(11, 13) || '12'), day = localDay(ctx.localNow);
    const over = run.serviceDate < day || (run.serviceDate === day && (hour >= 22 || hour < 6));
    const onCount = (id: string) => riders.filter((r) => r.runVehicleId === id).length;
    for (const v of vehicles) v.noLog = over && v.running && !v.loggedAt && onCount(v.id) > 0;
    const shownCars = vehicles.filter((v) => plan.shown.has(v.id));
    const meId = selfLeaderId(ctx);
    const mine = meId ? shownCars.find((v) => v.ownerLeaderId === meId || v.leaderIds.includes(meId)) : undefined;
    const riderViews = riders.map((r) => riderView(r, cv)).map((r) => (r.runVehicleId && hidden.has(r.runVehicleId) ? { ...r, runVehicleId: null } : r));
    const busIds = new Set(vehicles.filter(isBus).map((v) => v.id));
    if (riderViews.some((r) => r.runVehicleId && busIds.has(r.runVehicleId))) {
      const all = await bus.listAllAddresses();
      for (const r of riderViews) {
        if (r.runVehicleId && busIds.has(r.runVehicleId)
          && !latestHome(all.filter((a) => (r.studentId ? a.studentId === r.studentId : a.guestId === r.guestId)))) r.noHome = true;
      }
    }
    // PM-4: every login gets the suburb-only rider (redactRider); leaders + fleet stay (Car setup is open to every Bus login).
    const me = selfLeaderId(ctx);
    return {
      run: { id: run.id, serviceDate: run.serviceDate, version: run.version, readOnly: isPast(run, ctx, c),
        lastChangeBy: run.lastChangeBy, lastChangeAt: run.lastChangeAt, lockBy: lockName(run.lockBy), lockUntil: run.lockUntil, undoUntil: run.undoUntil },
      vehicles: vehicles.filter((v) => !hidden.has(v.id)).map((v) => hideEnds(v, !!me && (v.ownerLeaderId === me || v.leaderIds.includes(me)))),
      riders: riderViews.map(redactRider), // PM-4: every login
      leaders: leaderViews, availablePoolLeaderIds: run.availablePoolLeaderIds,
      fleet: fleet.filter((v) => !v.archived && (charter || v.kind !== 'bus')).map((v) => hideEnds(v)), canCoordinate: true, busCharter: charter, fillable,
      summary: { students: riders.length, needCar: plan.need.length,
        seatsLeft: shownCars.filter((v) => !isBus(v)).reduce((n, v) => n + Math.max(0, v.capacity - onCount(v.id)), 0) },
      driving: mine ? { carName: mine.name, students: onCount(mine.id) } : null,
      pendingNewPeople: seesPending ? (await pendingGuestList()).length : null,
      pastRiders: isPast(run, ctx, c) ? [] : await pastRidersList(ctx, c, riders, cv),
      onCarLeaders: await onCarLeaderList(run.id),
    };
  }

  // Task 10 (owner): leaders on a car THIS week — any running run-vehicle's leaderIds plus an
  // own-car's ownerLeaderId — names + ids only, deliberately unscoped by grade/quad so the "who
  // are you" picker can offer a leader outside the login's own scope.
  async function onCarLeaderList(runId: string): Promise<{ id: string; name: string }[]> {
    const [rvs, all] = await Promise.all([bus.listRunVehicles(runId), leaders.findAll()]);
    const byId = new Map(all.map((l) => [l.id, l]));
    const ids = new Set<string>();
    for (const v of rvs.filter((v) => v.running)) {
      for (const id of v.leaderIds) if (byId.has(id)) ids.add(id);
      if (v.ownerLeaderId && byId.has(v.ownerLeaderId)) ids.add(v.ownerLeaderId);
    }
    return [...ids].map((id) => ({ id, name: byId.get(id)!.fullName })).sort((a, b) => a.name.localeCompare(b.name));
  }

  async function resolveAddress(owner: { studentId?: string; guestId?: string },
    input: { addressId?: string; newAddress?: { label: string; address: string; placeId: string | null }; busRunVehicleId?: string },
    run: BusRun): Promise<BusAddress> {
    if (input.busRunVehicleId) { // BUS-2: their "Bus drop off" row for this fleet bus (one per person per bus), bumped to last used
      const rv = (await bus.listRunVehicles(run.id)).find((v) => v.id === input.busRunVehicleId && isBus(v) && v.running);
      if (!rv?.vehicleId || !rv.endsAddress) throw new BadRequestError(BUS_NOT_RUNNING);
      const prior = (await bus.listAddresses(owner.studentId ? { studentId: owner.studentId } : { guestId: owner.guestId! })).find((a) => a.vehicleId === rv.vehicleId);
      // address: a placeholder copy (column is NOT NULL); a running bus seats from rv.endsAddress, never from this.
      return bus.saveAddress({ id: prior?.id ?? generateId(), studentId: owner.studentId ?? null, guestId: owner.guestId ?? null,
        label: 'Bus drop off', address: rv.endsAddress, placeId: rv.endsPlaceId, vehicleId: rv.vehicleId,
        lastUsedAt: nowIso(), createdAt: prior?.createdAt ?? nowIso() });
    }
    if (input.addressId) {
      const a = await bus.getAddress(input.addressId);
      const mine = a && (owner.studentId ? a.studentId === owner.studentId : a.guestId === owner.guestId);
      if (!a || !mine) throw new NotFoundError('Address not found');
      return bus.saveAddress({ ...a, lastUsedAt: nowIso() });
    }
    const n = input.newAddress!;
    // Task 2 (owner): a brand-new address must come from a real suggestion, every time.
    assertRealPlaceId(n.placeId, true);
    // Y3-2: a blank label stays blank; addrOut sends `street` and the SPA shows it for a blank label.
    const label = n.label.trim();
    return bus.saveAddress({ id: generateId(), studentId: owner.studentId ?? null, guestId: owner.guestId ?? null,
      label, address: n.address, placeId: n.placeId, lastUsedAt: nowIso(), createdAt: nowIso() });
  }

  // Create-or-update a rider row for a student/guest on `run`, exactly as the Students-tab
  /** L7 G2-11: the car's warnings now. Riders = everyone on this car (dropped or not), in stop order. */
  async function liveWarnings(ctx: BusCtx, c: MinistryConfig, run: BusRun, rv: BusRunVehicleView): Promise<BusWarning[]> {
    const adults = new Set(rv.leaderIds);
    if (rv.ownerLeaderId && await leaders.findById(rv.ownerLeaderId)) adults.add(rv.ownerLeaderId);
    const riders = (await ridingOf(run.id)).filter((r) => r.runVehicleId === rv.id)
      .sort((a, b) => (a.stopOrder ?? 999) - (b.stopOrder ?? 999));
    const cv = await consentCtx(ctx, c, run.id);
    return carWarnings({ adults: adults.size, femaleAdult: rv.eligibility.female, bus: isBus(rv) },
      riders.map((r) => ({ id: r.id, gender: r.snapGender, consentOk: !c.modules.busConsentForm || cv(r).current })));
  }
  const warnKey = (w: BusWarning) => `${w.kind}:${w.riderId ?? ''}`;
  /** L7 G2-9: a past car's log for Past / My past car logs. `rows` = that run's rider rows (names for consent warnings). */
  function carLogView(run: BusRun, v: BusRunVehicle, rows: BusRunRider[], live: Map<string, string>): BusCarLogView {
    const l = v.carLog, nameOf = new Map(rows.map((r) => [r.id, r.snapName]));
    return { runId: run.id, date: run.serviceDate, runVehicleId: v.id, car: isBus(v) ? `${v.name} (bus)` : v.name, leaders: leaderNamesOf(v, live),
      colour: v.colourIndex, riderIds: l?.riderIds ?? [],
      loggedAt: v.loggedAt, loggedBy: v.loggedBy, savedAt: l?.savedAt ?? null, savedBy: l?.savedBy ?? null, note: l?.note ?? '',
      warnings: (l?.warnings ?? []).map((w) => ({ kind: w.kind, name: w.riderId ? nameOf.get(w.riderId) ?? null : null, note: w.note })) };
  }
  /** Fable #8: a rider row named by a saved car log (snapshot), or on a logged car now. */
  const inLog = (r: BusRunRider, rvs: BusRunVehicle[]) => rvs.some((v) => !!v.carLog?.riderIds.includes(r.id) || (!!v.loggedAt && v.id === r.runVehicleId));
  /** A car shows a log line when it has a saved log (even turned off later: review-L7 #1), or is running and carried riders. */
  const hasLogLine = (v: BusRunVehicle, riding: BusRunRider[]) => !!v.loggedAt || (v.running && riding.some((r) => r.runVehicleId === v.id));

  /** The runs in the RECENT_RIDE_DAYS before this run (that night itself excluded) with their riders and cars, read once. */
  async function rideHistory(serviceDate: string) {
    const from = addDays(serviceDate, -RECENT_RIDE_DAYS);
    const runs = (await bus.listRuns()).filter((r) => r.serviceDate >= from && r.serviceDate < serviceDate);
    const ids = runs.map((r) => r.id);
    const [riders, vehicles] = await Promise.all([bus.listRunRidersOf(ids), bus.listRunVehiclesOf(ids)]);
    return { runs, riders, vehicles };
  }
  type RideHistory = Awaited<ReturnType<typeof rideHistory>>;
  const ridesOf = (h: RideHistory, fleetOnly = false) => latestRides(h.runs, h.riders, h.vehicles, fleetOnly);
  /** L7: each person's latest ride in the RECENT_RIDE_DAYS before this run (that night itself excluded). */
  async function recentRides(serviceDate: string) { return ridesOf(await rideHistory(serviceDate)); }
  /** AL-4 carry-over: the fleet car this student last rode in, if it still takes them tonight (S5 guard). Unpinned, last stop,
   *  no reorderCar (no solve; the driver uses Optimise). A walk-in guest, a first-timer or anything failing the guard: Needs a car. */
  async function carryOverCar(run: BusRun, who: { studentId: string | null; guestId: string | null; wasGuest: boolean; gender: BusGender }, hist?: RideHistory):
    Promise<{ runVehicleId: string | null; stopOrder: number | null }> {
    const none = { runVehicleId: null, stopOrder: null };
    if (!who.studentId || who.guestId || who.wasGuest) return none;
    const last = ridesOf(hist ?? await rideHistory(run.serviceDate), true).get(`s:${who.studentId}`);
    if (!last?.fleetVehicleId) return none;
    const [views, riding] = await Promise.all([vehicleViews(run.id), ridingOf(run.id)]);
    const view = views.find((v) => v.vehicleId === last.fleetVehicleId);
    if (!view) return none; // that car was deleted or is not a run vehicle tonight
    const inCar = riding.filter((r) => r.runVehicleId === view.id);
    if (!canTake(view, who.gender, inCar.length)) return none;
    return { runVehicleId: view.id, stopOrder: inCar.reduce((m, r) => Math.max(m, r.stopOrder ?? 0), 0) + 1 };
  }
  /** I3: ids of riders seated on a hidden charter bus (charter off) who have no home address to be seated from. One address read, only when such a rider exists. */
  async function hiddenBusNoHome(vehicles: BusRunVehicleView[], riders: BusRunRider[], charter: boolean): Promise<Set<string>> {
    const out = new Set<string>();
    if (charter) return out;
    const busIds = new Set(vehicles.filter(isBus).map((v) => v.id));
    const onBus = riders.filter((r) => r.runVehicleId && busIds.has(r.runVehicleId));
    if (!onBus.length) return out;
    const all = await bus.listAllAddresses();
    for (const r of onBus) if (!latestHome(all.filter((a) => (r.studentId ? a.studentId === r.studentId : a.guestId === r.guestId)))) out.add(r.id);
    return out;
  }
  /** FL-3: who Fill would place now. Pure over the view-level lists, so `fillable` (dry run) and the write agree.
   *  Needs a car = not dropped and not on a car that is shown (a hidden charter bus counts as Needs a car, CB-3). */
  function fillPlan(vehicles: BusRunVehicleView[], riders: BusRunRider[], charter: boolean, noHome: Set<string>) {
    const shown = new Set(vehicles.filter((v) => v.running && (charter || !isBus(v))).map((v) => v.id));
    const need = riders.filter((r) => !r.droppedAt && !r.notRiding && !shown.has(r.runVehicleId ?? ''));
    const cars = vehicles.filter(isFillTarget).map((v) => ({ ...v, sort: v.colourIndex,
      riderGenders: riders.filter((r) => r.runVehicleId === v.id).map((r) => r.snapGender) }));
    // I3: a student on a hidden bus with no home address is Needs a car on the Board but Fill cannot seat them; leaving them out here
    // keeps the count, the dry run and the write on one list, and stops them taking a virtual seat.
    const picks = fillSeats(cars, need.filter((r) => !noHome.has(r.id)).map((r) => ({ id: r.id, gender: r.snapGender, grade: r.snapGrade, name: r.snapName })));
    return { shown, picks, need };
  }
  /** CI-5/CI-6: is this Elvanto person checked in to any service dated today (the bus night's own date)? Any state effectiveCheckState
   *  counts, pending included (accepted risk, Q2). */
  async function checkedInTonight(ctx: BusCtx, personId: string): Promise<boolean> {
    if (!ext.link) return false;
    // M-4: the door login's "tonight" is the server's service day, never its phone's clock.
    const today = liftOnly(ctx.actor) ? serviceDay(new Date(), (await cfg()).structure.timeZone) : localDay(ctx.localNow);
    const [services, mirrors] = await Promise.all([ext.link.services(), ext.link.mirrorState()]);
    const mirrorTakenAt = mirrors.find((m) => m.kind === 'services')?.takenAt ?? null;
    for (const svc of services.filter((x) => x.ymd === today)) {
      const rows = await ext.link.listActions({ personId, serviceTimeId: svc.serviceTimeId, types: ['checkIn', 'checkOut'], serviceDateFrom: svc.ymd, serviceDateTo: svc.ymd });
      if (effectiveCheckState({ mirrorIn: svc.checkedIn.some((x) => x.personId === personId), mirrorTakenAt, rows }).in) return true;
    }
    return false;
  }
  /** L7 lift popup: tonight's run and who may be asked. null off a bus night or with no door link (checked before ensureRun). */
  async function liftNight(ctx: BusCtx, c: MinistryConfig) {
    if (!ext.link || !isServiceDay(localDay(ctx.localNow), c.structure.serviceDayOfWeek)) return null;
    const run = await ensureRun(ctx, c);
    const [hist, tonight, roster] = await Promise.all([rideHistory(run.serviceDate), bus.listRunRiders(run.id), ext.link.roster()]);
    const recent = ridesOf(hist);
    const riding = new Set(tonight.filter((r) => !r.notRiding && r.studentId).map((r) => r.studentId!));
    return { run, hist, tonight, roster: roster.filter((r) => r.active && r.studentId),
      isCandidate: (studentId: string) => recent.has(`s:${studentId}`) && !riding.has(studentId) };
  }

  // "add a rider" flow does (resolveAddress + the race-safe upsert) — shared by addRider and
  // own-car's newRiders so a login's own-car search adds someone the same way bus:roster
  // does. Caller already gated/locked/parsed; this is pure write logic, no touch() (caller's job).
  async function placeRider(ctx: BusCtx, run: BusRun,
    v: { studentId?: string; guestId?: string; addressId?: string; newAddress?: { label: string; address: string; placeId: string | null }; busRunVehicleId?: string },
    opts: { carryOver?: boolean; hist?: RideHistory } = {}): Promise<BusRunRider> {
    let name: string, grade: number | null, gender: BusGender;
    if (v.studentId) {
      const s = await students.findById(v.studentId);
      if (!s) throw new NotFoundError('Student not found');
      name = `${s.firstName} ${s.lastName}`; grade = s.grade; gender = genderOf(s.gender);
    } else {
      const g = await bus.getGuest(v.guestId!);
      if (!g) throw new NotFoundError('Student not found');
      name = `${g.firstName} ${g.lastName}`; grade = g.grade; gender = g.gender;
      await bus.saveGuest({ ...g, lastRiddenAt: nowIso() });
    }
    // BUS-1: no address given (a trip rider) = none; an existing/revived row keeps its own address.
    const owner = v.studentId ? { studentId: v.studentId } : { guestId: v.guestId! };
    const addr = v.addressId || v.newAddress || v.busRunVehicleId ? await resolveAddress(owner, v, run) : null;
    const existing = (await bus.listRunRiders(run.id)).find((r) => (v.studentId ? r.studentId === v.studentId : r.guestId === v.guestId));
    const seat = addr ? busPatch(existing ?? { runVehicleId: null }, addr, await bus.listRunVehicles(run.id), await bus.listAddresses(owner)) : {}; // BUS-2
    if (!seat) throw new NoBusNoHomeError(NO_BUS_NO_HOME);
    // Re-adding someone who was taken off tonight revives their "not riding" row (unique per run+person).
    const revive = async (r: BusRunRider) => (r.notRiding
      ? { ...OFF_CAR, notRiding: false, noShow: false, droppedAt: null, droppedBy: null, droppedElsewhere: null, addedBy: await whoLabel(ctx), addedAt: nowIso() } : {});
    // AL-4: only a new or revived row, and never when busPatch already seated them on a bus.
    const carry = opts.carryOver && (!existing || existing.notRiding) && !(seat as Partial<Seat>).runVehicleId
      ? await carryOverCar(run, { studentId: v.studentId ?? null, guestId: v.guestId ?? null, wasGuest: !!existing?.wasGuest, gender }, opts.hist) : null;
    const patch = { studentId: v.studentId ?? null, guestId: v.guestId ?? null,
      snapName: name, snapGrade: grade, snapGender: gender,
      ...(addr ? { addressId: addr.id, ...seat } : {}),
      ...(carry?.runVehicleId ? { runVehicleId: carry.runVehicleId, stopOrder: carry.stopOrder, pinned: false } : {}) };
    // T5 #2: revive before the seat, so a revived rider keeps the bus seat busPatch gave them.
    if (existing) return bus.saveRunRider({ ...existing, ...(await revive(existing)), ...patch });
    try {
      return await bus.saveRunRider({ id: generateId(), runId: run.id, runVehicleId: null, stopOrder: null,
        pinned: false, addedBy: await whoLabel(ctx), addedAt: nowIso(), droppedAt: null, droppedBy: null,
        notRiding: false, noShow: false, note: null, wasGuest: false, addressId: null, snapAddress: '', snapPlaceId: null,
        droppedElsewhere: null, ...patch });
    } catch (err) {
      // Two leaders adding the same student/guest at once — see addRider's original comment
      // (same race, same fix): re-read and merge onto the winner's row.
      if ((err as { code?: string }).code !== '23505') throw err;
      const again = (await bus.listRunRiders(run.id)).find((r) => (v.studentId ? r.studentId === v.studentId : r.guestId === v.guestId));
      if (!again) throw err;
      return bus.saveRunRider({ ...again, ...(await revive(again)), ...patch });
    }
  }

  /** BUS-2: where this address seats a rider tonight. A bus row + that bus running → on the bus at its drop-off;
   *  a bus row + no bus → their latest home address (addressId stays the bus row = still remembered);
   *  a home row → that address, and off any bus. null = bus row, no bus, no home address. */
  type Seat = Pick<BusRunRider, 'snapAddress' | 'snapPlaceId'> & Partial<Pick<BusRunRider, 'runVehicleId' | 'stopOrder' | 'pinned'>>;
  function busPatch(r: Pick<BusRunRider, 'runVehicleId'>, addr: BusAddress, rvs: BusRunVehicle[], owned: BusAddress[]): Seat | null {
    const off = rvs.some((v) => v.id === r.runVehicleId && isBus(v)) ? { runVehicleId: null, stopOrder: null, pinned: false } : {};
    if (!addr.vehicleId) return { snapAddress: addr.address, snapPlaceId: addr.placeId, ...off };
    const rv = rvs.find((v) => v.vehicleId === addr.vehicleId && isBus(v) && v.running);
    if (rv) return { snapAddress: rv.endsAddress ?? addr.address, snapPlaceId: rv.endsPlaceId,
      ...(r.runVehicleId === rv.id ? {} : { runVehicleId: rv.id, stopOrder: null, pinned: true }) };
    const home = latestHome(owned);
    return home ? { snapAddress: home.address, snapPlaceId: home.placeId, ...off } : null;
  }

  async function pendingGuestList(): Promise<PendingGuestView[]> {
    const [all, open] = [await students.findAll(), (await bus.listGuests()).filter((g) => !g.linkedStudentId && !g.dismissed)];
    // Y5: a walk-in whose rows are all "not riding" was taken off again: not a new person to link. No row at all still counts.
    // Only the runs they can be on (one made at most 21 days before them: a night opens a week ahead and takes changes for 14 days):
    // reading 3 years of riders would hold every Board load for seconds.
    const from = open.length ? addDays(open.reduce((a, g) => (g.createdAt < a ? g.createdAt : a), open[0]!.createdAt).slice(0, 10), -30) : '';
    const rows = open.length ? await bus.listRunRidersOf((await bus.listRuns()).filter((x) => x.createdAt >= from).map((x) => x.id)) : [];
    const seen = new Set(rows.map((r) => r.guestId)), rode = new Set(rows.filter((r) => !r.notRiding).map((r) => r.guestId));
    return open.filter((g) => !seen.has(g.id) || rode.has(g.id)).map((g) => {
      // Task 2 (owner): also suggest a student whose OWN mobile or parent phone matches the
      // guest's phone — ranked first (a phone match is stronger evidence than a name match),
      // deduped against the name-based matches below.
      const byPhone = all.filter((s) => phoneMatches(g.phone, s.mobile) || phoneMatches(g.phone, s.parentPhone));
      const phoneIds = new Set(byPhone.map((s) => s.id));
      const byName = all.filter((s) => !phoneIds.has(s.id) && normName(s.lastName) === normName(g.lastName)
          && (normName(s.firstName).startsWith(normName(g.firstName)) || normName(g.firstName).startsWith(normName(s.firstName))));
      return {
        id: g.id, name: `${g.firstName} ${g.lastName}`, grade: g.grade, phone: g.phone, createdAt: g.createdAt,
        suggestions: [
          ...byPhone.map((s) => ({ studentId: s.id, name: `${s.firstName} ${s.lastName}`, grade: s.grade, byPhone: true })),
          ...byName.map((s) => ({ studentId: s.id, name: `${s.firstName} ${s.lastName}`, grade: s.grade, byPhone: false })),
        ],
      };
    });
  }

  // Owner request: people with a saved address (student or not-yet-purged guest) who are NOT
  // on tonight's roster, most recent rider first. True "latest bus_run_riders.added_at" would
  // mean scanning every past run's riders — not cheap once a few terms of history pile up — so
  // this uses the address's lastUsedAt instead: resolveAddress() already bumps it to "now"
  // every time that address is used to add/update a rider, so in practice it tracks the same
  // moment. Ties (never-ridden-again addresses created at the same time) break on name.
  async function pastRidersList(ctx: BusCtx, c: MinistryConfig, riders: BusRunRider[], cv: ConsentFn): Promise<BusPastRiderView[]> {
    if (!can(ctx.actor, 'bus:analysis')) return []; // PM-2: Past riders is oversight/admin only
    const onRun = new Set(riders.map(riderKey));
    const [addresses, guests, allStudents, forms] = await Promise.all([bus.listAllAddresses(), bus.listGuests(), students.findAll(), bus.listConsentForms()]);
    const guestById = new Map(guests.map((g) => [g.id, g]));
    const studentById = new Map(allStudents.map((s) => [s.id, s]));
    const latest = new Map<string, BusAddress>(); // owner key → their most-recently-used address
    for (const a of addresses) {
      const key = riderKey(a);
      const cur = latest.get(key);
      if (!cur || a.lastUsedAt > cur.lastUsedAt) latest.set(key, a);
    }
    // Operator 2026-10-23: a matched consent form for this consent year (R4) also lists them, address or not.
    const year = Number(ctx.localNow.slice(0, 4));
    const consented = new Map<string, BusConsentForm>(); // owner key → their newest current-year form
    for (const f of c.modules.busConsentForm ? forms : []) {
      if (f.year !== year || !(f.studentId || f.guestId)) continue;
      const key = riderKey(f), cur = consented.get(key);
      if (!cur || f.submittedAt > cur.submittedAt) consented.set(key, f);
    }
    const out: (Omit<BusPastRiderView, 'consent'> & { lastUsedAt: string; first: string; last: string })[] = [];
    for (const key of new Set([...latest.keys(), ...consented.keys()])) {
      if (onRun.has(key)) continue;
      const addr = latest.get(key), f = consented.get(key), owner = addr ?? f!;
      const p = owner.studentId ? studentById.get(owner.studentId) : owner.guestId ? guestById.get(owner.guestId) : undefined;
      if (!p) continue; // purged guest, or never existed
      const g = owner.studentId ? genderOf((p as { gender: string | null }).gender) : (p as { gender: BusGender }).gender;
      const at = [addr?.lastUsedAt ?? '', f?.submittedAt ?? ''].sort().pop()!; // recency = max(address last used, consent submitted)
      out.push({ studentId: owner.studentId ? p.id : null, guestId: owner.studentId ? null : p.id, addressId: addr?.id ?? null,
        name: `${p.firstName} ${p.lastName}`, grade: p.grade, gender: g, suburb: addr ? addrOut(addr).suburb : f!.data.address.city,
        lastUsedAt: at, first: p.firstName, last: p.lastName });
    }
    out.sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt) || a.name.localeCompare(b.name));
    // Operator 2026-10-23 (replaces N01b): the most recent 100 are kept, then shown by first name, then last name, any case.
    // The consent chip is the same per-request loader as tonight's riders (R7: no details for a login without bus:roster).
    const cmp = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' });
    return out.slice(0, PAST_RIDERS_CAP).sort((a, b) => cmp(a.first, b.first) || cmp(a.last, b.last))
      .map(({ lastUsedAt, first, last, ...rest }) => ({ ...rest, consent: cv(rest) }));
  }

  async function linkOne(guestId: string, studentId: string): Promise<void> {
    const g = await bus.getGuest(guestId);
    if (!g) throw new NotFoundError('Student not found');
    if (!(await students.findById(studentId))) throw new NotFoundError('Student not found');
    await bus.reassignGuestAddresses(guestId, studentId);
    await bus.reassignGuestConsentForms(guestId, studentId);
    // Rider rows in every run (past and present) move to the student so phones/addresses
    // resolve. I4: if the student already has a rider in that SAME run (two separate people
    // ended up added once as the walk-in, once as the real student), repointing the guest's
    // row to the same studentId would collide with the run's unique (run_id, student_id)
    // index — drop the now-redundant guest row instead of throwing a raw 500, and keep going
    // for every other run rather than aborting the whole link.
    for (const run of await bus.listRuns()) {
      const runRiders = await bus.listRunRiders(run.id);
      const existing = runRiders.find((r) => r.studentId === studentId);
      const rvs = existing ? await bus.listRunVehicles(run.id) : [];
      for (const r of runRiders.filter((r) => r.guestId === guestId)) {
        // L7 G2-9: the row in a car log stays; else the row on a car.
        const logged = !!existing && inLog(r, rvs), other = !!existing && inLog(existing, rvs);
        const keepGuestRow = !!existing && (logged !== other ? logged : !!r.runVehicleId && !existing.runVehicleId);
        if (keepGuestRow) await bus.deleteRunRider(existing.id);
        if (existing && !keepGuestRow) await bus.deleteRunRider(r.id);
        else await bus.saveRunRider({ ...r, studentId, guestId: null, wasGuest: true });
      }
    }
    // I3 (controller ruling): run history (incl. encrypted addresses) is kept across Full
    // Reset as a safeguarding record, but a linked walk-in's phone number must not linger —
    // delete the guest row itself now that its addresses/consent/rider rows have all moved.
    await bus.deleteGuest(guestId);
  }

  interface FleetPrep {
    problem: SolveProblem; stopRiderIds: string[];
    cars: BusRunVehicle[];               // running fleet cars, same order as problem.vehicles
    filled: Map<string, string[]>;       // pool auto-fill: run vehicle id → new leaderIds (not yet saved)
    riders: BusRunRider[];               // every rider on the run when prepared
    untouched: BusRunRider[];            // fleet riders with no place ID — never sent to Google
    rvs: BusRunVehicle[];                // every run vehicle when prepared
  }
  /** Cars no bulk action touches: own cars (the leader's choice), locked cars (I11) and buses (BUS-2). */
  function fixedCarIdsOf(rvs: BusRunVehicle[]): Set<string> {
    return new Set(rvs.filter((v) => v.ownerLeaderId || v.locked || isBus(v)).map((v) => v.id));
  }
  /** BUS-2: re-apply every rider's bus choice after a bus is turned on/off, re-addressed or re-kinded, and before Generate.
   *  Own-car and locked-car riders and riders already dropped off are left alone. */
  async function syncBusRiders(run: BusRun): Promise<void> {
    const [rvs, riders, all] = await Promise.all([bus.listRunVehicles(run.id), ridingOf(run.id), bus.listAllAddresses()]);
    const byId = new Map(all.map((a) => [a.id, a]));
    for (const r of riders) {
      const addr = r.addressId ? byId.get(r.addressId) : undefined;
      const onBus = rvs.some((v) => v.id === r.runVehicleId && isBus(v));
      if (!addr || (!addr.vehicleId && !onBus) || r.droppedAt) continue; // ordinary rider (or no address) — untouched
      if (rvs.some((v) => v.id === r.runVehicleId && (v.ownerLeaderId || v.locked))) continue; // L1: Lock = leave alone
      const owned = all.filter((a) => (r.studentId ? a.studentId === r.studentId : a.guestId === r.guestId));
      const seat = busPatch(r, addr, rvs, owned) ?? NO_SEAT;
      const next = { ...r, ...seat };
      if (SEAT_KEYS.some((k) => next[k] !== r[k])) await bus.saveRunRider(next);
    }
  }
  /** Builds the fleet solve for Generate / Fit in (and R3's "Try +N cars"). Reads only. */
  async function prepareFleet(c: MinistryConfig, run: BusRun, mode: 'all' | 'fit'): Promise<FleetPrep> {
    const b = c.busMinistry;
    const [rvs, riders, all, recent] = await Promise.all([bus.listRunVehicles(run.id), ridingOf(run.id), leaders.findAll(), recentRides(run.serviceDate)]);
    const genderBy = new Map(all.map((l) => [l.id, genderOf(l.gender)]));
    const known = (ids: string[]) => ids.filter((id) => genderBy.has(id));
    // I11: a locked car is left out of the solve like an own car — its riders, stop order and leaders stay as they are.
    const cars = rvs.filter((v) => v.running && v.vehicleId && !v.locked && !isBus(v));
    const buses = rvs.filter((v) => v.running && isBus(v) && !v.locked); // BUS-2: not solved, but the pool still fills them
    const fixedCarIds = fixedCarIdsOf(rvs);
    const fleetRiders = riders.filter((r) => !(r.runVehicleId && fixedCarIds.has(r.runVehicleId)));
    const busy = new Set(rvs.filter((v) => v.running).flatMap((v) => [...v.leaderIds, ...(v.ownerLeaderId ? [v.ownerLeaderId] : [])]));
    const pool = run.availablePoolLeaderIds.filter((id) => genderBy.has(id) && !busy.has(id)).map((id) => ({ id, gender: genderBy.get(id) ?? null }));
    const need = { female: fleetRiders.filter((r) => r.snapGender === 'female').length, male: fleetRiders.filter((r) => r.snapGender === 'male').length };
    // Known follow-up (2026-10-06): riders already fixed to a car (pinned, under Fit in, or with
    // no map pin at all — none of those are ever moved by this solve) must keep their seats —
    // auto-fill must not add a 2nd leader if that would drop capacity below how many of them there are.
    const fixedCount = new Map<string, number>();
    for (const r of fleetRiders) {
      if (r.runVehicleId && (r.pinned || r.droppedAt || mode === 'fit' || !r.snapPlaceId))
        fixedCount.set(r.runVehicleId, (fixedCount.get(r.runVehicleId) ?? 0) + 1);
    }
    const filled = autoFillPool([...cars, ...buses].map((v) => ({ id: v.id, seats: v.seats, leaderIds: known(v.leaderIds),
      fixedRiders: isBus(v) ? riders.filter((r) => r.runVehicleId === v.id).length : fixedCount.get(v.id) ?? 0,
      endsAt: v.endsAt, bus: isBus(v) })), // Task 9: don't maroon a pool leader in a car that ends at a drop-off address (a bus comes back)
      pool, (id) => genderBy.get(id) ?? null, need);
    const untouched = fleetRiders.filter((r) => !r.snapPlaceId);
    // A rider moved to Unassigned by hand (pinned, no car) stays unassigned under Fit in; Generate all re-places them.
    const solvable = fleetRiders.filter((r) => r.snapPlaceId && !(mode === 'fit' && r.pinned && !r.runVehicleId));
    const fleetCars: FleetCar[] = cars.map((v) => {
      const ids = filled.get(v.id) ?? known(v.leaderIds);
      // B1 (2026-10-20): preferred grades (vehicle or leader) no longer feed the solve.
      return { id: v.id,
        capacity: Math.max(0, capacityOf(v.seats, ids.length) - untouched.filter((r) => r.runVehicleId === v.id).length),
        eligibility: eligibilityOf(ids.map((id) => genderBy.get(id) ?? null)),
        endPlaceId: endPlaceOf(v.endsAt, v.endsPlaceId, b.churchPlaceId) };
    });
    // L7 G2-4: prefer tonight's car built from the fleet car last ridden; own cars, buses and locked cars are not in `cars`.
    const preferOf = (r: BusRunRider) => { const v = recent.get(riderKey(r))?.fleetVehicleId; return v ? cars.find((x) => x.vehicleId === v)?.id ?? null : null; };
    const { problem, stopRiderIds } = buildFleetProblem(mode, fleetCars,
      solvable.map((r) => ({ id: r.id, placeId: r.snapPlaceId!, gender: r.snapGender, grade: r.snapGrade, runVehicleId: r.runVehicleId,
        pinned: r.pinned || !!r.droppedAt, preferCarId: preferOf(r) })), // already dropped off: never changes car
      b.churchPlaceId, leaveIso(run.serviceDate, b.leaveTime), b);
    return { problem, stopRiderIds, cars, filled, riders, untouched, rvs };
  }

  /** Single-car solve for one car's stop order (Move, own car). No church pin / Google down → keep the current order. */
  async function reorderCar(ctx: BusCtx, c: MinistryConfig, run: BusRun, rv: BusRunVehicle, strict = false): Promise<boolean | 'limit'> {
    if (isBus(rv)) return true; // BUS-2: one drop-off, nothing to order
    const b = c.busMinistry;
    const all = (await ridingOf(run.id)).filter((x) => x.runVehicleId === rv.id)
      .sort((x, y) => (x.stopOrder ?? 999) - (y.stopOrder ?? 999));
    // Riders already dropped off stay first, in their existing order — only the rest are re-sequenced.
    const dropped = all.filter((x) => x.droppedAt).sort((x, y) => x.droppedAt!.localeCompare(y.droppedAt!));
    // The car is out on the road: sequence the remaining stops from the last drop-off, not the church.
    const startPlaceId = dropped[dropped.length - 1]?.snapPlaceId || b.churchPlaceId;
    const inCar = all.filter((x) => !x.droppedAt);
    const mapped = inCar.filter((x) => x.snapPlaceId);
    if (!b.churchPlaceId) return false;
    if (mapped.length < 2) return true; // nothing to re-order
    const problem = buildSingleProblem(mapped.map((x) => x.snapPlaceId!), startPlaceId,
      endPlaceOf(rv.endsAt, rv.endsPlaceId, b.churchPlaceId), leaveIso(run.serviceDate, b.leaveTime), b.targetRouteMin);
    // T10: over the monthly limit an implicit re-order keeps the current order, no error; My car Optimise (strict) says why.
    try { await budget(ctx, shipmentsOf(problem)); }
    catch (err) { if (strict) throw err; return 'limit'; } // blocked: the order stays, and the caller says why
    try {
      const res = await routing.solve(problem, routingDeadline());
      const order = res.routes[0]?.stops ?? [];
      if (order.length !== mapped.length) return false;
      const next = [...dropped, ...order.map((i) => mapped[i]!), ...inCar.filter((x) => !x.snapPlaceId)];
      for (const [i, x] of next.entries()) if (x.stopOrder !== i + 1) await bus.setStopOrder(x.id, rv.id, i + 1); // Y5: `all` was read before the solve, never write it back
      return true;
    } catch (err) {
      console.error('[bus] reorder skipped:', err instanceof Error ? err.message : err);
      return false;
    }
  }

  // R3 re-solves tonight's placements (every rider fixed to their car) to get legs + polylines —
  // nothing is stored (Google terms), so this is cached per run version for the map call that follows.
  interface AnalysisSolve { key: string; cars: BusRunVehicle[]; riders: BusRunRider[]; problem: SolveProblem; result: SolveResult;
    secsByRoute?: number[][]; pairSecs?: Map<string, number> } // I5: the per-car skip-leg matrix, cached alongside the solve itself (same run version)
  // Task 4: was a single module-level slot (lastAnalysis), which thrashed when two different
  // runs (or two settings-driven keys for the same run) were analysed concurrently — the second
  // request's cache write clobbered the first's, so re-opening analysis for the first run paid
  // Google again every time. A small capped Map keeps the last few keys instead; same key
  // semantics as before (see M6's comment), just no longer limited to exactly one.
  const ANALYSIS_CACHE_MAX = 5;
  const analysisCache = new Map<string, AnalysisSolve>();
  const pastMapCache = new Map<string, MapImage>(); // finished images only, keyed by run version — editPastRider's touch() bumps it
  /** SG-3: seconds for each car's skip pairs (see skipPairs; null = no leg = 0). One small matrix call per car, never every car's legs mixed;
   *  shared by analysis() and Suggest. */
  function carSkipSecs(routeSkips: ({ from: string; to: string } | null)[][], signal: AbortSignal): Promise<number[][]> {
    return Promise.all(routeSkips.map(async (skips) => {
      const real = skips.filter((p): p is { from: string; to: string } => !!p);
      if (!real.length) return skips.map(() => 0);
      const secs = await routing.matrix(real.map((p) => ({ from: { placeId: p.from }, to: { placeId: p.to } })), signal);
      let i = 0;
      return skips.map((p) => (p ? secs[i++]! : 0));
    }));
  }
  async function ensureSkipSecs(a: AnalysisSolve, churchPlaceId: string, signal: AbortSignal): Promise<number[][]> {
    if (a.secsByRoute) return a.secsByRoute;
    const routeSkips = a.result.routes.map((route) =>
      skipPairs(route.stops.map((s) => a.problem.stops[s]!.point.placeId), churchPlaceId, a.problem.vehicles[route.vehicle]!.end?.placeId ?? null));
    try { return (a.secsByRoute = await carSkipSecs(routeSkips, signal)); }
    catch (err) { throw routingFailedFor(err, ANALYSIS_FAILED, badPlaceCtxOf(a, churchPlaceId)); }
  }
  const badPlaceCtxOf = (a: AnalysisSolve, churchPlaceId: string): BadPlaceContext => ({ riders: a.riders,
    cars: a.cars.map((car) => ({ name: car.name, endPlaceId: endPlaceOf(car.endsAt, car.endsPlaceId, churchPlaceId) })), churchPlaceId });
  // extraShipments (Try +N): the caller's own solve, checked together with this one so the pair cannot pass one at a time.
  async function analysisSolve(ctx: BusCtx, c: MinistryConfig, run: BusRun, signal: AbortSignal, extraShipments = 0): Promise<AnalysisSolve> {
    const b = c.busMinistry;
    // M6: a Bus-settings change (church, leave time, target route length) doesn't bump the run
    // version, so without these in the key a warm instance would keep serving the old solve/map.
    const key = `${run.id}:${run.version}:${b.churchPlaceId}:${b.leaveTime}:${b.targetRouteMin}:${c.modules.busCharter}`; // I3: the charter switch decides which cars take part
    const cached = analysisCache.get(key);
    if (cached) { await budget(ctx, extraShipments); return cached; }
    if (!b.churchPlaceId) throw new BadRequestError(NO_CHURCH);
    const cars = (await bus.listRunVehicles(run.id)).filter((v) => v.running && (c.modules.busCharter === 'on' || !isBus(v)));
    const riders = (await ridingOf(run.id)).filter((r) => r.snapPlaceId && r.runVehicleId && cars.some((v) => v.id === r.runVehicleId));
    const problem: SolveProblem = { startIso: leaveIso(run.serviceDate, b.leaveTime), targetRouteMin: b.targetRouteMin, polylines: true,
      vehicles: cars.map((v) => {
        const end = endPlaceOf(v.endsAt, v.endsPlaceId, b.churchPlaceId);
        return { start: { placeId: b.churchPlaceId }, end: end ? { placeId: end } : null, capacity: riders.filter((r) => r.runVehicleId === v.id).length };
      }),
      stops: riders.map((r) => ({ point: { placeId: r.snapPlaceId! }, allowedVehicles: [cars.findIndex((v) => v.id === r.runVehicleId)], costs: [], optional: false })) };
    let result: SolveResult;
    const badPlaceCtx: BadPlaceContext = { riders, cars: cars.map((v) => ({ name: v.name, endPlaceId: endPlaceOf(v.endsAt, v.endsPlaceId, b.churchPlaceId) })), churchPlaceId: b.churchPlaceId };
    await budget(ctx, shipmentsOf(problem) + extraShipments);
    try { result = problem.stops.length ? await routing.solve(problem, signal) : { routes: [], skipped: [] }; }
    catch (err) { throw routingFailedFor(err, ANALYSIS_FAILED, badPlaceCtx); }
    const entry: AnalysisSolve = { key, cars, riders, problem, result };
    analysisCache.set(key, entry);
    if (analysisCache.size > ANALYSIS_CACHE_MAX) {
      const oldest = analysisCache.keys().next().value;
      if (oldest !== undefined) analysisCache.delete(oldest);
    }
    return entry;
  }
  const minutes = (r: SolveResult, keep: (vehicle: number) => boolean = () => true) =>
    r.routes.filter((x) => keep(x.vehicle)).map((x) => Math.round(x.totalSec / 60));
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  const svc: BusService = {
    async getRun(ctx) {
      const c = await gate(ctx, 'bus:use');
      // Best-effort housekeeping: one failed delete must not fail the whole Bus screen load.
      try { await purgeGuests(); } catch (err) { console.error('purgeGuests: failed', err); }
      return buildView(ctx, c, await ensureRun(ctx, c));
    },
    async carsView(ctx) {
      const c = await gate(ctx, 'bus:use');
      // ctx.asLeaderId is deliberately unused: everyone allowed sees the same view.
      const run = await ensureRun(ctx, c);
      const ridersP = ridingOf(run.id);
      const [vehicles, riders] = await Promise.all([vehicleViews(run.id, false, ridersP), ridersP]);
      // I2: with the charter switch off a bus is hidden here as on the Board, and its students count as Needs a car.
      const running = vehicles.filter((v) => v.running && (c.modules.busCharter === 'on' || !isBus(v)));
      const onCar = new Set(running.map((v) => v.id));
      // Built field by field — never spread a repo object into this response. A placed rider
      // with no stopOrder sorts last with no number; the rest are numbered 1..n like Assign.
      return {
        cars: running.map((v) => ({
          name: v.name, colourIndex: v.colourIndex, leaderNames: [...v.leaderNames],
          stops: riders.filter((r) => r.runVehicleId === v.id)
            .sort((a, b) => (a.stopOrder ?? 999) - (b.stopOrder ?? 999))
            .map((r, i) => ({ stop: r.stopOrder == null ? null : i + 1, name: r.snapName, grade: r.snapGrade ?? null,
              suburb: suburbOnly(r.snapAddress), dropped: !!r.droppedAt })),
        })),
        unassigned: riders.filter((r) => !r.runVehicleId || !onCar.has(r.runVehicleId)).length,
      };
    },
    async getVersion(ctx) {
      const c = await gate(ctx, 'bus:use');
      // R19-L3: ?date= polls the trip being viewed; no date = tonight. Polling never creates a trip's run.
      const run = await tripRunIfAny(ctx, c);
      return { runId: run?.id ?? null, version: run?.version ?? 0 };
    },
    // The edit-rider sheet's saved addresses, by rider — the current one first. (Was a name
    // search, which missed riders past the 5-guest cap or with a common name.)
    async riderAddresses(ctx, riderId) {
      await gate(ctx, 'bus:analysis'); // PM-5(c): a street is for oversight and admin
      const r = await bus.getRunRider(riderId);
      if (!r) throw new NotFoundError('Student not found');
      const addrs = await bus.listAddresses(r.studentId ? { studentId: r.studentId } : { guestId: r.guestId! });
      return addrs.sort((a, b) => Number(b.id === r.addressId) - Number(a.id === r.addressId))
        .map(addrOut);
    },
    // Edit-rider sheet: forget one of the rider's saved addresses (owner, 2026-10-07). Task D
    // (owner, 2026-10-08): the current one can be deleted too — the rider stays on tonight's run
    // but with no place at all: no address, no map pin, taken out of any car (never
    // auto-assigned again — Generate/Fit in/Try +N cars all skip a rider with no snapPlaceId,
    // same as the existing "no map pin" case). A past run's rider has no live state to update.
    async deleteRiderAddress(ctx, riderId, addressId) {
      const c = await gate(ctx, 'bus:analysis'); // PM-2: an unlogged destructive write, no longer on the Board
      const r = await bus.getRunRider(riderId);
      if (!r) throw new NotFoundError('Student not found');
      const a = await bus.getAddress(addressId);
      if (!a || (r.studentId ? a.studentId !== r.studentId : a.guestId !== r.guestId)) throw new NotFoundError('Address not found');
      if (r.addressId !== addressId) { await bus.deleteAddress(addressId); return; }
      const run = await writableRun(ctx, c);
      if (r.runId !== run.id) { await bus.deleteAddress(addressId); return; }
      if (lockActive(run)) throw lockConflict(run); // a solve in flight is using this rider's current pin
      await bus.deleteAddress(addressId);
      await bus.saveRunRider({ ...r, addressId: null, snapPlaceId: null, snapAddress: '', runVehicleId: null, stopOrder: null, pinned: false });
      await bus.setUndo(run.id, null, null); // I2: this rider just left their car — a later Undo must not pull them back
      await touch(ctx, run);
    },
    // Task C (owner, 2026-10-08): trash a "Past riders" row — forgets every saved address for
    // this person (so they drop out of the list) and, if they're an unlinked guest, deletes the
    // guest too. Refused if they're on
    // tonight's run — that's not what this button is for.
    async deletePastRider(ctx, who) {
      const c = await gate(ctx, 'bus:analysis'); // PM-2
      if (!who.studentId === !who.guestId) throw new BadRequestError('Give a studentId or a guestId');
      const run = await ensureRun(ctx, c);
      const onTonight = (await ridingOf(run.id)).some((r) => (who.studentId ? r.studentId === who.studentId : r.guestId === who.guestId));
      if (onTonight) throw new BadRequestError("They're on tonight's run — remove them from there first");
      await bus.deleteAddressesOf(who);
      if (who.guestId) {
        const g = await bus.getGuest(who.guestId);
        if (g && !g.linkedStudentId) await bus.deleteGuest(who.guestId);
      }
    },
    // Past riders' "confirm address" sheet — a person's saved addresses, most recently used first.
    async personAddresses(ctx, who) {
      await gate(ctx, 'bus:analysis'); // PM-5(c)
      if (!who.studentId === !who.guestId) throw new BadRequestError('Give a studentId or a guestId');
      const addrs = await bus.listAddresses(who.studentId ? { studentId: who.studentId } : { guestId: who.guestId! });
      return addrs.sort((a, b) => (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? ''))
        .map(addrOut);
    },
    // Owner (2026-10-07): "Your car"'s add-someone search must work for any bus:use login,
    // including a junior `leader` who lacks bus:roster — they can only ever place a search hit
    // into their OWN car (saveOwnCar below), never the Students tab (still bus:roster-gated in
    // the SPA), but the lookup itself is the same name/grade/gender + saved-address data either
    // way, so this gate is simply widened rather than duplicating a second search method.
    // Actors without bus:roster (the junior `leader`) only see students they may access — a leader's
    // own connected students — and no street/address info; guests (walk-ins) stay searchable.
    // PM-3/PM-4/BB-3: any Bus login searches any student or walk-in; a hit is name + grade + gender + suburb (+ rodeWeeks), never a street.
    // Recent riders (last RECENT_RIDE_DAYS) rank first, newest ride first.
    async search(ctx, q) {
      const c = await gate(ctx, 'bus:use');
      if (q.trim().length < 2) return [];
      const serviceDate = currentRunDate(ctx.localNow, c.structure.serviceDayOfWeek); // no run needed: a search never creates tonight's run
      const [recent, cv, addrs] = await Promise.all([recentRides(serviceDate), consentCtx(ctx, c), bus.listAllAddresses()]);
      const home = (key: string) => latestHome(addrs.filter((a) => riderKey(a) === key));
      const weeks = (key: string) => { const d = recent.get(key)?.date; return d ? Math.max(1, Math.floor((Date.parse(serviceDate) - Date.parse(d)) / (7 * 86_400_000))) : undefined; };
      const newestFirst = (a: { key: string; name: string }, b: { key: string; name: string }) =>
        (recent.get(b.key)?.date ?? '').localeCompare(recent.get(a.key)?.date ?? '') || a.name.localeCompare(b.name);
      const hit = (kind: 'student' | 'guest', id: string, name: string, grade: number | null, gender: BusGender, key: string): BusSearchHit => {
        const h = home(key), rodeWeeks = weeks(key);
        return { kind, id, ...(kind === 'student' ? { studentId: id } : { guestId: id }), name, grade, gender, suburb: h ? suburbOnly(h.address) : '',
          ...(rodeWeeks ? { rodeWeeks } : {}), consent: cv(kind === 'student' ? { studentId: id, guestId: null } : { studentId: null, guestId: id }) };
      };
      const studentHits = (await students.findAll()).filter((s) => nameMatches(q, s.firstName, s.lastName))
        .map((s) => ({ key: `s:${s.id}`, name: `${s.firstName} ${s.lastName}`, s })).sort(newestFirst).slice(0, 15)
        .map((x) => hit('student', x.s.id, x.name, x.s.grade, genderOf(x.s.gender), x.key));
      const guestHits = (await bus.listGuests()).filter((g) => !g.linkedStudentId && nameMatches(q, g.firstName, g.lastName))
        .map((g) => ({ key: `g:${g.id}`, name: `${g.firstName} ${g.lastName}`, g })).sort(newestFirst).slice(0, 5)
        .map((x) => hit('guest', x.g.id, x.name, x.g.grade, x.g.gender, x.key));
      return [...studentHits, ...guestHits].sort((a, b) => Number(!!b.rodeWeeks) - Number(!!a.rodeWeeks) || (a.rodeWeeks ?? 0) - (b.rodeWeeks ?? 0));
    },
    async addRider(ctx, input) {
      const c = await gate(ctx, 'bus:roster');
      const p = parseIn(AddRider, input);
      const v = await consentWhere(p, p);
      const run = await writableRun(ctx, c);
      if (lockActive(run)) throw lockConflict(run); // a solve in flight is working off this run's current roster
      const rider = await placeRider(ctx, run, v, { carryOver: true }); // AL-4/AL-5
      await touch(ctx, run);
      return riderOut(ctx, c, rider);
    },
    async updateRider(ctx, riderId, input) {
      const c = await gate(ctx, 'bus:roster');
      const v = parseIn(UpdateRider, input);
      const run = await writableRun(ctx, c);
      if (lockActive(run)) throw lockConflict(run); // a solve in flight is using this rider's current address/pin
      const r = await bus.getRunRider(riderId);
      if (!r || r.runId !== run.id || r.notRiding) throw new NotFoundError('Student not found');
      const owner = r.studentId ? { studentId: r.studentId } : { guestId: r.guestId! };
      const addr = await resolveAddress(owner, await consentWhere(v, owner), run);
      const seat = busPatch(r, addr, await bus.listRunVehicles(run.id), await bus.listAddresses(owner)); // BUS-2
      if (!seat) throw new NoBusNoHomeError(NO_BUS_NO_HOME);
      const saved = await bus.saveRunRider({ ...r, addressId: addr.id, ...seat });
      if (run.undoSnapshot?.some((e) => e.riderId === riderId && e.snapAddress !== undefined)) await bus.setUndo(run.id, null, null); // I2: Undo would put the old address back
      const rv = saved.runVehicleId ? (await bus.listRunVehicles(run.id)).find((x) => x.id === saved.runVehicleId && x.running) : undefined;
      if (rv) await reorderCar(ctx, c, run, rv); // a new address can change the best stop order
      await touch(ctx, run);
      return riderOut(ctx, c, saved);
    },
    async removeRider(ctx, riderId) {
      const c = await gate(ctx, 'bus:roster');
      const run = await writableRun(ctx, c);
      if (lockActive(run)) throw lockConflict(run); // a solve in flight is working off this run's current roster
      const r = await bus.getRunRider(riderId);
      if (!r || r.runId !== run.id || r.notRiding) throw new NotFoundError('Student not found');
      if (r.droppedAt) throw new BadRequestError('Already marked home');
      // Y5: every row is kept as "not riding" (history, and Undo = moveRider with `restore`), a first-time walk-in too; purgeGuests clears those.
      await bus.saveRunRider({ ...r, ...OFF_CAR, notRiding: true });
      await bus.setUndo(run.id, null, null); // I2: a since-removed rider makes the pre-generate snapshot stale
      await touch(ctx, run);
    },
    async createGuest(ctx, input) {
      await gate(ctx, 'bus:roster');
      const v = parseIn(NewGuest, input);
      const g = await bus.saveGuest({ id: generateId(), firstName: v.firstName, lastName: v.lastName, grade: v.grade,
        gender: v.gender, phone: v.phone, linkedStudentId: null, dismissed: false, createdAt: nowIso(), lastRiddenAt: null });
      return { kind: 'guest', id: g.id, guestId: g.id, name: `${g.firstName} ${g.lastName}`, grade: g.grade, gender: g.gender, suburb: '' };
    },
    async saveVehicle(ctx, input) {
      const c = await gate(ctx, 'bus:use'); // 2026-10-15: Car setup is open to every Bus login
      const v = parseIn(SaveVehicle, input);
      if (v.requestId && !v.id) { // QA #3 (as Notices): a resend of a new vehicle returns the first one
        const dup = await bus.getVehicle(v.requestId);
        if (dup && dup.name !== v.name) throw new ConflictError('This save id is already used. Save again.');
        if (dup) return hideEnds(dup);
      }
      const prior = v.id ? await bus.getVehicle(v.id) : null;
      if (v.id && !prior) throw new NotFoundError('Vehicle not found');
      // I1: hideEnds blanks another driver's end address on every list, so a rename, seats change or Archive sent back by the SPA carries a blank end.
      // A blank end on a car that already ends at an address means "unchanged"; a real change always carries a picked address.
      if (prior && v.endsAt === 'address' && prior.endsAt === 'address' && !v.endsPlaceId && !v.endsAddress) { v.endsAddress = prior.endsAddress; v.endsPlaceId = prior.endsPlaceId; }
      assertRealPlaceId(v.endsPlaceId, v.endsAt === 'address'); // Task 2: required only when this save actually picks "ends at an address"
      const kind = v.kind ?? prior?.kind ?? 'car';
      if (kind === 'bus' && c.modules.busCharter !== 'on' && !v.archived) throw new BadRequestError('Charter bus is off');
      if (kind === 'bus' && !(v.endsAt === 'address' && v.endsPlaceId)) throw new BadRequestError(BUS_NEEDS_DROP);
      const saved = await bus.saveVehicle({ id: v.id ?? v.requestId ?? generateId(), name: v.name, plate: v.plate, seats: v.seats,
        prefGrades: v.prefGrades, endsAt: v.endsAt, endsAddress: v.endsAddress, endsPlaceId: v.endsPlaceId,
        sort: v.sort, archived: v.archived, createdAt: prior?.createdAt ?? nowIso(), updatedAt: nowIso(), kind });
      // Keep tonight's run in step with the fleet (not past runs).
      const run = await ensureRun(ctx, c);
      if (!isPast(run, ctx, c)) {
        // I1: a solve in flight is working off this run's cars/capacities — a mid-solve
        // archive/seats/leader edit would write riders into a stale or now-gone car.
        if (lockActive(run)) throw lockConflict(run);
        const rvs = await bus.listRunVehicles(run.id);
        const rv = rvs.find((x) => x.vehicleId === saved.id);
        if (rv && saved.archived) {
          // L7 G2-9, Y19: a logged car, or one with a student marked home, stays on tonight's run with its riders; the archive takes effect from next week's run.
          const inCar = (await bus.listRunRiders(run.id)).filter((x) => x.runVehicleId === rv.id);
          if (!rv.loggedAt && !inCar.some((r) => r.droppedAt)) {
            // M2: unassign the car's riders explicitly rather than relying on the DB's FK
            // ON DELETE SET NULL on run_vehicle_id alone — that only nulls run_vehicle_id,
            // leaving stop_order/pinned stale (same pattern removeOwnCar already uses).
            for (const r of inCar) await bus.saveRunRider({ ...r, runVehicleId: null, stopOrder: null, pinned: false });
            await bus.deleteRunVehicle(rv.id);
          }
        }
        else if (rv) await saveRV({ ...rv, name: saved.name, seats: saved.seats, plate: saved.plate, kind: saved.kind,
          ...(isBus(saved) ? { endsAt: saved.endsAt, endsAddress: saved.endsAddress, endsPlaceId: saved.endsPlaceId } : {}) });
        else if (!saved.archived) await saveRV({ id: generateId(), runId: run.id, vehicleId: saved.id, ownerLeaderId: null,
          name: saved.name, seats: saved.seats, plate: saved.plate, running: true, leaderIds: [], endsAt: saved.endsAt,
          endsAddress: saved.endsAddress, endsPlaceId: saved.endsPlaceId, colourIndex: rvs.length, locked: false, kind: saved.kind });
        await syncBusRiders(run);
        await touch(ctx, run);
      }
      return hideEnds(saved);
    },
    async updateRunVehicle(ctx, id, input) {
      const c = await gate(ctx, 'bus:use'); // 2026-10-15: Car setup is open to every Bus login
      const v = parseIn(UpdateRunVehicle, input);
      if (v.running === false) v.locked = false; // a car turned off is not locked; it starts fresh if turned back on
      assertRealPlaceId(v.endsPlaceId, v.endsAt === 'address'); // Task 2: required only when this patch sets "ends at an address"
      const run = await writableRun(ctx, c);
      if (lockActive(run)) throw lockConflict(run); // I1: a solve in flight is using this car's current seats/running state
      const rv = (await bus.listRunVehicles(run.id)).find((x) => x.id === id);
      if (!rv) throw new NotFoundError('Car not found');
      // Y19: turning a car off strips its riders, so one with a saved log or a student marked home stays on.
      if (v.running === false && rv.running && (rv.loggedAt || (await bus.listRunRiders(run.id)).some((r) => r.runVehicleId === id && r.droppedAt)))
        throw new BadRequestError('This car has already driven tonight');
      if (isBus(rv) && ((v.endsAt && v.endsAt !== 'address') || v.endsPlaceId === null)) throw new BadRequestError(BUS_NEEDS_DROP); // L6
      // Y3-1b: a hand-made patch must not blank the address of a car that still ends at one (looks at the patch's own nulls only).
      if ((v.endsAddress === null || v.endsPlaceId === null) && (v.endsAt ?? rv.endsAt) === 'address') throw new BadRequestError('Pick the address from the suggestions list');
      await saveRV({ ...rv, ...Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)) } as BusRunVehicle);
      if (v.running === false) {
        for (const r of (await bus.listRunRiders(run.id)).filter((r) => r.runVehicleId === id))
          await bus.saveRunRider({ ...r, runVehicleId: null, stopOrder: null, pinned: false });
      }
      if (isBus(rv)) await syncBusRiders(run);
      // BB-14: an off -> on transition (read before the write) pulls back Needs-a-car students whose last fleet car this was, one by
      // one through the carry-over guard (seat, rule). A hand-moved student (pinned, no car, D11) stays. A leaderless car takes nobody.
      let pulledBack = 0, note: string | undefined;
      if (v.running === true && !rv.running && !isBus(rv) && rv.vehicleId && !rv.ownerLeaderId) {
        if (!(await vehicleViews(run.id)).find((x) => x.id === id)!.leaderIds.length) note = 'Add a leader first';
        else {
          const hist = await rideHistory(run.serviceDate), last = ridesOf(hist, true);
          const back = (await ridingOf(run.id)).filter((r) => !r.runVehicleId && !r.pinned && !r.droppedAt && r.studentId
            && last.get(`s:${r.studentId}`)?.fleetVehicleId === rv.vehicleId).sort((a, b) => a.snapName.localeCompare(b.snapName));
          for (const r of back) {
            const to = await carryOverCar(run, { studentId: r.studentId, guestId: null, wasGuest: r.wasGuest, gender: r.snapGender }, hist);
            if (!to.runVehicleId) continue;
            await bus.saveRunRider({ ...r, runVehicleId: to.runVehicleId, stopOrder: to.stopOrder, pinned: false });
            pulledBack++;
          }
        }
      }
      await touch(ctx, run);
      const out = (await vehicleViews(run.id)).find((x) => x.id === id)!;
      const me = selfLeaderId(ctx);
      return { ...hideEnds(out, !!me && (out.ownerLeaderId === me || out.leaderIds.includes(me))), ...(pulledBack ? { pulledBack } : {}), ...(note ? { note } : {}) };
    },
    async setPool(ctx, input) {
      const c = await gate(ctx, 'bus:use'); // 2026-10-15: Car setup is open to every Bus login
      const v = parseIn(SetPool, input);
      const run = await writableRun(ctx, c);
      if (lockActive(run)) throw lockConflict(run); // I1: the pool feeds the solve's auto-fill — don't change it mid-solve
      await bus.setPoolIds(run.id, v.availableLeaderIds);
      await touch(ctx, run);
    },
    async setLeaderPrefs(ctx, leaderId, input) {
      const c = await gate(ctx, 'bus:use'); // 2026-10-15: Car setup is open to every Bus login
      const v = parseIn(LeaderPrefsIn, input);
      if (!(await leaders.findById(leaderId))) throw new NotFoundError('Leader not found');
      const run = await ensureRun(ctx, c);
      if (lockActive(run)) throw lockConflict(run); // I1: inPool feeds the solve's auto-fill
      const p = (await bus.getLeaderPrefs(leaderId)) ?? { id: leaderId, inPool: false, ownCar: null, lastOwnRiderKeys: [], prefGrades: [] };
      await bus.saveLeaderPrefs({ ...p, ...(v.inPool !== undefined ? { inPool: v.inPool } : {}),
        ...(v.prefGrades !== undefined ? { prefGrades: v.prefGrades } : {}) });
      await touch(ctx, run);
    },
    async saveOwnCar(ctx, input) {
      const c = await gate(ctx, 'bus:use');
      const me = selfLeaderId(ctx);
      if (!me) throw new BadRequestError('Choose who you are first');
      const leader = await leaders.findById(me);
      if (!leader) throw new NotFoundError('Leader not found');
      const v = parseIn(OwnCarIn, input);
      // BUS-1: never force an end address — "address" with nothing picked is just the last drop.
      if (v.car.endsAt === 'address' && !v.car.endsPlaceId) v.car = { ...v.car, endsAt: 'last_drop', endsAddress: null };
      assertRealPlaceId(v.car.endsPlaceId, v.car.endsAt === 'address'); // Task 2: required only when ending at an address
      const run = await tripRunForWrite(ctx, c);
      if (lockActive(run)) throw lockConflict(run); // a solve in flight is working off this run's current roster
      // Owner (2026-10-07): newRiders are created here, inside the SAME bus:use-gated call and
      // under the SAME lock check above — a junior leader with no bus:roster places someone new
      // straight into their own car via placeRider (addRider's shared internals). Anyone already
      // on tonight's run is left alone and just folded into riderIds below, never re-written.
      let riders = await ridingOf(run.id);
      const rvs = await bus.listRunVehicles(run.id);
      const prior = rvs.find((x) => x.ownerLeaderId === me);
      // Review B: never silently move a rider — anyone already in another car/bus that night stays there and is named back.
      const elsewhere = (r: BusRunRider) => rvs.find((x) => x.id === r.runVehicleId && x.id !== prior?.id);
      const skipped: { name: string; car: string }[] = [];
      // Fail fast BEFORE creating any guest/rider, so a rejected save leaves nothing behind.
      for (const id of v.riderIds) if (!riders.some((r) => r.id === id)) throw new NotFoundError('Student not found');
      if (v.riderIds.length + v.newRiders.length > capacityOf(v.car.seats, 1)) throw new BadRequestError(`${v.car.name} only has ${capacityOf(v.car.seats, 1)} seats`);
      const newRiderIds: string[] = [];
      for (const nr of v.newRiders) {
        let studentId = nr.studentId, guestId = nr.guestId;
        if (nr.newPerson) {
          const g = await bus.saveGuest({ id: generateId(), firstName: nr.newPerson.firstName, lastName: nr.newPerson.lastName,
            grade: nr.newPerson.grade, gender: nr.newPerson.gender, phone: nr.newPerson.phone,
            linkedStudentId: null, dismissed: false, createdAt: nowIso(), lastRiddenAt: null });
          guestId = g.id;
        }
        const already = riders.find((r) => (studentId ? r.studentId === studentId : r.guestId === guestId));
        if (already && elsewhere(already)) { newRiderIds.push(already.id); continue; } // skipped below, address untouched
        // BUS-1 B6: an address-less rider already on this run (e.g. a removed trip re-logged) takes the address
        // the leader just gave; a rider who already has one keeps it.
        if (already && (already.addressId || !(nr.addressId || nr.newAddress))) { newRiderIds.push(already.id); continue; }
        const rider = await placeRider(ctx, run, { studentId, guestId, addressId: nr.addressId, newAddress: nr.newAddress });
        riders = [...riders, rider];
        newRiderIds.push(rider.id);
      }
      // I6: validate BEFORE writing the car — the old order saved the car first and only
      // then checked capacity/rider ids, leaving a created-or-resized car behind on a 400/404.
      const byId = new Map(riders.map((r) => [r.id, r]));
      for (const id of [...v.riderIds, ...newRiderIds]) if (!byId.has(id)) throw new NotFoundError('Student not found');
      const riderIds = [...new Set([...v.riderIds, ...newRiderIds])].filter((id) => {
        const r = byId.get(id)!, car = elsewhere(r);
        if (car) skipped.push({ name: r.snapName, car: car.name });
        return !car;
      });
      if (riderIds.length > capacityOf(v.car.seats, 1)) throw new BadRequestError(`${v.car.name} only has ${capacityOf(v.car.seats, 1)} seats`);
      // Review leftover: every picked rider is elsewhere and there is no trip yet — don't save an empty car.
      // (An existing trip still saves, so a leader can change their car details.)
      if (!prior && !riderIds.length && skipped.length) {
        const by = new Map<string, string[]>();
        for (const x of skipped) by.set(x.car, [...(by.get(x.car) ?? []), x.name]);
        throw new BadRequestError('Not saved. ' + [...by].map(([car, names]) => `${names.join(', ')}: already in ${car}`).join('; ') + ' — move them in Assign');
      }
      const rv = await saveRV({ id: prior?.id ?? generateId(), runId: run.id, vehicleId: null, ownerLeaderId: me,
        name: v.car.name, seats: v.car.seats, plate: v.car.plate, running: true, leaderIds: [me],
        endsAt: v.car.endsAt, endsAddress: v.car.endsAddress, endsPlaceId: v.car.endsPlaceId,
        colourIndex: prior?.colourIndex ?? rvs.length, leaderSnap: prior?.leaderSnap, locked: prior?.locked ?? false });
      for (const r of riders.filter((r) => r.runVehicleId === rv.id && !riderIds.includes(r.id)))
        await bus.saveRunRider({ ...r, runVehicleId: null, stopOrder: null, pinned: false });
      for (const [i, id] of riderIds.entries()) {
        await bus.saveRunRider({ ...byId.get(id)!, runVehicleId: rv.id, stopOrder: i + 1, pinned: true });
      }
      await reorderCar(ctx, c, run, rv);
      const prefs = (await bus.getLeaderPrefs(me)) ?? { id: me, inPool: false, ownCar: null, lastOwnRiderKeys: [], prefGrades: [] };
      await bus.saveLeaderPrefs({ ...prefs, ownCar: v.car as BusOwnCar,
        lastOwnRiderKeys: riders.filter((r) => riderIds.includes(r.id)).map(riderKey) });
      await bus.setUndo(run.id, null, null); // I2: these riders just moved into an own car — a later Undo must not pull them back out
      await touch(ctx, run);
      return { ...(await vehicleViews(run.id)).find((x) => x.id === rv.id)!, skipped };
    },
    async removeOwnCar(ctx, ownerLeaderId) {
      const c = await gate(ctx, 'bus:use');
      const other = !!ownerLeaderId && ownerLeaderId !== selfLeaderId(ctx); // PM-2: every Bus login may remove another leader's car
      const me = other ? ownerLeaderId : selfLeaderId(ctx);
      const run = await tripRunForWrite(ctx, c);
      if (lockActive(run)) throw lockConflict(run); // a solve in flight is working off this run's current roster
      const rv = (await bus.listRunVehicles(run.id)).find((x) => x.ownerLeaderId === me);
      if (!rv) return;
      // L7 G2-9 (L7-5): a car with a saved log is a safeguarding record; riders still come off through Edit stops.
      if (rv.loggedAt) throw new BadRequestError('This trip has a saved car log, so it stays on record.');
      // rel19: on a non-bus night (a dated trip) there's no Assign to pick them up, so the trip's riders go with it.
      const trip = !isServiceDay(run.serviceDate, c.structure.serviceDayOfWeek);
      for (const r of (await bus.listRunRiders(run.id)).filter((r) => r.runVehicleId === rv.id))
        await (trip ? bus.deleteRunRider(r.id) : bus.saveRunRider({ ...r, runVehicleId: null, stopOrder: null, pinned: false }));
      await bus.deleteRunVehicle(rv.id);
      // Review: the last trip gone → its "not riding" rows go too, so Past shows no empty date.
      if (trip && !(await bus.listRunVehicles(run.id)).length)
        for (const r of (await bus.listRunRiders(run.id)).filter((x) => x.notRiding)) await bus.deleteRunRider(r.id);
      await touch(ctx, run);
    },
    // Task A (owner, 2026-10-08): "Edit my car" on the My car tab — the acting leader (fleet
    // leader or own-car owner) reorders/removes stops on THEIR car by hand. As in removeRider,
    // an unlinked guest taken off here is never hard-deleted — they're meant to reappear in the
    // Students tab's Past riders, same as anyone else taken off a car (their saved address is
    // untouched). Order is exactly what's given — no re-solve — so it sticks until the rider's
    // car/pin changes some other way (a later Generate/Fit in can still re-sequence a pinned
    // rider's stop within their fixed car, same as Move already allows).
    async saveMyCarStops(ctx, input) {
      const c = await gate(ctx, 'bus:use');
      const me = selfLeaderId(ctx);
      if (!me) throw new BadRequestError('Choose who you are first');
      const v = parseIn(MyCarStopsIn, input);
      const run = await tripRunForWrite(ctx, c);
      if (lockActive(run)) throw lockConflict(run);
      const views = await vehicleViews(run.id);
      const vehicle = views.find((x) => x.running && (x.ownerLeaderId === me || x.leaderIds.includes(me)));
      if (!vehicle) throw new NotFoundError('Car not found');
      const inCar = (await ridingOf(run.id)).filter((r) => r.runVehicleId === vehicle.id);
      const currentIds = new Set(inCar.map((r) => r.id));
      const given = [...v.riderIds, ...v.removeIds];
      const givenSet = new Set(given);
      if (givenSet.size !== given.length || givenSet.size !== currentIds.size || [...givenSet].some((id) => !currentIds.has(id)))
        throw new ConflictError('Your car changed — refresh');
      const byId = new Map(inCar.map((r) => [r.id, r]));
      for (const [i, id] of v.riderIds.entries()) await bus.saveRunRider({ ...byId.get(id)!, stopOrder: i + 1, pinned: true });
      for (const id of v.removeIds) await bus.saveRunRider({ ...byId.get(id)!, ...OFF_CAR, notRiding: true }); // kept as "not riding"; a guest is never hard-deleted — see comment above
      await bus.setUndo(run.id, null, null);
      await touch(ctx, run);
      return (await vehicleViews(run.id)).find((x) => x.id === vehicle.id)!;
    },
    // My car "Reset to optimal order": re-solve the stop order of the acting leader's car.
    async optimiseMyCar(ctx) {
      const c = await gate(ctx, 'bus:use');
      const me = selfLeaderId(ctx);
      if (!me) throw new BadRequestError('Choose who you are first');
      const run = await tripRunForWrite(ctx, c);
      if (lockActive(run)) throw lockConflict(run);
      const rv = (await bus.listRunVehicles(run.id)).find((x) => x.running && (x.ownerLeaderId === me || x.leaderIds.includes(me)));
      if (!rv) throw new NotFoundError('Car not found');
      const optimised = (await reorderCar(ctx, c, run, rv, true)) === true;
      await touch(ctx, run);
      return { ...(await vehicleViews(run.id)).find((x) => x.id === rv.id)!, optimised };
    },
    async moveRider(ctx, riderId, input) {
      const c = await gate(ctx, 'bus:coordinate');
      const v = parseIn(MoveIn, input);
      const run = await writableRun(ctx, c);
      if (lockActive(run)) throw lockConflict(run);
      const row = await bus.getRunRider(riderId);
      if (!row || row.runId !== run.id || (row.notRiding && !v.restore)) throw new NotFoundError('Student not found');
      if (v.restore && !row.notRiding) return { ...await riderOut(ctx, c, row), reordered: true }; // Y5: Undo tapped twice, or already put back
      const r = { ...row, notRiding: false };
      const rvs = await bus.listRunVehicles(run.id);
      const owner = r.studentId ? { studentId: r.studentId } : { guestId: r.guestId! };
      const target = v.runVehicleId ? rvs.find((x) => x.id === v.runVehicleId && x.running) : null;
      const ontoBus = !!target && isBus(target);
      const seatsIn = async (rv: BusRunVehicle) => {
        const inCar = (await ridingOf(run.id)).filter((x) => x.runVehicleId === rv.id && x.id !== r.id);
        // I7: a leader removed from the roster can still be named in this car's raw leaderIds —
        // vehicleViews/prepareFleet already filter them out of capacity/eligibility; Move must too,
        // or a free seat behind a now-deleted leader gets rejected as "full".
        const knownLeaders = new Set((await leaders.findAll()).map((l) => l.id));
        return { inCar, full: inCar.length >= capacityOf(rv.seats, rv.leaderIds.filter((id) => knownLeaders.has(id)).length) };
      };
      if (v.restore && !ontoBus) {
        // Taken off a charter bus and not going back on one: their home address (or none), as when moved off a bus below.
        const owned = await bus.listAddresses(owner);
        if (owned.find((a) => a.id === r.addressId)?.vehicleId) {
          const home = latestHome(owned);
          Object.assign(r, home ? { addressId: home.id, snapAddress: home.address, snapPlaceId: home.placeId } : { addressId: null, ...NO_SEAT });
        }
        if (!target || (await seatsIn(target)).full) { // no way back to that car: Needs a car, and Undo still succeeds
          const saved = await bus.saveRunRider({ ...r, ...OFF_CAR });
          await bus.setUndo(run.id, null, null);
          await touch(ctx, run);
          return { ...await riderOut(ctx, c, saved), reordered: true };
        }
      }
      let cur = r;
      // BUS-2: onto a bus = their bus choice (never "full"); off a bus = back to their home address. busPatch seats both.
      if (!v.unpin && (ontoBus || rvs.some((x) => x.id === r.runVehicleId && isBus(x)))) {
        const owned = await bus.listAddresses(owner), home = latestHome(owned);
        // R19-L5/K1: off the bus with no home = no address (no pin), never the bus drop-off; the row is kept.
        const addr = ontoBus || home ? await resolveAddress(owner, ontoBus ? { busRunVehicleId: target!.id } : { addressId: home!.id }, run) : null;
        cur = await bus.saveRunRider({ ...r, ...(addr ? { addressId: addr.id, ...busPatch(r, addr, rvs, owned)! } : { addressId: null, ...NO_SEAT }) });
        if (ontoBus) {
          await bus.setUndo(run.id, null, null); await touch(ctx, run);
          return { ...await riderOut(ctx, c, cur), reordered: true };
        }
      }
      if (v.unpin) { // keeps the rider's current car/stop — works pinned-in-a-car or pinned-in-Unassigned
        const saved = await bus.saveRunRider({ ...r, pinned: false });
        await bus.setUndo(run.id, null, null); // I2: survive Undo like moveRider's other writes
        await touch(ctx, run);
        return { ...await riderOut(ctx, c, saved), reordered: true };
      }
      if (v.runVehicleId === null) {
        const saved = await bus.saveRunRider({ ...cur, runVehicleId: null, stopOrder: null, pinned: true }); // D11: pinned + no car = a hand move (BB-14 pull-back leaves it)
        await bus.setUndo(run.id, null, null); // I2: a hand-moved rider must survive a later Undo, not be reverted by it
        await touch(ctx, run);
        return { ...await riderOut(ctx, c, saved), reordered: true };
      }
      const rv = target;
      if (!rv) throw new NotFoundError('Car not found');
      const { inCar, full } = await seatsIn(rv);
      if (full) throw new BadRequestError(`${rv.name} is full`);
      const maxStop = Math.max(0, ...inCar.map((x) => x.stopOrder ?? 0));
      const saved = await bus.saveRunRider({ ...cur, runVehicleId: rv.id, stopOrder: maxStop + 1, pinned: true });
      const re = await reorderCar(ctx, c, run, rv); // R1 appended last; R2 re-orders with a single-car solve (falls back to appended)
      await bus.setUndo(run.id, null, null); // I2: see above
      await touch(ctx, run);
      const fresh = (await bus.getRunRider(saved.id)) ?? saved;
      return { ...await riderOut(ctx, c, fresh), reordered: re === true, ...(re === 'limit' ? { reorderLimit: true } : {}) };
    },
    async consentStatus(ctx) {
      const c = await gateConsent(ctx, 'bus:use');
      const coord = can(ctx.actor, 'bus:analysis'); // CN-3: the unmatched-forms list is oversight/admin only
      const open = ext.link ? (await ext.link.listActions({ types: ['busConsentCheck'], statuses: ['pending', 'claimed'] }))
        .filter((r) => Date.now() - Date.parse(r.createdAt) < CHECK_STALE_MS) : [];
      const forms = coord ? await bus.listConsentForms() : [];
      return { year: Number(ctx.localNow.slice(0, 4)), lastChecked: c.busMinistry.consentLastChecked, lastNew: c.busMinistry.consentLastNew,
        checking: open.length > 0, canCheck: !!ext.link, // CN-2: any Bus login may queue a check
        unmatched: coord ? forms.filter((f) => !f.studentId && !f.guestId).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
          .map((f) => ({ name: `${f.first} ${f.last}`, submittedAt: f.submittedAt, submissionId: f.submissionId })) : null };
    },
    async consentCheck(ctx) {
      await gateConsent(ctx, 'bus:use'); // CN-2: any Bus login
      return queueCheck(ctx);
    },
    async consentForms(ctx) { // consent hub (2026-10-23): Bus > Forms, coordinators and admins (names only, never a parent's details)
      await gateConsent(ctx, 'bus:analysis'); // PM-5(c)
      return { rows: (await bus.listConsentForms()).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
        .map((f) => ({ name: `${f.first} ${f.last}`.trim(), submittedAt: f.submittedAt, year: f.year, matched: !!(f.studentId || f.guestId) })) };
    },
    async consentPrefill(ctx, q) {
      const c = await gateConsent(ctx, 'bus:use');
      let who = { studentId: q.studentId ?? null, guestId: q.studentId ? null : q.guestId ?? null };
      if (q.riderId) { // F6
        const r = await bus.getRunRider(q.riderId);
        if (!r) throw new NotFoundError('Student not found');
        who = { studentId: r.studentId, guestId: r.studentId ? null : r.guestId };
      }
      const s = who.studentId ? await students.findById(who.studentId) : null, g = who.guestId ? await bus.getGuest(who.guestId) : null;
      if (!s && !g) throw new NotFoundError('Student not found');
      const sex = s ? s.gender : g!.gender;
      const base = { first: s ? s.firstName : g!.firstName, last: s ? s.lastName : g!.lastName, grade: s ? s.grade : g!.grade,
        gender: sex === 'female' ? 'f' : sex === 'male' ? 'm' : '', declaration: c.busMinistry.consentDeclaration };
      if (!can(ctx.actor, 'bus:analysis')) return base; // R7/PM-5: app basics only; a parent's details are for oversight and admin
      const mark = await dnc.forActor(ctx.actor);
      const f = latestForm(await bus.listConsentForms(), who);
      const home = !f ? latestHome(await bus.listAddresses(who.studentId ? { studentId: who.studentId } : { guestId: who.guestId! })) : undefined;
      // Ultra #1 (2026-10-24): the student record's phones follow GET /students/:id (F3); a rider on tonight's run keeps them (Bus ruling).
      const inScope = !s || (studentRecordVisible(ctx.actor, s, c.structure) && canAccessGrade(ctx.actor, s.grade, c.structure));
      const tonight = inScope ? null : await bus.getRunByDate(currentRunDate(ctx.localNow, c.structure.serviceDayOfWeek));
      const phonesOk = inScope || (!!tonight && (await ridingOf(tonight.id)).some((r) => r.studentId === s!.id));
      return mark({ ...base, mobile: !phonesOk ? null : s ? s.mobile : g!.phone, parentPhone: (phonesOk ? s?.parentPhone : null) ?? f?.data.parentPhone ?? null,
        school: f?.data.school ?? '', parentName: f?.data.parentName ?? '', pickup: f?.data.pickup ?? null, pickupBy: f?.data.pickupBy ?? '',
        address: f ? f.data.address : home ? { line1: streetOf(home.address), line2: '', postcode: '', city: suburbOf(home.address), state: '' } : null }, who.studentId);
    },
    async consentSubmit(ctx, input) {
      await gateConsent(ctx, 'bus:use');
      const i = (input ?? {}) as Record<string, unknown>;
      if (i.readOut !== true) throw new BadRequestError('Tick that you read the declaration to the parent');
      if (!ext.newYouth) throw new AppError('ELVANTO_NOT_SET', "The drop home consent form isn't set up here yet. Ask your admin.", 409);
      let who = { studentId: typeof i.studentId === 'string' ? i.studentId : null,
        guestId: typeof i.studentId === 'string' ? null : typeof i.guestId === 'string' ? i.guestId : null };
      if (typeof i.riderId === 'string') { // F6: a redacted junior view has no studentId/guestId
        const r = await bus.getRunRider(i.riderId);
        if (!r) throw new NotFoundError('Student not found');
        who = { studentId: r.studentId, guestId: r.studentId ? null : r.guestId };
      }
      const r = await ext.newYouth.sendBusConsent(ctx.actor, input); // 4xx/5xx refusals throw before any POST: no audit row then
      // The form is in Elvanto now: nothing below may turn the reply into an error (a leader would file it twice).
      if (!r.repeat) { // F20: a double tap answers the first send again; it is not a second submit
        try {
          await bus.insertConsentSubmit({ id: generateId(), ...who, leaderId: selfLeaderId(ctx), leaderName: await whoLabel(ctx), submittedAt: nowIso(),
            readOutConfirmed: true, elvantoResult: r.result === 'sent' ? 'sent' : r.result === 'failed' ? 'failed' : 'unconfirmed',
            first: String(i.first ?? ''), last: String(i.last ?? '') });
        } catch (err) { log.error('bus consent audit row not saved', { result: r.result, code: (err as { code?: string }).code ?? 'unknown' }); }
      }
      if (r.result === 'sent' && ext.link) {
        try { await queueCheck(ctx); } catch (err) {
          // LinkUnavailable = no console lists the type yet: Friday's checks pick the form up. Anything else is logged (code only).
          if (!(err instanceof LinkUnavailable)) log.error('bus consent check not queued', { code: (err as { code?: string }).code ?? 'unknown' });
        }
      }
      return r;
    },
    async setDropped(ctx, riderId, input) {
      const c = await gate(ctx, 'bus:use');
      const v = parseIn(DroppedIn, input);
      const run = await tripRunIfAny(ctx, c);
      const r = await bus.getRunRider(riderId);
      if (!run || !r || r.runId !== run.id || r.notRiding) throw new NotFoundError('Student not found');
      // 2026-10-15 (operator): any Bus login can mark a drop-off on any car.
      const saved = await bus.saveRunRider({ ...r, droppedAt: v.dropped ? (v.at ?? nowIso()) : null,
        droppedBy: v.dropped ? await whoLabel(ctx) : null });
      await touch(ctx, run);
      
      return riderOut(ctx, c, saved);
    },
    async setElsewhere(ctx, riderId, input) {
      const c = await gate(ctx, 'bus:use');
      const v = parseIn(ElsewhereIn, input);
      const run = await tripRunIfAny(ctx, c);
      const r = await bus.getRunRider(riderId);
      if (!run || !r || r.runId !== run.id || r.notRiding) throw new NotFoundError('Student not found');
      // Fable #1: a finished bus night is closed, as saveCarLog (review S1).
      if (isPast(run, ctx, c) && isServiceDay(run.serviceDate, c.structure.serviceDayOfWeek)) throw new BadRequestError('That drop home night is finished');
      // No address row, snapAddress and Dropped off unchanged (G2-12). The edit row names who; never the text (it may hold an address).
      const saved = await bus.saveRunRider({ ...r, droppedElsewhere: v.note || null });
      await bus.insertRunEdit({ id: generateId(), runId: run.id, at: nowIso(), by: await whoLabel(ctx), detail: `${r.snapName}: dropped elsewhere ${saved.droppedElsewhere ? 'set' : 'cleared'}` });
      await touch(ctx, run);
      
      return riderOut(ctx, c, saved);
    },
    async myCar(ctx) {
      const c = await gate(ctx, 'bus:use');
      const me = selfLeaderId(ctx);
      const run = await tripRunIfAny(ctx, c); // browsing a date never creates its run
      if (!run) return { vehicle: null, stops: [], churchAddress: c.busMinistry.churchAddress, churchPlaceId: c.busMinistry.churchPlaceId,
        ownCarDraft: me ? { car: (await bus.getLeaderPrefs(me))?.ownCar ?? null, riderIds: [] } : null, onCarLeaders: [], log: null, warnings: [] };
      const rvs = await bus.listRunVehicles(run.id); // one read: the views strip the log (3.5), the raw row keeps it
      const views = await vehicleViews(run.id, false, undefined, rvs);
      const vehicle = me ? views.find((v) => v.running && (v.ownerLeaderId === me || v.leaderIds.includes(me))) ?? null : null;
      const stops: MyCarView['stops'] = [];
      if (vehicle) {
        const mine = (await ridingOf(run.id)).filter((r) => r.runVehicleId === vehicle.id)
          .sort((a, b) => (a.stopOrder ?? 999) - (b.stopOrder ?? 999));
        const [mark, cv] = await Promise.all([dnc.forActor(ctx.actor), consentCtx(ctx, c, run.id)]);
        for (const r of mine) {
          const mobile = r.studentId ? (await students.findById(r.studentId))?.mobile ?? null
            : r.guestId ? (await bus.getGuest(r.guestId))?.phone ?? null : null;
          // R1: a guest has no roster row, so studentId null = never DNC.
          stops.push(mark({ ...riderView(r, cv), mobile }, r.studentId));
        }
      }
      let ownCarDraft: MyCarView['ownCarDraft'] = null;
      if (me && !vehicle) {
        const p = await bus.getLeaderPrefs(me);
        const tonight = await ridingOf(run.id);
        ownCarDraft = { car: p?.ownCar ?? null,
          riderIds: tonight.filter((r) => !r.runVehicleId && p?.lastOwnRiderKeys.includes(riderKey(r))).map((r) => r.id) }; // review B
      }
      let log: MyCarView['log'] = null, warnings: MyCarView['warnings'] = [];
      if (vehicle) { // vehicleViews strips the log (3.5): the raw row for the driver's own car
        const raw = rvs.find((x) => x.id === vehicle.id);
        const saved = raw?.carLog ?? null;
        const notes = new Map((saved?.warnings ?? []).map((w) => [warnKey(w), w.note]));
        warnings = (await liveWarnings(ctx, c, run, vehicle)).map((w) => ({ ...w, note: notes.get(warnKey(w)) ?? null }));
        if (raw?.loggedAt && saved) {
          const now = stops.map((r) => r.id).sort().join(), then = [...saved.riderIds].sort().join();
          log = { loggedAt: raw.loggedAt, loggedBy: raw.loggedBy, savedAt: saved.savedAt, savedBy: saved.savedBy, note: saved.note, stale: now !== then };
        }
      }
      return { vehicle, stops, churchAddress: c.busMinistry.churchAddress, churchPlaceId: c.busMinistry.churchPlaceId, ownCarDraft,
        onCarLeaders: await onCarLeaderList(run.id), log, warnings };
    },
    async saveCarLog(ctx, input) {
      const c = await gate(ctx, 'bus:use');
      const me = selfLeaderId(ctx);
      if (!me) throw new BadRequestError('Choose who you are first');
      const run = await tripRunIfAny(ctx, c);
      if (!run) throw new NotFoundError('No car to log');
      // Review S1: a finished bus night is closed to the car log; a dated trip stays writable inside tripRunIfAny's window.
      if (isPast(run, ctx, c) && isServiceDay(run.serviceDate, c.structure.serviceDayOfWeek)) throw new BadRequestError('That drop home night is finished');
      const rvs = await bus.listRunVehicles(run.id); // one read: the view for the warnings, the raw row for the log
      const rv = (await vehicleViews(run.id, false, undefined, rvs)).find((v) => v.running && (v.ownerLeaderId === me || v.leaderIds.includes(me)));
      if (!rv) throw new NotFoundError('No car to log');
      const v = parseIn(CarLogIn, input);
      const given = new Map(v.warnings.map((w) => [warnKey(w), w.note || null]));
      const warnings = (await liveWarnings(ctx, c, run, rv)).map((w) => ({ ...w, note: given.get(warnKey(w)) ?? null }));
      const riderIds = (await ridingOf(run.id)).filter((r) => r.runVehicleId === rv.id).map((r) => r.id);
      const raw = rvs.find((x) => x.id === rv.id)!; // the view came from this list
      if (v.base !== undefined && v.base !== (raw.carLog?.savedAt ?? null)) throw new ConflictError(`Changed by ${raw.carLog?.savedBy ?? 'someone else'}. Check and save again.`);
      const by = await whoLabel(ctx); // review T3 #1: savedBy names the last saver; loggedBy stays the first logger
      await bus.saveCarLog(rv.id, { loggedAt: raw.loggedAt ?? nowIso(), loggedBy: raw.loggedAt ? raw.loggedBy : by,
        carLog: { note: v.note, riderIds, warnings, savedAt: nowIso(), savedBy: by } });
      await touch(ctx, run);
      return svc.myCar(ctx);
    },
    // LL-2: log a lift on another day. One own-car run vehicle "Lift" for the driver on that date (a second log merges into the
    // driver's car), no address and no stops; students already in another car that date are skipped and named back.
    async logLift(ctx, input) {
      const c = await gate(ctx, 'bus:use');
      const v = parseIn(LiftLogIn, input);
      const dow = c.structure.serviceDayOfWeek, today = localDay(ctx.localNow);
      if (!realDate(v.date)) throw new BadRequestError('Bad date');
      if (v.date < addDays(today, -14) || v.date > today) throw new BadRequestError('Pick a date in the last 14 days');
      if (v.date === currentRunDate(ctx.localNow, dow)) throw new BadRequestError('Use the Board for tonight');
      const driver = v.driverLeaderId ?? selfLeaderId(ctx);
      if (!driver) throw new BadRequestError('Choose who drove');
      if (!(await leaders.findById(driver))) throw new NotFoundError('Leader not found');
      const ids = [...new Set(v.studentIds)];
      for (const id of ids) if (!(await students.findById(id))) throw new NotFoundError('Student not found');
      const run = await tripRunForWrite({ ...ctx, tripDate: v.date }, c);
      if (lockActive(run)) throw lockConflict(run);
      const rvs = await bus.listRunVehicles(run.id);
      const prior = rvs.find((x) => x.ownerLeaderId === driver);
      const rows = await ridingOf(run.id);
      const skipped: { name: string; car: string }[] = [];
      const take: { sid: string; have: BusRunRider | undefined }[] = [];
      for (const sid of ids) {
        const have = rows.find((r) => r.studentId === sid);
        const other = have?.runVehicleId && have.runVehicleId !== prior?.id ? rvs.find((x) => x.id === have.runVehicleId) : undefined;
        if (have && other) { skipped.push({ name: have.snapName, car: other.name }); continue; }
        take.push({ sid, have });
      }
      // M3: both refusals come before any rider row is created, so a full car leaves nobody stranded in Needs a car on that date.
      const onCar = rows.filter((r) => r.runVehicleId === prior?.id && !take.some((x) => x.have?.id === r.id)).length + take.length;
      if (!prior && !take.length) throw new BadRequestError('Not saved. ' + skipped.map((s) => `${s.name}: already in ${s.car}`).join('; '));
      const leaderIds = [...new Set([driver, ...(prior?.leaderIds ?? [])])]; // I4: a reused car keeps its co-leaders
      if (onCar > capacityOf(prior?.seats ?? 16, leaderIds.length)) throw new BadRequestError('That car is full');
      const placed: BusRunRider[] = [];
      for (const x of take) placed.push(x.have ?? await placeRider(ctx, run, { studentId: x.sid }));
      const rv = await saveRV({ id: prior?.id ?? generateId(), runId: run.id, vehicleId: null, ownerLeaderId: driver, name: prior?.name ?? 'Lift',
        seats: prior?.seats ?? 16, plate: prior?.plate ?? null, running: true, leaderIds, endsAt: prior?.endsAt ?? 'last_drop', endsAddress: prior?.endsAddress ?? null,
        endsPlaceId: prior?.endsPlaceId ?? null, colourIndex: prior?.colourIndex ?? rvs.length, leaderSnap: prior?.leaderSnap, locked: prior?.locked ?? false });
      for (const r of placed) await bus.saveRunRider({ ...r, runVehicleId: rv.id, stopOrder: r.stopOrder, pinned: true });
      const riderIds = (await ridingOf(run.id)).filter((r) => r.runVehicleId === rv.id).map((r) => r.id);
      const view = (await vehicleViews(run.id)).find((x) => x.id === rv.id)!;
      const raw = (await bus.listRunVehicles(run.id)).find((x) => x.id === rv.id)!, by = await whoLabel(ctx);
      await bus.saveCarLog(rv.id, { loggedAt: raw.loggedAt ?? nowIso(), loggedBy: raw.loggedAt ? raw.loggedBy : by,
        carLog: { note: v.note || raw.carLog?.note || '', riderIds, warnings: (await liveWarnings(ctx, c, run, view)).map((w) => ({ ...w, note: null })), savedAt: nowIso(), savedBy: by } });
      await touch(ctx, run);
      return { ok: true, runVehicleId: rv.id, skipped };
    },
    async liftAddress(ctx, q) {
      await gate(ctx, 'bus:lift');
      const door = liftOnly(ctx.actor); // CI-6: the door login reads only a student checked in tonight, by person id
      if (door && (q.studentId || q.guestId)) throw new ForbiddenError('Check them in first');
      if ([q.personId, q.studentId, q.guestId].filter(Boolean).length !== 1) throw new BadRequestError('Choose one student');
      let personId = q.personId ?? null, studentId = q.studentId ?? null;
      if (personId) { // the door's link id -> its matched student
        studentId = (await ext.link?.roster())?.find((r) => r.personId === personId && r.active && r.studentId)?.studentId ?? null;
        if (!studentId) { if (door) throw new ForbiddenError('Check them in first'); throw new NotFoundError('Student not found'); }
      } else if (studentId && ext.link) personId = (await ext.link.roster()).find((r) => r.studentId === studentId && r.active)?.personId ?? null;
      const checkedIn = personId ? await checkedInTonight(ctx, personId) : false;
      if (door && !checkedIn) throw new ForbiddenError('Check them in first');
      const owner = studentId ? { studentId } : { guestId: q.guestId! };
      let who: { name: string; grade: number | null; gender: BusGender };
      if (studentId) {
        const st = await students.findById(studentId);
        if (!st) throw new NotFoundError('Student not found');
        who = { name: `${st.firstName} ${st.lastName}`, grade: st.grade, gender: genderOf(st.gender) };
      } else {
        const g = await bus.getGuest(q.guestId!);
        if (!g) throw new NotFoundError('Student not found');
        who = { name: `${g.firstName} ${g.lastName}`, grade: g.grade, gender: g.gender };
      }
      const home = latestHome(await bus.listAddresses(owner));
      return { ...who, address: home ? { id: home.id, label: home.label, address: home.address, placeId: home.placeId } : null, checkedIn };
    },
    async liftCandidates(ctx) {
      const c = await gate(ctx, 'bus:lift'); // CI-4: the check-in login may ask who is still to be asked
      const night = await liftNight(ctx, c);
      if (!night) return { personIds: [] };
      const asked = new Set((await bus.listLiftAsks(night.run.id)).map((a) => a.studentId));
      return { personIds: night.roster.filter((r) => night.isCandidate(r.studentId!) && !asked.has(r.studentId!)).map((r) => r.personId) };
    },
    async lift(ctx, input) {
      // G2-10 (L7-9) / S4: bus:lift on purpose (the door may be a junior or check-in login); narrow write, nothing about the student comes back.
      const c = await gate(ctx, 'bus:lift');
      const v = parseIn(LiftIn, input);
      const night = await liftNight(ctx, c);
      const studentId = night?.roster.find((r) => r.personId === v.personId)?.studentId ?? null;
      const notListed = () => { if (v.lift || v.undo) throw new BadRequestError('Not on the lift list'); return { ask: false }; };
      if (!night || !studentId) return notListed();
      const { run } = night;
      if (v.undo) { // CI-10: tonight only, the same login's own lift, not hand-moved (carry-over may already have put it in a car)
        const row = night.tonight.find((r) => r.studentId === studentId && !r.notRiding);
        if (!row) throw new BadRequestError('Nothing to undo');
        if (row.addedBy !== await whoLabel(ctx)) { // M-2: the door login gets one answer, so undo never tells it who is riding
          if (liftOnly(ctx.actor)) throw new BadRequestError('Nothing to undo');
          throw new ForbiddenError('That lift was added by someone else');
        }
        if (row.pinned) throw new BadRequestError('Already moved by hand');
        if (lockActive(run)) throw lockConflict(run);
        await bus.saveRunRider({ ...row, ...OFF_CAR, notRiding: true });
        await bus.clearLiftNeeded(run.id, studentId);
        await bus.setUndo(run.id, null, null); // as removeRider: a since-removed rider makes the pre-generate snapshot stale
        await touch(ctx, run);
        return { ok: true as const };
      }
      if (!v.lift) return night.isCandidate(studentId) ? { ask: await bus.insertLiftAskIfAbsent(run.id, studentId, v.claim ?? null) } : { ask: false };
      const placedOf = async (r: BusRunRider) => {
        const rv = r.runVehicleId ? (await bus.listRunVehicles(run.id)).find((x) => x.id === r.runVehicleId) : undefined;
        return rv ? { ok: true as const, placed: 'car' as const, carName: rv.name } : { ok: true as const, placed: 'needs' as const };
      };
      // Review S4: already riding tonight (an earlier yes, or a coordinator placed them) -> done, the row is not touched.
      const riding = night.tonight.find((r) => r.studentId === studentId && !r.notRiding);
      // CI-5: a recent rider, or anyone checked in tonight (the Request drop home door step). The check-in login meets this
      // fence BEFORE the already-riding early return, so it never learns the car of a student who is not checked in.
      if ((!riding || liftOnly(ctx.actor)) && !night.isCandidate(studentId) && !(await checkedInTonight(ctx, v.personId))) throw new BadRequestError('Check them in first');
      if (riding) { // a Change address on someone already placed still saves the address for future weeks; the row is not touched
        const sent = v.newAddress ? await resolveAddress({ studentId }, { newAddress: v.newAddress }, run)
          : v.addressId ? (await bus.listAddresses({ studentId })).find((a) => a.id === v.addressId) : undefined;
        // Y21: say so when the address sent is not the one on tonight's row (same id, place or text = the same address).
        const same = !!sent && (sent.id === riding.addressId || (!!sent.placeId && sent.placeId === riding.snapPlaceId) || sent.address === riding.snapAddress);
        return { ...await placedOf(riding), ...((v.newAddress || v.addressId) && !same ? { kept: true as const } : {}) };
      }
      if (lockActive(run)) throw lockConflict(run);
      // AL-6 + I5: no address in the body = the newest HOME address, never a Bus drop off row (none: placed bare).
      const addressId = v.addressId ?? (v.newAddress ? undefined : latestHome(await bus.listAddresses({ studentId }))?.id); // I5: a "Bus drop off" row is never the default
      const where = { studentId, ...(addressId ? { addressId } : {}), ...(v.newAddress ? { newAddress: v.newAddress } : {}) };
      let rider: BusRunRider;
      try { rider = await placeRider(ctx, run, where, { carryOver: true, hist: night.hist }); } catch (e) {
        // Design 5.2 (review-L7 #2): a bus row with that bus off and no home address = placed bare, not refused.
        if (!(e instanceof NoBusNoHomeError)) throw e;
        rider = await placeRider(ctx, run, { studentId }, { carryOver: true, hist: night.hist });
      }
      await bus.setLiftNeeded(run.id, studentId);
      await touch(ctx, run);
      return placedOf(rider);
    },
    async pendingGuests(ctx) {
      await gate(ctx, 'bus:analysis');
      return pendingGuestList();
    },
    async linkGuest(ctx, guestId, input) {
      await gate(ctx, 'bus:analysis');
      const { studentId } = parseIn(LinkIn, input);
      await linkOne(guestId, studentId);
    },
    async dismissGuest(ctx, guestId) {
      await gate(ctx, 'bus:analysis');
      const g = await bus.getGuest(guestId);
      if (!g) throw new NotFoundError('Student not found');
      await bus.saveGuest({ ...g, dismissed: true });
    },
    async linkGuestsAfterImport() {
      const c = await cfg();
      if (!c.modules.busMinistry) return { linked: 0 };
      const all = await students.findAll();
      let linked = 0;
      for (const g of (await bus.listGuests()).filter((g) => !g.linkedStudentId)) {
        const matches = all.filter((s) => normName(s.firstName) === normName(g.firstName) && normName(s.lastName) === normName(g.lastName));
        if (matches.length !== 1) continue;
        // I4: one guest's link failing (unexpected error) must not abort every other
        // guest's link for the rest of this import.
        try { await linkOne(g.id, matches[0]!.id); linked++; }
        catch (err) { console.error(`linkGuestsAfterImport: failed to link guest ${g.id}`, err); }
      }
      return { linked };
    },
    // Past-nights history: nights before tonight (>= from) with their riders/cars, plus one row per
    // ride for the table + export. Built from batch reads; firstTime looks at ALL history, not the window.
    async history(ctx, from) {
      const c = await gate(ctx, 'bus:analysis'); // Y3-4: oversight and admin only
      if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new BadRequestError('Bad from date');
      const today = currentRunDate(ctx.localNow, c.structure.serviceDayOfWeek);
      const floor = from || (() => { const d = new Date(`${today}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() - 1); return d.toISOString().slice(0, 10); })();
      const canEdit = can(ctx.actor, 'bus:analysis');
      const past = (await bus.listRuns()).filter((r) => r.serviceDate < today); // newest first
      const windowRuns = past.filter((r) => r.serviceDate >= floor);
      const dateOf = new Map(past.map((r) => [r.id, r.serviceDate]));
      const winIds = windowRuns.map((r) => r.id);
      const [allRows, vehicles, allLeaders, edits] = await Promise.all([
        bus.listRunRidersOf(past.map((r) => r.id)), bus.listRunVehiclesOf(winIds), leaders.findAll(),
        canEdit ? bus.listRunEdits(winIds) : Promise.resolve([]),
      ]);
      const firstRide = new Map<string, string>(); // person → date of their first ride ever
      for (const r of allRows) {
        if (r.notRiding) continue;
        const d = dateOf.get(r.runId)!, k = riderKey(r), cur = firstRide.get(k);
        if (!cur || d < cur) firstRide.set(k, d);
      }
      const live = new Map(allLeaders.map((l) => [l.id, l.fullName]));
      const nights: BusHistoryNight[] = [], rides: BusHistoryRide[] = [], logs: BusCarLogView[] = [];
      for (const run of windowRuns) {
        const rows = allRows.filter((r) => r.runId === run.id);
        if (!rows.length) continue;
        const cars = vehicles.filter((v) => v.runId === run.id), running = cars.filter((v) => v.running);
        const carById = new Map(cars.map((v) => [v.id, v]));
        const riding = rows.filter((r) => !r.notRiding);
        const placed = riding.filter((r) => r.runVehicleId && carById.get(r.runVehicleId)?.running).length;
        nights.push({ id: run.id, date: run.serviceDate, trip: !isServiceDay(run.serviceDate, c.structure.serviceDayOfWeek), riders: riding.length, placed, unassigned: riding.length - placed,
          dropped: riding.filter((r) => r.droppedAt).length, notRiding: rows.length - riding.length, noShow: riding.filter((r) => r.noShow).length,
          cars: running.length, seats: running.reduce((n, v) => n + v.seats, 0),
          leaders: [...new Set(running.flatMap((v) => leaderNamesOf(v, live)))], guests: riding.filter((r) => r.guestId).length,
          firstTime: riding.filter((r) => firstRide.get(riderKey(r)) === run.serviceDate).length,
          ...(canEdit ? { edits: edits.filter((e) => e.runId === run.id).map((e) => ({ at: e.at, by: e.by, detail: e.detail })) } : {}) });
        // L7-3 (provisional, THOMAS-CHECK): every oversight login, quad oversight included, sees every car log.
        for (const v of cars) if (hasLogLine(v, riding)) logs.push(carLogView(run, v, rows, live));
        for (const r of [...rows].sort((a, b) => (carById.get(a.runVehicleId ?? '')?.colourIndex ?? 99) - (carById.get(b.runVehicleId ?? '')?.colourIndex ?? 99)
          || (a.stopOrder ?? 999) - (b.stopOrder ?? 999) || a.snapName.localeCompare(b.snapName))) {
          const car = r.runVehicleId ? carById.get(r.runVehicleId) ?? null : null;
          rides.push({ runId: run.id, date: run.serviceDate, riderId: r.id, studentId: r.studentId, guestId: r.guestId,
            kind: r.guestId ? 'guest' : 'student', name: r.snapName, grade: r.snapGrade, gender: r.snapGender,
            car: car ? (isBus(car) ? `${car.name} (bus)` : car.name) : null, carColour: car?.colourIndex ?? null, runVehicleId: car?.id ?? null, leaders: car ? leaderNamesOf(car, live) : [],
            stop: r.stopOrder, address: r.snapAddress, suburb: suburbOf(r.snapAddress), droppedAt: r.droppedAt, droppedBy: r.droppedBy,
            addedBy: r.addedBy, notRiding: r.notRiding, noShow: r.noShow, note: r.note, droppedElsewhere: r.droppedElsewhere });
        }
      }
      return { canEdit, nights, rides, logs };
    },
    // L7 G2-9: 3-year retention. Ungated system job; today is the calendar date in the church's time zone.
    // L7-8 (provisional, THOMAS-CHECK): no hold; Past > Export keeps a night.
    async purgeOldRuns(now) {
      const today = brisbaneToday(now, (await cfg()).structure.timeZone);
      const cutoff = retentionCutoff(today);
      // Review N1: an irreversible delete; never a cutoff less than BUS_LOG_YEARS back.
      if (cutoff > addDays(today, -365 * BUS_LOG_YEARS)) throw new Error('Bad retention cutoff');
      return bus.deleteRunsBefore(cutoff); // the container job logs the count (Error log, count only)
    },
    // L7 G2-9: "My past car logs": the cars this leader was on (owner, leaderIds or leaderSnap). A junior login is locked
    // to itself by selfLeaderId; other logins use "I am" (L7-4, provisional, THOMAS-CHECK).
    async myLogs(ctx) {
      const c = await gate(ctx, 'bus:use');
      const me = selfLeaderId(ctx);
      if (!me) return { logs: [] };
      const today = localDay(ctx.localNow); // review-L7 #4: before today (a trip today, or logged ahead, is still on My car)
      const past = (await bus.listRuns()).filter((r) => r.serviceDate < today);
      // ponytail: no paging; a driver has about 150 nights inside the 3-year retention. Page if that ever grows.
      const mine = (await bus.listRunVehiclesOf(past.map((r) => r.id))).filter((v) => (v.running || v.loggedAt)
        && (v.ownerLeaderId === me || v.leaderIds.includes(me) || v.leaderSnap.some((x) => x.id === me)));
      const [rows, allLeaders] = await Promise.all([bus.listRunRidersOf([...new Set(mine.map((v) => v.runId))]), leaders.findAll()]);
      const live = new Map(allLeaders.map((l) => [l.id, l.fullName]));
      const runOf = new Map(past.map((r) => [r.id, r]));
      const logs: BusMyLogsView['logs'] = [];
      for (const v of mine) {
        const run = runOf.get(v.runId)!, runRows = rows.filter((r) => r.runId === run.id);
        const byStop = (a: BusRunRider, b: BusRunRider) => (a.stopOrder ?? 999) - (b.stopOrder ?? 999);
        const riding = runRows.filter((r) => !r.notRiding && r.runVehicleId === v.id).sort(byStop);
        if (!hasLogLine(v, riding)) continue;
        // Fable #7: a saved log lists the riders it was saved with; a rider moved off or put on since is marked.
        const snap = v.carLog ? new Set(v.carLog.riderIds) : null;
        const list = snap ? [...runRows.filter((r) => snap.has(r.id)).sort(byStop), ...riding.filter((r) => !snap.has(r.id))] : riding;
        logs.push({ ...carLogView(run, v, runRows, live), trip: !isServiceDay(run.serviceDate, c.structure.serviceDayOfWeek),
          riders: list.map((r) => ({ name: r.snapName, grade: r.snapGrade, droppedAt: r.droppedAt, droppedElsewhere: r.droppedElsewhere,
            since: !snap ? null : !snap.has(r.id) ? 'added' as const : riding.includes(r) ? null : 'moved' as const })) });
      }
      return { logs: logs.sort((a, b) => b.date.localeCompare(a.date)) };
    },
    // Oversight/admin correction of a finished night: no routing, no lock; every change is logged.
    async editPastRider(ctx, runId, riderId, input) {
      const c = await gate(ctx, 'bus:analysis');
      const v = parseIn(EditPastIn, input);
      const run = await bus.getRun(runId);
      if (!run) throw new NotFoundError('Night not found');
      if (!isPast(run, ctx, c)) throw new BadRequestError('Only finished nights can be edited');
      const r = await bus.getRunRider(riderId);
      if (!r || r.runId !== run.id) throw new NotFoundError('Student not found');
      const cars = await bus.listRunVehicles(run.id);
      const carName = (id: string | null) => (id ? cars.find((x) => x.id === id)?.name ?? 'removed car' : 'Unassigned');
      const next = { ...r };
      const parts: string[] = [];
      if (v.notRiding !== undefined && v.notRiding !== r.notRiding) {
        next.notRiding = v.notRiding;
        if (v.notRiding) Object.assign(next, OFF_CAR);
        parts.push(`not riding: ${r.notRiding ? 'yes' : 'no'} → ${v.notRiding ? 'yes' : 'no'}`);
      }
      if (v.runVehicleId !== undefined && !next.notRiding && v.runVehicleId !== r.runVehicleId) {
        if (v.runVehicleId && !cars.some((x) => x.id === v.runVehicleId)) throw new NotFoundError('Car not found');
        const last = Math.max(0, ...(await bus.listRunRiders(run.id)).filter((x) => x.runVehicleId === v.runVehicleId && x.id !== r.id).map((x) => x.stopOrder ?? 0));
        next.runVehicleId = v.runVehicleId; next.stopOrder = v.runVehicleId ? last + 1 : null; next.pinned = false;
        parts.push(`car ${carName(r.runVehicleId)} → ${carName(v.runVehicleId)}`);
      }
      if (v.droppedAt !== undefined && v.droppedAt !== r.droppedAt) {
        next.droppedAt = v.droppedAt; next.droppedBy = v.droppedAt ? r.droppedBy ?? await whoLabel(ctx) : null;
        parts.push(`dropped ${r.droppedAt ? clockAt(r.droppedAt, c.structure.timeZone) : 'none'} → ${v.droppedAt ? clockAt(v.droppedAt, c.structure.timeZone) : 'none'}`);
      }
      if (v.noShow !== undefined && v.noShow !== r.noShow) { next.noShow = v.noShow; parts.push(`no-show: ${r.noShow ? 'yes' : 'no'} → ${v.noShow ? 'yes' : 'no'}`); }
      if (v.note !== undefined && (v.note || null) !== r.note) { next.note = v.note || null; parts.push(next.note ? 'note edited' : 'note cleared'); }
      if (!parts.length) return { ok: true };
      await bus.saveRunRider(next);
      const by = await whoLabel(ctx);
      await bus.insertRunEdit({ id: generateId(), runId: run.id, at: nowIso(), by, detail: `${r.snapName}: ${parts.join('; ')}${v.reason ? ` (${v.reason})` : ''}` });
      await touch(ctx, run);
      return { ok: true };
    },
    async autocomplete(ctx, q, session) {
      await gate(ctx, 'bus:lift');
      const input = q.trim();
      if (input.length < 3 || input.length > 120) return [];
      const token = SESSION_RE.test(session) ? session : generateId();
      try { return await routing.autocomplete(input, token, routingDeadline()); }
      catch (err) { throw routingFailed(err, SEARCH_FAILED); }
    },
    // Operator 2026-10-23: the consent form sheet's Address search fills the five lines from the picked place.
    async placeDetails(ctx, placeId, session) {
      await gate(ctx, 'bus:lift');
      if (!PLACE_ID_RE.test(placeId)) throw new BadRequestError('Pick the address from the suggestions list');
      const token = SESSION_RE.test(session) ? session : generateId();
      try { return await routing.addressDetails(placeId, token, routingDeadline()); }
      catch (err) { throw routingFailed(err, SEARCH_FAILED); }
    },
    async generate(ctx, input) {
      const c = await gate(ctx, 'bus:coordinate');
      const { mode } = parseIn(GenerateIn, input);
      if (!c.busMinistry.churchPlaceId) throw new BadRequestError(NO_CHURCH);
      const run = await writableRun(ctx, c);
      const t0 = Date.now();
      const who = await whoLabel(ctx);
      const lockBy = lockToken(who); // Task 2: unique per call, even under the same display name
      if (!(await bus.tryLock(run.id, lockBy, new Date(t0).toISOString(), new Date(t0 + LOCK_MS).toISOString())))
        throw lockConflict((await bus.getRun(run.id)) ?? run);
      // Task 1: one shared deadline for every Google solve this generate() call makes.
      const signal = routingDeadline(GENERATE_SOLVE_BUDGET_MS);
      try {
        await syncBusRiders(run); // BUS-2: "on auto-assign they get put in that bus"
        const prep = await prepareFleet(c, run, mode);
        const busRunning = prep.rvs.some((v) => v.running && isBus(v));
        if (!prep.problem.vehicles.length && !busRunning) throw new BadRequestError(prep.rvs.some((v) => v.running && v.locked)
          ? 'Every car is locked. Untick Lock on a car to Generate' : 'Turn on at least one car in Car setup');
        let result: SolveResult;
        if (prep.problem.vehicles.length) await budget(ctx, shipmentsOf(prep.problem));
        try { result = prep.problem.stops.length && prep.problem.vehicles.length ? await routing.solve(prep.problem, signal) : { routes: [], skipped: [] }; }
        catch (err) {
          throw routingFailedFor(err, GENERATE_FAILED, { riders: prep.riders,
            cars: prep.cars.map((v, i) => ({ name: v.name, endPlaceId: prep.problem.vehicles[i]?.end?.placeId ?? null })),
            churchPlaceId: c.busMinistry.churchPlaceId });
        }
        const carIds = prep.cars.map((v) => v.id);
        const placed = placementsFrom(result, prep.stopRiderIds, carIds);
        const before = new Map(prep.riders.map((r) => [r.id, r]));
        // saveRunRider is an upsert: only write riders that still exist and weren't moved while Google was solving.
        const unchanged = (r: BusRunRider) => { const b0 = before.get(r.id); return !!b0 && b0.runVehicleId === r.runVehicleId && b0.pinned === r.pinned && b0.droppedAt === r.droppedAt; };
        const current = await ridingOf(run.id);
        await bus.setUndo(run.id, prep.riders.map((r) => ({ riderId: r.id, runVehicleId: r.runVehicleId, stopOrder: r.stopOrder, pinned: r.pinned })),
          new Date(Date.now() + UNDO_MS).toISOString());
        for (const r of current) {
          const p = placed.get(r.id);
          if (!p || !unchanged(r)) continue;
          await bus.saveRunRider({ ...r, runVehicleId: p.runVehicleId, stopOrder: p.stopOrder, pinned: p.runVehicleId && r.runVehicleId ? r.pinned : false });
        }
        // Riders with no map pin keep their seat, after the solved stops.
        for (const id of carIds) {
          let n = [...placed.values()].filter((p) => p.runVehicleId === id).length;
          for (const r of current.filter((x) => x.runVehicleId === id && !x.snapPlaceId && unchanged(x))) await bus.saveRunRider({ ...r, stopOrder: ++n });
        }
        const live = new Map((await bus.listRunVehicles(run.id)).map((v) => [v.id, v]));
        // Dropped riders kept their cars (fixed above) but the solver renumbered every stop: put them
        // first again and sequence the rest from the last drop-off.
        const droppedCars = new Set((await ridingOf(run.id)).filter((r) => r.droppedAt && r.runVehicleId).map((r) => r.runVehicleId!));
        await Promise.all([...droppedCars].map((id) => live.get(id)).filter((v): v is BusRunVehicle => !!v?.running).map((v) => reorderCar(ctx, c, run, v)));
        for (const [id, leaderIds] of prep.filled) { const v = live.get(id); if (v) await saveRV({ ...v, leaderIds }); }

        // Task 7 (owner, replaces the old lone-girl rule): buildFleetProblem already made it a
        // HARD constraint that a non-fixed girl can only be placed in a car with >=1 female
        // leader, so the solver itself never places one elsewhere — nothing left to re-solve
        // here. Just count the non-fixed girls who ended up with no car.
        const byId = new Map(prep.riders.map((r) => [r.id, r]));
        const carIdx = new Map(carIds.map((id, i) => [id, i]));
        const nonFixedGirlIds = prep.stopRiderIds.filter((id) => {
          const r = byId.get(id);
          if (!r || r.snapGender !== 'female') return false;
          const own = r.runVehicleId != null ? carIdx.get(r.runVehicleId) : undefined;
          return !(own !== undefined && (r.pinned || mode === 'fit'));
        });

        await touch(ctx, run);
        // Task 1: count what was actually written, not the solver's optimistic plan — a rider
        // removed mid-solve must not count as placed.
        const finalRiders = await ridingOf(run.id);
        const finalById = new Map(finalRiders.map((r) => [r.id, r]));
        const stopIdSet = new Set(prep.stopRiderIds);
        return {
          placed: finalRiders.filter((r) => stopIdSet.has(r.id) && r.runVehicleId).length,
          unassigned: finalRiders.filter((r) => !r.runVehicleId).length,
          noAddressPin: prep.untouched.length,
          routeMin: Object.fromEntries(result.routes.map((rt) => [carIds[rt.vehicle]!, Math.round(rt.totalSec / 60)])),
          noFemaleLeader: nonFixedGirlIds.filter((id) => !finalById.get(id)?.runVehicleId).length,
        };
      } finally {
        await bus.releaseLock(run.id, lockBy); // M1: only clears the lock if this generate still holds it
      }
    },
    async undo(ctx) {
      const c = await gate(ctx, 'bus:coordinate');
      const run = await writableRun(ctx, c);
      if (lockActive(run)) throw lockConflict(run);
      if (!run.undoSnapshot || !run.undoUntil || Date.parse(run.undoUntil) < Date.now()) throw new BadRequestError('Nothing to undo');
      const snap = new Map(run.undoSnapshot.map((e) => [e.riderId, e]));
      const rvs = await bus.listRunVehicles(run.id);
      const running = new Set(rvs.filter((v) => v.running).map((v) => v.id));
      const fixedCarIds = fixedCarIdsOf(rvs);
      for (const r of await ridingOf(run.id)) {
        const e = snap.get(r.id);
        if (!e) continue; // added after the generate — leave alone
        if (r.runVehicleId && fixedCarIds.has(r.runVehicleId)) continue; // I2/I11: never pull a rider out of an own or locked car
        const car = e.runVehicleId && running.has(e.runVehicleId) ? e.runVehicleId : null;
        // I11: nor put one back into a car locked since. A Fill entry (it carries the address) may go back to a bus: Fill is the one thing that takes a student off a hidden bus.
        if (car && fixedCarIds.has(car) && !(e.snapAddress !== undefined && isBus(rvs.find((v) => v.id === car)!))) continue;
        const addr = e.snapAddress === undefined ? {} : { addressId: e.addressId ?? null, snapAddress: e.snapAddress, snapPlaceId: e.snapPlaceId ?? null }; // M2: a Fill that re-homed a hidden-bus student
        await bus.saveRunRider({ ...r, ...addr, runVehicleId: car, stopOrder: car ? e.stopOrder : null, pinned: e.pinned });
      }
      await bus.setUndo(run.id, null, null);
      await touch(ctx, run);
    },
    // Owner 2026-10-09: clear every non-pinned rider out of the fleet cars (own cars are the
    // leader's choice, left alone, like Undo). Saves an undo snapshot so it can be reverted.
    async unassignAll(ctx) {
      const c = await gate(ctx, 'bus:coordinate');
      const run = await writableRun(ctx, c);
      if (lockActive(run)) throw lockConflict(run);
      const fixedCarIds = fixedCarIdsOf(await bus.listRunVehicles(run.id)); // own cars + locked cars (I11)
      const riders = await ridingOf(run.id);
      const out = riders.filter((r) => r.runVehicleId && !r.pinned && !r.droppedAt && !fixedCarIds.has(r.runVehicleId));
      if (!out.length) return { unassigned: 0 };
      await bus.setUndo(run.id, riders.map((r) => ({ riderId: r.id, runVehicleId: r.runVehicleId, stopOrder: r.stopOrder, pinned: r.pinned })),
        new Date(Date.now() + UNDO_MS).toISOString());
      for (const r of out) await bus.saveRunRider({ ...r, runVehicleId: null, stopOrder: null, pinned: false });
      await touch(ctx, run);
      return { unassigned: out.length };
    },
    // FL-1..FL-4: place Needs-a-car students into free seats. Snapshot first (Undo, 120 s), re-read each row at write time,
    // stopOrder = max + 1, no reorderCar (the driver uses Optimise).
    async fillEmptySeats(ctx) {
      const c = await gate(ctx, 'bus:coordinate');
      const run = await writableRun(ctx, c);
      if (lockActive(run)) throw lockConflict(run);
      const riding = await ridingOf(run.id);
      const views = await vehicleViews(run.id, false, Promise.resolve(riding)), charter = c.modules.busCharter === 'on';
      const { picks, shown } = fillPlan(views, riding, charter, await hiddenBusNoHome(views, riding, charter));
      if (!picks.length) return { placed: 0, undoUntil: null };
      const rvs = await bus.listRunVehicles(run.id);
      const undoUntil = new Date(Date.now() + UNDO_MS).toISOString();
      // I2: address fields only for riders on a bus (the ones Fill may re-home); an address fixed since must not be reverted by Undo
      const onBus = new Set(rvs.filter(isBus).map((x) => x.id));
      await bus.setUndo(run.id, riding.map((r) => ({ riderId: r.id, runVehicleId: r.runVehicleId, stopOrder: r.stopOrder, pinned: r.pinned,
        ...(r.runVehicleId && onBus.has(r.runVehicleId) ? { addressId: r.addressId, snapAddress: r.snapAddress, snapPlaceId: r.snapPlaceId } : {}) })), undoUntil);
      const nextStop = new Map<string, number>();
      let placed = 0;
      for (const p of picks) {
        // M1: a second coordinator or a double tap may have changed things since the plan: lock, seats and leaders are read again per write.
        const fresh = await bus.getRunByDate(run.serviceDate);
        if (fresh && lockActive(fresh)) throw lockConflict(fresh);
        const r = await bus.getRunRider(p.riderId);
        if (!r || r.runId !== run.id || r.notRiding || r.droppedAt || shown.has(r.runVehicleId ?? '')) continue; // no longer in Needs a car
        // N1: the same guard as the plan (seat, known leader, girl rule, own/locked/bus), read again from the live car
        const [now, there] = await Promise.all([vehicleViews(run.id), ridingOf(run.id)]);
        const view = now.find((x) => x.id === p.carId);
        if (!view || !canTake(view, r.snapGender, there.filter((x) => x.runVehicleId === view.id).length)) continue;
        let row = r;
        if (rvs.some((x) => x.id === r.runVehicleId && isBus(x))) { // off a hidden bus: back to the home address, or skip with none
          const owner = r.studentId ? { studentId: r.studentId } : { guestId: r.guestId! };
          const home = latestHome(await bus.listAddresses(owner));
          if (!home) continue;
          const addr = await resolveAddress(owner, { addressId: home.id }, run);
          row = { ...r, addressId: addr.id, snapAddress: addr.address, snapPlaceId: addr.placeId };
        }
        const stop = nextStop.get(p.carId) ?? riding.filter((x) => x.runVehicleId === p.carId).reduce((m, x) => Math.max(m, x.stopOrder ?? 0), 0);
        nextStop.set(p.carId, stop + 1);
        await bus.saveRunRider({ ...row, runVehicleId: p.carId, stopOrder: stop + 1, pinned: false });
        placed++;
      }
      if (!placed) { await bus.setUndo(run.id, run.undoSnapshot, run.undoUntil); return { placed: 0, undoUntil: null }; }
      await touch(ctx, run);
      return { placed, undoUntil };
    },
    async analysis(ctx) {
      const c = await gate(ctx, 'bus:use'); // read-only for every Bus login (a Student leader holds no bus:use)
      const b = c.busMinistry;
      const run = await ensureRun(ctx, c);
      // VA-B1: no church yet is a "not set up" state, not a failed request; the SPA shows the church line.
      if (!b.churchPlaceId) return { version: run.version, detourMin: b.detourMin, detourPct: b.detourPct, cars: [],
        unassigned: (await ridingOf(run.id)).filter((r) => !r.runVehicleId).length, longestMin: 0, totalMin: 0, setup: 'church' };
      const signal = routingDeadline();
      const a = await analysisSolve(ctx, c, run, signal);
      // I5: one small matrix per car (its own distinct skip-leg origins/destinations), not
      // every car's legs mixed into shared 25-pair chunks — and cached on the solve itself,
      // so re-opening analysis for the same run version doesn't pay Google again.
      await ensureSkipSecs(a, b.churchPlaceId, signal);
      const cars = a.result.routes.map((route, k) => {
        const v = a.cars[route.vehicle]!;
        const d = detours(route.legsSec, a.secsByRoute![k]!);
        const riders = route.stops.map((s, i) => {
          const detourMin = Math.round(d[i]! / 60), detourPct = route.totalSec ? Math.round((d[i]! / route.totalSec) * 100) : 0;
          return { riderId: a.riders[s]!.id, name: a.riders[s]!.snapName, stop: i + 1, detourMin, detourPct,
            flagged: detourMin >= b.detourMin || detourPct >= b.detourPct };
        }).sort((x, y) => y.detourMin - x.detourMin || y.detourPct - x.detourPct);
        return { runVehicleId: v.id, name: v.name, colourIndex: v.colourIndex, routeMin: Math.round(route.totalSec / 60), riders };
      });
      return { version: run.version, detourMin: b.detourMin, detourPct: b.detourPct, cars,
        unassigned: (await ridingOf(run.id)).filter((r) => !r.runVehicleId).length,
        longestMin: Math.max(0, ...cars.map((x) => x.routeMin)), totalMin: sum(cars.map((x) => x.routeMin)) };
    },
    // SG-1..SG-5: on tap, nothing stored. Top-5 detour students x every target-car stop (+ church and car ends) go through two pair lists.
    async suggest(ctx) {
      const c = await gate(ctx, 'bus:use');
      const b = c.busMinistry;
      const run = await ensureRun(ctx, c);
      const out: BusSuggestView = { version: run.version, moves: [] };
      if (!b.churchPlaceId) return { ...out, unavailable: true, reason: NO_CHURCH };
      try {
        const signal = routingDeadline();
        const a = await analysisSolve(ctx, c, run, signal);
        const secs = await ensureSkipSecs(a, b.churchPlaceId, signal);
        const views = new Map((await vehicleViews(run.id)).map((v) => [v.id, v]));
        const riding = await ridingOf(run.id);
        const count = new Map<string, number>();
        for (const r of riding) if (r.runVehicleId) count.set(r.runVehicleId, (count.get(r.runVehicleId) ?? 0) + 1);
        const routeOf = new Map(a.result.routes.map((r, k) => [a.cars[r.vehicle]!.id, { r, k }]));
        const totalSec = new Map(a.cars.map((car) => [car.id, routeOf.get(car.id)?.r.totalSec ?? 0]));
        const targets = a.cars.filter((car) => isFillTarget(views.get(car.id)!));
        // Students: top-detour, not pinned, in a fill-target car holding more than one student.
        const cand: { rider: BusRunRider; car: BusRunVehicle; detour: number }[] = [];
        for (const car of targets) {
          const rt = routeOf.get(car.id);
          if (!rt || (count.get(car.id) ?? 0) < 2) continue;
          const d = detours(rt.r.legsSec, secs[rt.k]!);
          rt.r.stops.forEach((s, i) => { const rider = a.riders[s]!; if (!rider.pinned && d[i]! > 0) cand.push({ rider, car, detour: d[i]! }); });
        }
        cand.sort((x, y) => y.detour - x.detour);
        const endOf = (car: BusRunVehicle) => endPlaceOf(car.endsAt, car.endsPlaceId, b.churchPlaceId);
        const points = [...new Set([b.churchPlaceId, ...targets.flatMap((car) => [...(routeOf.get(car.id)?.r.stops ?? []).map((s) => a.riders[s]!.snapPlaceId!), endOf(car) ?? ''])])].filter(Boolean);
        // ponytail: 125 students x points per list is Google's element budget; fewer students rather than fewer points.
        const keep = cand.slice(0, Math.min(5, Math.floor(125 / Math.max(1, points.length))));
        if (cand.length && !keep.length) return { ...out, unavailable: true, reason: SUGGEST_TOO_BIG }; // M5: never "Looks good" for a night too big to check
        if (!keep.length) return out;
        const pair = (from: string, to: string) => ({ from: { placeId: from }, to: { placeId: to } });
        if (!a.pairSecs) {
          // M4: no self pairs (a stop to itself is 0 s and Google need not be asked).
          const into = keep.flatMap((k) => points.filter((p) => p !== k.rider.snapPlaceId).map((p) => pair(k.rider.snapPlaceId!, p)));          // student-major
          const outOf = points.flatMap((p) => keep.filter((k) => p !== k.rider.snapPlaceId).map((k) => pair(p, k.rider.snapPlaceId!)));          // point-major
          let r1: Awaited<ReturnType<typeof routing.matrix>>, r2: typeof r1;
          try { r1 = await routing.matrix(into, signal); r2 = await routing.matrix(outOf, signal); } catch (err) { throw routingFailed(err, ANALYSIS_FAILED); } // I1: a Google failure here is unavailable, not a 500
          a.pairSecs = new Map([...into.map((p, i) => [p.from.placeId + '>' + p.to.placeId, r1[i]!] as const), ...outOf.map((p, i) => [p.from.placeId + '>' + p.to.placeId, r2[i]!] as const)]);
        }
        // M4: a pair Google never priced is not a candidate (Infinity), never a free 0 s that would inflate the saving.
        const t = (from: string, to: string) => (from === to ? 0 : a.pairSecs!.get(from + '>' + to) ?? Infinity);
        // Greedy, each pick applied to the route totals before the next; a car used by a pick (either end) is not used again,
        // so a later row never sees a stale route, a taken last seat or a second student leaving the same car.
        const used = new Set<string>(), moved = new Set<string>();
        for (let n = 0; n < b.suggestMax; n++) {
          let best: (BusSuggestMove & { alone: boolean; srcSec: number; dstSec: number }) | null = null;
          const maxNow = Math.max(0, ...totalSec.values());
          for (const k of keep) {
            if (moved.has(k.rider.id) || used.has(k.car.id)) continue;
            const src = views.get(k.car.id)!, from = k.rider.snapPlaceId!;
            for (const dst of targets) {
              if (dst.id === k.car.id || used.has(dst.id)) continue;
              const dv = views.get(dst.id)!, dn = count.get(dst.id) ?? 0;
              if (!canTake(dv, k.rider.snapGender, dn)) continue;
              const rt = routeOf.get(dst.id), stops = (rt?.r.stops ?? []).map((s) => a.riders[s]!), end = endOf(dst);
              for (let p = 0; p <= stops.length; p++) {
                const prev = p === 0 ? b.churchPlaceId : stops[p - 1]!.snapPlaceId!, next = p === stops.length ? end : stops[p]!.snapPlaceId!;
                const old = stops.length === 0 ? 0 : (rt!.r.legsSec[p] ?? 0);
                const ins = t(prev, from) + (next ? t(from, next) : 0) - old;
                if (!Number.isFinite(ins)) continue;
                const newMax = Math.max(...[...totalSec].map(([id, s]) => (id === k.car.id ? s - k.detour : id === dst.id ? s + ins : s)));
                const savedMin = Math.round((maxNow - newMax) / 60);
                if (savedMin < b.suggestMinSaveMin) continue;
                const alone = aloneAfter(src, (count.get(k.car.id) ?? 0) - 1) || aloneAfter(dv, dn + 1);
                if (best && (Number(alone) > Number(best.alone) || (alone === best.alone && savedMin <= best.savedMin))) continue;
                const near = [stops[p - 1], stops[p]].filter((x): x is BusRunRider => !!x)
                  .map((x) => ({ name: x.snapName, sec: Math.min(t(from, x.snapPlaceId!), t(x.snapPlaceId!, from)) })).sort((x, y) => x.sec - y.sec)[0];
                best = { riderId: k.rider.id, name: k.rider.snapName, grade: k.rider.snapGrade, fromCarId: k.car.id, toCarId: dst.id, toCarName: dst.name,
                  savedMin, nearName: near?.name ?? '', nearMin: near ? Math.round(near.sec / 60) : 0, alone,
                  srcSec: totalSec.get(k.car.id)! - k.detour, dstSec: totalSec.get(dst.id)! + ins };
              }
            }
          }
          if (!best) break;
          const { alone: _a, srcSec, dstSec, ...move } = best;
          out.moves.push(move);
          totalSec.set(move.fromCarId, srcSec); totalSec.set(move.toCarId, dstSec);
          used.add(move.fromCarId); used.add(move.toCarId); moved.add(move.riderId);
        }
        return out;
      } catch (err) {
        if (err instanceof AppError && err.code !== 'ROUTING_LIMIT_CONFIRM') return { ...out, moves: [], unavailable: true, reason: err.message };
        throw err;
      }
    },
    async extraCars(ctx, input) {
      const c = await gate(ctx, 'bus:use'); // read-only "Try +N cars" what-if, part of route analysis
      const v = parseIn(ExtraCarsIn, input);
      if (!c.busMinistry.churchPlaceId) throw new BadRequestError(NO_CHURCH);
      const run = await ensureRun(ctx, c);
      const prep = await prepareFleet(c, run, 'all');
      const church = { placeId: c.busMinistry.churchPlaceId };
      // Task 7 follow-up (owner): buildFleetProblem already hard-restricted a non-fixed girl's
      // stop to the real fleet's female-eligible cars — but a virtual "Extra car" doesn't exist
      // yet in that list. Owner ruling: a hypothetical extra car counts as having a female
      // leader (they're unstaffed what-ifs), so splice the new virtual indices into any such
      // restricted stop too. A girl PINNED to a real car (own !== undefined && pinned) stays
      // fixed to that physical car in this hypothetical, same as every other pinned rider.
      const realCarIdx = new Map(prep.cars.map((car, i) => [car.id, i]));
      const riderById0 = new Map(prep.riders.map((r) => [r.id, r]));
      const virtualIndices = Array.from({ length: v.count }, (_, i) => prep.problem.vehicles.length + i);
      const stops = prep.problem.stops.map((s, i) => {
        if (s.allowedVehicles === null) return s; // unrestricted already includes any vehicle, virtual cars too
        const rider = riderById0.get(prep.stopRiderIds[i]!);
        const own = rider?.runVehicleId != null ? realCarIdx.get(rider.runVehicleId) : undefined;
        if (own !== undefined && rider!.pinned) return s; // fixed to her real car — unaffected
        return { ...s, allowedVehicles: [...s.allowedVehicles, ...virtualIndices] };
      });
      // Virtual cars: two leaders each (mixed, so no gender penalty), back to church. Nothing is saved.
      const problem: SolveProblem = { ...prep.problem, stops, vehicles: [...prep.problem.vehicles,
        ...Array.from({ length: v.count }, () => ({ start: church, end: church, capacity: capacityOf(v.seats, 2) }))] };
      let now: AnalysisSolve, extra: SolveResult;
      try {
        // T10 review M2: the analysis (on a cache miss) and this what-if are checked as one sum, so they now run one after the other.
        now = await analysisSolve(ctx, c, run, routingDeadline(), shipmentsOf(problem));
        extra = problem.stops.length ? await routing.solve(problem, routingDeadline()) : { routes: [], skipped: [] }; // each solve its own deadline
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw routingFailedFor(err, ANALYSIS_FAILED, { riders: prep.riders,
          cars: prep.cars.map((car, i) => ({ name: car.name, endPlaceId: prep.problem.vehicles[i]?.end?.placeId ?? null })),
          churchPlaceId: c.busMinistry.churchPlaceId });
      }
      const fleetNow = minutes(now.result, (k) => !!now.cars[k]!.vehicleId);
      // Task 1 (bug): mirror fleetNow's own-car exclusion on the "after" side. prep.cars /
      // prep.problem.vehicles only ever hold real fleet vehicles today (prepareFleet filters
      // on vehicleId), so this is currently a no-op — but "after" must never silently start
      // counting an own car's drive time just because a future prepareFleet change stops
      // filtering it out upstream. A virtual "Extra car" (index >= prep.cars.length) always counts.
      const fleetAfter = minutes(extra, (k) => k >= prep.cars.length || !!prep.cars[k]!.vehicleId);
      const notSent = prep.riders.filter((r) => !r.runVehicleId && !r.snapPlaceId).length;
      // Task 8 (owner): per-car breakdown of the "after" (with extra cars) solve — existing cars
      // keep their own name, hypothetical ones are "Extra car N". All from data this solve
      // already returned; no extra Google calls.
      const riderById = new Map(prep.riders.map((r) => [r.id, r]));
      const cars: BusExtraCarsCar[] = extra.routes.map((route) => {
        const isExisting = route.vehicle < prep.cars.length;
        let cum = 0;
        const stops = route.stops.map((s, i) => {
          cum += route.legsSec[i] ?? 0;
          const r = riderById.get(prep.stopRiderIds[s]!);
          return { name: r?.snapName ?? '', suburb: r ? suburbOf(r.snapAddress) : '', arriveAt: hhmmAt(problem.startIso, cum) };
        });
        return { label: isExisting ? prep.cars[route.vehicle]!.name : `Extra car ${route.vehicle - prep.cars.length + 1}`,
          extra: !isExisting, riders: route.stops.length, driveMinutes: Math.round(route.totalSec / 60),
          finishAt: hhmmAt(problem.startIso, route.totalSec), stops };
      });
      return { count: v.count, seats: v.seats,
        before: { longestMin: Math.max(0, ...fleetNow), totalMin: sum(fleetNow), unassigned: prep.riders.filter((r) => !r.runVehicleId).length },
        after: { longestMin: Math.max(0, ...fleetAfter), totalMin: sum(fleetAfter), unassigned: extra.skipped.length + notSent },
        cars };
    },
    // Past night popup map: each car's route through its stops in stop order (Routes API computeRoutes).
    // Nothing is stored (Google terms) — only the finished image is cached per run version.
    async pastRunMap(ctx, runId) {
      const c = await gate(ctx, 'bus:analysis'); // Y3-4
      const run = await bus.getRun(runId);
      if (!run) throw new NotFoundError('Night not found');
      const b = c.busMinistry;
      if (!b.churchPlaceId) throw new BadRequestError(NO_CHURCH);
      const key = `${run.id}:${run.version}:${b.churchPlaceId}`;
      const hit = pastMapCache.get(key);
      if (hit) return hit;
      const [cars, rows] = await Promise.all([bus.listRunVehicles(run.id), bus.listRunRiders(run.id)]);
      const signal = routingDeadline();
      const paths: MapPath[] = [], markers: MapMarker[] = [];
      try {
        await Promise.all(cars.map(async (rv) => {
          // Same list/order as the popup, so marker labels match the numbers people see there.
          const list = rows.filter((r) => r.runVehicleId === rv.id && !r.notRiding).sort((x, y) => (x.stopOrder ?? 99) - (y.stopOrder ?? 99));
          const stops = list.map((r, i) => ({ r, i })).filter((x) => x.r.snapPlaceId && !x.r.noShow).slice(0, ROUTE_MAX_INTERMEDIATES);
          if (!stops.length) return;
          const end = endPlaceOf(rv.endsAt, rv.endsPlaceId, b.churchPlaceId);
          const route = await routing.route([b.churchPlaceId, ...stops.map((x) => x.r.snapPlaceId!), ...(end ? [end] : [])].map((placeId) => ({ placeId })), signal);
          const colour = BUS_CAR_COLOURS[rv.colourIndex % BUS_CAR_COLOURS.length]!;
          paths.push({ colour, polyline: thinPolyline(route.polyline, MAP_MAX_POINTS) });
          stops.forEach((x, n) => { const at = route.stops[n]; if (at) markers.push({ colour, label: markerLabel(x.i), lat: at.lat, lng: at.lng }); });
        }));
      } catch (err) { throw routingFailed(err, MAP_FAILED); }
      if (!paths.length && !markers.length) throw new BadRequestError('No routes to show');
      let img: MapImage;
      try { img = await routing.staticMap(paths, markers, signal); }
      catch (err) { throw routingFailed(err, MAP_FAILED); }
      pastMapCache.set(key, img);
      if (pastMapCache.size > ANALYSIS_CACHE_MAX) {
        const oldest = pastMapCache.keys().next().value;
        if (oldest !== undefined) pastMapCache.delete(oldest);
      }
      return img;
    },
    routingUsed: () => routingUsage.get(brisbaneMonth(new Date())),
    async analysisMap(ctx) {
      const c = await gate(ctx, 'bus:use'); // PM-6: the map is for every login; its pins carry stop numbers only, never a name or street
      const run = await ensureRun(ctx, c);
      const signal = routingDeadline();
      const a = await analysisSolve(ctx, c, run, signal);
      const paths: MapPath[] = [], markers: MapMarker[] = [];
      for (const route of a.result.routes) {
        const colour = BUS_CAR_COLOURS[a.cars[route.vehicle]!.colourIndex % BUS_CAR_COLOURS.length]!;
        if (route.polyline) paths.push({ colour, polyline: thinPolyline(route.polyline, MAP_MAX_POINTS) });
        route.stops.forEach((_, i) => { // stop i sits at the end of the leg into it
          const pts = decodePolyline(route.legPolylines[i] ?? '');
          const at = pts[pts.length - 1];
          if (at) markers.push({ colour, label: markerLabel(i), lat: at.lat, lng: at.lng });
        });
      }
      // M5: an empty map (no riders placed yet) always 400s against the real Static Maps API —
      // fail fast with a clear message instead of paying for a guaranteed-failing Google call
      // and logging a [routing] map 400 on every open.
      if (!paths.length && !markers.length) throw new BadRequestError('No routes to show yet');
      try { return await routing.staticMap(paths, markers, signal); }
      catch (err) { throw routingFailed(err, ANALYSIS_FAILED); }
    },
  };
  return svc;
}
