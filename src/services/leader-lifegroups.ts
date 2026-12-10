// Leaders Discipleship, Lifegroups tab (spec 6.3-6.10): the pure builder over plain arrays. No repository, no ID-check data.
import { z } from 'zod';
import { leaderQuads, lifegroupQuads, type StructureScope } from './access-control';
import type { LifegroupLeaderAttendance } from '../core/entities/attendance';
import type { Quad } from '../core/types/enums';

/** `?term=&group=` of GET /id-checks/lifegroups. Not strict: unknown keys are ignored, invalid values are a 400. */
export const LgQuery = z.object({
  term: z.enum(['current', 'previous']).default('current'),
  group: z.enum(['all', 'g79', 'b79', 'g1012', 'b1012']).default('all'),
});

export type LgLifegroup = { id: string; name: string; visiting: boolean; onRoll: number; weeksMet: number; attendedSum: number };
export type LgLeader = {
  leaderId: string; name: string; groups: Quad[]; visitor: boolean;
  cells: { lifegroupId: string; met: number; attended: number }[];
  overall: { met: number; attended: number }; missedInARow: number; flagged: boolean;
};
export type LgReply = { lifegroups: LgLifegroup[]; leaders: LgLeader[] };

export function buildLeaderLifegroups(input: {
  /** Already in the term window, active leaders only. */
  rows: LifegroupLeaderAttendance[];
  lifegroups: { id: string; name: string }[];
  /** The visitor pool: every active leader, each with working grades (connected-student grades unioned with Leader.grades). */
  leaders: { id: string; name: string; gender: string | null; grades: number[] }[];
  /** Ids of the caller's scoped roster (scopedActive). */
  own: ReadonlySet<string>;
  /** T11: when set (quad oversight), only these leaders count: rows, visitors, columns and footers alike. */
  allow?: ReadonlySet<string> | null;
  q: Quad | null;
  structure?: StructureScope;
}): LgReply {
  const { lifegroups, own, q, structure, allow } = input;
  const leaderById = new Map(input.leaders.map((l) => [l.id, l]));
  const groupById = new Map(lifegroups.map((g) => [g.id, g]));
  // I-1: with an allow list (quad oversight) every number, footers and columns included, comes from the allowed leaders only,
  // so an unticked leader's attendance never shows, not even as a footer count.
  const rows = input.rows.filter((r) => leaderById.has(r.leaderId) && groupById.has(r.lifegroupId) && (!allow || allow.has(r.leaderId)));

  // Every number first, from all (allowed) rows: the group filter only picks which rows and columns are shown.
  const byLeader = new Map<string, LifegroupLeaderAttendance[]>();
  const byGroup = new Map<string, LifegroupLeaderAttendance[]>();
  for (const r of rows) {
    (byLeader.get(r.leaderId) ?? byLeader.set(r.leaderId, []).get(r.leaderId)!).push(r);
    (byGroup.get(r.lifegroupId) ?? byGroup.set(r.lifegroupId, []).get(r.lifegroupId)!).push(r);
  }
  // T16: a group the leader attended 0 weeks this term (a stale roll entry) is no cell and no part of Overall or the streak;
  // footers still count it. A leader who attended nothing anywhere keeps every group, so the misses still show.
  const stats = (lid: string) => {
    const all = byLeader.get(lid)!;
    const went = new Set(all.filter((r) => r.attended).map((r) => r.lifegroupId));
    const rs = went.size ? all.filter((r) => went.has(r.lifegroupId)) : all;
    const cellMap = new Map<string, { lifegroupId: string; met: number; attended: number }>();
    const weekAtt = new Map<string, boolean>(); // each week once, however many groups met
    for (const r of rs) {
      const c = cellMap.get(r.lifegroupId) ?? { lifegroupId: r.lifegroupId, met: 0, attended: 0 };
      c.met++; if (r.attended) c.attended++;
      cellMap.set(r.lifegroupId, c);
      weekAtt.set(r.weekStart, (weekAtt.get(r.weekStart) ?? false) || r.attended);
    }
    let n = 0;
    for (const w of [...weekAtt.keys()].sort().reverse()) { if (weekAtt.get(w)) break; n++; } // newest first, ISO dates sort lexically
    return { cellMap, overall: { met: weekAtt.size, attended: [...weekAtt.values()].filter(Boolean).length }, missedInARow: n };
  };
  const foot = (gid: string) => {
    const rs = byGroup.get(gid) ?? [];
    return {
      onRoll: new Set(rs.map((r) => r.leaderId)).size,
      // ponytail: a week where no leader had a mark cannot be counted, so avg-at-meeting reads high for such a group; needs youth week rows to fix
      weeksMet: new Set(rs.map((r) => r.weekStart)).size,
      attendedSum: rs.filter((r) => r.attended).length,
    };
  };

  let leaderIds: string[], visitorIds = new Set<string>();
  let columns: { id: string; visiting: boolean }[];
  const attendedIn = (lid: string, gids: ReadonlySet<string>) => (byLeader.get(lid) ?? []).some((r) => r.attended && gids.has(r.lifegroupId));
  if (!q) {
    leaderIds = [...byLeader.keys()];
    columns = [...byGroup.keys()].map((id) => ({ id, visiting: false }));
  } else {
    const groupCols = new Set(lifegroups.filter((g) => byGroup.has(g.id) && lifegroupQuads(g.name, structure).includes(q)).map((g) => g.id));
    const ownIds = [...byLeader.keys()].filter((lid) => own.has(lid) && leaderQuads(leaderById.get(lid)!, structure).includes(q));
    const ownSet = new Set(ownIds);
    // the pool is NOT narrowed by scope: for quad oversight every visitor is out of scope by definition
    const visitors = [...byLeader.keys()].filter((lid) => !ownSet.has(lid) && attendedIn(lid, groupCols));
    visitorIds = new Set(visitors);
    leaderIds = [...ownIds, ...visitors];
    const visited = new Set<string>();
    for (const lid of leaderIds) for (const r of byLeader.get(lid)!) if (r.attended && !groupCols.has(r.lifegroupId)) visited.add(r.lifegroupId);
    columns = [...groupCols].map((id) => ({ id, visiting: false })).concat([...visited].map((id) => ({ id, visiting: true })));
  }
  const colIds = new Set(columns.map((c) => c.id));
  const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

  return {
    lifegroups: columns.map((c) => ({ id: c.id, name: groupById.get(c.id)!.name, visiting: c.visiting, ...foot(c.id) })).sort(byName),
    leaders: leaderIds.map((lid): LgLeader => {
      const l = leaderById.get(lid)!, s = stats(lid);
      return {
        leaderId: lid, name: l.name, groups: leaderQuads(l, structure), visitor: visitorIds.has(lid),
        cells: [...s.cellMap.values()].filter((c) => colIds.has(c.lifegroupId)),
        overall: s.overall, missedInARow: s.missedInARow, flagged: s.missedInARow >= 3,
      };
    }).sort(byName),
  };
}
