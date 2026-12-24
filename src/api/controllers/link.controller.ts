// Elvanto link, leader + admin routes (spec 2026-10-12-elvanto-link-app-design.md §10.1). Thin: all logic in link.service.
// Writes go through /link/batch only (X14 / T-42: the single POST and DELETE /link/actions routes are gone).
import type { HttpRequest } from '../http/types';
import type { LinkService } from '../../services/link.service';
import type { IntakeService } from '../../services/link-intake.service';
import type { AutoRunService } from '../../services/auto-run.service';
import type { Actor } from '../../core/entities/user';
import { UnauthorizedError } from '../../core/errors/app-error';

const actor = (r: HttpRequest): Actor => { if (!r.ctx) throw new UnauthorizedError(); return r.ctx; };

export function makeLinkController(deps: { link: LinkService; intake?: IntakeService; autoRun?: Pick<AutoRunService, 'skip'> }) {
  const L = deps.link;
  const I = () => { if (!deps.intake) throw new UnauthorizedError(); return deps.intake; };
  return {
    // T4 (X19): admin Intakes + Consents
    intakeList: (r: HttpRequest) => I().list(actor(r), r.query),
    intakeRow: (r: HttpRequest) => I().row(actor(r), r.query),
    intakeRefresh: (r: HttpRequest) => I().refresh(actor(r), r.body),
    // CH-X4: the consent hub in one read (both modes, every date list, the snapshot, flows)
    hub: (r: HttpRequest) => I().hub(actor(r), r.query, { snapshot: () => L.consentSnapshot(actor(r)), flows: () => L.flows(actor(r)) }),
    autoRunSkip: (r: HttpRequest) => { if (!deps.autoRun) throw new UnauthorizedError(); return deps.autoRun.skip(actor(r), r.body); }, // auto run: the Skip button
    hubPick: (r: HttpRequest) => I().pickFor(actor(r), r.query), // auto run: the rows a bulk Save / Text / Record would take
    status: (r: HttpRequest) => L.status(actor(r)),
    checkin: (r: HttpRequest) => L.checkin(actor(r), r.query['serviceTime']),
    listActions: (r: HttpRequest) => L.listActions(actor(r), r.query),
    batch: (r: HttpRequest) => L.batch(actor(r), r.body),
    lifegroups: (r: HttpRequest) => L.lifegroups(actor(r), r.query),
    flows: (r: HttpRequest) => L.flows(actor(r)),
    consentLookup: (r: HttpRequest) => L.consentLookup(actor(r), r.query), // rev 6 (R2 b/c)
    consentSnapshot: (r: HttpRequest) => L.consentSnapshot(actor(r)), // rev 19
    consentSnapshotRefresh: (r: HttpRequest) => L.consentSnapshotRefresh(actor(r)),
    groupMembers: (r: HttpRequest) => L.groupMembers(actor(r), r.params['groupId']!, r.query),
    youth: (r: HttpRequest) => L.youth(actor(r), r.query),
    assignFlow: (r: HttpRequest) => L.assignFlow(actor(r), r.body),
    dismissFlow: (r: HttpRequest) => L.dismissFlow(actor(r), r.body),
    roster: (r: HttpRequest) => L.rosterForMatching(actor(r), r.query),
    tonight: (r: HttpRequest) => L.tonight(actor(r)),
    leadersMissing: (r: HttpRequest) => L.leadersMissing(actor(r)),
    declineLeader: (r: HttpRequest) => L.declineLeader(actor(r), r.params['personId']!, r.body),
    setMatch: (r: HttpRequest) => L.setMatch(actor(r), r.params['personId']!, r.body),
    createStudents: (r: HttpRequest) => L.createStudents(actor(r), r.body),
    resolveUnclear: (r: HttpRequest) => L.resolveUnclear(actor(r), r.params['id']!, r.body), // CY-A1
    recheckUnclear: (r: HttpRequest) => L.recheckUnclear(actor(r), r.params['id']!), // L7
    refreshRoster: (r: HttpRequest) => L.refreshRoster(actor(r), r.body), // rev 36
    setProfile: (r: HttpRequest) => L.setProfile(actor(r), r.body), // rev 36
    recheckState: (r: HttpRequest) => L.recheckState(actor(r), r.params['id']!), // L7
    log: (r: HttpRequest) => L.log(actor(r), r.query),
  };
}
