// L5 T5/T6: the new person service (create on Send, early form, notify, discard, expiry; accept, let go, assign).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { makeNewPersonService } from '../services/new-person.service';
import { nameKeyHash } from '../services/new-person-rules';
import { InMemoryNewPersonRepository } from '../repositories/in-memory/new-person.repository';
import { InMemoryConnectionRepository, InMemoryLeaderRepository, InMemoryNoticeRepository, InMemorySettingsRepository } from '../repositories/in-memory';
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
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, newYouthForms: 'on', newPersonEarly: 'on', notices: 'on', ...mods } } } as any);
  const repo = new InMemoryNewPersonRepository(), notices = new InMemoryNoticeRepository(), leaders = new InMemoryLeaderRepository();
  const connections = new InMemoryConnectionRepository();
  for (const l of [leader('L1'), leader('L2'), leader('L3'), leader('LB', { gender: 'male' }), leader('LS', { grades: [11, 12] }), leader('LX', { active: false })]) await leaders.save(l);
  const alerts = { run: vi.fn(async () => ({})) };
  const errorLog = { record: vi.fn(async () => {}) };
  let t = NOW;
  const svc = makeNewPersonService({ repo, settings, leaders, connections, notices, alerts, errorLog,
    limiter: o.limiter ?? new RateLimiter(60, 3_600_000), now: o.now ?? (() => t) });
  return { svc, repo, notices, alerts, errorLog, connections, setNow: (d: Date) => { t = d; } };
}
const feed = async (n: InMemoryNoticeRepository, kind?: string) => (await n.findSince('2000-01-01')).filter((x) => !kind || x.kind === kind);

afterEach(() => { vi.useRealTimers(); });

describe('L5 T5 onSent / notify', () => {
  it('onSent creates a sent record with name_key and one newp row', async () => {
    const { svc, repo, notices, alerts } = await setup();
    await svc.onSent(SENT);
    expect(await repo.findById(ID)).toMatchObject({ sentAt: NOW.toISOString(), nameKey: nameKeyHash('Avery', 'Sample'), createdBy: QG79.id, grade: 8, gender: 'f' });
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
  it('discard by creator while early: one newp_unfinished row per live leader row (ref null), newp rows deleted, record gone', async () => {
    const { svc, repo, notices } = await earlyWithAcceptors();
    await svc.discard(QG79, ID);
    const un = await feed(notices, 'newp_unfinished');
    expect(un.map((n) => n.toLeaderId).sort()).toEqual(['L1', 'L2']);
    expect(un[0]).toMatchObject({ ref: null, recipients: [], title: 'Form not finished', body: 'Avery, Grade 8: check with the host.' });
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
