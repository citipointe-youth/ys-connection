// Rev 32 (admin handover Y1-5): the pure health flags shared by sweepStale and the health push.
import { describe, it, expect } from 'vitest';
import { FRIDAY_STALE_MS, FUTURE_SKEW_MS, STALE_LIST_MS, consoleHealthFlags, newest, liveHealth, staleLists } from '../services/console-health';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import type { ConsoleRow } from '../core/link-types';
import type { ConsoleHealth } from '../core/link-contract';

const NOW = new Date('2026-12-08T03:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const ahead = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const H = 3600e3, D = 24 * H;
const con = (health: ConsoleHealth | null, o: Partial<ConsoleRow> = {}): ConsoleRow => ({ consoleId: '8f5a1c2e-0000-4000-8000-000000000001', label: 'Office PC',
  consoleVersion: '11.1@abc1234', contractVersion: 1, inWindow: true, pollSeconds: 60, capabilities: {}, linkRev: 32, lastSeenAt: ago(60_000), health, ...o } as ConsoleRow);
const fri = (outcome: 'done' | 'issues' | 'failed', at: string) => ({ at, outcome, code: outcome === 'failed' ? 'NETWORK' : null });
const none = { 'console-friday-failed': false, 'console-friday-missing': false, 'console-mail-failed': false, 'console-digest-failed': false, 'console-update-failed': false, 'console-backup-late': false, 'console-lists-stale': false, 'console-forms-short': false };
const only = (...on: (keyof typeof none)[]) => ({ ...none, ...Object.fromEntries(on.map((k) => [k, true])) });

describe('consoleHealthFlags', () => {
  it('constants', () => {
    expect(FRIDAY_STALE_MS).toBe((7 * 24 + 4) * 3600e3);
    expect(FUTURE_SKEW_MS).toBe(24 * 3600e3);
  });
  it('all five false for null, rev < 32, no report, and a healthy report', () => {
    const good: ConsoleHealth = { lastFriday: fri('done', ago(3 * D)), digest: { at: ago(D), outcome: 'done', code: null },
      mail: { ok: true, at: ago(H), code: null, since: null }, update: { ok: true, at: ago(H), code: null } };
    expect(consoleHealthFlags(null, NOW)).toEqual({ codes: none, keys: {} });
    expect(consoleHealthFlags(con(good, { linkRev: 31 }), NOW)).toEqual({ codes: none, keys: {} });
    expect(consoleHealthFlags(con(null), NOW)).toEqual({ codes: none, keys: {} });
    expect(consoleHealthFlags(con({}), NOW)).toEqual({ codes: none, keys: {} });
    expect(consoleHealthFlags(con(good), NOW)).toEqual({ codes: none, keys: {} });
  });
  it('friday-failed, with the push key friday:${at}', () => {
    const at = ago(2 * D);
    expect(consoleHealthFlags(con({ lastFriday: fri('failed', at) }), NOW)).toEqual({ codes: only('console-friday-failed'), keys: { friday: `friday:${at}` } });
    expect(consoleHealthFlags(con({ lastFriday: fri('issues', at) }), NOW).codes).toEqual(none);
  });
  it('friday-missing: older than 7 d 4 h, PC seen in 24 h, lastFriday present; key friday-missing:${at}', () => {
    const at = ago(FRIDAY_STALE_MS + 1);
    expect(consoleHealthFlags(con({ lastFriday: fri('done', at) }), NOW)).toEqual({ codes: only('console-friday-missing'), keys: { fridayMissing: `friday-missing:${at}` } });
    expect(consoleHealthFlags(con({ lastFriday: fri('done', ago(FRIDAY_STALE_MS)) }), NOW).codes).toEqual(none); // exactly 7 d 4 h is not older
    expect(consoleHealthFlags(con({ lastFriday: null }), NOW).codes).toEqual(none); // a null lastFriday never raises it
    expect(consoleHealthFlags(con({ lastFriday: fri('done', at) }, { lastSeenAt: ago(D + 1) }), NOW).codes).toEqual(none); // PC unseen 24 h: the silent alert's job
    expect(consoleHealthFlags(con({ lastFriday: fri('done', at) }, { lastSeenAt: ago(D) }), NOW).codes).toEqual(only('console-friday-missing'));
  });
  it('mail-failed with key mail:${since}; ok true is quiet; since null has one fixed key whatever the at (G-seam 1)', () => {
    const since = ago(2 * D);
    expect(consoleHealthFlags(con({ mail: { ok: false, at: ago(H), code: 'auth', since } }), NOW)).toEqual({ codes: only('console-mail-failed'), keys: { mail: `mail:${since}` } });
    expect(consoleHealthFlags(con({ mail: { ok: true, at: ago(H), code: null, since: null } }), NOW).codes).toEqual(none);
    const key = (at: string) => consoleHealthFlags(con({ mail: { ok: false, at, code: 'other', since: null } }), NOW).keys.mail;
    expect(key(ago(H))).toBe('mail:no-since');
    expect(key(ago(2 * H))).toBe(key(ago(H))); // two claims, two `at` values: the same once-key, so one push
  });
  it('digest-failed only within 8 days; update-failed whenever ok is false', () => {
    expect(consoleHealthFlags(con({ digest: { at: ago(8 * D), outcome: 'failed', code: 'NETWORK' } }), NOW).codes).toEqual(only('console-digest-failed'));
    expect(consoleHealthFlags(con({ digest: { at: ago(8 * D + 1), outcome: 'failed', code: 'NETWORK' } }), NOW).codes).toEqual(none);
    expect(consoleHealthFlags(con({ update: { ok: false, at: ago(40 * D), code: 'swap-failed' } }), NOW).codes).toEqual(only('console-update-failed'));
    expect(consoleHealthFlags(con({ update: { ok: true, at: ago(H), code: null } }), NOW).codes).toEqual(none);
  });
  it('forms-short while the report says so, with no push key; null or absent (an older console) is quiet', () => {
    expect(consoleHealthFlags(con({ formsShort: { kind: 'child', n: 2, last: 25 } }), NOW)).toEqual({ codes: only('console-forms-short'), keys: {} });
    expect(consoleHealthFlags(con({ formsShort: null }), NOW).codes).toEqual(none);
    expect(consoleHealthFlags(con({ update: null }), NOW).codes).toEqual(none);
  });
  it('Review Focus 1: an at/since later than now + 24 h is "not reported" (exactly 24 h allowed, 24 h + 1 ms not)', () => {
    expect(consoleHealthFlags(con({ lastFriday: fri('failed', ahead(FUTURE_SKEW_MS)) }), NOW).codes).toEqual(only('console-friday-failed'));
    expect(consoleHealthFlags(con({ lastFriday: fri('failed', ahead(FUTURE_SKEW_MS + 1)) }), NOW)).toEqual({ codes: none, keys: {} });
    expect(consoleHealthFlags(con({ digest: { at: ahead(FUTURE_SKEW_MS + 1), outcome: 'failed', code: null } }), NOW).codes).toEqual(none);
    expect(consoleHealthFlags(con({ update: { ok: false, at: ahead(FUTURE_SKEW_MS + 1), code: 'broken' } }), NOW).codes).toEqual(none);
    const mail = (at: string, since: string | null) => con({ mail: { ok: false, at, code: 'other', since } });
    expect(consoleHealthFlags(mail(ago(H), ahead(FUTURE_SKEW_MS)), NOW).codes).toEqual(only('console-mail-failed'));
    expect(consoleHealthFlags(mail(ago(H), ahead(FUTURE_SKEW_MS + 1)), NOW)).toEqual({ codes: none, keys: {} }); // a future since alone makes mail absent
    expect(consoleHealthFlags(mail(ahead(FUTURE_SKEW_MS + 1), ago(H)), NOW).codes).toEqual(none);
  });
  it('rev 33 backup-late: over 50 h since the last good one, also with the PC off; never when off, fresh or in the future', () => {
    const b = (lastOkAt: string | null, ok = true) => con({ backup: { ok, at: ago(H), lastOkAt, code: ok ? null : 'network' } });
    const old = ago(50 * H + 1);
    expect(consoleHealthFlags(b(old), NOW)).toEqual({ codes: only('console-backup-late'), keys: { backup: `backup:${old}` } });
    expect(consoleHealthFlags({ ...b(old), lastSeenAt: ago(9 * D) }, NOW).codes).toEqual(only('console-backup-late'));
    expect(consoleHealthFlags(b(ago(50 * H), false), NOW).codes).toEqual(none); // one failed try is the console's own email
    expect(consoleHealthFlags(b(null, false), NOW)).toEqual({ codes: only('console-backup-late'), keys: { backup: `backup:never:${ago(H).slice(0, 10)}` } });
    expect(consoleHealthFlags(b(null), NOW).codes).toEqual(none); // just switched on
    expect(consoleHealthFlags(b(ahead(2 * D)), NOW).codes).toEqual(none);
    expect(consoleHealthFlags(con({ backup: null }), NOW).codes).toEqual(none);
  });
  it('one absent member leaves the others live', () => {
    const r = consoleHealthFlags(con({ lastFriday: fri('failed', ahead(2 * D)), update: { ok: false, at: ago(H), code: 'broken' } }), NOW);
    expect(r.codes).toEqual(only('console-update-failed'));
  });
});

describe('newest and liveHealth', () => {
  it('two consoles: the newest by lastSeenAt supplies the flags; a stale rev-31 one never does', () => {
    const bad: ConsoleHealth = { update: { ok: false, at: ago(H), code: 'broken' } };
    const stale31 = con(bad, { consoleId: 'a', linkRev: 31, lastSeenAt: ago(3 * H) });
    const fresh32 = con({ update: { ok: true, at: ago(H), code: null } }, { consoleId: 'b', lastSeenAt: ago(60_000) });
    expect(newest([stale31, fresh32])?.consoleId).toBe('b');
    expect(consoleHealthFlags(newest([stale31, fresh32]), NOW).codes).toEqual(none);
    const fresh31 = con(bad, { consoleId: 'c', linkRev: 31, lastSeenAt: ago(1000) }); // rolled back: newest, so no codes even though an older rev-32 row had one
    const old32 = con(bad, { consoleId: 'd', lastSeenAt: ago(2 * H) });
    expect(consoleHealthFlags(newest([old32, fresh31]), NOW).codes).toEqual(none);
    expect(newest([])).toBeNull();
  });
  it('liveHealth: null below rev 32', () => {
    expect(liveHealth(con({ mail: null }, { linkRev: 31 }))).toBeNull();
    expect(liveHealth(con({ mail: null }))).toEqual({ mail: null });
    expect(liveHealth(con({}))).toBeNull(); // R-L1 M4: a block whose every member failed validation is no report
    expect(liveHealth(con({ mail: undefined }))).toBeNull();
  });
});

describe('staleLists (Y4)', () => {
  const on = { ...MINISTRY_CONFIG_DEFAULTS.modules, checkin: 'on', flows: 'on' } as any, seen = { lastSeenAt: ago(60_000) };
  const m = (kind: string, ageMs: number | null, rowCount = 5) => ({ kind, takenAt: ageMs === null ? null : ago(ageMs), rowCount }) as any;
  const kinds = (ms: any[], mod = on, c: any = seen) => staleLists(ms, mod, c, NOW).map((x) => x.kind);
  it('11 h 59 is good, 12 h 1 min is stale', () => {
    expect(STALE_LIST_MS).toBe(12 * H);
    expect(kinds([m('roster', 12 * H - 60_000)])).toEqual([]);
    expect(kinds([m('roster', 12 * H + 60_000)])).toEqual(['roster']);
    expect(staleLists([m('roster', 2 * D)], on, seen, NOW)).toEqual([{ kind: 'roster', takenAt: ago(2 * D) }]);
  });
  it('skips: no lists, never taken, console away over 1 h, no console', () => {
    expect(kinds([])).toEqual([]);
    expect(kinds([m('roster', null)])).toEqual([]);
    expect(kinds([m('roster', 2 * D)], on, { lastSeenAt: ago(H + 60_000) })).toEqual([]);
    expect(kinds([m('roster', 2 * D)], on, null)).toEqual([]);
  });
  it('services and flows follow their modules; an empty flows list is never stale; roster and groups never skip', () => {
    const off = { ...on, checkin: 'off', lifegroupReport: 'off', flows: 'off' } as any, all = ['roster', 'groups', 'services', 'flows'].map((k) => m(k, 2 * D));
    expect(kinds(all, off)).toEqual(['roster', 'groups']);
    expect(kinds(all)).toEqual(['roster', 'groups', 'services', 'flows']);
    for (const k of ['checkin', 'lifegroupReport', 'flows']) expect(kinds([m('services', 2 * D)], { ...off, [k]: 'on' })).toEqual(['services']);
    expect(kinds([m('flows', 2 * D, 0)])).toEqual([]);
  });
});
