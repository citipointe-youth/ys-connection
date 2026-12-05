// L1 T12 (BK-X1, BK-?1 A, X5): one write guard for every write route whose target is a student, a leader or a cohort.
import type { Actor } from '../core/entities/user';
import { AppError } from '../core/errors/app-error';
import type { IStudentRepository, ILeaderRepository, IConnectionRepository, ISettingsRepository } from '../repositories/interfaces/entity-repositories';
import type { Route, WriteTarget, AuthedRequest } from '../api/http/types';
import { seesAll, cohortScoped, canAccessStudent, leaderInScope } from './access-control';

export type { WriteTarget };
export interface WriteScope { assert(actor: Actor, t: WriteTarget): Promise<void> }

const ids = (v: unknown[] | undefined): string[] => (v ?? []).filter((x): x is string => typeof x === 'string' && x !== '');
const refuse = (): never => { throw new AppError('OUT_OF_SCOPE', 'This is not in your group.', 403); };

export function makeWriteScope(deps: {
  students: Pick<IStudentRepository, 'findById'>; leaders: Pick<ILeaderRepository, 'findById'>;
  connections: Pick<IConnectionRepository, 'findByLeader'>; settings: Pick<ISettingsRepository, 'getSettings'>;
}): WriteScope {
  return {
    async assert(actor, t) {
      if (seesAll(actor)) return;
      const studentIds = ids(t.students), leaderIds = ids(t.leaders);
      if (!studentIds.length && !leaderIds.length && !t.cohort) return;
      const junior = actor.role === 'leader', scoped = cohortScoped(actor);
      if (!junior && !scoped) refuse(); // no other role writes a scoped target
      const structure = (await deps.settings.getSettings()).ministryConfig.structure;
      if (t.cohort) {
        // A missing or bad grade/gender is the service's 400; out-of-quad values are refused here.
        if (junior || !canAccessStudent(actor, typeof t.cohort.grade === 'number' ? t.cohort.grade : null, String(t.cohort.gender ?? ''), structure)) refuse();
      }
      if (studentIds.length) {
        const mine = junior ? new Set((await deps.connections.findByLeader(actor.leaderId ?? '')).map((c) => c.studentId)) : null;
        for (const id of studentIds) {
          const s = await deps.students.findById(id);
          if (!s) continue; // the service's 404 stands
          if (mine ? !mine.has(s.id) : !canAccessStudent(actor, s.grade, s.gender ?? '', structure)) refuse();
        }
      }
      for (const id of leaderIds) {
        const l = await deps.leaders.findById(id);
        if (l && !leaderInScope(actor, l, structure)) refuse(); // no ticks: IA-78 keeps leader writes quad-only
      }
    },
  };
}

/** Wraps every `target` route with the guard. Throws at startup when a write route is unclassed (S2). */
export function applyWriteGuard(routes: Route[], ws: WriteScope): Route[] {
  return routes.map((r) => {
    if (r.auth !== true || r.method === 'GET') return r;
    const sc = r.scope;
    if (!sc) throw new Error(`write route has no scope: ${r.method} ${r.path}`);
    if (!('target' in sc)) {
      if (!sc.why) throw new Error(`scope needs a why: ${r.method} ${r.path}`);
      return r;
    }
    const h = r.handler;
    return { ...r, handler: async (req: AuthedRequest) => { await ws.assert(req.ctx, sc.target(req)); return h(req); } };
  });
}
