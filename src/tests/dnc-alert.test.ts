// L2 T24/T25 (design 2.3, 2.4): a DNC flag tells the connected leaders (push + feed); a lift tells admin as a count. Fictional names only.
import { describe, it, expect } from 'vitest';
import type { AddressInfo } from 'node:net';
import { planDnc, planDncLift, dncText, makeDncKind, makeDncLiftKind, makeDncFeedJob } from '../services/dnc-alert';
import { InMemoryNoticeRepository } from '../repositories/in-memory/in-memory.repositories';
import { buildContainer } from '../container';
import { buildRoutes } from '../api/http/router';
import { createApp } from '../api/http/express-adapter';
import { makeAlertRun } from '../services/alert-run.service';
import { InMemoryNoticePushRepository, InMemoryAlertSendRepository } from '../repositories/in-memory/in-memory.repositories';
import { LINK_CONTRACT_VERSION } from '../core/link-contract';
import { makeSyncController } from '../api/controllers/sync.controller';

const NOW = new Date('2026-12-05T00:00:00.000Z');
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const sid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const L1 = sid(901), L2 = sid(902);
const row = (n: number, consent: string, dncSince: string | null, studentId: string | null = sid(n)) =>
  ({ personId: `p${n}`, firstName: 'X', lastName: 'Y', gender: 'male', grade: 9, kind: 'student', active: true, studentId,
    match: studentId ? 'auto' : 'none', updatedAt: NOW.toISOString(), consent, dncSince }) as never;
const STUDENTS = [[1, 'Sam', 9], [2, 'Tom', 8], [3, 'Uma', 10], [4, 'Vic', 7], [5, 'Wes', 12]].map(([n, firstName, grade]) =>
  ({ id: sid(n as number), firstName, lastName: 'Sample', grade }));
function deps(rows: unknown[], conns: [number, string][] = [[1, L1], [1, L2], [2, L1]]) {
  return { link: { roster: async () => rows as never }, students: { findAll: async () => STUDENTS as never },
    connections: { findByStudent: async (id: string) => conns.filter(([n]) => sid(n) === id).map(([, leaderId]) => ({ studentId: id, leaderId })) as never } };
}

describe('L2 T24 planDnc / planDncLift / dncText', () => {
  it('one item per connected leader, keyed dnc:<studentId>:<dncSince>, no name in the key', async () => {
    const items = await planDnc(deps([row(1, 'all', ago(1))]), NOW);
    expect(items.map((i) => [i.leaderId, i.key])).toEqual([[L1, `dnc:${sid(1)}:${ago(1)}`], [L2, `dnc:${sid(1)}:${ago(1)}`]]);
    expect(items[0]).toMatchObject({ studentId: sid(1), firstName: 'Sam', grade: 9 });
    expect(JSON.stringify(items.map((i) => i.key))).not.toContain('Sam');
  });
  it('nothing for a null or >3-day dncSince, a lifted row, or a name-key DNC (no studentId)', async () => {
    expect(await planDnc(deps([row(1, 'all', null), row(2, 'contact', ago(73)), row(1, 'ok', ago(1)), row(2, 'all', ago(1), null)]), NOW)).toEqual([]);
  });
  it('a lift: one count, key from the newest dncSince, matched ids only', async () => {
    const p = await planDncLift(deps([row(1, 'ok', ago(5)), row(2, 'unknown', ago(2)), row(3, 'ok', ago(1), null), row(4, 'ok', ago(80)), row(5, 'all', ago(1))]), NOW);
    expect(p).toEqual({ n: 3, key: `dnc_lift:${ago(1)}`, ids: [sid(1), sid(2)] });
    expect(await planDncLift(deps([row(1, 'ok', null)]), NOW)).toBeNull();
  });
  it('dncText groups at most 3 names', () => {
    expect(dncText([{ firstName: 'Sam', grade: 9 }])).toBe('Do not contact: Sam (Yr 9). Please stop texting or calling.');
    expect(dncText([['Sam', 9], ['Tom', 8], ['Uma', 10], ['Vic', 7], ['Wes', null]].map(([firstName, grade]) => ({ firstName: firstName as string, grade: grade as number | null }))))
      .toBe('Do not contact: Sam (Yr 9), Tom (Yr 8), Uma (Yr 10) and 2 more. Please stop texting or calling.');
  });
});

const VAPID = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:x@example.com' };
const user = (id: string, role: string) => ({ id, role, quad: null, status: 'active', displayName: 'Login' });
const sub = (n: string, userId: string, leaderId: string | null) =>
  ({ id: n, userId, endpoint: `https://push.example.com/${n}`, p256dh: 'p', auth: 'a', createdAt: NOW.toISOString(), leaderId, bdayOn: true, lgremOn: true });
/** A real alert run with the two kinds; leader L1's device dA, L2's dB, the admin's dAdmin (no leader picked). */
async function makeRun(getRows: () => unknown[]) {
  const subs = new InMemoryNoticePushRepository(), claims = new InMemoryAlertSendRepository();
  await subs.save(sub('dA', 'uA', L1)); await subs.save(sub('dB', 'uB', L2)); await subs.save(sub('dAdmin', 'uAdmin', null));
  const sent: { to: string; body: any }[] = [], logged: unknown[] = [];
  const d = { ...deps([]), link: { roster: async () => getRows() as never } };
  const run = makeAlertRun({ subs, users: { findAll: async () => [user('uA', 'oversight'), user('uB', 'oversight'), user('uAdmin', 'admin')] as never },
    leaders: { findAll: async () => [L1, L2].map((id) => ({ id, active: true, gender: 'male', grades: [9] })) as never },
    settings: { getSettings: async () => ({ ministryConfig: { modules: { notices: 'on' }, structure: { timeZone: 'Australia/Brisbane' } } }) } as never,
    claims, env: VAPID, errorLog: { record: async (r) => { logged.push(r); } },
    sender: async (s, payload) => { sent.push({ to: s.endpoint.split('/').pop()!, body: JSON.parse(String(payload)) }); } },
  [makeDncKind({ ...d, claims }), makeDncLiftKind(d)]);
  return { run, sent, logged };
}

describe('L2 T24 dnc and dnc_lift push kinds', () => {
  const make = makeRun;
  it('two students for one leader make one grouped push; the same dncSince never pushes twice; a new transition does', async () => {
    let rows = [row(1, 'all', ago(1)), row(2, 'contact', ago(2))];
    const m = await make(() => rows);
    await m.run.run(NOW, ['dnc']);
    expect(m.sent.map((s) => s.to).sort()).toEqual(['dA', 'dB']);
    const a = m.sent.find((s) => s.to === 'dA')!.body;
    expect(a).toMatchObject({ title: 'Do not contact', tag: 'dnc', body: 'Do not contact: Sam (Yr 9), Tom (Yr 8). Please stop texting or calling.', screen: 'dnc', ids: [sid(1), sid(2)] }); // L2-SPA T-2: was screen 'student'
    await m.run.run(NOW, ['dnc']);
    expect(m.sent.length).toBe(2);
    rows = [row(1, 'all', ago(0.5)), row(2, 'contact', ago(2))];
    await m.run.run(NOW, ['dnc']);
    expect(m.sent.slice(2).map((s) => [s.to, s.body.body])).toEqual(expect.arrayContaining([['dA', 'Do not contact: Sam (Yr 9). Please stop texting or calling.']]));
    expect(m.sent.length).toBe(4);
  });
  it('L2-SPA T-2: a lift push opens the lift list (screen dnclift), ids capped at the route 10-id limit', async () => {
    const m = await make(() => Array.from({ length: 12 }, (_, i) => row(i + 1, 'ok', ago(1))));
    await m.run.run(NOW, ['dnc_lift']);
    const b = m.sent[0]!.body;
    expect(b.screen).toBe('dnclift');
    expect(b.ids).toHaveLength(10);
    expect(b.body).toContain('12 students');
  });
  it('a lift sends one count push to admin, once', async () => {
    const m = await make(() => [row(1, 'ok', ago(1)), row(2, 'ok', ago(2))]);
    await m.run.run(NOW, ['dnc_lift']); await m.run.run(NOW, ['dnc_lift']);
    expect(m.sent).toEqual([{ to: 'dAdmin', body: expect.objectContaining({ body: '2 students are no longer marked Do not contact. Check each one.', ids: [sid(1), sid(2)] }) }]);
    expect(JSON.stringify(m.logged)).not.toContain('Sam');
  });
});

describe('L2 T24 POST /sync/alerts sends the dnc push', () => {
  it('after a flag turns DNC, the connected leader gets one dnc push (always-run list)', async () => {
    const since = new Date(Date.now() - 3_600_000).toISOString(); // the controller runs on the real clock
    const m = await makeRun(() => [row(1, 'all', since)]);
    const c = makeSyncController({ sync: { housekeep: async () => {} } as never, reconcile: {} as never, nightSummary: {} as never, autoRun: { tick: async () => {}, promptHold: async () => "pass" as const }, alerts: m.run });
    const body = { contractVersion: LINK_CONTRACT_VERSION, consoleId: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a' };
    await c.alerts({ body } as never);
    await c.alerts({ body } as never);
    expect(m.sent.filter((s) => s.body.tag === 'dnc').map((s) => s.to).sort()).toEqual(['dA', 'dB']);
  });
});

describe('L2 T25 dncFeed job', () => {
  const users = [user('uA', 'oversight'), { ...user('uQ', 'oversight'), quad: 'b79' }, user('uAdmin', 'admin'), { ...user('uOff', 'admin'), status: 'inactive' }];
  async function job(rows: unknown[]) {
    const notices = new InMemoryNoticeRepository(); await notices.init();
    const run = makeDncFeedJob({ ...deps(rows), users: { findAll: async () => users as never }, notices }).run;
    return { notices, run };
  }
  it('one dnc row per connected leader (key, ref = student id); a second run adds none', async () => {
    const j = await job([row(1, 'all', new Date(Date.now() - 3_600_000).toISOString())]);
    await j.run(); await j.run();
    const all = await j.notices.findAll();
    expect(all.map((n) => [n.kind, n.toLeaderId, n.ref, n.title, n.body]).sort()).toEqual([L1, L2].map((l) =>
      ['dnc', l, sid(1), 'Do not contact', 'Do not contact: Sam (Yr 9). Please stop texting or calling.']));
    expect(all[0]!.key).toMatch(/^dnc:/);
  });
  it('a lift: one dnc_lift row per active admin login, none for oversight logins', async () => {
    const t = new Date(Date.now() - 3_600_000).toISOString();
    const j = await job([row(1, 'ok', t), row(2, 'unknown', t)]);
    await j.run(); await j.run();
    expect((await j.notices.findAll()).map((n) => [n.kind, n.toUserId, n.ref, n.body]))
      .toEqual([['dnc_lift', 'uAdmin', `${sid(1)},${sid(2)}`, '2 students are no longer marked Do not contact. Check each one.']]);
  });
});

describe('L2 T25 POST /sync/alerts writes the feed with push off and the module off', () => {
  it('the leader reads its dnc row; a second run adds no second row', async () => {
    const saved = process.env['LINK_SYNC_TOKEN'];
    const TOKEN = 'Tk_' + 'f5'.repeat(20);
    process.env['LINK_SYNC_TOKEN'] = TOKEN;
    for (const k of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY']) expect(process.env[k]).toBeUndefined();
    const c = await buildContainer();
    const leader = (await c.repos.leaders.findAll())[0]!, st = (await c.repos.students.findAll())[0];
    expect((await c.repos.settings.getSettings()).ministryConfig.modules.notices).not.toBe('on');
    const studentId = st?.id ?? sid(1);
    if (!st) await c.repos.students.save({ ...(STUDENTS[0] as object), gender: 'male' } as never);
    await c.repos.connections.save({ id: 'c1', studentId, leaderId: leader?.id ?? L1, assignedByRole: 'admin', createdAt: new Date().toISOString() } as never);
    const r0 = { personId: 'p1', firstName: 'Sam', lastName: 'Sample', gender: 'male', grade: 9, kind: 'student', consent: 'ok' };
    await c.repos.link.replaceMirror('roster', [r0] as never, { takenAt: new Date(Date.now() - 60_000).toISOString(), consoleId: sid(900) });
    await c.repos.link.setMatches([{ personId: 'p1', studentId, match: 'manual' }]);
    await c.repos.link.replaceMirror('roster', [{ ...r0, consent: 'all' }] as never, { takenAt: new Date().toISOString(), consoleId: sid(900) });
    const server = createApp(buildRoutes(c.services), c.services.auth).listen(0);
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      for (let i = 0; i < 2; i++) {
        const r = await fetch(`${base}/sync/alerts`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
          body: JSON.stringify({ contractVersion: LINK_CONTRACT_VERSION, consoleId: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a' }) });
        expect(r.status).toBe(200);
      }
      const me = { id: 'u-j', role: 'leader', displayName: 'J', grade: null, quad: null, gender: null, leaderId: leader?.id ?? L1 } as never;
      const feed = (await c.services.notice.list(me)).filter((n) => n.kind === 'dnc');
      expect(feed.map((n) => n.ref)).toEqual([studentId]);
    } finally {
      server.close();
      if (saved === undefined) delete process.env['LINK_SYNC_TOKEN']; else process.env['LINK_SYNC_TOKEN'] = saved;
    }
  });
});
