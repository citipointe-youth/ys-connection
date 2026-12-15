// L5 (G1): the new person record (migration 0065). No phone, DOB, address, school, medical or parent field, ever (G1-5).
// Derived state, never stored: early (sentAt null, not expired), expired, sent (sentAt set, no student), matched (studentId set).
export type NewPersonGender = 'male' | 'female' | null; // the student enum (step-6 thermo #2); m/f only at the HTTP edge

export interface NewPerson {
  id: string;                 // the New person requestId
  firstName: string | null;   // nulled on match, and 30 days after sentAt when never matched
  lastName?: string | null;   // 0074: the Home list shows the full name until the match; nulled with firstName; absent on older rows
  grade: number;
  gender: NewPersonGender;    // null = both quads of the bracket (G1-1)
  nameKey: string | null;     // sha256 hex of the folded first + last name (L5-1); nulled with firstName
  createdBy: string;          // login id
  createdAt: string;
  sentAt: string | null;      // null = early form, not finished yet
  personId: string | null;    // link_roster person id, once found
  studentId: string | null;
  matchedAt: string | null;
  returning: boolean;         // G1-12
  nudgedAt: string | null;    // G1-9
}

export interface NewPersonLeader {
  newPersonId: string;
  leaderId: string;
  how: 'accept' | 'assign' | 'pick'; // pick = End of night (0074): carried to the flow row, connected after a second service
  byUser: string;             // the login that tapped
  byRole: string;             // becomes connections.assigned_by_role at hand-over
  createdAt: string;
  letGoAt: string | null;     // set = let go; a new accept clears it
  connectedAt: string | null; // set when the hand-over made the connections row; PAIR_KEPT = a pick closed on a pair it did not make
  flowAt?: string | null;     // 0074: a pick's one hand-over to link_flow_assign
}
/** A pick's connectedAt when the pair was already there: closed, and letting go leaves the pair alone. */
export const PAIR_KEPT = '1970-01-01T00:00:00.000Z';
/** A pick's flowAt once somebody changed or cleared its assignee by hand: still carried (the Friday push reads it), never assigned again. */
export const FLOW_OVERRIDDEN = PAIR_KEPT;

/** The fields patch() may change. */
export type NewPersonPatch = Partial<Pick<NewPerson, 'personId' | 'studentId' | 'matchedAt' | 'returning' | 'firstName' | 'lastName' | 'nameKey' | 'nudgedAt'>>;
export type NewPersonLeaderPatch = Partial<Pick<NewPersonLeader, 'letGoAt' | 'connectedAt' | 'flowAt'>>;
