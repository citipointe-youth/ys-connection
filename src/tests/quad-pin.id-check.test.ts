// Quad leader PIN end to end: what the open PIN session reaches, and that it reaches nothing else. Seeded memory server, fictional data.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { startMemoryServer, type Tok } from './helpers/memory-server';
import { buildRoutes } from '../api/http/router';
import type { User } from '../core/entities/user';
import type { Leader } from '../core/entities/leader';

type Server = Awaited<ReturnType<typeof startMemoryServer>>;
let s: Server, plain: string, open: { token: string; pin: string }, jg: User, admin: string;
const extra: Record<string, User> = {}; // a Student leader and a check-in login
let mine: Leader, unticked: Leader, other: Leader;
const X = '00000000-0000-4000-8000-00000000dead';
const PIN = '2580', OPEN = '/id-checks/pin/open';
const note = (leaderId: string, text = 'Sample note') => ({ leaderId, kind: 'note', heldOn: '2026-12-01', finished: true, content: { text } });
const leader = (fullName: string, gender: 'female' | 'male', grades: Leader['grades']) => s.c.repos.leaders.save({ id: randomUUID(), fullName, gender, grades,
  active: true, createdByGrade: null, smsTemplate: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });

beforeAll(async () => {
  s = await startMemoryServer({ idChecks: 'on' });
  admin = await s.login('admin'); plain = await s.login('juniorgirls');
  for (const role of ['leader', 'checkin'] as const) extra[role] = await s.c.repos.users.save({ ...(await s.c.repos.users.findByEmail('juniorgirls'))!, id: randomUUID(),
    email: role + 'sample', displayName: 'Sample ' + role, role, quad: role === 'leader' ? 'g79' : null, leaderId: role === 'leader' ? X : null });
  jg = (await s.c.repos.users.findByEmail('juniorgirls'))!;
  mine = await leader('Tick Sample', 'female', [8]);
  unticked = await leader('Untick Dummyton', 'female', [8]);
  other = await leader('Other Codeman', 'male', [11]);
  expect((await s.call('PUT', `/accounts/users/${jg.id}/pin`, admin, { pin: PIN, name: 'Quinn Sample' })).status).toBe(200);
  expect((await s.call('PUT', '/id-checks/access', admin, { userId: jg.id, leaderIds: [mine.id], on: true })).status).toBe(200);
  const r = await s.call('POST', OPEN, plain, { pin: PIN });
  expect(r.status).toBe(200);
  expect(Object.keys(r.body)).toEqual(['token']);
  open = { token: plain, pin: r.body.token };
});
afterAll(() => s.close());

describe('without an open PIN', () => {
  it('every Leaders Discipleship read and write is 403 for the shared login, even for a ticked leader', async () => {
    const bad: string[] = [];
    for (const r of buildRoutes(s.c.services).filter((x) => x.path.startsWith('/id-checks') && !x.path.startsWith('/id-checks/pin'))) {
      const res = await s.call(r.method, r.path.replace(':id', mine.id), plain, r.method === 'GET' ? undefined : note(mine.id));
      if (res.status !== 403) bad.push(`${r.method} ${r.path} ${res.status}`);
    }
    expect(bad).toEqual([]);
    expect((await s.call('GET', '/id-checks', plain)).body.code).toBe('PIN_REQUIRED');
  });
  it('the check-in and Student leader logins gain nothing', async () => {
    for (const u of Object.values(extra)) for (const [m, p, b] of [['GET', '/id-checks'], ['GET', '/id-checks/pin'], ['POST', OPEN, { pin: PIN }], ['PUT', '/id-checks/pin', { current: PIN, next: '3691' }], ['PUT', `/accounts/users/${jg.id}/pin`, { pin: '3691' }]] as const) {
      expect((await s.call(m, p, (await s.c.services.auth.issueTokenFor(u.id))!, b)).status, `${u.role} ${m} ${p}`).toBe(403);
    }
    expect(buildRoutes(s.c.services).filter((r) => r.path.includes('/pin') && r.allowCheckin)).toEqual([]);
  });
});

describe('with the PIN open', () => {
  it('list, overview and gifts hold the ticked leaders only', async () => {
    for (const p of ['/id-checks', '/id-checks/overview']) {
      const r = await s.call('GET', p, open);
      expect(r.status, p).toBe(200);
      expect(r.body.leaders.map((l: { id: string }) => l.id), p).toEqual([mine.id]);
    }
    const id = randomUUID();
    const gift = (await s.call('GET', '/id-checks/gifts', open)).body.gifts[0].key;
    const as = { ...note(unticked.id), content: { text: '', answers: { gifts01: { asked: true, note: '', picks: [gift] } } } };
    const adm = (await s.c.repos.users.findByEmail('admin'))!;
    await s.call('PUT', '/id-checks/access', admin, { userId: adm.id, leaderIds: [unticked.id], on: true });
    expect((await s.call('PUT', `/id-checks/entries/${id}`, admin, as)).status).toBe(200);
    expect((await s.call('GET', '/id-checks/gifts', admin)).body.leaders.map((l: { leaderId: string }) => l.leaderId)).toContain(unticked.id);
    expect((await s.call('GET', '/id-checks/gifts', open)).body.leaders).toEqual([]);
  });
  it('an unticked leader is 404 to read and to write', async () => {
    for (const l of [unticked, other]) {
      expect((await s.call('GET', `/id-checks/leaders/${l.id}`, open)).status).toBe(404);
      expect((await s.call('PUT', `/id-checks/entries/${randomUUID()}`, open, note(l.id))).status).toBe(404);
    }
  });
  it('asking the Lifegroups tab for any other quad still answers its own', async () => {
    const at = '2026-12-01T00:00:00.000Z', r = s.c.repos;
    await r.serviceSessions.save({ id: randomUUID(), importId: null, sessionDate: '2026-12-04', sessionName: 'Friday', isRegular: true, isValid: true, totalAttendance: 9, sortOrder: 0, createdAt: at });
    for (const [l, name] of [[unticked, 'Junior Girls - Sample'], [other, 'Senior Guys - Sample']] as const) {
      const g = randomUUID();
      await r.lifegroups.save({ id: g, fullName: name, shortName: 'g', grade: null, gender: null, quad: null, createdAt: at } as any);
      await r.lifegroupLeaderAttendance.saveMany([{ leaderId: l.id, lifegroupId: g, weekStart: '2026-11-28', attended: true }]);
    }
    const own = (await s.call('GET', '/id-checks/lifegroups?group=g79', open)).body;
    expect(own.viewerQuad).toBe('g79');
    expect(own.leaders.map((l: { id?: string; leaderId?: string }) => l.id ?? l.leaderId)).toContain(unticked.id);
    expect(JSON.stringify(own)).not.toContain(other.id);
    expect(JSON.stringify((await s.call('GET', '/id-checks/lifegroups?group=b1012', admin)).body)).toContain(other.id); // there to be seen, for the admin
    for (const g of ['b79', 'g1012', 'b1012', 'all']) {
      const r = await s.call('GET', `/id-checks/lifegroups?group=${g}`, open);
      expect(r.status).toBe(200);
      expect(r.body, g).toEqual(own);
    }
  });
  it('a moved entry (its author id is now the shared login) opens and can be edited', async () => {
    const id = randomUUID(), at = '2026-12-01T00:00:00.000Z';
    await s.c.repos.idChecks.upsert({ id, leaderId: mine.id, leaderName: mine.fullName, kind: 'note', heldOn: '2026-12-01', finished: false,
      authorId: jg.id, authorName: 'Old Sample Account', content: { text: 'Before' }, createdAt: at, updatedAt: at });
    const seen = (await s.call('GET', `/id-checks/leaders/${mine.id}`, open)).body.entries.find((e: { id: string }) => e.id === id);
    expect(seen).toMatchObject({ mine: true, authorName: 'Old Sample Account', content: { text: 'Before' } });
    expect((await s.call('PUT', `/id-checks/entries/${id}`, open, note(mine.id, 'After'))).status).toBe(200);
    expect((await s.call('GET', `/id-checks/leaders/${mine.id}`, open)).body.entries.find((e: { id: string }) => e.id === id).content.text).toBe('After');
  });
  it('a new entry carries the quad leader name; with no name it carries the login name; an older one keeps its own', async () => {
    const put = async (id: string) => expect((await s.call('PUT', `/id-checks/entries/${id}`, open, note(mine.id))).status).toBe(200);
    const author = async (id: string) => (await s.call('GET', `/id-checks/leaders/${mine.id}`, open)).body.entries.find((e: { id: string }) => e.id === id);
    const name = (n: string) => s.call('PUT', `/accounts/users/${jg.id}/pin`, admin, { name: n });
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    await put(a);
    expect((await name('Remy Dummyton')).status).toBe(200); // the open session goes on: the PIN did not change
    await put(b); await put(a);
    await name('');
    await put(c);
    expect([await author(a), await author(b), await author(c)].map((e) => [e.authorName, e.mine])).toEqual([['Quinn Sample', true], ['Remy Dummyton', true], [jg.displayName, true]]);
    await name('Quinn Sample');
  });
  it('a leader of another quad ticked for this login is on every tab and takes entries, both ways; the rest of that quad stays closed', async () => {
    const snr = await leader('Senior Sample', 'female', [11]), snrNot = await leader('Senior Codeman', 'female', [11]);
    const sg = (await s.c.repos.users.findByEmail('seniorgirls'))!;
    await s.call('PUT', `/accounts/users/${sg.id}/pin`, admin, { pin: PIN });
    const sgPlain = await s.login('seniorgirls'), sgOpen: Tok = { token: sgPlain, pin: (await s.call('POST', OPEN, sgPlain, { pin: PIN })).body.token };
    const gift = (await s.call('GET', '/id-checks/gifts', open)).body.gifts[0].key;
    const at = '2026-12-01T00:00:00.000Z', r = s.c.repos;
    await r.serviceSessions.save({ id: randomUUID(), importId: null, sessionDate: '2026-12-04', sessionName: 'Friday', isRegular: true, isValid: true, totalAttendance: 9, sortOrder: 0, createdAt: at });
    for (const [who, tok, l, not] of [[jg, open, snr, snrNot], [sg, sgOpen, mine, unticked]] as const) {
      for (const x of [l, not]) { // each on the roll of a group of its own
        const g = randomUUID();
        await r.lifegroups.save({ id: g, fullName: `${l === snr ? 'Senior' : 'Junior'} Girls - Cross ${x.id}`, shortName: 'g', grade: null, gender: null, quad: null, createdAt: at } as any);
        await r.lifegroupLeaderAttendance.saveMany([{ leaderId: x.id, lifegroupId: g, weekStart: '2026-11-28', attended: true }]);
      }
      const tick = (on: boolean) => s.call('PUT', '/id-checks/access', admin, { userId: who.id, leaderIds: [l.id], on });
      const ids = async (p: string) => (await s.call('GET', p, tok)).body.leaders.map((x: { id?: string; leaderId?: string }) => x.id ?? x.leaderId);
      await tick(true);
      const put = await s.call('PUT', `/id-checks/entries/${randomUUID()}`, tok, { ...note(l.id), content: { text: '', answers: { gifts01: { asked: true, note: '', picks: [gift] } } } });
      expect(put.status).toBe(200);
      for (const p of ['/id-checks', '/id-checks/overview', '/id-checks/gifts', '/id-checks/lifegroups']) {
        expect(await ids(p), `${who.email} ${p}`).toContain(l.id);
        expect(await ids(p), `${who.email} ${p}`).not.toContain(not.id);
      }
      expect((await s.call('GET', `/id-checks/leaders/${l.id}`, tok)).status).toBe(200);
      expect((await s.call('GET', `/id-checks/leaders/${not.id}`, tok)).status).toBe(404);
      expect((await s.call('PATCH', `/leaders/${l.id}`, tok, { fullName: 'Changed' })).status).toBe(403); // the tick opens Leaders Discipleship only
      if (l === snr) { await tick(false); expect(await ids('/id-checks/overview')).not.toContain(l.id); expect((await s.call('GET', `/id-checks/leaders/${l.id}`, tok)).status).toBe(404); }
    }
  });
  it('the tick grid and the archived history stay admin-only', async () => {
    for (const [m, p] of [['GET', '/id-checks/access'], ['PUT', '/id-checks/access'], ['GET', '/id-checks/archived'], ['POST', '/id-checks/archived/delete'], ['POST', '/id-checks/archived/attach'],
      ['PUT', `/accounts/users/${jg.id}/pin`], ['DELETE', `/accounts/users/${jg.id}/pin`]] as const) {
      const r = await s.call(m, p, open, m === 'GET' ? undefined : {});
      expect([r.status, r.body.code], `${m} ${p}`).toEqual([403, 'FORBIDDEN']);
    }
  });
  it('every other route answers the PIN session exactly as it answers the shared one', async () => {
    const still = (b: unknown) => JSON.stringify(b)?.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'T');
    const bad: string[] = [];
    let n = 0;
    for (const r of buildRoutes(s.c.services).filter((x) => x.auth && !x.path.startsWith('/id-checks'))) {
      const path = r.path.replace(/:\w+/g, X), body = r.method === 'GET' ? undefined : {};
      const a = await s.call(r.method, path, plain, body), b = await s.call(r.method, path, open, body);
      n++;
      if (a.status !== b.status || still(a.body) !== still(b.body)) bad.push(`${r.method} ${r.path} ${a.status} ${b.status}`);
    }
    expect(n).toBeGreaterThan(100);
    expect(bad).toEqual([]);
  }, 60_000);
  it('the proof is read on /id-checks routes only, and is no session of its own', async () => {
    const read = vi.spyOn(s.c.services.auth, 'resolveToken');
    try {
      for (const p of ['/students', '/auth/me', '/batch?sections=students']) { await s.call('GET', p, open); expect(read, p).toHaveBeenLastCalledWith(plain, undefined); }
      await s.call('GET', '/id-checks', open);
      expect(read).toHaveBeenLastCalledWith(plain, open.pin);
    } finally { read.mockRestore(); }
    for (const p of ['/id-checks', '/students']) expect((await s.call('GET', p, open.pin)).status, p).toBe(401);
    expect((await s.call('GET', '/id-checks', { token: '', pin: open.pin })).status).toBe(401);
  });
  it('a browser may send the header', async () => {
    const r = await fetch(s.base + '/id-checks', { method: 'OPTIONS' });
    expect(r.headers.get('access-control-allow-headers')!.split(',')).toContain('X-Quad-Pin');
  });
});

describe('the admin screens', () => {
  it('the quad leader name goes to the admin and to its own login, never to oversight or a Student leader', async () => {
    const nameOf = async (tok: string) => (await s.call('GET', '/accounts/users', tok)).body.find((u: User) => u.email === 'juniorgirls')?.pinName;
    expect(await nameOf(admin)).toBe('Quinn Sample');
    expect(await nameOf(await s.login('oversight'))).toBeUndefined();
    expect((await s.call('GET', '/id-checks/pin', plain)).body).toEqual({ set: true, name: 'Quinn Sample' });
    expect((await s.call('PUT', `/accounts/users/${jg.id}/pin`, open, { name: 'Someone Codeman' })).status).toBe(403);
  });
  it('Accounts shows none, set or locked to the admin only, never the hash', async () => {
    const pinOf = async (tok: string, email: string) => (await s.call('GET', '/accounts/users', tok)).body.find((u: User) => u.email === email)?.pin;
    expect(await pinOf(admin, 'juniorgirls')).toBe('set');
    expect(await pinOf(admin, 'juniorguys')).toBe('none');
    expect(await pinOf(admin, 'oversight')).toBeUndefined();
    const bg = await s.login('juniorguys'), bgId = (await s.c.repos.users.findByEmail('juniorguys'))!.id;
    await s.call('PUT', `/accounts/users/${bgId}/pin`, admin, { pin: PIN });
    for (let i = 0; i < 5; i++) await s.call('POST', OPEN, bg, { pin: '1999' });
    expect(await pinOf(admin, 'juniorguys')).toBe('locked');
    expect(await pinOf(await s.login('oversight'), 'juniorgirls')).toBeUndefined();
    expect(JSON.stringify((await s.call('GET', '/accounts/users', admin)).body)).not.toMatch(/pinHash|\$2[aby]\$/);
  });
  it('Assign leaders lists the shared logins with their quad; a tick on a Student leader or check-in login is refused', async () => {
    const g = (await s.call('GET', '/id-checks/access', admin)).body;
    expect(g.columns.find((c: { id: string }) => c.id === jg.id)).toMatchObject({ role: 'quad', quad: 'g79', leaderName: 'Quinn Sample' });
    expect(g.columns.filter((c: { leaderName: string; id: string }) => c.leaderName && c.id !== jg.id)).toEqual([]);
    for (const u of Object.values(extra)) {
      const r = await s.call('PUT', '/id-checks/access', admin, { userId: u.id, leaderIds: [mine.id], on: true });
      expect([r.status, r.body.message]).toEqual([400, 'Pick an active oversight, admin or Junior/Senior account.']);
    }
  });
  it('a login that becomes, moves between or leaves the shared logins starts with no ticks; a personal oversight login moved keeps its ticks', async () => {
    const base = (await s.c.repos.users.findByEmail('juniorgirls'))!;
    const ticksOf = async (id: string) => (await s.c.repos.idChecks.ticks()).filter((t) => t.userId === id).length;
    for (const [role, patch, left] of [['oversight', { role: 'quad', quad: 'b79' }, 0], ['quad', { quad: 'b79' }, 0], ['quad', { role: 'oversight' }, 0], ['oversight', { quad: 'b79' }, 1]] as const) {
      const u = await s.c.repos.users.save({ ...base, id: randomUUID(), email: `move${randomUUID()}`, displayName: 'Move Sample', role });
      await s.c.repos.idChecks.setTicks(u.id, [mine.id], true);
      expect((await s.call('PATCH', `/accounts/users/${u.id}`, admin, patch)).status).toBe(200);
      expect(await ticksOf(u.id), `${role} ${JSON.stringify(patch)}`).toBe(left);
      await s.c.repos.users.delete(u.id);
    }
  });
  it('moving a login to another group clears its PIN; the Edit reply carries the PIN state', async () => {
    const u = (await s.c.repos.users.findByEmail('seniorgirls'))!;
    await s.call('PUT', `/accounts/users/${u.id}/pin`, admin, { pin: PIN });
    expect((await s.call('PATCH', `/accounts/users/${u.id}`, admin, { displayName: 'Senior Girls Sample' })).body.pin).toBe('set');
    expect((await s.call('GET', '/id-checks/pin', await s.login('seniorgirls'))).body).toEqual({ set: true });
    expect((await s.call('PATCH', `/accounts/users/${u.id}`, admin, { quad: 'b1012' })).body.pin).toBe('none');
    expect((await s.call('GET', '/id-checks/pin', await s.login('seniorgirls'))).body).toEqual({ set: false });
  });
});

describe('changing the PIN', () => {
  it('needs the current one, closes the old proof and hands back a working one', async () => {
    expect((await s.call('PUT', '/id-checks/pin', open, { current: '1999', next: '3691' })).body.code).toBe('PIN_WRONG');
    const r = await s.call('PUT', '/id-checks/pin', open, { current: PIN, next: '3691' });
    expect([r.status, Object.keys(r.body)]).toEqual([200, ['token']]);
    expect((await s.call('GET', '/id-checks', open)).body.code).toBe('PIN_REQUIRED');
    expect((await s.call('GET', '/id-checks', { token: plain, pin: r.body.token })).status).toBe(200);
    expect((await s.call('POST', OPEN, plain, { pin: PIN })).body.code).toBe('PIN_WRONG');
  });
  it('the Error log holds no PIN, hash or wrong try', async () => {
    const e = await s.call('GET', '/admin/errors', admin);
    expect(e.status).toBe(200);
    expect(JSON.stringify(e.body)).not.toMatch(/2580|3691|1999|PIN_|\$2[aby]\$/);
  });
});
