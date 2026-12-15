// L5 T5/T6: the new person service (create on Send, early form, notify, discard, expiry; accept, let go, assign).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { makeNewPersonService } from '../services/new-person.service';
import { nameKeyHash } from '../services/new-person-rules';
import { InMemoryNewPersonRepository } from '../repositories/in-memory/new-person.repository';
import { InMemoryConnectionRepository, InMemoryLeaderRepository, InMemoryNoticeRepository, InMemorySettingsRepository, InMemoryStudentRepository, InMemoryUserRepository, InMemoryServiceSessionRepository } from '../repositories/in-memory';
import { makeDnc } from '../services/dnc';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { RateLimiter } from '../utils/rate-limiter';
import type { Actor } from '../core/entities/user';
import type { Leader } from '../core/entities/leader';

const ID = '00000000-0000-4000-8000-00000000000a', ID2 = '00000000-0000-4000-8000-00000000000b';
const NOW = new Date('2026-12-04T09:00:00Z'); // Fri 19:00 Brisbane
const QG79: Actor = { id: 'u-qg79', role: 'quad', displayName: 'Q', grade: null, quad: 'g79' };
const QB79: Actor = { id: 'u-qb79', role: 'quad', displayName: 'Q', grade: null, quad: 'b79' };
const OG79: Actor = { id: 'u-og79', role: 'oversight', displayName: 'O', grade: null, quad: 'g79' };
const OB79: Actor = { id: 'u-ob79', role: 'oversight', displayName: 'O', grade: null, quad: 'b79' };
const OALL: Actor = { id: 'u-oall', role: 'oversight', displayName: 'O', grade: null, quad: null };
const ADMIN: Actor = { id: 'u-admin', role: 'admin', displayName: 'A', grade: null, quad: null };
const JR: Actor = { id: 'u-jr', role: 'leader', displayName: 'J', grade: null, quad: null, leaderId: 'L1' } as Actor;
const leader = (id: string, o: Partial<Leader> = {}): Leader => ({ id, fullName: `Sam ${id}`, gender: 'female', grades: [7, 8, 9], active: true,
  createdByGrade: null, smsTemplate: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...o } as Leader);
const SENT = { id: ID, firstName: 'Avery', lastName: 'Sample', grade: 8, gender: 'f' as const, by: QG79.id };

async function setup(mods: Record<string, unknown> = {}, o: { limiter?: RateLimiter; now?: () => Date } = {}) {
  const settings = new InMemorySettingsRepository();
  await settings.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, newPersonFollowUp: 'claims', newYouthForms: 'on', newPersonEarly: 'on', notices: 'on', ...mods } } } as any);
  const repo = new InMemoryNewPersonRepository(), notices = new InMemoryNoticeRepository(), leaders = new InMemoryLeaderRepository();
  const connections = new InMemoryConnectionRepository();
  for (const l of [leader('L1'), leader('L2'), leader('L3'), leader('LB', { gender: 'male' }), leader('LS', { grades: [11, 12] }), leader('LX', { active: false })]) await leaders.save(l);
  const alerts = { run: vi.fn(async () => ({})) };
  const errorLog = { record: vi.fn(async () => {}) };
  let t = NOW;
  const students = new InMemoryStudentRepository(), link = new InMemoryLinkRepository(), users = new InMemoryUserRepository();
  const sessions = new InMemoryServiceSessionRepository();
  const dnc = makeDnc({ link, students, settings, newPeople: { waitingStudentIds: async () => new Set(await repo.matchedStudentIds()) } });
  const svc = makeNewPersonService({ repo, settings, leaders, connections, notices, alerts, errorLog, students, link, users, dnc, serviceSessions: sessions, serviceAttendance: { lastAttended: async () => new Map() },
    limiter: o.limiter ?? new RateLimiter(60, 3_600_000), now: o.now ?? (() => t) });
  return { svc, repo, notices, alerts, errorLog, connections, students, link, users, dnc, sessions, settings, setNow: (d: Date) => { t = d; } };
}
const feed = async (n: InMemoryNoticeRepository, kind?: string) => (await n.findSince('2000-01-01')).filter((x) => !kind || x.kind === kind);

afterEach(() => { vi.useRealTimers(); });

describe('L5 T5 onSent / notify', () => {
  it('onSent creates a sent record with name_key and one newp row', async () => {
    const { svc, repo, notices, alerts } = await setup();
    await svc.onSent(SENT);
    expect(await repo.findById(ID)).toMatchObject({ sentAt: NOW.toISOString(), nameKey: nameKeyHash('Avery', 'Sample'), createdBy: QG79.id, grade: 8, gender: 'female' }); // step-6 thermo #2: stored as the student enum
    const rows = await feed(notices, 'newp');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: ID, ref: ID, recipients: ['g79'], title: 'New person', body: 'Avery, Grade 8' });
    expect(alerts.run).toHaveBeenCalledWith(NOW, ['newp']);
  });

  it('early then onSent with the same id: one row, sent_at set, name_key filled, no second newp row', async () => {
    const { svc, repo, notices } = await setup();
    await svc.early(QG79, { requestId: ID, firstName: 'Avery', grade: 8, gender: 'f' });
    expect(await repo.findById(ID)).toMatchObject({ sentAt: null, nameKey: null });
    await svc.onSent(SENT);
    expect(await repo.findById(ID)).toMatchObject({ sentAt: NOW.toISOString(), nameKey: nameKeyHash('Avery', 'Sample') });
    expect(await feed(notices, 'newp')).toHaveLength(1);
  });

  it('a changed gender updates recipients in place', async () => {
    const { svc, notices } = await setup();
    await svc.early(QG79, { requestId: ID, firstName: 'Avery', grade: 8, gender: 'f' });
    await svc.onSent({ ...SENT, gender: 'm', grade: 9 });
    const rows = await feed(notices, 'newp');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ recipients: ['b79'], body: 'Avery, Grade 9' });
  });

  it('feed rows with Notices off: the newp row is written', async () => {
    const { svc, notices } = await setup({ notices: 'off' });
    await svc.onSent(SENT);
    expect(await feed(notices, 'newp')).toHaveLength(1);
  });

  it('a grade outside both bands writes no row', async () => {
    const { svc, notices } = await setup({}, {});
    await svc.onSent({ ...SENT, grade: 6 });
    expect(await feed(notices)).toHaveLength(0);
  });

  it('slow alerts.run does not hold Send past 2 s', async () => {
    vi.useFakeTimers();
    const { svc, alerts } = await setup();
    alerts.run.mockImplementation(() => new Promise(() => {}));
    let done = false;
    const p = svc.onSent(SENT).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(1999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(done).toBe(true);
  });

  it('onSent never throws', async () => {
    const { svc, repo, errorLog } = await setup();
    repo.upsert = async () => { throw new Error('db down'); };
    await expect(svc.onSent(SENT)).resolves.toBeUndefined();
    expect(errorLog.record).toHaveBeenCalledWith({ category: 'server', code: 'NEWP_RECORD_FAILED', route: 'new-youth', count: 1 });
  });

  it('a failed alerts.run is not an error', async () => {
    const { svc, alerts, repo } = await setup();
    alerts.run.mockRejectedValue(new Error('push down'));
    await expect(svc.onSent(SENT)).resolves.toBeUndefined();
    expect(await repo.findById(ID)).not.toBeNull();
  });
});

describe('L5 T5 early', () => {
  const body = { requestId: ID, firstName: 'Avery', grade: 8, gender: 'f' };
  it('early off = 404', async () => {
    const { svc } = await setup({ newPersonEarly: 'off' });
    await expect(svc.early(QG79, body)).rejects.toMatchObject({ statusCode: 404 });
  });
  it('New person off = 404', async () => {
    const { svc } = await setup({ newYouthForms: 'off' });
    await expect(svc.early(QG79, body)).rejects.toMatchObject({ statusCode: 404 });
  });
  it('early limiter 429', async () => {
    const { svc } = await setup({}, { limiter: new RateLimiter(1, 3_600_000) });
    await svc.early(QG79, body);
    await expect(svc.early(QG79, { ...body, requestId: ID2 })).rejects.toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' });
  });
  it('early grade outside range 400', async () => {
    const { svc } = await setup();
    await expect(svc.early(QG79, { ...body, grade: 13 })).rejects.toMatchObject({ statusCode: 400 });
  });
  it('early whitespace first name 400', async () => {
    const { svc } = await setup();
    await expect(svc.early(QG79, { ...body, firstName: '   ' })).rejects.toMatchObject({ statusCode: 400 });
  });
  it('early bad request id 400', async () => {
    const { svc } = await setup();
    await expect(svc.early(QG79, { ...body, requestId: 'x' })).rejects.toMatchObject({ statusCode: 400 });
  });
  it('early after the Send leaves the sent record alone', async () => {
    const { svc, repo } = await setup();
    await svc.onSent(SENT);
    await svc.early(QG79, body);
    expect((await repo.findById(ID))!.sentAt).toBe(NOW.toISOString());
  });
});

describe('L5 T5 discard and expiry', () => {
  async function earlyWithAcceptors() {
    const s = await setup();
    await s.svc.early(QG79, { requestId: ID, firstName: 'Avery', grade: 8, gender: 'f' });
    await s.repo.saveLeader({ newPersonId: ID, leaderId: 'L1', how: 'accept', byUser: QG79.id, byRole: 'quad', createdAt: NOW.toISOString(), letGoAt: null, connectedAt: null });
    await s.repo.saveLeader({ newPersonId: ID, leaderId: 'L2', how: 'accept', byUser: QG79.id, byRole: 'quad', createdAt: NOW.toISOString(), letGoAt: null, connectedAt: null });
    await s.repo.saveLeader({ newPersonId: ID, leaderId: 'L3', how: 'accept', byUser: QG79.id, byRole: 'quad', createdAt: NOW.toISOString(), letGoAt: NOW.toISOString(), connectedAt: null });
    return s;
  }
  it('discard by creator while early: one newp_unfinished row per live leader row (ref = id, no name), newp rows deleted, record gone', async () => {
    const { svc, repo, notices } = await earlyWithAcceptors();
    await svc.discard(QG79, ID);
    const un = await feed(notices, 'newp_unfinished');
    expect(un.map((n) => n.toLeaderId).sort()).toEqual(['L1', 'L2']);
    expect(un[0]).toMatchObject({ ref: ID, recipients: [], title: 'Form not finished', body: 'Grade 8: check with the host.' }); // IA-114, H2
    expect(await feed(notices, 'newp')).toHaveLength(0);
    expect(await repo.findById(ID)).toBeNull();
  });
  it('discard by another login = 404', async () => {
    const { svc } = await earlyWithAcceptors();
    await expect(svc.discard(OG79, ID)).rejects.toMatchObject({ statusCode: 404 });
  });
  it('discard a sent record = 404', async () => {
    const { svc } = await setup();
    await svc.onSent(SENT);
    await expect(svc.discard(QG79, ID)).rejects.toMatchObject({ statusCode: 404 });
  });
  it('expireEarly at 00:00 Brisbane does the same for every expired early record; returns the count', async () => {
    const { svc, repo, notices } = await earlyWithAcceptors();
    await svc.onSent({ ...SENT, id: ID2 });
    expect(await svc.expireEarly(new Date('2026-12-04T13:59:00Z'))).toBe(0);
    expect(await svc.expireEarly(new Date('2026-12-04T14:00:00Z'))).toBe(1);
    expect(await repo.findById(ID)).toBeNull();
    expect(await repo.findById(ID2)).not.toBeNull();
    expect((await feed(notices, 'newp_unfinished')).map((n) => n.toLeaderId).sort()).toEqual(['L1', 'L2']);
  });
  it('Send after midnight revives an expired early row', async () => {
    const s = await setup();
    await s.svc.early(QG79, { requestId: ID, firstName: 'Avery', grade: 8, gender: 'f' });
    s.setNow(new Date('2026-12-04T15:00:00Z'));
    await s.svc.onSent(SENT);
    expect(await s.repo.findById(ID)).toMatchObject({ sentAt: '2026-12-04T15:00:00.000Z' });
    expect(await s.svc.expireEarly(new Date('2026-12-04T15:00:00Z'))).toBe(0);
  });
});

describe('L5 T6 accept, let go, assign', () => {
  async function sent(mods: Record<string, unknown> = {}) {
    const s = await setup(mods);
    await s.svc.onSent(SENT); // g79 record
    s.alerts.run.mockClear();
    return s;
  }
  it('accept by two leaders: both live, card onWay oldest first', async () => {
    const { svc, setNow } = await sent();
    await svc.accept(QG79, ID, { leaderId: 'L1' });
    setNow(new Date(NOW.getTime() + 60_000));
    const card = await svc.accept(OG79, ID, { leaderId: 'L2' });
    expect(card).toMatchObject({ id: ID, firstName: 'Avery', grade: 8, quads: ['g79'], state: 'sent', returning: false });
    expect(card.onWay).toEqual([{ leaderId: 'L1', name: 'Sam L1', how: 'accept' }, { leaderId: 'L2', name: 'Sam L2', how: 'accept' }]);
  });
  it('no feed row and no alerts.run on accept', async () => {
    const { svc, notices, alerts } = await sent();
    const before = (await feed(notices)).length;
    await svc.accept(QG79, ID, { leaderId: 'L1' });
    expect(await feed(notices)).toHaveLength(before);
    expect(alerts.run).not.toHaveBeenCalled();
  });
  it('accept by a quad login of another quad = 404; unknown id = 404', async () => {
    const { svc } = await sent();
    await expect(svc.accept(QB79, ID, { leaderId: 'LB' })).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.accept(QG79, ID2, { leaderId: 'L1' })).rejects.toMatchObject({ statusCode: 404 });
  });
  it('accept with an out-of-scope or inactive leader = 403; admin cannot accept (403)', async () => {
    const { svc } = await sent();
    for (const l of ['LB', 'LS', 'LX', 'nope']) await expect(svc.accept(QG79, ID, { leaderId: l })).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.accept(ADMIN, ID, { leaderId: 'L1' })).rejects.toMatchObject({ statusCode: 403 });
  });
  it('accept with no leader id = 400', async () => {
    const { svc } = await sent();
    await expect(svc.accept(QG79, ID, {})).rejects.toMatchObject({ statusCode: 400 });
  });
  it('accept on expired = 404', async () => {
    const s = await setup();
    await s.svc.early(QG79, { requestId: ID, firstName: 'Avery', grade: 8, gender: 'f' });
    s.setNow(new Date('2026-12-04T14:00:00Z'));
    await expect(s.svc.accept(QG79, ID, { leaderId: 'L1' })).rejects.toMatchObject({ statusCode: 404 });
  });
  it('New person off = 404', async () => {
    const off = await setup({ newYouthForms: 'off' });
    await off.svc.onSent(SENT);
    await expect(off.svc.accept(QG79, ID, { leaderId: 'L1' })).rejects.toMatchObject({ statusCode: 404 });
  });
  it('let go sets let_go_at, writes nothing, re-notifies nobody', async () => {
    const { svc, repo, notices, alerts } = await sent();
    await svc.accept(QG79, ID, { leaderId: 'L1' });
    const before = (await feed(notices)).length;
    const card = await svc.letGo(QG79, ID, { leaderId: 'L1' });
    expect(card.onWay).toEqual([]);
    expect((await repo.leadersOf([ID]))[0]!.letGoAt).toBe(NOW.toISOString());
    expect(await feed(notices)).toHaveLength(before);
    expect(alerts.run).not.toHaveBeenCalled();
    await expect(svc.letGo(QG79, ID, { leaderId: 'L1' })).rejects.toMatchObject({ statusCode: 404 }); // no live row
  });
  it('accept after let go makes the row live again', async () => {
    const { svc } = await sent();
    await svc.accept(QG79, ID, { leaderId: 'L1' });
    await svc.letGo(QG79, ID, { leaderId: 'L1' });
    expect((await svc.accept(QG79, ID, { leaderId: 'L1' })).onWay).toHaveLength(1);
  });
  it('let go removes the connection only when connected_at is set; a pre-existing pair stays', async () => {
    const { svc, repo, connections } = await sent();
    await svc.accept(QG79, ID, { leaderId: 'L1' });
    await svc.accept(QG79, ID, { leaderId: 'L2' });
    await repo.patch(ID, { studentId: 'S1', matchedAt: NOW.toISOString() });
    await repo.patchLeader(ID, 'L1', { connectedAt: NOW.toISOString() });
    for (const l of ['L1', 'L2']) await connections.save({ id: `c-${l}`, studentId: 'S1', leaderId: l, assignedByRole: 'quad', createdAt: NOW.toISOString() });
    await svc.letGo(QG79, ID, { leaderId: 'L1' });
    await svc.letGo(QG79, ID, { leaderId: 'L2' });
    expect(await connections.findByStudentAndLeader('S1', 'L1')).toBeNull();
    expect(await connections.findByStudentAndLeader('S1', 'L2')).not.toBeNull();
  });
  it('assign: admin, all-quad oversight, own-quad oversight ok; other-quad oversight 404; quad login 403; junior leader 403', async () => {
    const { svc } = await sent();
    expect((await svc.assign(ADMIN, ID, { leaderId: 'L1' })).onWay).toEqual([{ leaderId: 'L1', name: 'Sam L1', how: 'assign' }]);
    expect((await svc.assign(OALL, ID, { leaderId: 'L2' })).onWay).toHaveLength(2);
    expect((await svc.assign(OG79, ID, { leaderId: 'L3' })).onWay).toHaveLength(3);
    await expect(svc.assign(OB79, ID, { leaderId: 'L1' })).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.assign(QG79, ID, { leaderId: 'L1' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.assign(JR, ID, { leaderId: 'L1' })).rejects.toMatchObject({ statusCode: 403 });
  });
  it('assign a leader who fails assignable = 400', async () => {
    const { svc } = await sent();
    for (const l of ['LB', 'LS', 'LX', 'nope']) await expect(svc.assign(ADMIN, ID, { leaderId: l })).rejects.toMatchObject({ statusCode: 400 });
  });
  it('assign twice: one newp_assign row, pushed once per assign write', async () => {
    const { svc, notices, alerts } = await sent();
    await svc.assign(ADMIN, ID, { leaderId: 'L1' });
    await svc.assign(ADMIN, ID, { leaderId: 'L1' });
    const rows = await feed(notices, 'newp_assign');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ toLeaderId: 'L1', key: ID, ref: ID, title: 'New person for you', body: 'Avery, Grade 8' });
    expect(alerts.run).toHaveBeenCalledTimes(1);
    expect(alerts.run).toHaveBeenCalledWith(NOW, ['newp_assign']);
  });
  it('assign a leader who already accepted: no change, no feed row', async () => {
    const { svc, notices } = await sent();
    await svc.accept(QG79, ID, { leaderId: 'L1' });
    expect((await svc.assign(ADMIN, ID, { leaderId: 'L1' })).onWay).toEqual([{ leaderId: 'L1', name: 'Sam L1', how: 'accept' }]);
    expect(await feed(notices, 'newp_assign')).toHaveLength(0);
  });
});

describe('L5 T8 housekeeping and nudge data', () => {
  const DAY = 86_400_000;
  const rec = (id: string, o: Record<string, unknown> = {}) => ({ id, firstName: 'Avery', grade: 8, gender: 'female' as const, nameKey: 'k', createdBy: QG79.id,
    createdAt: NOW.toISOString(), sentAt: NOW.toISOString(), personId: null, studentId: null, matchedAt: null, returning: false, nudgedAt: null, ...o });
  const at = (ms: number) => new Date(NOW.getTime() + ms);

  it('close at 30 days nulls first_name and name_key of a sent unmatched record, not a 29-day one', async () => {
    const h = await setup();
    await h.repo.upsert(rec(ID, { sentAt: at(-30 * DAY - 1000).toISOString() }));
    await h.repo.upsert(rec(ID2, { sentAt: at(-29 * DAY).toISOString() }));
    expect(await h.svc.closeUnmatched(NOW)).toBe(1);
    expect(await h.repo.findById(ID)).toMatchObject({ firstName: null, nameKey: null });
    expect(await h.repo.findById(ID2)).toMatchObject({ firstName: 'Avery', nameKey: 'k' });
    expect(await h.svc.closeUnmatched(NOW)).toBe(0);
  });

  it('review S1: a person-found record past 30 days still gets its student step and hand-over on the next rematch', async () => {
    const h = await setup();
    const P = '00000000-0000-4000-8000-000000000101', S = '00000000-0000-4000-8000-000000000201';
    await h.repo.upsert(rec(ID, { sentAt: at(-31 * DAY).toISOString(), createdAt: at(-31 * DAY).toISOString(), personId: P }));
    await h.repo.saveLeader({ newPersonId: ID, leaderId: 'L1', how: 'accept', byUser: QG79.id, byRole: 'quad', createdAt: NOW.toISOString(), letGoAt: null, connectedAt: null });
    await h.svc.closeUnmatched(NOW);
    await h.link.replaceMirror('roster', [{ personId: P, firstName: 'Avery', lastName: 'Sample', gender: 'female', grade: 8, kind: 'student' }],
      { takenAt: NOW.toISOString(), consoleId: '00000000-0000-4000-8000-000000000601' } as never);
    await h.students.save({ id: S, firstName: 'Avery', lastName: 'Sample', gender: 'female', grade: 8, createdAt: NOW.toISOString() } as never);
    await h.link.setMatches([{ personId: P, studentId: S, match: 'manual' }]);
    await h.svc.rematch();
    expect(await h.repo.findById(ID)).toMatchObject({ studentId: S });
    expect(await h.connections.findByStudentAndLeader(S, 'L1')).not.toBeNull();
  });

  it('400-day purge: deletes a returning record; keeps a matched record whose student reads waiting; deletes it once a mark is there', async () => {
    const state = { s: 'waiting' };
    const repo = new InMemoryNewPersonRepository();
    const settings = new InMemorySettingsRepository(); await settings.init();
    const svc = makeNewPersonService({ repo, settings, leaders: new InMemoryLeaderRepository(), connections: new InMemoryConnectionRepository(),
      students: new InMemoryStudentRepository(), link: new InMemoryLinkRepository(), users: new InMemoryUserRepository(),
      dnc: { contact: async () => ({ state: state.s }) as never, forActor: async () => ((o: object) => o) as never, ids: async () => new Set<string>(), roster: async () => [] }, serviceSessions: { findValid: async () => [] }, serviceAttendance: { lastAttended: async () => new Map() }, notices: new InMemoryNoticeRepository(), alerts: { run: async () => ({}) as never },
      errorLog: { record: async () => {} }, limiter: new RateLimiter(60, 3_600_000), now: () => NOW });
    const old = at(-401 * DAY).toISOString();
    await repo.upsert(rec(ID, { createdAt: old, studentId: 's1', returning: false }));
    await repo.upsert(rec(ID2, { createdAt: old, studentId: 's2', returning: true }));
    expect(await svc.purgeOld(NOW)).toBe(1);
    expect(await repo.findById(ID)).not.toBeNull();
    expect(await repo.findById(ID2)).toBeNull();
    state.s = 'ok';
    expect(await svc.purgeOld(NOW)).toBe(1);
    expect(await repo.findById(ID)).toBeNull();
  });

  it('nudge: 07:59 nothing; 08:00 one row per quad oversight login, nudged_at set; second run no row; none without quad oversight; a live row is not nudged', async () => {
    const h = await setup();
    for (const [id, quad] of [['u-o1', 'g79'], ['u-o2', 'g79'], ['u-ob', 'b79']] as const) {
      await h.users.save({ id, email: id, displayName: 'O', role: 'oversight', quad, status: 'active' } as never);
    }
    await h.repo.upsert(rec(ID)); // Fri 19:00 Brisbane, g79
    await h.repo.upsert(rec(ID2));
    await h.repo.saveLeader({ newPersonId: ID2, leaderId: 'L1', how: 'accept', byUser: QG79.id, byRole: 'quad', createdAt: NOW.toISOString(), letGoAt: null, connectedAt: null });
    await h.repo.upsert(rec('00000000-0000-4000-8000-00000000000c', { grade: 11, gender: 'm' })); // b1012: no quad oversight
    const sat0759 = new Date('2026-12-04T21:59:00Z'), sat0800 = new Date('2026-12-04T22:00:00Z');
    expect(await h.svc.nudgeData(sat0759)).toBe(0);
    expect(await h.svc.nudgeData(sat0800)).toBe(1);
    const rows = await feed(h.notices, 'newp_nudge');
    expect(rows.map((r) => r.toUserId).sort()).toEqual(['u-o1', 'u-o2']);
    expect(rows[0]).toMatchObject({ key: 'g79:2026-12-04', title: 'New people not connected', body: '1 from last night.', recipients: [] });
    expect(await h.repo.findById(ID)).toMatchObject({ nudgedAt: sat0800.toISOString() });
    expect(await h.repo.findById(ID2)).toMatchObject({ nudgedAt: null });
    expect(await h.repo.findById('00000000-0000-4000-8000-00000000000c')).toMatchObject({ nudgedAt: null });
    expect(await h.svc.nudgeData(new Date('2026-12-04T23:00:00Z'))).toBe(0);
    expect(await feed(h.notices, 'newp_nudge')).toHaveLength(2);
  });

  it('S7: a matched unmarked student reads waiting; an unmatched and a returning record add nobody', async () => {
    const h = await setup();
    await h.repo.upsert(rec(ID, { studentId: 's-new' }));
    await h.repo.upsert(rec(ID2, { studentId: 's-back', returning: true }));
    await h.repo.upsert(rec('00000000-0000-4000-8000-00000000000c'));
    expect((await h.dnc.contact('s-new')).state).toBe('waiting');
    expect((await h.dnc.contact('s-back')).state).toBe('unmarked');
    expect((await h.dnc.contact('s-other')).state).toBe('unmarked');
  });
});

describe('L5 T10 reads', () => {
  const rec = (id: string, o: Record<string, unknown> = {}) => ({ id, firstName: 'Avery', grade: 8, gender: 'female' as const, nameKey: 'k', createdBy: QG79.id,
    createdAt: NOW.toISOString(), sentAt: NOW.toISOString(), personId: null, studentId: null, matchedAt: null, returning: false, nudgedAt: null, ...o });
  const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const walk = (o: unknown, out: string[] = []): string[] => {
    if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { out.push(k); walk(v, out); }
    return out;
  };

  it('summary: quad login one quad; admin four; junior leader none', async () => {
    const h = await setup();
    await h.svc.onSent(SENT);
    expect((await h.svc.summary(QG79)).quads.map((q) => q.quad)).toEqual(['g79']);
    expect((await h.svc.summary(OG79)).quads.map((q) => q.quad)).toEqual(['g79']);
    expect((await h.svc.summary(ADMIN)).quads.map((q) => q.quad)).toEqual(['b79', 'g79', 'b1012', 'g1012']);
    expect((await h.svc.summary(OALL)).quads).toHaveLength(4);
    expect((await h.svc.summary(JR)).quads).toEqual([]);
    expect((await h.svc.summary(QG79)).quads[0]).toMatchObject({ notConnected: 1, term: 0 });
  });

  it('summary: New person off = 404', async () => {
    const h = await setup({ newYouthForms: 'off' });
    await expect(h.svc.summary(QG79)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('tonight counts early records; names only visible or own', async () => {
    const h = await setup();
    await h.svc.early(QB79, { requestId: ID, firstName: 'Avery', grade: 8, gender: 'f' }); // g79 record, made by the b79 login
    await h.svc.onSent({ ...SENT, id: ID2, firstName: 'Dana', by: QG79.id });
    await h.repo.upsert(rec('00000000-0000-4000-8000-00000000000c', { createdAt: '2026-11-27T09:00:00Z', firstName: 'Old' })); // last week
    const t = (await h.svc.summary(QG79)).tonight;
    expect({ ...t, names: t.names.sort() }).toEqual({ n: 2, names: ['Avery', 'Dana'] });
    expect((await h.svc.summary(QB79)).tonight).toEqual({ n: 2, names: ['Avery'] });
    expect((await h.svc.summary(JR)).tonight).toEqual({ n: 2, names: [] });
  });

  it('card: firstName from the student once matched; no key matches /phone|mobile|dob|address/ in any shape', async () => {
    const h = await setup();
    await h.students.save({ id: 's1', firstName: 'Ava', lastName: 'Sample', gender: 'female', grade: 8, mobile: '0400000000', parentPhone: '0400000001',
      dateOfBirth: '2012-01-01', createdAt: NOW.toISOString() } as never);
    await h.repo.upsert(rec(ID, { firstName: null, nameKey: null, studentId: 's1' }));
    const card = await h.svc.card(QG79, ID);
    expect(card).toMatchObject({ firstName: 'Ava', state: 'matched' });
    const keys = [...walk(card), ...walk(await h.svc.stats(QG79)), ...walk(await h.svc.summary(QG79)), ...walk(await h.svc.unmatched(ADMIN))];
    expect(keys.filter((k) => /phone|mobile|dob|address/i.test(k))).toEqual([]);
    expect(JSON.stringify(await h.svc.stats(QG79))).not.toContain('0400');
  });

  it('card: a junior leader reads only a record its leader was assigned (live), even with New person off for it', async () => {
    const h = await setup({ newYouthForms: 'admin' });
    await h.repo.upsert(rec(ID));
    await expect(h.svc.card(JR, ID)).rejects.toMatchObject({ statusCode: 404 });
    await h.svc.assign(ADMIN, ID, { leaderId: 'L1' });
    expect(await h.svc.card(JR, ID)).toMatchObject({ id: ID, onWay: [{ leaderId: 'L1', how: 'assign' }] });
    await expect(h.svc.card(QG79, ID)).rejects.toMatchObject({ statusCode: 404 }); // module 'admin': the quad login is off
  });

  it('card: another quad, unknown and expired all answer 404', async () => {
    const h = await setup();
    await h.repo.upsert(rec(ID));
    await h.repo.upsert(rec(ID2, { sentAt: null, createdAt: '2026-12-03T09:00:00Z' }));
    await expect(h.svc.card(QB79, ID)).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.svc.card(QG79, uid(99))).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.svc.card(QG79, ID2)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('step-6 ponytail #1: stats reads the leader rows and leaders once, not per card', async () => {
    const h = await setup();
    for (let i = 0; i < 3; i++) await h.repo.upsert(rec(uid(1000 + i), { createdAt: new Date(NOW.getTime() - i * 60_000).toISOString() }));
    await h.svc.accept(QG79, uid(1001), { leaderId: 'L1' });
    const rows = vi.spyOn(h.repo, 'leadersOf');
    const g = (await h.svc.stats(QG79)).quads;
    expect(rows).toHaveBeenCalledTimes(1);
    expect(g[0]!.people.find((p) => p.id === uid(1001))!.onWay).toEqual([{ leaderId: 'L1', name: 'Sam L1', how: 'accept' }]);
  });
  it('stats: people newest first, max 100 per quad; a DNC student stays in people and counts', async () => {
    const h = await setup();
    for (let i = 0; i < 101; i++) await h.repo.upsert(rec(uid(1000 + i), { createdAt: new Date(NOW.getTime() - i * 60_000).toISOString() }));
    await h.students.save({ id: 's1', firstName: 'Ava', lastName: 'Sample', gender: 'female', grade: 8, createdAt: NOW.toISOString() } as never);
    await h.repo.upsert(rec(ID, { createdAt: new Date(NOW.getTime() + 60_000).toISOString(), studentId: 's1', firstName: null, nameKey: null }));
    await h.link.replaceMirror('roster', [{ personId: uid(500), firstName: 'Ava', lastName: 'Sample', gender: 'female', grade: 8, kind: 'student', consent: 'contact' }],
      { takenAt: NOW.toISOString(), consoleId: uid(601) } as never);
    await h.link.setMatches([{ personId: uid(500), studentId: 's1', match: 'manual' }]);
    const g = (await h.svc.stats(QG79)).quads;
    expect(g.map((q) => q.quad)).toEqual(['g79']);
    expect(g[0]!.people).toHaveLength(100);
    expect(g[0]!.people[0]).toMatchObject({ id: ID, firstName: 'Ava', dnc: true });
    expect((await h.svc.summary(QG79)).tonight.names).not.toContain('Ava'); // THOMAS-CHECK 6 Dec: a matched DNC student is not named in New tonight
    expect(g[0]!.people[1]!.id).toBe(uid(1000));
    expect(g[0]!.notConnected).toBe(102);
    expect((await h.svc.stats(ADMIN)).quads).toHaveLength(4);
    await expect(h.svc.stats(JR)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('stats flows: the mirror rows with the record\'s personId (flowName, stepName); empty before the person is found', async () => {
    const h = await setup();
    await h.repo.upsert(rec(ID, { personId: uid(500) }));
    await h.repo.upsert(rec(ID2));
    await h.link.replaceMirror('flows', [
      { rowId: uid(700), flowId: uid(710), flowName: 'New People 2026', stepId: uid(720), stepName: 'Welcome call', stepOrder: 1, personId: uid(500), name: 'Avery Sample', due: null, assignedTo: '' },
      { rowId: uid(701), flowId: uid(710), flowName: 'New People 2026', stepId: uid(721), stepName: 'Coffee', stepOrder: 2, personId: uid(501), name: 'Dana Dummyton', due: null, assignedTo: '' },
    ], { takenAt: NOW.toISOString(), consoleId: uid(601) } as never);
    const people = (await h.svc.stats(QG79)).quads[0]!.people;
    expect(people.find((p) => p.id === ID)!.flows).toEqual([{ flowName: 'New People 2026', stepName: 'Welcome call' }]);
    expect(people.find((p) => p.id === ID2)!.flows).toEqual([]);
  });

  it('unmatched: link:admin only; candidates same matchFold first name, fitting gender, max 10', async () => {
    const h = await setup();
    await h.repo.upsert(rec(ID));
    await h.repo.upsert(rec(ID2, { firstName: null, nameKey: null })); // closed at 30 days: no name, not listed
    const roster = [
      ...Array.from({ length: 12 }, (_, i) => ({ personId: uid(800 + i), firstName: i % 2 ? 'avery' : "A'very", lastName: `Sample${i}`, gender: 'female', grade: 8, kind: 'student' })),
      { personId: uid(850), firstName: 'Avery', lastName: 'Codeman', gender: 'male', grade: 8, kind: 'student' },
      { personId: uid(851), firstName: 'Dana', lastName: 'Codeman', gender: 'female', grade: 8, kind: 'student' },
    ];
    await h.link.replaceMirror('roster', roster, { takenAt: NOW.toISOString(), consoleId: uid(601) } as never);
    await expect(h.svc.unmatched(OALL)).rejects.toMatchObject({ statusCode: 403 });
    const { rows } = await h.svc.unmatched(ADMIN);
    expect(rows.map((r) => r.id)).toEqual([ID]);
    expect(rows[0]!.candidates).toHaveLength(10);
    expect(rows[0]!.candidates.every((c) => !c.name.includes('Codeman'))).toBe(true);
  });
});

describe('L5 fixer (IA-114, H3, M2)', () => {
  it('IA-114: an early record\'s feed row carries no first name; the Send names it', async () => {
    const { svc, notices } = await setup();
    await svc.early(QG79, { requestId: ID, firstName: 'Avery', grade: 8, gender: 'f' });
    expect((await feed(notices, 'newp'))[0]).toMatchObject({ body: 'Grade 8' });
    await svc.assign(ADMIN, ID, { leaderId: 'L1' });
    expect((await feed(notices, 'newp_assign'))[0]).toMatchObject({ body: 'Grade 8' });
    await svc.onSent(SENT);
    expect((await feed(notices, 'newp'))[0]).toMatchObject({ body: 'Avery, Grade 8' });
    expect((await feed(notices, 'newp_assign'))[0]).toMatchObject({ body: 'Avery, Grade 8' });
  });
  it('H3: early on another login\'s record = 404; a Send with another login\'s early id gets a fresh record', async () => {
    const { svc, repo } = await setup();
    await svc.early(QG79, { requestId: ID, firstName: 'Avery', grade: 8, gender: 'f' });
    await expect(svc.early(QB79, { requestId: ID, firstName: 'Dana', grade: 8, gender: 'm' })).rejects.toMatchObject({ statusCode: 404 });
    await svc.onSent({ ...SENT, firstName: 'Dana', by: QB79.id });
    expect(await repo.findById(ID)).toMatchObject({ firstName: 'Avery', sentAt: null });
    expect((await repo.findAll()).filter((r) => r.firstName === 'Dana' && r.sentAt)).toHaveLength(1);
  });
  it('M2: a Send landing between the expire read and its delete keeps the record and writes no "not finished" row', async () => {
    const s = await setup();
    await s.svc.early(QG79, { requestId: ID, firstName: 'Avery', grade: 8, gender: 'f' });
    await s.repo.saveLeader({ newPersonId: ID, leaderId: 'L1', how: 'accept', byUser: QG79.id, byRole: 'quad', createdAt: NOW.toISOString(), letGoAt: null, connectedAt: null });
    const later = new Date('2026-12-04T15:00:00Z');
    const lo = s.repo.leadersOf.bind(s.repo);
    vi.spyOn(s.repo, 'leadersOf').mockImplementationOnce(async (ids) => { s.setNow(later); await s.svc.onSent(SENT); return lo(ids); });
    await s.svc.expireEarly(later);
    expect(await s.repo.findById(ID)).toMatchObject({ sentAt: later.toISOString() });
    expect(await feed(s.notices, 'newp_unfinished')).toHaveLength(0);
  });
});

describe('T12 reassign: move the hand-over connection to another leader of the quad', () => {
  async function matched() {
    const s = await setup();
    await s.svc.onSent(SENT);
    await s.svc.accept(QG79, ID, { leaderId: 'L1' });
    await s.repo.patch(ID, { studentId: 'S1', matchedAt: NOW.toISOString() });
    await s.repo.patchLeader(ID, 'L1', { connectedAt: NOW.toISOString() });
    await s.connections.save({ id: 'c-L1', studentId: 'S1', leaderId: 'L1', assignedByRole: 'quad', createdAt: NOW.toISOString() });
    s.alerts.run.mockClear();
    return s;
  }
  it('moves the live row and the connection: one connection, new leader notified', async () => {
    const { svc, repo, connections, notices, alerts } = await matched();
    const card = await svc.reassign(QG79, ID, { fromLeaderId: 'L1', leaderId: 'L2' });
    expect(card.onWay).toEqual([{ leaderId: 'L2', name: 'Sam L2', how: 'assign' }]);
    expect(await connections.findByStudentAndLeader('S1', 'L1')).toBeNull();
    expect(await connections.findByStudentAndLeader('S1', 'L2')).not.toBeNull();
    expect(await repo.leadersOf([ID])).toHaveLength(2);
    const rows = await feed(notices, 'newp_assign');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ toLeaderId: 'L2', ref: ID });
    expect(alerts.run).toHaveBeenCalledWith(NOW, ['newp_assign']);
  });
  it('unmatched record: moves the row only, connects nothing yet; the match later hands over to the new leader', async () => {
    const { svc, repo, connections } = await setup();
    await svc.onSent(SENT);
    await svc.accept(QG79, ID, { leaderId: 'L1' });
    const card = await svc.reassign(QG79, ID, { fromLeaderId: 'L1', leaderId: 'L2' });
    expect(card.onWay.map((r) => r.leaderId)).toEqual(['L2']);
    expect((await repo.leadersOf([ID])).find((r) => r.leaderId === 'L1')!.letGoAt).toBe(NOW.toISOString());
    expect(await connections.findByLeader('L2')).toEqual([]);
  });
  it('a pre-existing pair of the old leader stays (only a hand-over connection moves)', async () => {
    const { svc, repo, connections } = await matched();
    await repo.patchLeader(ID, 'L1', { connectedAt: null });
    await svc.reassign(QG79, ID, { fromLeaderId: 'L1', leaderId: 'L2' });
    expect(await connections.findByStudentAndLeader('S1', 'L1')).not.toBeNull();
    expect(await connections.findByStudentAndLeader('S1', 'L2')).not.toBeNull();
  });
  it('the new leader already live: the old row goes, no second connection, no notice', async () => {
    const { svc, connections, notices } = await matched();
    await svc.accept(QG79, ID, { leaderId: 'L2' });
    await svc.reassign(QG79, ID, { fromLeaderId: 'L1', leaderId: 'L2' });
    expect(await connections.findByLeader('L2')).toHaveLength(1);
    expect(await feed(notices, 'newp_assign')).toHaveLength(0);
  });
  it('same leader is a no-op; from leader not live = 404', async () => {
    const { svc } = await matched();
    expect((await svc.reassign(QG79, ID, { fromLeaderId: 'L1', leaderId: 'L1' })).onWay).toHaveLength(1);
    await expect(svc.reassign(QG79, ID, { fromLeaderId: 'L3', leaderId: 'L2' })).rejects.toMatchObject({ statusCode: 404 });
  });
  it('the moved-to junior leader opens the card it was told about, even with New person off (how assign)', async () => {
    const s = await setup();
    await s.svc.onSent(SENT);
    await s.svc.accept(QG79, ID, { leaderId: 'L1' });
    await s.svc.reassign(QG79, ID, { fromLeaderId: 'L1', leaderId: 'L2' });
    await s.settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, newYouthForms: 'admin', newPersonEarly: 'on', notices: 'on' } } } as any);
    const jr2 = { ...JR, id: 'u-jr2', leaderId: 'L2' } as Actor;
    expect(await s.svc.card(jr2, ID)).toMatchObject({ id: ID, onWay: [{ leaderId: 'L2', how: 'assign' }] });
  });
  it('a from leader outside the actor scope is 403 before any write (service check, not only the route guard)', async () => {
    const { svc, repo } = await matched();
    await repo.saveLeader({ newPersonId: ID, leaderId: 'LB', how: 'accept', byUser: QG79.id, byRole: 'quad', createdAt: NOW.toISOString(), letGoAt: null, connectedAt: null });
    await expect(svc.reassign(QG79, ID, { fromLeaderId: 'LB', leaderId: 'L2' })).rejects.toMatchObject({ statusCode: 403 });
    expect((await repo.leadersOf([ID])).filter((r) => r.leaderId === 'L2')).toHaveLength(0);
  });
  it('all-quad oversight and a leader login 403; a checkin login cannot see the record (404); own-quad oversight is a door login and may move', async () => {
    const { svc } = await matched();
    const CHK = { id: 'u-chk', role: 'checkin', displayName: 'C', grade: null, quad: null } as Actor;
    for (const a of [OALL, JR]) await expect(svc.reassign(a, ID, { fromLeaderId: 'L1', leaderId: 'L2' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.reassign(CHK, ID, { fromLeaderId: 'L1', leaderId: 'L2' })).rejects.toMatchObject({ statusCode: 404 });
    expect((await svc.reassign(OG79, ID, { fromLeaderId: 'L1', leaderId: 'L2' })).onWay.map((r) => r.leaderId)).toEqual(['L2']);
  });
  it('same auth as accept: other-quad leader 403/400, admin 403, other quad login 404, bad body 400', async () => {
    const { svc } = await matched();
    for (const l of ['LB', 'LS', 'LX', 'nope']) await expect(svc.reassign(QG79, ID, { fromLeaderId: 'L1', leaderId: l })).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.reassign(ADMIN, ID, { fromLeaderId: 'L1', leaderId: 'L2' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.reassign(QB79, ID, { fromLeaderId: 'L1', leaderId: 'L2' })).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.reassign(QG79, ID, { leaderId: 'L2' })).rejects.toMatchObject({ statusCode: 400 });
  });
});
