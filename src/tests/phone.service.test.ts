// See and remove a signed-in phone (0080) through the real routes. In memory always; the Remove and subscribe paths again
// on Postgres when LINK_TEST_DATABASE_URL is set (never prod). Fictional data.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { buildContainer, type Container } from '../container';
import { buildRoutes } from '../api/http/router';
import { createApp } from '../api/http/express-adapter';
import { SupabaseNoticePushRepository, SupabaseRememberedPhoneRepository, SupabaseUserRepository } from '../repositories/supabase';
import { InMemoryNoticePushRepository, InMemorySettingsRepository } from '../repositories/in-memory';
import { makeNoticeService } from '../services/notice.service';
import { passwordFingerprint } from '../services/auth.service';
import { hashPassword } from '../utils/crypto';
import { MinistryConfigSchema } from '../core/ministry-config';
import type { RememberedPhone } from '../core/entities/remembered-phone';
import type { NoticePushSub } from '../core/entities/notice';
import type { Actor, User } from '../core/entities/user';

const NOW = Date.parse('2026-10-09T08:00:00Z'); // Friday 6 pm: the door login is open
const ago = (days: number) => new Date(NOW - days * 864e5).toISOString();
const PW = 'correcthorse1';
const VAPID = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:sample@example.com' };
let c: Container, server: Server, base = '', HASH = '';
const tokens: Record<string, string> = {};
let LEADER = '', OTHER = '';

const account = (id: string, o: Partial<User> = {}): User => ({ id, displayName: 'Sample', email: id, role: 'quad', grade: null, quad: 'g79',
  status: 'active', passwordHash: HASH, mustChangePassword: false, createdAt: ago(100), updatedAt: ago(100), ...o });
const phone = (userId: string, o: Partial<RememberedPhone> = {}): RememberedPhone => ({ id: randomUUID(), userId, secretHash: 'ab'.repeat(32),
  pw: passwordFingerprint(HASH), deviceId: null, label: 'iPhone · Safari', createdAt: ago(1), lastUsedAt: ago(1), ...o });
const sub = (userId: string, phoneId: string | null): NoticePushSub => ({ id: randomUUID(), userId, endpoint: `https://push.example.com/${randomUUID()}`,
  p256dh: 'p', auth: 'a', createdAt: ago(1), leaderId: null, bdayOn: true, lgremOn: true, phoneId });

const call = async (method: string, path: string, token: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text();
  let json: any = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, json, text };
};
const signIn = async (email: string) => (await c.services.auth.login({ email, password: PW })).token;
const list = async () => { const r = await call('GET', '/admin/phones', tokens['admin']!); expect(r.status).toBe(200); return r; };
const ids = async () => ((await list()).json as { id: string }[]).map((p) => p.id);
const clear = async () => {
  for (const p of await c.repos.phones.findAll()) await c.repos.phones.remove(p.id);
  for (const s of await c.repos.noticePush.findAll()) await c.repos.noticePush.delete(s.id);
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  c = await buildContainer();
  await c.repos.settings.updateSettings({ ministryConfig: MinistryConfigSchema.parse({ modules: { notices: 'on', checkin: 'on' } }) } as never);
  HASH = await hashPassword(PW);
  const leader = async (fullName: string) => {
    const id = randomUUID();
    await c.repos.leaders.save({ id, fullName, gender: 'female', grades: [8], mobile: null, active: true, smsTemplate: null, createdBy: null, createdAt: ago(100), updatedAt: ago(100) } as never);
    return id;
  };
  LEADER = await leader('Casey Sample'); OTHER = await leader('Jordan Dummyton');
  const device = (id: string, iam: string | null) => ({ id, label: 'iPhone · Safari', first: ago(9), last: ago(1), count: 1, iam });
  await c.repos.users.save(account('u-admin', { email: 'admin', role: 'admin', quad: null, displayName: 'Alex Codeman' }));
  await c.repos.users.save(account('u-quad', { email: 'quad', displayName: 'Junior Girls', loginDevices: [device('d-casey', LEADER), device('d-nobody', null)] }));
  await c.repos.users.save(account('u-oversight', { email: 'oversight', role: 'oversight', quad: null }));
  await c.repos.users.save(account('u-leader', { email: 'leader', role: 'leader', quad: null, leaderId: OTHER, displayName: 'Jordan login' }));
  await c.repos.users.save(account('u-checkin', { email: 'checkin', role: 'checkin', quad: null }));
  await c.repos.users.save(account('u-off', { status: 'inactive' }));
  await c.repos.users.save(account('u-grade', { role: 'grade' as never }));
  server = createApp(buildRoutes(c.services), c.services.auth).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  tokens['admin'] = (await c.services.auth.issueTokenFor('u-admin'))!; // names no phone, so clearing the phones leaves it
});
afterAll(() => { server?.close(); vi.useRealTimers(); });
beforeEach(async () => { await clear(); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('GET /admin/phones', () => {
  it('admin only: every other role is 403, on both routes, and the phone stays', async () => {
    // Fresh sign-ins: a token names its phone, and beforeEach has removed those.
    const p = phone('u-quad');
    for (const who of ['oversight', 'quad', 'leader', 'checkin']) {
      const token = await signIn(who);
      await c.repos.phones.add(p);
      expect([who, (await call('GET', '/admin/phones', token)).status]).toEqual([who, 403]);
      expect([who, (await call('DELETE', `/admin/phones/${p.id}`, token)).status]).toEqual([who, 403]);
      expect(await c.repos.phones.find(p.id), who).toBeTruthy();
    }
  });

  it('newest use first, each with its login and leader; never secretHash, pw or deviceId', async () => {
    const casey = phone('u-quad', { deviceId: 'd-casey', lastUsedAt: ago(0.1) });
    const nobody = phone('u-quad', { deviceId: 'd-nobody', label: 'Android · Chrome', lastUsedAt: ago(0.2) });
    const bound = phone('u-leader', { label: '', createdAt: ago(5), lastUsedAt: ago(3) });
    for (const p of [bound, casey, nobody]) await c.repos.phones.add(p);
    const r = await list();
    expect(r.json).toEqual([
      { id: casey.id, userId: 'u-quad', login: 'Junior Girls', leaderId: LEADER, leaderName: 'Casey Sample', label: 'iPhone · Safari', signedInAt: ago(1), lastUsedAt: ago(0.1) },
      { id: nobody.id, userId: 'u-quad', login: 'Junior Girls', leaderId: null, leaderName: null, label: 'Android · Chrome', signedInAt: ago(1), lastUsedAt: ago(0.2) },
      { id: bound.id, userId: 'u-leader', login: 'Jordan login', leaderId: OTHER, leaderName: 'Jordan Dummyton', label: 'Unknown device', signedInAt: ago(5), lastUsedAt: ago(3) },
    ]);
    for (const secret of [casey.secretHash, casey.pw, 'd-casey', 'secretHash', 'deviceId', '"pw"']) expect(r.text).not.toContain(secret);
  });

  it('leaves out a phone that can no longer renew', async () => {
    const kept = phone('u-quad');
    const out = {
      idle: phone('u-quad', { createdAt: ago(40), lastUsedAt: ago(30) }),
      old: phone('u-quad', { createdAt: ago(90), lastUsedAt: ago(1) }),
      'password changed since': phone('u-quad', { pw: passwordFingerprint('another-hash') }),
      'account missing': phone('u-gone'),
      'account inactive': phone('u-off'),
      'retired role': phone('u-grade'),
      'door login': phone('u-checkin'),
    };
    for (const p of [kept, ...Object.values(out)]) await c.repos.phones.add(p);
    expect(await ids()).toEqual([kept.id]);
  });
});

describe('DELETE /admin/phones/:id', () => {
  it('removes the alert subscriptions made on that phone, then the phone', async () => {
    const lost = phone('u-quad'), kept = phone('u-quad');
    await c.repos.phones.add(lost); await c.repos.phones.add(kept);
    const subs = [sub('u-quad', lost.id), sub('u-quad', lost.id), sub('u-quad', kept.id), sub('u-quad', null)];
    for (const s of subs) await c.repos.noticePush.save(s);
    const r = await call('DELETE', `/admin/phones/${lost.id}`, tokens['admin']!);
    expect([r.status, r.json]).toEqual([200, { ok: true }]);
    expect((await c.repos.noticePush.findAll()).map((s) => s.id).sort()).toEqual([subs[2]!.id, subs[3]!.id].sort());
    expect(await ids()).toEqual([kept.id]);
  });

  it('takes both in one step: nothing else runs between them', async () => {
    const lost = phone('u-quad');
    await c.repos.phones.add(lost); await c.repos.noticePush.save(sub('u-quad', lost.id));
    const removing = c.repos.phones.removeWithAlerts(lost.id); // not awaited: both must be gone already
    const [phones, subs] = await Promise.all([c.repos.phones.findAll(), c.repos.noticePush.findAll()]);
    expect([phones, subs]).toEqual([[], []]);
    expect([await removing, await c.repos.phones.removeWithAlerts(lost.id)]).toEqual([true, false]);
  });

  it('an unknown id and a non-uuid are 404', async () => {
    for (const id of [randomUUID(), 'not-a-uuid']) {
      expect([id, (await call('DELETE', `/admin/phones/${id}`, tokens['admin']!)).status]).toEqual([id, 404]);
    }
  });

  it('in memory, a phone that goes empties phone_id, as Postgres does (so deleting it first would leave the alerts)', async () => {
    const ways: [string, (p: RememberedPhone) => Promise<unknown>][] = [
      ['remove', (p) => c.repos.phones.remove(p.id)],
      ['removeForUser', (p) => c.repos.phones.removeForUser(p.userId)],
      ['removeEnded', (p) => c.repos.phones.removeEnded(p.userId, NOW + 100 * 864e5)],
    ];
    for (const [name, go] of ways) {
      const p = phone('u-quad'), s = sub('u-quad', p.id);
      await c.repos.phones.add(p); await c.repos.noticePush.save(s);
      await go(p);
      expect([name, (await c.repos.noticePush.findById(s.id))?.phoneId]).toEqual([name, null]);
    }
  });
});

describe('a password change stops alerts', () => {
  const kept = async () => (await c.repos.noticePush.findAll()).map((s) => s.id).sort();
  const PWS = '/accounts/me/password', change = { currentPassword: PW, newPassword: 'another-pass1' };
  let mine: NoticePushSub, others: NoticePushSub, unlinked: NoticePushSub, elsewhere: NoticePushSub, token = '';
  beforeEach(async () => {
    await c.repos.users.save(account('u-oversight', { email: 'oversight', role: 'oversight', quad: null })); // the old password again
    token = await signIn('oversight');
    const [here] = await c.repos.phones.findAll(), other = phone('u-oversight'), theirs = phone('u-quad');
    await c.repos.phones.add(other); await c.repos.phones.add(theirs);
    [mine, others, unlinked, elsewhere] = [sub('u-oversight', here!.id), sub('u-oversight', other.id), sub('u-oversight', null), sub('u-quad', theirs.id)] as [NoticePushSub, NoticePushSub, NoticePushSub, NoticePushSub];
    for (const s of [mine, others, unlinked, elsewhere]) await c.repos.noticePush.save(s);
    for (const r of await c.repos.errorLog.list()) await c.repos.errorLog.remove(r.id);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.setSystemTime(NOW); });
  const reset = () => call('POST', '/accounts/users/password', tokens['admin']!, { id: 'u-oversight', password: 'resetpassword2' });

  it("a reset ends every alert of that login, linked or not, and no other login's", async () => {
    expect((await reset()).status).toBe(200);
    expect(await kept()).toEqual([elsewhere.id]);
  });
  it('a reset ends the phones before the alerts, so a phone that subscribes in between is refused', async () => {
    const real = InMemoryNoticePushRepository.prototype.deleteForUser;
    let phonesLeft = -1;
    vi.spyOn(InMemoryNoticePushRepository.prototype, 'deleteForUser').mockImplementation(async function (this: InMemoryNoticePushRepository, id: string) {
      phonesLeft = (await c.repos.phones.findAll()).filter((p) => p.userId === id).length;
      return real.call(this, id);
    });
    expect((await reset()).status).toBe(200);
    expect(phonesLeft).toBe(0);
  });
  it("an own change ends the alerts of the login's other phones; this phone's and the unlinked ones stay", async () => {
    expect((await call('POST', PWS, token, change)).status).toBe(200);
    expect(await kept()).toEqual([mine.id, unlinked.id, elsewhere.id].sort());
  });
  it('an own change from a session that names no phone ends none', async () => {
    expect((await call('POST', PWS, (await c.services.auth.issueTokenFor('u-oversight'))!, change)).status).toBe(200);
    expect(await kept()).toEqual([mine.id, others.id, unlinked.id, elsewhere.id].sort());
  });
  it('alerts that cannot be ended never fail the change, and leave one Error log row with no names', async () => {
    const down = async () => { throw new Error('db down'); };
    vi.spyOn(InMemoryNoticePushRepository.prototype, 'deleteForUser').mockImplementation(down);
    vi.spyOn(InMemoryNoticePushRepository.prototype, 'deleteForOtherPhones').mockImplementation(down);
    expect((await call('POST', PWS, token, change)).status).toBe(200);
    vi.setSystemTime(NOW + 31_000); // the Error log writes one cause at most once in 30 s
    expect((await reset()).status).toBe(200);
    await expect(c.services.auth.login({ email: 'oversight', password: 'resetpassword2' })).resolves.toBeTruthy();
    expect((await c.repos.errorLog.list()).map((r) => [r.category, r.code, r.route, r.count])).toEqual([['server', 'ALERTS_NOT_ENDED', 'accounts', 2]]);
  });
});

describe('POST /notices/push', () => {
  const body = { endpoint: 'https://push.example.com/this-phone', keys: { p256dh: 'p', auth: 'a' } };
  const rows = () => c.repos.noticePush.findAll();
  const subscribed = async () => {
    for (const [k, v] of Object.entries(VAPID)) vi.stubEnv(k, v);
    const token = await signIn('quad');
    const [mine] = await c.repos.phones.findAll();
    expect((await call('POST', '/notices/push', token, body)).status).toBe(200);
    return { token, phoneId: mine!.id, row: (await rows())[0]! };
  };
  const refused = async (token: string) => {
    expect(await c.services.auth.resolveToken(token)).not.toBeNull(); // the token still answers for up to 60 s
    expect((await call('POST', '/notices/push', token, body)).status).toBe(401);
  };

  it('stores the phone the session is on; a session that names no phone stores null', async () => {
    const { phoneId, row } = await subscribed();
    expect(row.phoneId).toBe(phoneId);
    expect((await call('POST', '/notices/push', (await c.services.auth.issueTokenFor('u-quad'))!, body)).status).toBe(200);
    expect((await rows()).map((s) => s.phoneId)).toEqual([null]);
  });

  it('a removed phone cannot turn alerts back on: 401 and nothing stored', async () => {
    const { token, phoneId } = await subscribed();
    expect((await call('DELETE', `/admin/phones/${phoneId}`, tokens['admin']!)).status).toBe(200);
    await refused(token);
    expect(await rows()).toEqual([]);
  });

  it('its unlinked row goes too; a row a newer phone holds stays', async () => {
    const { token, phoneId, row } = await subscribed();
    await c.repos.phones.remove(phoneId); // empties the row's phone_id, so no Remove can find it again
    await refused(token);
    expect(await rows()).toEqual([]);
    const newer = phone('u-quad');
    await c.repos.phones.add(newer); await c.repos.noticePush.save({ ...row, phoneId: newer.id });
    await refused(token);
    expect((await rows()).map((s) => s.phoneId)).toEqual([newer.id]);
  });
});

const URL = process.env['LINK_TEST_DATABASE_URL'];
describe.skipIf(!URL || URL.includes('ltcblcudlzlzfcyzlhpc'))('remove and subscribe on Postgres', () => {
  const sql = URL ? postgres(URL, { max: 4, onnotice: () => {} }) : null!;
  const users = new SupabaseUserRepository(sql as never), phones = new SupabaseRememberedPhoneRepository(sql as never),
    subs = new SupabaseNoticePushRepository(sql as never);
  const userId = randomUUID();
  beforeAll(async () => { await users.save(account(userId, { email: `sample-${userId}` })); });
  afterAll(async () => { if (!sql) return; await sql`delete from users where id = ${userId}`; await sql.end(); });
  const mine = async () => (await subs.findAll()).filter((s) => s.userId === userId);

  it('Remove takes the phone and its subscriptions only', async () => {
    const { makePhoneService } = await import('../services/phone.service');
    const lost = phone(userId), kept = phone(userId);
    await phones.add(lost); await phones.add(kept);
    const rows = [sub(userId, lost.id), sub(userId, kept.id), sub(userId, null)];
    for (const s of rows) await subs.save(s);
    expect((await subs.findById(rows[0]!.id))?.phoneId).toBe(lost.id);
    const svc = makePhoneService({ phones, users, leaders: c.repos.leaders });
    await expect(svc.remove({ id: 'u-admin', role: 'admin' } as Actor, 'not-a-uuid')).rejects.toMatchObject({ statusCode: 404 }); // not a database error
    await svc.remove({ id: 'u-admin', role: 'admin' } as Actor, lost.id);
    expect(await phones.find(lost.id)).toBeNull();
    expect((await mine()).map((s) => s.id).sort()).toEqual([rows[1]!.id, rows[2]!.id].sort());
    await phones.remove(kept.id); // the link the in-memory twin copies
    expect((await subs.findById(rows[1]!.id))?.phoneId).toBeNull();
  });

  /** A phone, and its own `subscribe` through `store`. */
  const subscriber = async (store = subs) => {
    const settings = new InMemorySettingsRepository();
    await settings.init();
    await settings.updateSettings({ ministryConfig: MinistryConfigSchema.parse({ modules: { notices: 'on' } }) } as never);
    const notice = makeNoticeService({} as never, settings, () => new Date(NOW),
      { subs: store, phones, users, leaders: c.repos.leaders, env: VAPID });
    const p = phone(userId), endpoint = `https://push.example.com/${randomUUID()}`;
    await phones.add(p);
    const actor = { id: userId, role: 'quad', quad: 'g79', phoneId: p.id } as Actor;
    const post = () => notice.subscribe(actor, { endpoint, keys: { p256dh: 'p', auth: 'a' } });
    const stored = async () => (await mine()).find((s) => s.endpoint === endpoint)?.phoneId;
    return { p, post, stored };
  };
  /** Runs inside a transaction of its own and holds the commit until `commit()`. `done` = the work is finished, not committed. */
  const held = <T>(work: (tx: never) => Promise<T>) => {
    let commit = () => {}, worked = () => {};
    const gate = new Promise<void>((r) => { commit = r; }), done = new Promise<void>((r) => { worked = r; });
    const all = sql.begin(async (tx) => { const r = await work(tx as never); worked(); await gate; return r; });
    return { commit, all, done: Promise.race([done, all]) };
  };
  /** Until another connection of this database waits for a lock: the two really cross. */
  const blocked = async () => {
    for (let i = 0; i < 200; i++) {
      const [r] = await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0`;
      if (r!['n']) return;
      await new Promise((go) => setTimeout(go, 20));
    }
    throw new Error('nothing waited');
  };

  it('a subscribe that lands first is taken by the Remove that crosses it', async () => {
    const { p, stored } = await subscriber();
    const first = held(async (tx) => { await new SupabaseNoticePushRepository(tx).save({ ...sub(userId, p.id), endpoint: `https://push.example.com/${p.id}` }); });
    await first.done;
    const removing = phones.removeWithAlerts(p.id);
    await blocked();
    first.commit(); await first.all;
    expect(await removing).toBe(true);
    expect(await phones.find(p.id)).toBeNull();
    expect((await mine()).filter((s) => s.endpoint.endsWith(p.id))).toEqual([]);
    expect(await stored()).toBeUndefined();
  });

  it('a subscribe that crosses a Remove already under way is a 401 and leaves no row, not even an older unlinked one', async () => {
    for (const older of [false, true]) {
      const { p, post, stored } = await subscriber();
      if (older) { await post(); await sql`update notice_push_subscriptions set phone_id = null where phone_id = ${p.id}`; }
      const removing = held((tx) => new SupabaseRememberedPhoneRepository({ begin: (run: (t: never) => unknown) => run(tx) } as never).removeWithAlerts(p.id));
      await removing.done;
      const refused = expect(post()).rejects.toMatchObject({ statusCode: 401 });
      await blocked();
      removing.commit();
      expect(await removing.all).toBe(true);
      await refused;
      expect([older, await stored()]).toEqual([older, undefined]);
    }
  });

  it('deleteForUser takes all of a login\'s alerts; deleteForOtherPhones only those linked to another phone', async () => {
    await sql`delete from notice_push_subscriptions where user_id = ${userId}`;
    const here = phone(userId), other = phone(userId);
    await phones.add(here); await phones.add(other);
    const rows = [sub(userId, here.id), sub(userId, other.id), sub(userId, null)];
    for (const s of rows) await subs.save(s);
    await subs.deleteForOtherPhones(userId, here.id);
    expect((await mine()).map((s) => s.id).sort()).toEqual([rows[0]!.id, rows[2]!.id].sort());
    await subs.deleteForUser(randomUUID());
    expect(await mine()).toHaveLength(2);
    await subs.deleteForUser(userId);
    expect(await mine()).toEqual([]);
  });

  it('subscribe stores the phone, and refuses once the record is gone', async () => {
    const { p, post, stored } = await subscriber();
    await post();
    expect(await stored()).toBe(p.id);
    await phones.remove(p.id);
    await expect(post()).rejects.toMatchObject({ statusCode: 401 }); // not a foreign-key error
    expect(await stored()).toBeUndefined();
  });
});
