// L1 T9 (F-01, combined need 6, G1-20): the in-app feed shows system rows whatever the Notices module says, scoped per
// login; quad oversight composes to its own quad only.
import { describe, it, expect } from 'vitest';
import { makeNoticeService } from '../services/notice.service';
import { InMemoryNoticeRepository, InMemorySettingsRepository, InMemoryLeaderRepository, InMemoryUserRepository, InMemoryNoticePushRepository } from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { feedNotice, type Notice } from '../core/entities/notice';
import type { Actor } from '../core/entities/user';

const NOW = new Date('2026-12-05T09:00:00.000Z');
const T0 = '2026-10-01T00:00:00.000Z';
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const L_JAMES = u(301), L_RACHEL = u(302);
const actor = (id: string, role: string, o: Partial<Actor> = {}): Actor =>
  ({ id, role: role as Actor['role'], displayName: `${role} login`, grade: null, quad: null, gender: null, leaderId: null, ...o });
const ADMIN = actor(u(1), 'admin');
const OVERSIGHT = actor(u(2), 'oversight');
const QO_JG = actor(u(3), 'oversight', { quad: 'b79', gender: 'male' });
const QO_JGI = actor(u(4), 'oversight', { quad: 'g79', gender: 'female' });
const QO_SG = actor(u(5), 'oversight', { quad: 'g1012', gender: 'female' });
const JUNIORGUYS = actor(u(6), 'quad', { quad: 'b79', gender: 'male' });
const JUNIOR = actor(u(7), 'leader', { leaderId: L_JAMES });

async function setup(module: 'on' | 'off') {
  const repo = new InMemoryNoticeRepository(), settings = new InMemorySettingsRepository(), leaders = new InMemoryLeaderRepository();
  const users = new InMemoryUserRepository(), subs = new InMemoryNoticePushRepository();
  for (const r of [repo, settings, leaders, users, subs]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, notices: module } } } as never);
  for (const [id, fullName, gender, grades] of [[L_JAMES, 'James Thompson', 'male', [7, 8]], [L_RACHEL, 'Rachel Green', 'female', [10, 11]]] as const) {
    await leaders.save({ id, fullName, gender, grades: [...grades], active: true, createdByGrade: null, smsTemplate: null, createdAt: T0, updatedAt: T0 } as never);
  }
  const svc = makeNoticeService(repo, settings, () => NOW, { subs, users, leaders, env: {} });
  return { svc, repo };
}
const sys = (o: Partial<Parameters<typeof feedNotice>[0]>, at = NOW) => feedNotice({ kind: 'dnc', title: 'Do not contact', body: 'b', ...o }, at);
const ids = (rows: Notice[]) => rows.map((n) => n.id);

describe('T9 feed read rule, module off', () => {
  it('a dnc row to a leader: the bound junior leader and an in-scope quad with ?leaderId see it; send is 404', async () => {
    const { svc, repo } = await setup('off');
    const n = sys({ toLeaderId: L_JAMES, ref: u(900) });
    await repo.add(n);
    expect(ids(await svc.list(JUNIOR))).toEqual([n.id]);
    expect(ids(await svc.list(JUNIOR, { leaderId: L_RACHEL }))).toEqual([n.id]); // the param is ignored for a junior
    expect(ids(await svc.list(JUNIORGUYS, { leaderId: L_JAMES }))).toEqual([n.id]);
    expect(await svc.list(JUNIORGUYS)).toEqual([]);
    await expect(svc.send(ADMIN, { title: 't', body: 'b', recipients: ['b79'] })).rejects.toMatchObject({ statusCode: 404 });
  });
  it('an out-of-quad leader is never shown, ticks or not; admin and oversight get no leader rows', async () => {
    const { svc, repo } = await setup('off');
    await repo.add(sys({ toLeaderId: L_JAMES }));
    await repo.add(sys({ toLeaderId: L_RACHEL }));
    expect(await svc.list(QO_SG, { leaderId: L_JAMES })).toEqual([]);
    expect(await svc.list(QO_JG, { leaderId: L_RACHEL })).toEqual([]);
    expect(await svc.list(ADMIN)).toEqual([]);
    expect(await svc.list(OVERSIGHT)).toEqual([]);
  });
  it('review S5: quad oversight with ?leaderId sees its quad leader row; a junior never sees another leader row', async () => {
    const { svc, repo } = await setup('off');
    const james = sys({ toLeaderId: L_JAMES }), rachel = sys({ toLeaderId: L_RACHEL });
    await repo.add(james); await repo.add(rachel);
    expect(ids(await svc.list(QO_JG, { leaderId: L_JAMES }))).toEqual([james.id]);
    expect(ids(await svc.list(JUNIOR))).toEqual([james.id]);
  });
  it('review S2: a non-UUID ?leaderId is a 400, not a database error', async () => {
    const { svc } = await setup('off');
    await expect(svc.list(JUNIORGUYS, { leaderId: 'not-a-uuid' })).rejects.toMatchObject({ statusCode: 400 });
  });
  it('a login row: only that login', async () => {
    const { svc, repo } = await setup('off');
    const n = sys({ kind: 'newp_nudge', toUserId: QO_JG.id });
    await repo.add(n);
    expect(ids(await svc.list(QO_JG))).toEqual([n.id]);
    for (const a of [ADMIN, OVERSIGHT, JUNIORGUYS, QO_JGI]) expect(await svc.list(a)).toEqual([]);
  });
  it('M1: a newp row by quad: that quad and its oversight; never admin, oversight or another quad', async () => {
    const { svc, repo } = await setup('off');
    const n = sys({ kind: 'newp', recipients: ['b79'], ref: u(901) });
    await repo.add(n);
    expect(ids(await svc.list(JUNIORGUYS))).toEqual([n.id]);
    expect(ids(await svc.list(QO_JG))).toEqual([n.id]);
    for (const a of [QO_JGI, OVERSIGHT, ADMIN]) expect(await svc.list(a)).toEqual([]);
  });
  it('an admin notice is hidden while the module is off', async () => {
    const { svc, repo } = await setup('off');
    await repo.save({ ...sys({}), kind: 'notice', recipients: ['b79'], senderId: ADMIN.id, senderName: 'Admin' });
    expect(await svc.list(JUNIORGUYS)).toEqual([]);
    expect(await svc.list(ADMIN)).toEqual([]);
  });
  it('rows older than 30 days are not listed', async () => {
    const { svc, repo } = await setup('off');
    await repo.add(sys({ toUserId: QO_JG.id }, new Date('2026-11-01T00:00:00.000Z')));
    expect(await svc.list(QO_JG)).toEqual([]);
  });
});

describe('T9 module on: admin notices, quad oversight compose', () => {
  it('review S5: a junior leader gets no admin notice and no newp row, module on', async () => {
    const { svc, repo } = await setup('on');
    await svc.send(ADMIN, { title: 't', body: 'b', recipients: ['b79'] });
    await repo.add(sys({ kind: 'newp', recipients: ['b79'] }));
    expect(await svc.list(JUNIOR)).toEqual([]);
  });
  it('an admin notice to g79: its quad oversight sees it, another does not; oversight and admin do', async () => {
    const { svc } = await setup('on');
    const n = await svc.send(ADMIN, { title: 't', body: 'b', recipients: ['g79'] });
    expect(ids(await svc.list(QO_JGI))).toEqual([n.id]);
    expect(await svc.list(QO_JG)).toEqual([]);
    expect(ids(await svc.list(OVERSIGHT))).toEqual([n.id]);
    expect(ids(await svc.list(ADMIN))).toEqual([n.id]);
  });
  it('quad oversight sends to its own quad only and removes only its quad\'s notices; a feed row is not removable', async () => {
    const { svc, repo } = await setup('on');
    await expect(svc.send(QO_JG, { title: 't', body: 'b', recipients: ['b79', 'g79'] }))
      .rejects.toMatchObject({ statusCode: 403, message: 'You can send to your own group only.' });
    const mine = await svc.send(QO_JG, { title: 't', body: 'b', recipients: ['b79'] });
    expect(mine.recipients).toEqual(['b79']);
    const other = await svc.send(ADMIN, { title: 't', body: 'b', recipients: ['g79'] });
    await expect(svc.remove(QO_JG, other.id)).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.remove(QO_JG, mine.id)).resolves.toBeUndefined();
    const row = sys({ toLeaderId: L_JAMES });
    await repo.add(row);
    await expect(svc.remove(ADMIN, row.id)).rejects.toMatchObject({ statusCode: 404 });
  });
});
