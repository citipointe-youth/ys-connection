import type { ID, ISODateString } from '../types/common';

export type BusGender = 'male' | 'female' | null;
export type EndsAt = 'church' | 'last_drop' | 'address';
export type VehicleKind = 'car' | 'bus'; // BUS-2: 'bus' = charter to its ends address; absent = 'car'

export interface BusVehicle {
  id: ID; name: string; plate: string | null; seats: number; prefGrades: number[];
  endsAt: EndsAt; endsAddress: string | null; endsPlaceId: string | null;
  sort: number; archived: boolean; createdAt: ISODateString; updatedAt: ISODateString;
  kind?: VehicleKind;
}
export interface BusOwnCar {
  name: string; seats: number; plate: string | null;
  endsAt: EndsAt; endsAddress: string | null; endsPlaceId: string | null;
}
/** id === leaderId. riderKeys are 's:<studentId>' | 'g:<guestId>'. */
export interface BusLeaderPrefs {
  id: ID; inPool: boolean; ownCar: BusOwnCar | null; lastOwnRiderKeys: string[]; prefGrades: number[];
}
export interface BusGuest {
  id: ID; firstName: string; lastName: string; grade: number | null; gender: BusGender;
  phone: string | null; linkedStudentId: ID | null; dismissed: boolean;
  createdAt: ISODateString; lastRiddenAt: ISODateString | null;
}
export interface BusAddress {
  id: ID; studentId: ID | null; guestId: ID | null; label: string; address: string; placeId: string | null;
  lastUsedAt: ISODateString; createdAt: ISODateString;
  vehicleId?: ID | null; // BUS-2: set = this person's "Bus drop off" choice for that fleet bus
}
/** The address fields are written only by Fill (it can move a hidden-bus student to their home address); Undo puts them back when present. */
export interface BusUndoEntry { riderId: ID; runVehicleId: ID | null; stopOrder: number | null; pinned: boolean; addressId?: ID | null; snapAddress?: string; snapPlaceId?: string | null }
export interface BusRun {
  id: ID; serviceDate: string; version: number; availablePoolLeaderIds: ID[];
  lockBy: string | null; lockUntil: ISODateString | null;
  lastChangeBy: string | null; lastChangeAt: ISODateString | null;
  undoSnapshot: BusUndoEntry[] | null; undoUntil: ISODateString | null; createdAt: ISODateString;
}
export interface BusRunVehicle {
  id: ID; runId: ID; vehicleId: ID | null; ownerLeaderId: ID | null;
  name: string; seats: number; plate: string | null; running: boolean; leaderIds: ID[];
  endsAt: EndsAt; endsAddress: string | null; endsPlaceId: string | null; colourIndex: number;
  // Bus Lock (2026-10-17, coordinators): Generate / Fit in / pool auto-fill / Unassign all / Undo skip this car.
  locked: boolean;
  // Who was on the car, copied whenever leaderIds is saved — survives a leader being deleted (Full Reset).
  leaderSnap: { id: ID; name: string; gender: BusGender }[];
  kind?: VehicleKind; // BUS-2: copied from the fleet vehicle per night
  // L7 car log (0066): written only by saveCarLog, never by saveRunVehicle. loggedAt = first save; null = no log.
  loggedAt: ISODateString | null; loggedBy: string | null; carLog: BusCarLog | null;
}
/** What saveRunVehicle takes: never the car log (step-6 thermo #3). */
export type BusRunVehicleWrite = Omit<BusRunVehicle, 'loggedAt' | 'loggedBy' | 'carLog'>;
export interface BusRunRider {
  id: ID; runId: ID; studentId: ID | null; guestId: ID | null; addressId: ID | null;
  runVehicleId: ID | null; stopOrder: number | null; pinned: boolean;
  addedBy: string; addedAt: ISODateString;
  snapName: string; snapGrade: number | null; snapGender: BusGender; snapAddress: string; snapPlaceId: string | null;
  droppedAt: ISODateString | null; droppedBy: string | null;
  // "Not riding" = soft-removed: the row stays for history but every tonight read ignores it.
  notRiding: boolean; noShow: boolean; note: string | null; wasGuest: boolean;
  droppedElsewhere: string | null; // L7 G2-12: free text for that night (encrypted); no address row
}
export type BusWarningKind = 'alone' | 'female' | 'consent';
export interface BusWarning { kind: BusWarningKind; riderId: ID | null }   // riderId only for 'consent'
/** Stored encrypted in bus_run_vehicles.car_log. A snapshot of the car at the last save. */
export interface BusCarLog {
  note: string;                                   // G2-3 free text, '' allowed
  riderIds: ID[];                                 // bus_run_riders ids on the car at save
  warnings: (BusWarning & { note: string | null })[];   // the warnings that applied at save + their "log info"
  savedAt: ISODateString;                         // last save (loggedAt on the row = first save)
  savedBy: string;                                // who made the last save (loggedBy on the row = first logger)
}
export interface BusCarLogView {                  // one per running car that had riders, logged or not
  runId: ID; date: string; runVehicleId: ID; car: string; leaders: string[]; colour: number;
  riderIds: ID[];                                     // the riders it was saved with (fable #7); [] with no log
  loggedAt: ISODateString | null; loggedBy: string | null; savedAt: ISODateString | null; savedBy: string | null; note: string;
  warnings: { kind: BusWarningKind; name: string | null; note: string | null }[];   // name = rider snapName for 'consent'
}
export interface BusMyLogsView { logs: (BusCarLogView & { trip: boolean;
  riders: { name: string; grade: number | null; droppedAt: string | null; droppedElsewhere: string | null;
    since: 'added' | 'moved' | null }[] })[] }   // fable #7: put on the car / moved off it after the log was saved
export interface BusRunEdit { id: ID; runId: ID; at: ISODateString; by: string; detail: string }
// Bus consent via the Elvanto public form (spec 2026-10-22). One row per child of a submission; the data blob is encrypted.
export interface BusConsentData { grade: number | null; gender: BusGender | null; mobile: string; school: string;
  address: { line1: string; line2: string; postcode: string; city: string; state: string };
  parentName: string; parentPhone: string; pickup: boolean | null; pickupBy: string; filedBy: string | null }
export interface BusConsentForm { id: ID; submissionId: string; childIndex: number; submittedAt: ISODateString; year: number;
  studentId: ID | null; guestId: ID | null; first: string; last: string; data: BusConsentData; source: 'app' | 'public'; createdAt: ISODateString }
/** The app-side audit of one in-app submit (who filed, the read-out tick, what Elvanto answered). */
export interface BusConsentSubmit { id: ID; studentId: ID | null; guestId: ID | null; leaderId: ID | null; leaderName: string;
  submittedAt: ISODateString; readOutConfirmed: true; elvantoResult: 'sent' | 'unconfirmed' | 'failed'; first: string; last: string }
/** Operator 2026-10-23: who meets them at the bus spot, from the current form. Full-view logins only (R7: never a junior leader).
 *  parent = pickup Yes; named = No with a name in pickupBy; dropHome = no one named (No and blank, or unanswered). */
export type BusConsentPickup = 'parent' | 'named' | 'dropHome';
// PM-4: `details` (the form's contents) is never on a Board view; `formId` (an opaque id, oversight/admin only) lets the consent-address pick name the form.
export interface BusConsentView { year: number; current: boolean; details?: BusConsentDetails; formId?: ID; differs?: boolean; pickup?: BusConsentPickup }
export interface BusConsentDetails { formId: ID; submittedAt: ISODateString; source: 'app' | 'public'; filedBy: string | null;
  parentName: string; parentPhone: string | null; address: BusConsentData['address']; pickup: boolean | null; pickupBy: string; school: string }

// ---- view types returned by BusService ----
export interface BusEligibility { female: boolean; male: boolean; unknown: boolean }
// L7 3.5: carLog / loggedBy never leave through the shared car views (loggedAt does: a timestamp, no content).
export interface BusRunVehicleView extends Omit<BusRunVehicle, 'carLog' | 'loggedBy'> {
  capacity: number; eligibility: BusEligibility; leaderNames: string[];
  // Task 7 (owner): true when this car holds >=1 girl rider but has no female leader among its
  // leaderIds — replaces the old "Only 1 girl" chip (that rule is gone; this is its hand-placement
  // equivalent, since Move/Fit-in don't enforce the hard female-leader constraint).
  needsFemaleLeader: boolean;
  noLog: boolean; // D7: running, has students, no car log, and the night is over (Board only; false on other views)
}
export interface BusRiderView {
  id: ID; studentId: ID | null; guestId: ID | null; addressId: ID | null;
  runVehicleId: ID | null; stopOrder: number | null; pinned: boolean;
  name: string; grade: number | null; gender: BusGender; address: string; placeId: string | null;
  // Bus consent (spec 2026-10-22 R7): details only for a non-redacted login; differs only for coordinators.
  consent: BusConsentView;
  droppedAt: string | null; droppedBy: string | null;
  droppedElsewhere: string | null; // L7 G2-12; null for a redacted ("My car only") login
  /** Review E11: on a bus with no home address saved — turning the bus off leaves them with no address. */
  noHome?: boolean;
}
export interface BusLeaderView { id: ID; name: string; gender: BusGender; inPool: boolean; prefGrades: number[] }
// Owner request: "Past riders" on the Tonight tab — people with a saved address who aren't on
// tonight's roster. addressId lets the SPA one-tap add them via the existing addRider path
// without re-entering the address; only the suburb is ever shown here (spec I2's rule).
export interface BusPastRiderView {
  studentId: ID | null; guestId: ID | null; addressId: ID | null; name: string; grade: number | null; gender: BusGender; suburb: string; // addressId null = consent form only (no saved address)
  consent: BusConsentView; // same chip as tonight's riders; details only for a full-view login (R7)
}
export interface BusRunView {
  run: { id: ID; serviceDate: string; version: number; readOnly: boolean;
         lastChangeBy: string | null; lastChangeAt: string | null;
         lockBy: string | null; lockUntil: string | null; undoUntil: string | null };
  vehicles: BusRunVehicleView[];
  riders: BusRiderView[];
  leaders: BusLeaderView[];
  availablePoolLeaderIds: ID[];
  fleet: BusVehicle[];
  canCoordinate: boolean;
  summary: { students: number; needCar: number; seatsLeft: number }; // BB-2, from the same lists as fillable
  driving: { carName: string; students: number } | null;             // BB-12: the caller's own running car, if any
  fillable: number;                  // FL-2: how many Needs-a-car students Fill would place now (0 = button disabled)
  busCharter: boolean;               // CB-3: false = kind:'bus' vehicles are hidden and their riders show in Needs a car
  pendingNewPeople: number | null;   // null unless oversight/admin
  pastRiders: BusPastRiderView[];    // [] unless bus:roster; the most recent 100 (saved address or a current matched consent form), by first name then last name
  // Task 10 (owner): leaders on a car this week (any running vehicle's leaderIds + own-car
  // ownerLeaderId), names+ids only, unscoped by grade/quad — feeds the "who are you" picker so
  // it can offer a leader outside the login's own scope. Sorted by name.
  onCarLeaders: { id: ID; name: string }[];
}
export interface BusSearchHit {
  kind: 'student' | 'guest'; id: ID; studentId?: ID; guestId?: ID; name: string; grade: number | null; gender: BusGender;
  // PM-4 / BB-3: the suburb of the newest home address ('' when none) and, for a recent rider, whole weeks since the last ride (min 1).
  // Never a street, a phone or an address list (S1 reads the one address through GET /bus/lift).
  suburb: string; rodeWeeks?: number;
  consent?: BusConsentView;
}
export interface MyCarView {
  vehicle: BusRunVehicleView | null;
  stops: (BusRiderView & { mobile: string | null; dnc: boolean })[]; // R1: dnc = DO NOT CONTACT student
  churchAddress: string;
  churchPlaceId: string;
  ownCarDraft: { car: BusOwnCar | null; riderIds: ID[] } | null;
  onCarLeaders: { id: ID; name: string }[]; // Task 10 — same list as BusRunView, for a picker rendered from myCar()
  // L7 car log: own car only. stale = riders on the car now differ from the saved snapshot.
  log: { loggedAt: string; loggedBy: string | null; savedAt: string; savedBy: string | null; note: string; stale: boolean } | null;
  warnings: (BusWarning & { note: string | null })[];   // live, with notes prefilled from the saved log
}
export interface PendingGuestView {
  id: ID; name: string; grade: number | null; phone: string | null; createdAt: string;
  // byPhone: true when the match came from the guest's phone matching the student's own mobile
  // or parent phone (ranked first, deduped against the name-based matches below).
  suggestions: { studentId: ID; name: string; grade: number | null; byPhone: boolean }[];
}

export interface BusGenerateResult {
  placed: number;                     // riders the solver put in a car
  unassigned: number;                 // riders with no car after this generate (incl. own-car-less, no-pin, pinned-unassigned)
  noAddressPin: number;               // riders never sent to Google because their address has no place ID
  routeMin: Record<ID, number>;       // run vehicle id → drive minutes from this solve (not persisted)
  // Task 7 (owner, replaces the old "lone girl" rule): non-pinned girl riders left Unassigned
  // because no running car currently has a female leader.
  noFemaleLeader: number;
}

export interface BusAnalysisRider { riderId: ID; name: string; stop: number; detourMin: number; detourPct: number; flagged: boolean }
export interface BusAnalysisCar { runVehicleId: ID; name: string; colourIndex: number; routeMin: number; riders: BusAnalysisRider[] } // riders: biggest detour first
export interface BusAnalysisView {
  version: number;                 // run version this was worked out for (SPA shows "changed since" when it moves)
  detourMin: number; detourPct: number;
  cars: BusAnalysisCar[];
  unassigned: number; longestMin: number; totalMin: number;
  setup?: 'church';                // VA-B1: no church set yet; cars is empty
}
export interface BusExtraCarsStop { name: string; suburb: string; arriveAt: string } // arriveAt = 'HH:mm' local
export interface BusExtraCarsCar {
  label: string; extra: boolean; riders: number; driveMinutes: number; finishAt: string; // finishAt = 'HH:mm' local
  stops: BusExtraCarsStop[];
}
/** SG-6 Suggest moves: single-student moves into an existing car, best first. Nothing is stored. */
export interface BusSuggestMove { riderId: ID; name: string; grade: number | null; fromCarId: ID; toCarId: ID; toCarName: string;
  savedMin: number; nearName: string; nearMin: number }
export interface BusSuggestView { version: number; moves: BusSuggestMove[]; unavailable?: true; reason?: string }
export interface BusExtraCarsView {
  count: number; seats: number;
  before: { longestMin: number; totalMin: number; unassigned: number };
  after: { longestMin: number; totalMin: number; unassigned: number };
  cars: BusExtraCarsCar[]; // Task 8: existing cars by name, hypothetical ones as "Extra car N" — the "after" solve's full breakdown
}

export interface BusHistoryNight {
  id: ID; date: string; riders: number; placed: number; unassigned: number; dropped: number; notRiding: number; noShow: number;
  cars: number; seats: number; leaders: string[]; guests: number; firstTime: number;
  trip: boolean; // BUS-1: weekday != service day (a Trip logging entry, not a bus night) — display only
  edits?: { at: string; by: string; detail: string }[];
}
export interface BusHistoryRide {
  runId: ID; date: string; riderId: ID; studentId: ID | null; guestId: ID | null; kind: 'student' | 'guest';
  name: string; grade: number | null; gender: BusGender; car: string | null; carColour: number | null; runVehicleId: ID | null;
  leaders: string[]; stop: number | null; address: string; suburb: string;
  droppedAt: string | null; droppedBy: string | null; addedBy: string; notRiding: boolean; noShow: boolean; note: string | null;
  droppedElsewhere: string | null; // L7 G2-12
}
export interface BusHistoryView { canEdit: boolean; nights: BusHistoryNight[]; rides: BusHistoryRide[]; logs: BusCarLogView[] } // L7 G2-9
