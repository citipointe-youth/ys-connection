// What the big list replies send the phone: the service rows without the fields no screen, export or test client reads
// (perf round item 4, 26 Dec 2026). Services still return them for server code. Used by the standalone route and /batch.
// Before removing another field, check public/index.html (including older cached copies) and every export.
import type { StudentView } from '../../services/student.service';
import type { AtRiskEntry } from '../../services/atrisk.service';
import type { SessionPoint, TrendsData } from '../../services/trends.service';

export const studentRows = (rows: StudentView[]) =>
  rows.map(({ createdAt, updatedAt, dataSource, atRiskStatus, grpMetWeeks, graduatedAt, ...row }) => (graduatedAt ? { ...row, graduatedAt } : row));

export const connectionRows = <T extends { assignedByRole: string; createdAt: string }>(rows: T[]) =>
  rows.map(({ assignedByRole, createdAt, ...row }) => row);

export const atRiskRows = (rows: AtRiskEntry[]) =>
  rows.map(({ svcRate, grpRate, prevSvcRate, prevGrpRate, svcTrend, grpTrend, ...row }) => row);

const points = (sessions: SessionPoint[]) => sessions.map(({ sessionId, ...point }) => point);
/** A copy: the trends service caches its result. */
export const trendsView = (t: TrendsData) => ({
  ...t,
  ministry: { ...t.ministry, sessions: points(t.ministry.sessions) },
  byQuad: t.byQuad.map((q) => ({ ...q, sessions: points(q.sessions) })),
  byGrade: t.byGrade.map((g) => ({ ...g, sessions: points(g.sessions) })),
});
