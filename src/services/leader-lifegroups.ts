// Leaders Discipleship, Lifegroups tab (spec 6.3-6.10): the pure builder over plain arrays. No repository, no ID-check data.
import { z } from 'zod';
import { leaderQuads, lifegroupQuads, normGender, quadGenderOf, type StructureScope } from './access-control';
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
  leaders: { id: string; name: string; gender: string | null; grades: number[]; /** Quads a Student leader account was given. */ assigned?: readonly string[] }[];
  /** Quad oversight: the leaders ticked for it are listed too, even outside its quad. */
  ticked?: ReadonlySet<string> | null;
  q: Quad | null;
  structure?: StructureScope;
}): LgReply {
  const { lifegroups, q, structure, ticked } = input;
  const leaderById = new Map(input.leaders.map((l) => [l.id, l]));
  const groupById = new Map(lifegroups.map((g) => [g.id, g]));
  // Operator 2026-12-10: footers count every leader in the group, so every row counts (the I-1 tick-only footers are gone).
  const rows = input.rows.filter((r) => leaderById.has(r.leaderId) && groupById.has(r.lifegroupId));

  // Every number first, from all (allowed) rows: the group filter only picks which rows and columns are shown.
  const byLeader = new Map<string, LifegroupLeaderAttendance[]>();
  const byGroup = new Map<string, LifegroupLeaderAttendance[]>();
  for (const r of rows) {
    (byLeader.get(r.leaderId) ?? byLeader.set(r.leaderId, []).get(r.leaderId)!).push(r);
    (byGroup.get(r.lifegroupId) ?? byGroup.set(r.lifegroupId, []).get(r.lifegroupId)!).push(r);
  }
  // Operator 2026-12-10 (replaces T16): every group a leader is on the roll of this term is a cell and counts in Overall, 0 weeks included.
  const stats = (lid: string) => {
    const rs = byLeader.get(lid)!;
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
  if (!q) {
    leaderIds = [...byLeader.keys()];
    columns = [...byGroup.keys()].map((id) => ({ id, visiting: false }));
  } else {
    // Operator 2026-12-10. Listed = every leader of the quad (by grades/students, or on the roll of one of its groups with its gender:
    // a leader with no students yet) plus quad oversight's ticked leaders. Columns = the quad's groups plus every group a listed leader
    // is in (grey). Anyone else on those groups' rolls is a grey row at the bottom (visitor), so the footers add up.
    const quadGroups = new Set(lifegroups.filter((g) => byGroup.has(g.id) && lifegroupQuads(g.name, structure).includes(q)).map((g) => g.id));
    const listed = [...byLeader.keys()].filter((lid) => {
      const l = leaderById.get(lid)!;
      return ticked?.has(lid) || leaderQuads(l, structure, l.assigned).includes(q)
        || (normGender(l.gender) === quadGenderOf(q) && byLeader.get(lid)!.some((r) => quadGroups.has(r.lifegroupId)));
    });
    const colSet = new Set(quadGroups);
    for (const lid of listed) for (const r of byLeader.get(lid)!) colSet.add(r.lifegroupId);
    const listedSet = new Set(listed);
    const outside = [...byLeader.keys()].filter((lid) => !listedSet.has(lid) && byLeader.get(lid)!.some((r) => colSet.has(r.lifegroupId)));
    visitorIds = new Set(outside);
    leaderIds = [...listed, ...outside];
    columns = [...colSet].map((id) => ({ id, visiting: !quadGroups.has(id) }));
  }
  const colIds = new Set(columns.map((c) => c.id));
  const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

  return {
    lifegroups: columns.map((c) => ({ id: c.id, name: groupById.get(c.id)!.name, visiting: c.visiting, ...foot(c.id) })).sort(byName),
    leaders: leaderIds.map((lid): LgLeader => {
      const l = leaderById.get(lid)!, s = stats(lid);
      return {
        leaderId: lid, name: l.name, groups: leaderQuads(l, structure, l.assigned), visitor: visitorIds.has(lid),
        cells: [...s.cellMap.values()].filter((c) => colIds.has(c.lifegroupId)),
        overall: s.overall, missedInARow: s.missedInARow, flagged: s.missedInARow >= 3,
      };
    }).sort((a, b) => Number(a.visitor) - Number(b.visitor) || byName(a, b)),
  };
}
