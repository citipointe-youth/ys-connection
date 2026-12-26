// 26 Dec 2026: a roster push no longer rewrites unchanged rows, so how fresh a contact state is comes from the row AND the last full
// push that landed. It must never read fresh when the roster is old, nor old when a push has just confirmed it.
import { describe, it, expect } from 'vitest';
import { makeDnc } from '../services/dnc';
import { makeSyncService } from '../services/sync.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemorySettingsRepository, InMemoryStudentRepository, InMemoryUserRepository } from '../repositories/in-memory';
import { SupabaseLinkRepository } from '../repositories/supabase/supabase.link';
import { dedupeReads } from '../utils/inflight-dedupe';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T0 = Date.parse('2026-12-03T00:00:00.000Z'), H = 3_600_000;
const iso = (hours: number) => new Date(T0 + hours * H).toISOString();
const CONSOLE = u(601);
const row = (n: number, o: object = {}) => ({ personId: u(n), firstName: 'Sam', lastName: `Sample${n}`, gender: 'female', grade: 9, kind: 'student', consent: 'ok', ...o });
const N = 24, ALL = Array.from({ length: N }, (_, i) => row(100 + i));

async function setup() {
  const clock = { t: T0 }, now = () => new Date(clock.t);
  const link = new InMemoryLinkRepository({ now });
  const settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository(), users = new InMemoryUserRepository();
  for (const r of [settings, students, users]) await r.init();
  const sync = makeSyncService({ link, settings, students, users, now });
  const push = (rows: unknown[], takenAt = clock.t) => sync.push('roster', { contractVersion: 1, consoleId: CONSOLE, takenAt: new Date(takenAt).toISOString(), rows }) as Promise<{ applied: boolean }>;
  await students.saveMany(ALL.map((r) => ({ id: r.personId, firstName: r.firstName, lastName: r.lastName, grade: r.grade, gender: r.gender, quad: null,
    createdAt: iso(0), updatedAt: iso(0) })) as never);
  await push(ALL);
  await link.setMatches(ALL.map((r) => ({ personId: r.personId, studentId: r.personId, match: 'manual' as const })));
  const at = async (hours: number, n = 100) => { clock.t = T0 + hours * H; return makeDnc({ link }).contact(u(n), clock.t); };
  return { clock, link, push, at };
}

describe('contact freshness after a roster push', () => {
  it('no push for over 27 hours: may be out of date', async () => {
    const h = await setup();
    expect(await h.at(26.9)).toMatchObject({ asOf: iso(0), stale: false });
    expect(await h.at(27.1)).toMatchObject({ asOf: iso(0), stale: true });
  });
  it('an unchanged push confirms every row it carried, though none is rewritten', async () => {
    const h = await setup();
    h.clock.t = T0 + 30 * H;
    expect((await h.push(ALL)).applied).toBe(true);
    expect((await h.link.roster())[0]!.updatedAt).toBe(iso(0));
    expect(await h.at(31)).toMatchObject({ state: 'ok', asOf: iso(30), stale: false });
    expect(await h.at(57.1)).toMatchObject({ asOf: iso(30), stale: true });
  });
  it('a changed row shows its new state, fresh, and its neighbours stay fresh too', async () => {
    const h = await setup();
    h.clock.t = T0 + 30 * H;
    await h.push(ALL.map((r, i) => (i ? r : { ...r, consent: 'contact' })));
    expect(await h.at(30)).toMatchObject({ state: 'dnc', dncSince: iso(30), asOf: iso(30), stale: false });
    expect(await h.at(30, 101)).toMatchObject({ state: 'ok', asOf: iso(30), stale: false });
  });
  it('the time is when the console read Elvanto, not when a late push landed', async () => {
    const h = await setup();
    h.clock.t = T0 + 30 * H;
    await h.push(ALL, T0 + 2 * H);
    expect(await h.at(30)).toMatchObject({ asOf: iso(2), stale: true });
  });
  it('a person missing from a partial push is not confirmed by it, nor by any later one; the others are', async () => {
    const h = await setup();
    h.clock.t = T0 + 10 * H;
    await h.push(ALL.slice(1)); // person 100 dropped: stamped as inactive now
    h.clock.t = T0 + 40 * H;
    await h.push(ALL.slice(1));
    expect(await h.at(40)).toMatchObject({ asOf: iso(10), stale: true });
    expect(await h.at(40, 101)).toMatchObject({ asOf: iso(40), stale: false });
  });
  it('a short push (under half), an older one and one from the future are refused and confirm nobody', async () => {
    const h = await setup();
    h.clock.t = T0 + 30 * H;
    expect((await h.push(ALL.slice(0, 5))).applied).toBe(false);
    expect((await h.push(ALL, T0 - H)).applied).toBe(false);
    expect((await h.push(ALL, T0 + 40 * H)).applied).toBe(false);
    expect(await h.at(30)).toMatchObject({ asOf: iso(0), stale: true });
  });
  it('a push that fails part way confirms nobody', async () => {
    const h = await setup();
    h.clock.t = T0 + 30 * H;
    const real = h.link.replaceMirror;
    h.link.replaceMirror = async () => { throw new Error('db down'); };
    await expect(h.push(ALL)).rejects.toThrow('db down');
    h.link.replaceMirror = real;
    expect(await h.at(30)).toMatchObject({ asOf: iso(0), stale: true });
  });
  it('a refresh of one person confirms that person only', async () => {
    const h = await setup();
    h.clock.t = T0 + 30 * H;
    await h.link.mergeRoster([ALL[0] as never], []);
    expect(await h.at(30)).toMatchObject({ asOf: iso(30), stale: false });
    expect(await h.at(30, 101)).toMatchObject({ asOf: iso(0), stale: true });
  });
  it('a name match (do not contact) follows the same rule for its roster row', async () => {
    const h = await setup();
    const students = { findAll: async () => [{ id: 'sX', firstName: 'Sam', lastName: 'Sample900', grade: 9, gender: 'female' }] as never };
    h.clock.t = T0 + 30 * H;
    await h.push([...ALL, row(900, { consent: 'all' })]);
    h.clock.t = T0 + 60 * H;
    await h.push([...ALL, row(900, { consent: 'all' })]);
    expect(await makeDnc({ link: h.link, students }).contact('sX', h.clock.t)).toMatchObject({ state: 'dnc', byName: true, asOf: iso(60), stale: false });
  });
});

describe('rosterAsOf on the database', () => {
  it('reads the push time BEFORE the rows, and never joins a roster read that began earlier (old rows with a new time)', async () => {
    const sent: string[] = [];
    let free = () => {};
    const held = new Promise<void>((r) => { free = r; });
    let first = true;
    const sql = ((s: TemplateStringsArray | string, ...v: unknown[]) => {
      if (typeof s === 'string') return s;
      const table = String(v[0]);
      if (/as v from/.test(s.join(''))) { sent.push('check ' + table); const wait = table === 'link_roster' && first; if (wait) first = false; return (wait ? held : Promise.resolve()).then(() => [{ v: '0:0' }]); }
      return Object.assign(Promise.resolve([]), {});
    }) as never;
    const repo = dedupeReads(new SupabaseLinkRepository(sql), 'fresh-test', ['roster', 'mirrorState']);
    const early = repo.roster(); // began before the push landed
    const r = await repo.rosterAsOf(); // hangs here if it joins the early read
    expect(r).toEqual({ rows: [], takenAt: null });
    expect(sent).toEqual(['check link_roster', 'check link_mirror_state', 'check link_roster']);
    free(); await early;
  });
});
