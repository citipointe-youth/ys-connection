import type { ID, ISODateString } from '../types/common';

// A single service session (weekly gathering)
export interface ServiceSession {
  id: ID;
  // null once its originating import-history row has been cleared (the FK is
  // ON DELETE SET NULL) — the session data itself is retained. Set at import time.
  importId: string | null;
  sessionDate: string;
  sessionName: string;
  isRegular: boolean;
  isValid: boolean;
  totalAttendance: number;
  sortOrder: number;
  createdAt: ISODateString;
}

// A single service attendance record
export interface ServiceAttendance {
  studentId: string;
  sessionId: string;
  attended: boolean;
}

// A lifegroup / small group definition
export interface Lifegroup {
  id: ID;
  fullName: string;
  shortName: string;
  grade: number | null;
  gender: string | null;
  quad?: string | null; // 0047: a Junior/Senior-named group (grade null) belongs to this leader quad
  createdAt: ISODateString;
  elvantoGroupId?: string | null;
}

export interface LifegroupRollRow { lifegroupId: string; nameKey: string }

// A weekly lifegroup meeting
export interface LifegroupWeek {
  id: ID;
  // null once its originating import-history row has been cleared (the FK is
  // ON DELETE SET NULL) — the week data itself is retained. Set at import time.
  importId: string | null;
  weekNum: number;
  weekKey: string;
  weekStart: string;
  weekEnd: string | null;
}

// A lifegroup attendance record
export interface LifegroupAttendance {
  studentId: string;
  weekId: string;
  lifegroupId: string;
  groupMet: boolean;
  attended: boolean;
}

// Import record
/** What an import answered. Numbers only: this is saved and sent back, so never a name. */
export interface ImportOutcome { counts: Record<string, number>; skipped: number; collisions: number }

export interface ImportRecord {
  id: ID;
  type: 'service' | 'lifegroup';
  filename: string;
  fileHash: string;
  rowCount: number;
  sessionsAdded: number;
  studentsAdded: number;
  studentsUpdated: number;
  status: 'ok' | 'error';
  errorMessage: string | null;
  importedAt: ISODateString;
  importedBy: string;
  result?: ImportOutcome | null; // 0081; null on an older record
}

// A leader's mark for one lifegroup week, from the group report (Leaders Discipleship, spec §6.2).
export interface LifegroupLeaderAttendance {
  leaderId: string;
  lifegroupId: string;
  weekStart: string;
  attended: boolean;
}
