// Login activity > Leaders: who picked a name, last sign-in, alert state. Fictional names only.
import { describe, expect, it } from 'vitest';
import { makeLeaderActivityService } from '../services/leader-activity.service';
import { recordDevice } from '../services/auth.service';
import { InMemorySettingsRepository } from '../repositories/in-memory/in-memory.repositories';
import type { Actor } from '../core/entities/user';

const NOW = new Date('2026-12-16T02:00:00Z');
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const leader = (id: string, o = {}) => ({ id, fullName: 'Leader ' + id, gender: 'female', grades: [7], active: true, ...o });
const login = (id: string, role = 'quad', o = {}) => ({ id, displayName: id + ' login', role, quad: role === 'quad' ? 'g79' : null, status: 'active', ...o });
const dev = (id: string, d: number, o = {}) => ({ id, label: 'iPhone · Safari', first: ago(d), last: ago(d), count: 1, ...o });
const pick = (userId: string, deviceId: string, leaderId: string | null, d: number) => ({ userId, deviceId, deviceLabel: 'Android · Chrome', leaderId, at: ago(d), event: 'identity' });
const sub = (userId: string, leaderId: string | null) => ({ id: 's' + leaderId, userId, leaderId, endpoint: 'https://push.example/x', p256dh: 'k', auth: 'a' });
const ADMIN = { id: 'adm', role: 'admin', displayName: 'Admin' } as unknown as Actor;

function run(o: { users?: any[]; leaders?: any[]; log?: any[]; subs?: any[]; conns?: any[]; students?: any[] }, actor = ADMIN) {
  const leaders = o.leaders ?? [leader('L1')];
  const all = (xs: any[]) => ({ findAll: async () => xs }) as never;
  return makeLeaderActivityService({ users: all(o.users ?? [login('jg')]), leaders: all(leaders), subs: all(o.subs ?? []),
    students: all(o.students ?? [{ id: 'S1' }]), connections: all(o.conns ?? leaders.map((l) => ({ studentId: 'S1', leaderId: l.id }))),
    settings: new InMemorySettingsRepository(), link: { listLog: async () => o.log ?? [] } as never, now: () => NOW }).list(actor);
}
const one = async (o: Parameters<typeof run>[0]) => (await run(o)).leaders[0]!;
const phone = (o = {}, d = 2) => [login('jg', 'quad', { loginDevices: [dev('p1', d, { iam: 'L1', ...o })] })];

describe('leader activity', () => {
  it('is admin only', async () => {
    for (const role of ['oversight', 'quad', 'leader', 'checkin']) await expect(run({}, { id: 'x', role } as unknown as Actor)).rejects.toThrow();
  });
  it('lists active leaders with current students only, and counts the ones left out', async () => {
    const r = await run({ leaders: [leader('L1'), leader('L2'), leader('L3'), leader('L4', { active: false })],
      conns: [{ studentId: 'S1', leaderId: 'L1' }, { studentId: 'gone', leaderId: 'L2' }, { studentId: 'S1', leaderId: 'L4' }] });
    expect(r.leaders.map((l) => [l.id, l.students, l.quad])).toEqual([['L1', 1, 'g79']]);
    expect(r.noStudents).toBe(2);
  });
  it('no phone with the name: not picked, no alert state', async () => {
    expect(await one({})).toMatchObject({ picked: false, last: null, alerts: null, phones: [] });
  });
  it('each reason alerts are not on', async () => {
    for (const [said, want] of [[{}, 'unknown'], [{ notif: 'none', home: false }, 'home-screen'], [{ notif: 'denied', home: true }, 'blocked'],
      [{ notif: 'none' }, 'unsupported'], [{ notif: 'granted' }, 'off'], [{ notif: 'default' }, 'not-set-up']] as const) {
      expect((await one({ users: phone(said) })).alerts).toBe(want);
    }
  });
  it('On only when the sender would really push; otherwise wrong login', async () => {
    expect((await one({ users: phone(), subs: [sub('jg', 'L1')] })).alerts).toBe('on');
    expect((await one({ users: [login('jb', 'quad', { quad: 'b79' })], subs: [sub('jb', 'L1')] })).alerts).toBe('wrong-login');
  });
  it('the newer of the sign-in and the logged change wins, both ways', async () => {
    const leaders = [leader('L1'), leader('L2')];
    const who = async (signIn: number, change: number) => (await run({ leaders, users: phone({}, signIn), log: [pick('jg', 'p1', 'L2', change)] })).leaders.filter((l) => l.picked).map((l) => l.id);
    expect(await who(5, 1)).toEqual(['L2']);
    expect(await who(1, 5)).toEqual(['L1']);
  });
  it('an older app version (no pick sent) still shows the logged pick, with the later sign-in date', async () => {
    const r = await one({ users: [login('jg', 'quad', { loginDevices: [dev('p1', 1)] })], log: [pick('jg', 'p1', 'L1', 30)] });
    expect(r).toMatchObject({ picked: true, last: ago(1), alerts: 'unknown' });
  });
  it('a phone used with two logins counts under the last one', async () => {
    const r = await run({ users: [login('jg', 'quad', { loginDevices: [dev('p1', 9, { iam: 'L1' })] }), login('sg', 'quad', { loginDevices: [dev('p1', 1, { iam: null })] })] });
    expect(r.leaders[0]!.picked).toBe(false);
    expect(r.loose).toEqual([{ label: 'iPhone · Safari', login: 'sg login', last: ago(1) }]);
  });
  it('a preview on the admin phone is not a leader phone; a junior leader login is always its own leader', async () => {
    const admin = login('adm', 'admin', { loginDevices: [dev('ap', 1, { iam: null })] });
    const r = await run({ leaders: [leader('L1'), leader('L2')], log: [pick('jg', 'ap', 'L1', 0)],
      users: [login('jg'), admin, login('jl', 'leader', { leaderId: 'L2', loginDevices: [dev('p2', 3)] })] });
    expect(r.leaders.map((l) => l.picked)).toEqual([false, true]);
    expect(r.loose).toEqual([]);
  });
  it('a leader phone the admin once signed in on still counts', async () => {
    const admin = login('adm', 'admin', { loginDevices: [dev('p1', 20, { iam: null })] });
    expect((await run({ users: [admin, ...phone({}, 2)] })).leaders[0]).toMatchObject({ picked: true, last: ago(2) });
  });
  it('loose phones drop off after 60 days; the reply carries no phone id or push address', async () => {
    const r = await run({ users: [login('jg', 'quad', { loginDevices: [dev('old-id', 61, { iam: null }), dev('new-id', 3, { iam: null }), dev('mine-id', 2, { iam: 'L1' })] })], subs: [sub('jg', 'L1')] });
    expect(r.loose).toHaveLength(1);
    expect(JSON.stringify(r)).not.toMatch(/-id|push\.example|endpoint|p256dh/);
  });
});

describe('recordDevice: what the phone said', () => {
  it('replaces the last report whole, keeps first and count, and drops phones over 400 days old', () => {
    const list = recordDevice([dev('a', 5, { iam: 'L1', notif: 'denied' }), dev('b', 401)], 'a', 'x', NOW.toISOString(), { iam: null });
    expect(list).toEqual([{ id: 'a', label: 'x', first: ago(5), last: NOW.toISOString(), count: 2, iam: null }]);
  });
});
