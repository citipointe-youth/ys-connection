// Shared ILinkRepository suite (spec 2026-10-12-elvanto-link-app-design.md §4.2). Runs on the memory repo always and on
// SupabaseLinkRepository only against a scratch database (LINK_TEST_DATABASE_URL). Time-based cases age rows with
// `backdate` so the Supabase run uses the real DB clock.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ILinkRepository, LinkRosterPushRow } from '../../repositories/interfaces/link.repository';
import type { ActionType, Capabilities, ClaimArgs, ResultItem, NewOutboxRow, LinkLogRow, LinkServiceRow, LinkGroupRow, LinkFlowRow, LinkRosterRow } from '../../core/link-types';
import { LinkIdExists, LinkOpenDuplicate } from '../../core/errors/link-errors';
import { ResultResponse } from '../../core/link-contract';

export type LinkTable = 'link_outbox' | 'link_roster' | 'link_log';
export interface LinkRepoHarness {
  repo: ILinkRepository;
  backdate(table: LinkTable, id: string, column: string, iso: string): Promise<void>;
  /** The stored note, decrypted (the repo itself never returns it outside a claim). */
  peekNote(id: string): Promise<string | null>;
  cleanup(): Promise<void>;
}
/** `decrypt` sees the plaintext note and may throw to make it unreadable. */
export type MakeLinkRepo = (opts?: { decrypt?: (note: string, id: string) => string }) => Promise<LinkRepoHarness>;

const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();
const ALL_LIVE: Capabilities = { checkIn: 'live', checkOut: 'live', submitReport: 'live', editReport: 'live',
  completeStep: 'live', firstTimerCheckIn: 'live' };

export function newRow(over: Partial<NewOutboxRow> = {}): NewOutboxRow {
  const id = over.id ?? randomUUID();
  const personId = over.personId === undefined ? randomUUID() : over.personId;
  return { id, type: 'checkIn', payload: { serviceTimeId: randomUUID(), serviceId: randomUUID(), personId },
    note: null, dedupeKey: `key:${id}`, serviceDate: '2026-10-16', studentId: null, personId,
    createdBy: randomUUID(), leaderId: null, leaderName: 'Leader One', ...over };
}
export function claimArgs(over: Partial<ClaimArgs> = {}, consoleId = randomUUID()): ClaimArgs {
  return { console: { consoleId, label: 'Desk', contractVersion: 1, consoleVersion: '1.0.0', inWindow: true,
    pollSeconds: 60, capabilities: { ...ALL_LIVE }, linkRev: 1 }, max: 20, leaseSeconds: 180, cutoffDays: 3,
    leaseLostMs: 3_600_000, ...over };
}
function logRow(over: Partial<LinkLogRow> = {}): LinkLogRow {
  return { id: randomUUID(), at: new Date().toISOString(), userId: randomUUID(), login: 'grade9g', deviceId: 'dev-1',
    deviceLabel: 'iPhone · Safari', event: 'checkIn', leaderId: null, leaderName: null, prevLeaderId: null,
    prevLeaderName: null, targetKind: 'person', targetId: randomUUID(), targetName: 'Alex Sample', outboxId: null,
    outcome: 'saved', ...over };
}
const roster = (personId: string, firstName = 'Alex'): LinkRosterPushRow =>
  ({ personId, firstName, lastName: 'Sample', gender: 'male', grade: 9, kind: 'student' });

export function describeLinkRepo(name: string, make: MakeLinkRepo) {
  describe(`ILinkRepository (${name})`, () => {
    let h: LinkRepoHarness;
    let repo: ILinkRepository;
    const harnesses: LinkRepoHarness[] = [];
    const extra = async (opts: Parameters<MakeLinkRepo>[0]) => { const x = await make(opts); harnesses.push(x); return x; };
    beforeEach(async () => { h = await make(); repo = h.repo; });
    afterEach(async () => { await h.cleanup(); while (harnesses.length) await harnesses.pop()!.cleanup(); });

    describe('insertAction / getAction', () => {
      it('returns the row pending with attempts 0', async () => {
        const n = newRow({ note: 'secret' });
        const r = await repo.insertAction(n);
        expect(r).toMatchObject({ id: n.id, type: 'checkIn', status: 'pending', attempts: 0, reason: null, detail: null,
          retryAt: null, leaseOwner: null, leaseUntil: null, resultAt: null, sentLogKey: null, reportId: null,
          serviceDate: '2026-10-16', dedupeKey: n.dedupeKey, createdBy: n.createdBy, leaderName: 'Leader One' });
        expect(r.payload).toEqual(n.payload);
        expect(typeof r.createdAt).toBe('string');
        const g = await repo.getAction(n.id);
        expect(g).toMatchObject({ id: n.id, status: 'pending', note: null });
        expect(await repo.getAction(randomUUID())).toBeNull();
      });
      it('a second open row with the same key throws LinkOpenDuplicate(existingId); free again after cancel', async () => {
        const a = await repo.insertAction(newRow({ dedupeKey: 'same' }));
        const err = await repo.insertAction(newRow({ dedupeKey: 'same' })).catch((e) => e);
        expect(err).toBeInstanceOf(LinkOpenDuplicate);
        expect(err.extra).toEqual({ existingId: a.id });
        expect(await repo.cancelPending(a.id)).toBe(true);
        const b = await repo.insertAction(newRow({ dedupeKey: 'same' }));
        expect(b.status).toBe('pending');
      });
      it('A8 / APP-72: the same id twice throws LinkIdExists (insert on conflict (id) do nothing, nothing changed)', async () => {
        const n = newRow();
        await repo.insertAction(n);
        const err = await repo.insertAction({ ...n, leaderName: 'Someone Else' }).catch((e) => e);
        expect(err).toBeInstanceOf(LinkIdExists);
        expect(await repo.getAction(n.id)).toMatchObject({ id: n.id, leaderName: 'Leader One' });
      });
    });

    describe('listActions', () => {
      it('filters by every field, newest first, note always null', async () => {
        const user = randomUUID(); const st = randomUUID(); const grp = randomUUID(); const person = randomUUID();
        const a = await repo.insertAction(newRow({ createdBy: user, note: 'n', serviceDate: '2026-10-10', personId: person,
          payload: { serviceTimeId: st, serviceId: randomUUID(), personId: person } }));
        const b = await repo.insertAction(newRow({ type: 'submitReport', serviceDate: '2026-10-16', personId: null,
          payload: { groupId: grp, date: '2026-10-16', didNotMeet: true, attendees: [], guests: 0, notesPrivate: false, serviceTimeId: null } }));
        const c = await repo.insertAction(newRow({ createdBy: user, serviceDate: '2026-10-20' }));
        await h.backdate('link_outbox', a.id, 'created_at', ago(3000));
        await h.backdate('link_outbox', b.id, 'created_at', ago(2000));
        await h.backdate('link_outbox', c.id, 'created_at', ago(1000));
        await repo.cancelPending(c.id);
        const ids = (rs: { id: string }[]) => rs.map((r) => r.id);
        const mine = [a.id, b.id, c.id];
        const only = async (f: Parameters<ILinkRepository['listActions']>[0]) => ids(await repo.listActions(f)).filter((i) => mine.includes(i));
        expect(await only({ ids: mine })).toEqual([c.id, b.id, a.id]);
        expect(await only({ ids: [a.id, c.id] })).toEqual([c.id, a.id]);
        expect(await only({ createdBy: user })).toEqual([c.id, a.id]);
        expect(await only({ ids: mine, serviceDateFrom: '2026-10-11', serviceDateTo: '2026-10-16' })).toEqual([b.id]);
        expect(await only({ ids: mine, serviceDateFrom: '2026-10-16' })).toEqual([c.id, b.id]);
        expect(await only({ ids: mine, types: ['submitReport'] })).toEqual([b.id]);
        expect(await only({ ids: mine, statuses: ['cancelled'] })).toEqual([c.id]);
        expect(await only({ ids: mine, personId: person })).toEqual([a.id]);
        expect(await only({ ids: mine, serviceTimeId: st })).toEqual([a.id]);
        expect(await only({ ids: mine, groupId: grp })).toEqual([b.id]);
        for (const r of await repo.listActions({ ids: mine })) expect(r.note).toBeNull();
      });
      it('hasNote says whether a note is stored, without returning it (getAction + listActions)', async () => {
        const a = await repo.insertAction(newRow({ note: 'private words' }));
        const b = await repo.insertAction(newRow({ note: null }));
        const list = await repo.listActions({ ids: [a.id, b.id] });
        expect(list.find((r) => r.id === a.id)).toMatchObject({ hasNote: true, note: null });
        expect(list.find((r) => r.id === b.id)).toMatchObject({ hasNote: false, note: null });
        expect(await repo.getAction(a.id)).toMatchObject({ hasNote: true, note: null });
        expect(await repo.getAction(b.id)).toMatchObject({ hasNote: false, note: null });
      });
    });

    describe('cancelPending', () => {
      it('true only from pending', async () => {
        const a = await repo.insertAction(newRow());
        expect(await repo.cancelPending(a.id)).toBe(true);
        expect((await repo.getAction(a.id))!.status).toBe('cancelled');
        expect(await repo.cancelPending(a.id)).toBe(false);
        const b = await repo.insertAction(newRow());
        await repo.claim(claimArgs());
        expect(await repo.cancelPending(b.id)).toBe(false);
        expect((await repo.getAction(b.id))!.status).toBe('claimed');
        expect(await repo.cancelPending(randomUUID())).toBe(false);
      });
      it('records the id of the tap that cancelled it (smoke-2: a re-sent tap answers the same)', async () => {
        const a = await repo.insertAction(newRow());
        const by = randomUUID();
        expect(await repo.cancelPending(a.id, by)).toBe(true);
        expect((await repo.getAction(a.id))!.detail).toBe(`cancelled-by:${by}`);
      });
    });

    describe('claim', () => {
      it('upserts the console row', async () => {
        const args = claimArgs({ max: 0 });
        await repo.claim(args);
        const c = (await repo.listConsoles()).find((x) => x.consoleId === args.console.consoleId)!;
        expect(c).toMatchObject({ label: 'Desk', contractVersion: 1, consoleVersion: '1.0.0', inWindow: true,
          pollSeconds: 60, capabilities: ALL_LIVE });
        expect(Date.now() - Date.parse(c.lastSeenAt)).toBeLessThan(60_000);
        await repo.claim({ ...args, console: { ...args.console, label: 'Desk 2', pollSeconds: 900 } });
        const all = (await repo.listConsoles()).filter((x) => x.consoleId === args.console.consoleId);
        expect(all).toHaveLength(1);
        expect(all[0]).toMatchObject({ label: 'Desk 2', pollSeconds: 900, linkRev: 1 });
        await repo.claim({ ...args, console: { ...args.console, linkRev: 2 } }); // T1: the console's rev rides the heartbeat
        expect((await repo.listConsoles()).find((x) => x.consoleId === args.console.consoleId)!.linkRev).toBe(2);
      });
      it('lastSeen is the newest lastSeenAt of every console', async () => {
        await repo.claim(claimArgs({ max: 0 }));
        await repo.claim(claimArgs({ max: 0 }));
        expect(await repo.lastSeen()).toBe((await repo.listConsoles()).map((c) => c.lastSeenAt).sort().at(-1));
      });
      describe('rev 32 health', () => {
        const H = { lastFriday: { at: '2026-12-04T11:10:00.000Z', outcome: 'issues' as const, code: null }, digest: null,
          mail: { ok: false, at: '2026-12-07T21:15:00.000Z', code: 'auth' as const, since: '2026-12-06T21:15:00.000Z' }, update: null };
        const healthOf = async (id: string) => (await repo.listConsoles()).find((x) => x.consoleId === id)!.health;
        it('health is stored on claim', async () => {
          const args = claimArgs({ max: 0 });
          expect(await healthOf((await repo.claim(args), args.console.consoleId))).toBeFalsy();
          await repo.claim({ ...args, console: { ...args.console, health: H } });
          expect(await healthOf(args.console.consoleId)).toEqual(H);
        });
        it('a later claim without health keeps the old health', async () => {
          const args = claimArgs({ max: 0 });
          await repo.claim({ ...args, console: { ...args.console, health: H } });
          await repo.claim(args);
          expect(await healthOf(args.console.consoleId)).toEqual(H);
        });
        it('a claim with health replaces it', async () => {
          const args = claimArgs({ max: 0 });
          await repo.claim({ ...args, console: { ...args.console, health: H } });
          const next = { ...H, mail: { ok: true, at: '2026-12-08T01:00:00.000Z', code: null, since: null } };
          await repo.claim({ ...args, console: { ...args.console, health: next } });
          expect(await healthOf(args.console.consoleId)).toEqual(next);
        });
      });
      it('leases oldest first, at most max; sets claimed, owner, lease, attempts + 1; returns the note', async () => {
        const rows = [];
        for (let i = 0; i < 3; i++) rows.push(await repo.insertAction(newRow({ note: `note ${i}` })));
        for (let i = 0; i < 3; i++) await h.backdate('link_outbox', rows[i]!.id, 'created_at', ago((10 - i) * 60_000));
        const args = claimArgs({ max: 2 });
        const got = await repo.claim(args);
        expect(got.map((g) => g.row.id)).toEqual([rows[0]!.id, rows[1]!.id]);
        for (const [i, g] of got.entries()) {
          expect(g).toMatchObject({ reclaimed: false, noteUnreadable: false });
          expect(g.row).toMatchObject({ status: 'claimed', leaseOwner: args.console.consoleId, attempts: 1, note: `note ${i}` });
          expect(Date.parse(g.row.leaseUntil!)).toBeGreaterThan(Date.now() + 120_000);
          expect(await repo.getAction(g.row.id)).toMatchObject({ status: 'claimed', attempts: 1, note: null });
        }
        expect((await repo.getAction(rows[2]!.id))!.status).toBe('pending');
      });
      it('L7: a recheck row is handed its ref row\'s note (the ref row is unclear, so its note is still kept)', async () => {
        const a = await repo.insertAction(newRow({ note: 'orig words' }));
        const args = claimArgs({}, randomUUID());
        await repo.claim(args);
        await repo.applyResults(args.console.consoleId, [{ id: a.id, outcome: 'unclear', sentLogKey: 'k' }], new Date());
        const r = await repo.insertAction(newRow({ type: 'recheck', note: null, personId: null,
          payload: { ref: a.id, type: 'checkIn', payload: a.payload, sentLogKey: 'k' } }));
        const got = await repo.claim({ ...args, console: { ...args.console, capabilities: { ...ALL_LIVE, recheck: 'live' } } });
        expect(got.map((g) => [g.row.id, g.row.note])).toEqual([[r.id, 'orig words']]);
      });
      it('L7: cancelDeadRecheck closes only an unclear recheck row', async () => {
        const a = await repo.insertAction(newRow({ note: null }));
        const r = await repo.insertAction(newRow({ type: 'recheck', personId: null, payload: { ref: a.id, type: 'checkIn', payload: a.payload, sentLogKey: null } }));
        expect(await repo.cancelDeadRecheck(r.id)).toBe(false); // pending: not dead
        const args = claimArgs({}, randomUUID());
        await repo.claim({ ...args, console: { ...args.console, capabilities: { ...ALL_LIVE, recheck: 'live' } } });
        await repo.applyResults(args.console.consoleId, [{ id: r.id, outcome: 'unclear', sentLogKey: 'k' }], new Date());
        expect(await repo.cancelDeadRecheck(a.id)).toBe(false); // not a recheck
        expect(await repo.cancelDeadRecheck(r.id)).toBe(true);
        expect((await repo.getAction(r.id))!.status).toBe('cancelled');
      });
      it('skips a type whose capability is off', async () => {
        const a = await repo.insertAction(newRow());
        const b = await repo.insertAction(newRow({ type: 'checkOut', payload: { serviceTimeId: randomUUID(), personId: randomUUID() } }));
        const args = claimArgs();
        args.console.capabilities.checkIn = 'off';
        args.console.capabilities.checkOut = 'live';
        const got = (await repo.claim(args)).map((g) => g.row.id);
        expect(got).toContain(b.id);
        expect(got).not.toContain(a.id);
      });
      it('max 0 leases nothing but still upserts and sweeps', async () => {
        const old = await repo.insertAction(newRow());
        await h.backdate('link_outbox', old.id, 'created_at', ago(4 * DAY));
        const fresh = await repo.insertAction(newRow());
        const args = claimArgs({ max: 0 });
        expect(await repo.claim(args)).toEqual([]);
        expect((await repo.listConsoles()).some((c) => c.consoleId === args.console.consoleId)).toBe(true);
        expect(await repo.getAction(old.id)).toMatchObject({ status: 'refused', reason: 'too-old' });
        expect((await repo.getAction(fresh.id))!.status).toBe('pending');
      });
      it('skips a pending row whose retryAt is in the future, takes one in the past', async () => {
        const later = await repo.insertAction(newRow());
        const due = await repo.insertAction(newRow());
        await h.backdate('link_outbox', later.id, 'retry_at', ahead(10 * 60_000));
        await h.backdate('link_outbox', due.id, 'retry_at', ago(60_000));
        const got = (await repo.claim(claimArgs())).map((g) => g.row.id);
        expect(got).toContain(due.id);
        expect(got).not.toContain(later.id);
      });
      it('B4 / APP-3 C: a checkOut is not leased while an older checkIn for the same person and service is pending or claimed', async () => {
        const st = randomUUID(), person = randomUUID();
        const inRow = (over: Partial<NewOutboxRow> = {}) => newRow({ type: 'checkIn', personId: person,
          payload: { serviceTimeId: st, serviceId: randomUUID(), personId: person }, ...over });
        const outRow = (over: Partial<NewOutboxRow> = {}) => newRow({ type: 'checkOut', personId: person,
          payload: { serviceTimeId: st, personId: person }, ...over });
        const i1 = await repo.insertAction(inRow());
        const o1 = await repo.insertAction(outRow());
        await h.backdate('link_outbox', i1.id, 'created_at', ago(120_000));
        await h.backdate('link_outbox', o1.id, 'created_at', ago(60_000));
        const c1 = claimArgs();
        const first = (await repo.claim(c1)).map((g) => g.row.id);
        expect(first).toContain(i1.id);
        expect(first).not.toContain(o1.id); // the check-in is pending in the same pick
        expect((await repo.claim(claimArgs())).map((g) => g.row.id)).not.toContain(o1.id); // console 2: check-in claimed
        // another service or another person does not block
        const other = await repo.insertAction(newRow({ type: 'checkOut', personId: person,
          payload: { serviceTimeId: randomUUID(), personId: person } }));
        expect((await repo.claim(claimArgs())).map((g) => g.row.id)).toContain(other.id);
        // once the check-in is final the check-out goes
        await repo.applyResults(c1.console.consoleId, [{ id: i1.id, outcome: 'sent', sentLogKey: 'k' }], new Date());
        expect((await repo.claim(claimArgs())).map((g) => g.row.id)).toContain(o1.id);
      });
      it('1 Dec 2026: a report is not leased while an older add/remove for its group is pending or claimed', async () => {
        const g = randomUUID(), person = randomUUID();
        const add = await repo.insertAction(newRow({ type: 'addGroupMember', personId: person, payload: { groupId: g, personId: person } }));
        const rep = await repo.insertAction(newRow({ type: 'editReport', payload: { groupId: g, reportId: randomUUID() } }));
        const sub = await repo.insertAction(newRow({ type: 'submitReport', payload: { groupId: g, date: '2026-12-01' } }));
        await h.backdate('link_outbox', add.id, 'created_at', ago(120_000));
        await h.backdate('link_outbox', rep.id, 'created_at', ago(60_000));
        await h.backdate('link_outbox', sub.id, 'created_at', ago(30_000));
        const mc = () => { const c = claimArgs(); c.console.capabilities = { ...c.console.capabilities, addGroupMember: 'live', removeGroupMember: 'live' }; return c; };
        const c1 = mc();
        const first = (await repo.claim(c1)).map((r) => r.row.id);
        expect(first).toContain(add.id);
        expect(first).not.toContain(rep.id); // the add is pending in the same pick
        expect(first).not.toContain(sub.id);
        expect((await repo.claim(mc())).map((r) => r.row.id)).not.toContain(rep.id); // console 2: the add is claimed
        // another group's report does not wait
        const other = await repo.insertAction(newRow({ type: 'submitReport', payload: { groupId: randomUUID(), date: '2026-12-01' } }));
        expect((await repo.claim(mc())).map((r) => r.row.id)).toContain(other.id);
        // once the add is final (sent or refused) the reports go
        await repo.applyResults(c1.console.consoleId, [{ id: add.id, outcome: 'refused', reason: 'person-unknown' }], new Date());
        const after = (await repo.claim(mc())).map((r) => r.row.id);
        expect(after).toContain(rep.id);
        expect(after).toContain(sub.id);
      });
      it('re-leases a claimed row with an ended lease only to the same console', async () => {
        const a = await repo.insertAction(newRow({ note: 'again' }));
        const mine = claimArgs();
        await repo.claim(mine);
        await h.backdate('link_outbox', a.id, 'lease_until', ago(60_000));
        expect((await repo.claim(claimArgs())).map((g) => g.row.id)).not.toContain(a.id);
        const again = (await repo.claim(mine)).find((g) => g.row.id === a.id)!;
        expect(again).toMatchObject({ reclaimed: true, noteUnreadable: false });
        expect(again.row).toMatchObject({ status: 'claimed', attempts: 2, note: 'again', leaseOwner: mine.console.consoleId });
      });
      it('C01 (LINK_REV 12): a console gets its own LIVE-leased rows back (a claim reply it lost); others do not', async () => {
        const a = await repo.insertAction(newRow({ note: 'lost reply' }));
        const mine = claimArgs({ max: 3 });
        await repo.claim(mine); // the reply never reached the console
        expect((await repo.claim(claimArgs())).map((g) => g.row.id)).not.toContain(a.id); // never another console's live lease
        const again = (await repo.claim(mine)).find((g) => g.row.id === a.id)!;
        expect(again).toMatchObject({ reclaimed: true, noteUnreadable: false });
        // R19-L4: re-handing the console its own LIVE lease is the same attempt (it only lost the reply), so attempts
        // stays 1. It was 2 here before, and every re-hand added 1, so the console (gives up at attempts > 6) could refuse early.
        expect(again.row).toMatchObject({ status: 'claimed', attempts: 1, note: 'lost reply', leaseOwner: mine.console.consoleId });
        expect((await repo.claim(mine)).find((g) => g.row.id === a.id)!.row.attempts).toBe(1); // again: still 1
        // an ENDED lease re-handed is a new attempt (as in the test above)
        await h.backdate('link_outbox', a.id, 'lease_until', ago(60_000));
        expect((await repo.claim(mine)).find((g) => g.row.id === a.id)!.row.attempts).toBe(2);
        // max 0 (a heartbeat) still hands nothing
        expect(await repo.claim({ ...mine, max: 0 })).toEqual([]);
      });
      it('Y7 (round 2026-10-30): a max-0 heartbeat renews this console own LIVE leases (never shortens, never revives, never another console; attempts kept)', async () => {
        const mine = claimArgs({ max: 3 }), other = claimArgs({ max: 3 });
        const [a, b, x] = [await repo.insertAction(newRow()), await repo.insertAction(newRow()), await repo.insertAction(newRow())];
        const c = await repo.insertAction(newRow());
        await repo.claim(mine); // a, b, x leased to mine (180 s)
        await repo.claim({ ...other, max: 1 }); // c leased to other
        await h.backdate('link_outbox', a.id, 'lease_until', ahead(10_000)); // nearly ended: renewed
        await h.backdate('link_outbox', b.id, 'lease_until', ahead(600_000)); // a longer (intake) lease: kept
        await h.backdate('link_outbox', x.id, 'lease_until', ago(60_000)); // ended: stays sweepable
        await h.backdate('link_outbox', c.id, 'lease_until', ahead(10_000)); // another console's: untouched
        expect(await repo.claim({ ...mine, max: 0 })).toEqual([]);
        const at = async (id: string) => { const r = (await repo.getAction(id))!; return { ms: Date.parse(r.leaseUntil!) - Date.now(), attempts: r.attempts }; };
        const [ra, rb, rx, rc] = [await at(a.id), await at(b.id), await at(x.id), await at(c.id)];
        expect(ra.ms).toBeGreaterThan(170_000); expect(ra.ms).toBeLessThan(190_000);
        expect(rb.ms).toBeGreaterThan(590_000);
        expect(rx.ms).toBeLessThan(0);
        expect(rc.ms).toBeLessThan(15_000);
        expect([ra, rb, rx, rc].map((r) => r.attempts)).toEqual([1, 1, 1, 1]);
      });
      it('H1 (review 2026-10-18): a rev 12 console stuck own-leased rows never starve newer pending rows (max 1 and max 3)', async () => {
        for (const max of [1, 3]) {
          const mine = claimArgs({ max });
          mine.console.linkRev = 12;
          const stuck: unknown[] = [];
          for (let i = 0; i < max; i++) stuck.push(await repo.insertAction(newRow()));
          await repo.claim(mine); // leased; the console refuses them and they stay claimed
          const fresh = await repo.insertAction(newRow());
          const got = (await repo.claim(mine)).map((g) => g.row.id);
          expect(got).toContain(fresh.id);
          expect(got).toHaveLength(max);
        }
      });
    });

    describe('sweep', () => {
      it('pending 3+ days → refused too-old; claimed lease ended over leaseLostMs ago → unclear lease-lost', async () => {
        const old = await repo.insertAction(newRow());
        const young = await repo.insertAction(newRow());
        await h.backdate('link_outbox', old.id, 'created_at', ago(3 * DAY + 60_000));
        await h.backdate('link_outbox', young.id, 'created_at', ago(2 * DAY));
        const lost = await repo.insertAction(newRow());
        const late = await repo.insertAction(newRow());
        const owner = claimArgs();
        await repo.claim({ ...owner, max: 20 });
        await h.backdate('link_outbox', lost.id, 'lease_until', ago(3_600_000 + 60_000));
        await h.backdate('link_outbox', late.id, 'lease_until', ago(30 * 60_000));
        await repo.claim(claimArgs({ max: 0 }));
        expect(await repo.getAction(old.id)).toMatchObject({ status: 'refused', reason: 'too-old' });
        expect(await repo.getAction(lost.id)).toMatchObject({ status: 'unclear', reason: 'lease-lost' });
        expect((await repo.getAction(late.id))!.status).toBe('claimed');
        expect((await repo.getAction(young.id))!.status).toBe('claimed');
      });
      it('B1 / X6: the sweep skips the claiming console\'s own rows; that console reclaims them, another marks them lost', async () => {
        const a = await repo.insertAction(newRow());
        const b = await repo.insertAction(newRow());
        const A = claimArgs();
        await repo.claim(A);
        for (const id of [a.id, b.id]) await h.backdate('link_outbox', id, 'lease_until', ago(2 * 3_600_000));
        const got = (await repo.claim({ ...A, max: 1 })).find((g) => g.row.id === a.id)!;
        expect(got).toMatchObject({ reclaimed: true });
        expect(got.row).toMatchObject({ status: 'claimed', leaseOwner: A.console.consoleId });
        expect((await repo.getAction(b.id))!.status).toBe('claimed'); // not swept by its own console
        await repo.claim(claimArgs({ max: 0 })); // console B
        expect(await repo.getAction(b.id)).toMatchObject({ status: 'unclear', reason: 'lease-lost' });
        expect((await repo.getAction(a.id))!.status).toBe('claimed'); // A's fresh lease is live
      });
    });

    describe('X19 (T4): intake rows', () => {
      const intakeArgs = () => { const a = claimArgs(); a.console.capabilities = { ...a.console.capabilities, intakeAnswer: 'live',
        intakeSave: 'live', consentSave: 'live', intakeText: 'live' }; return a; };
      const ia = (over: Partial<NewOutboxRow> = {}) => newRow({ type: 'intakeAnswer', personId: null, note: '{"fixes":{},"keeps":{}}',
        payload: { date: '2026-10-16', family: [randomUUID()], choices: {}, pairs: {}, undo: false }, ...over });
      it('an intake row pending 24 h+ is refused too-old (swept); a check-in of the same age is not', async () => {
        const old = await repo.insertAction(ia());
        const chk = await repo.insertAction(newRow());
        for (const id of [old.id, chk.id]) await h.backdate('link_outbox', id, 'created_at', ago(25 * 3_600_000));
        const swept: NonNullable<ClaimArgs['swept']> = [];
        await repo.claim({ ...claimArgs({ max: 0 }), swept });
        expect(await repo.getAction(old.id)).toMatchObject({ status: 'refused', reason: 'too-old' });
        expect((await repo.getAction(chk.id))!.status).toBe('pending');
        expect(swept).toContainEqual({ id: old.id, type: 'intakeAnswer', reason: 'too-old' }); // L2 fix X2-2: the id rides along
      });
      it('steps + stop are kept; planned -> sent/planned; a final intake note is dropped at the next claim; 14 days -> deleted', async () => {
        const a = await repo.insertAction(ia());
        const b = await repo.insertAction(newRow({ type: 'intakeSave', personId: null,
          payload: { date: '2026-10-16', row: randomUUID(), confirmed: ['k1'], one: false } }));
        const args = intakeArgs();
        expect((await repo.claim(args)).map((c) => c.row.id).sort()).toEqual([a.id, b.id].sort());
        const steps = [{ key: 'k1', action: 'approveNew', role: 'student' as const, outcome: 'confirmed' as const, at: new Date().toISOString() }];
        const stop = { code: 'sms' as const, text: 'Saved. The parent text is next.' };
        const r = await repo.applyResults(args.console.consoleId, [{ id: a.id, outcome: 'planned' },
          { id: b.id, outcome: 'sent', sentLogKey: 'k1', steps, stop }], new Date());
        expect(r).toEqual({ applied: [a.id, b.id], ignored: [] });
        expect(await repo.getAction(a.id)).toMatchObject({ status: 'sent', reason: 'planned' });
        expect(await repo.getAction(b.id)).toMatchObject({ status: 'sent', steps, stop });
        expect((await repo.getAction(a.id))!.hasNote).toBe(true);
        await repo.claim(claimArgs({ max: 0 }));
        expect((await repo.getAction(a.id))!.hasNote).toBe(true); // RB-Q1: claim no longer purges
        await repo.housekeep();
        expect((await repo.getAction(a.id))!.hasNote).toBe(false);
        await h.backdate('link_outbox', b.id, 'created_at', ago(15 * DAY));
        await repo.housekeep();
        expect(await repo.getAction(b.id)).toBeNull();
        expect(await repo.getAction(a.id)).not.toBeNull();
      });
      it('L2 T16 (RB-B4 / RB-?3 A): an unclear consentSave 40 days old survives housekeep; a sent one of the same age goes', async () => {
        const mk = () => repo.insertAction(newRow({ type: 'consentSave', personId: null, payload: { date: '2026-10-16', row: randomUUID(), confirmed: ['k1'], one: true } }));
        const u = await mk(), s = await mk();
        const args = intakeArgs();
        await repo.claim(args);
        await repo.applyResults(args.console.consoleId, [{ id: u.id, outcome: 'unclear', sentLogKey: 'k-u', detail: 'no confirm' },
          { id: s.id, outcome: 'sent', sentLogKey: 'k-s' }], new Date());
        for (const id of [u.id, s.id]) await h.backdate('link_outbox', id, 'created_at', ago(40 * DAY));
        await repo.housekeep();
        expect(await repo.getAction(u.id)).toMatchObject({ status: 'unclear' });
        expect((await repo.listActions({ statuses: ['unclear'] })).map((r) => r.id)).toContain(u.id);
        expect(await repo.getAction(s.id)).toBeNull();
      });
      it('rev 37: a settled consentClear (its payload says which consent answers were seen) goes after 14 days; an unclear one waits', async () => {
        const mk = () => { const personId = randomUUID(); return repo.insertAction(newRow({ type: 'consentClear', personId, payload: { personId, date: '07/10/2026', seen: '0123456789abcdef' } })); };
        const u = await mk(), s = await mk(), fresh = await mk(), args = claimArgs();
        args.console.capabilities = { ...args.console.capabilities, consentClear: 'live' };
        await repo.claim(args);
        await repo.applyResults(args.console.consoleId, [{ id: u.id, outcome: 'unclear', sentLogKey: 'k-u' }, { id: s.id, outcome: 'sent', sentLogKey: 'k-s' }, { id: fresh.id, outcome: 'sent', sentLogKey: 'k-f' }], new Date());
        for (const id of [u.id, s.id]) await h.backdate('link_outbox', id, 'created_at', ago(15 * DAY));
        await repo.housekeep();
        expect([await repo.getAction(u.id), await repo.getAction(s.id), await repo.getAction(fresh.id)].map((r) => r && r.status)).toEqual(['unclear', null, 'sent']);
      });
      it('L2 T16 (RB-B5): claim stamps claimedAt', async () => {
        const a = await repo.insertAction(newRow());
        expect((await repo.getAction(a.id))!.claimedAt ?? null).toBeNull();
        await repo.claim(claimArgs());
        expect(Date.now() - Date.parse((await repo.getAction(a.id))!.claimedAt!)).toBeLessThan(60_000);
      });
      it('L2 T20a: takeNote is one-shot and gives the decrypted note', async () => {
        const pid = randomUUID();
        const a = await repo.insertAction(newRow({ type: 'phoneEdit', payload: { personId: pid, field: 'mobile' }, note: '0400000021', personId: pid }));
        expect(await repo.takeNote(a.id)).toBe('0400000021');
        expect(await repo.takeNote(a.id)).toBeNull();
        expect(await repo.takeNote(randomUUID())).toBeNull();
      });
    });

    describe('purge', () => {
      it('roster: inactive 90+ days with match none/ignored deleted, auto kept', async () => {
        const [p1, p2, p3, p4] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
        const t1 = ago(60_000);
        await repo.replaceMirror('roster', [roster(p1), roster(p2), roster(p3), roster(p4)], { takenAt: t1, consoleId: randomUUID() });
        await repo.setMatches([{ personId: p2, studentId: null, match: 'ignored' }, { personId: p3, studentId: randomUUID(), match: 'auto' }]);
        await repo.replaceMirror('roster', [roster(p4)], { takenAt: ago(1000), consoleId: randomUUID() });
        for (const p of [p1, p2, p3]) await h.backdate('link_roster', p, 'updated_at', ago(91 * DAY));
        await repo.housekeep();
        const left = (await repo.roster()).map((r) => r.personId);
        expect(left).not.toContain(p1);
        expect(left).not.toContain(p2);
        expect(left).toContain(p3);
        expect(left).toContain(p4);
      });
      it('L2 T16 (IA-65): an inactive unmatched roster row 100 days old is kept when DNC, deleted when ok or unknown', async () => {
        const [pc, pa, po, pu, live] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
        const row = (personId: string, firstName: string, consent: LinkRosterPushRow['consent']) => ({ ...roster(personId, firstName), consent });
        await repo.replaceMirror('roster', [row(pc, 'Cee', 'contact'), row(pa, 'Ayy', 'all'), row(po, 'Oh', 'ok'), row(pu, 'Uu', 'unknown')], { takenAt: ago(60_000), consoleId: randomUUID() });
        await repo.replaceMirror('roster', [roster(live)], { takenAt: ago(1000), consoleId: randomUUID() });
        for (const p of [pc, pa, po, pu]) await h.backdate('link_roster', p, 'updated_at', ago(100 * DAY));
        await repo.housekeep();
        const left = (await repo.roster()).map((r) => r.personId);
        expect(left).toEqual(expect.arrayContaining([pc, pa, live]));
        expect(left).not.toContain(po);
        expect(left).not.toContain(pu);
        const { makeDnc } = await import('../../services/dnc');
        const students = { findAll: async () => [{ id: 'sCee', firstName: 'Cee', lastName: 'Sample' }] as any };
        expect((await makeDnc({ link: repo, students }).contact('sCee'))).toMatchObject({ state: 'dnc', byName: true });
      });
      it('notes nulled on final rows older than 30 days; log rows older than 400 days deleted', async () => {
        const old = await repo.insertAction(newRow({ note: 'old note' }));
        await repo.cancelPending(old.id);
        await h.backdate('link_outbox', old.id, 'created_at', ago(31 * DAY));
        const fresh = await repo.insertAction(newRow({ note: 'fresh note' }));
        await repo.cancelPending(fresh.id);
        const lOld = logRow(); const lNew = logRow();
        await repo.addLog([lOld, lNew]);
        await h.backdate('link_log', lOld.id, 'at', ago(401 * DAY));
        await repo.housekeep();
        expect(await h.peekNote(old.id)).toBeNull();
        expect(await h.peekNote(fresh.id)).toBe('fresh note');
        const logs = (await repo.listLog({ from: ago(500 * DAY), to: ahead(DAY), limit: 2000 })).map((l) => l.id);
        expect(logs).toContain(lNew.id);
        expect(logs).not.toContain(lOld.id);
      });
    });

    describe('note unreadable', () => {
      it('the leased row is refused note-unreadable; the others are fine', async () => {
        const x = await extra({ decrypt: (note) => { if (note === 'bad') throw new Error('no key'); return note; } });
        const good = await x.repo.insertAction(newRow({ note: 'good' }));
        const bad = await x.repo.insertAction(newRow({ note: 'bad' }));
        const none = await x.repo.insertAction(newRow());
        const got = await x.repo.claim(claimArgs());
        const by = (id: string) => got.find((g) => g.row.id === id)!;
        expect(by(good.id)).toMatchObject({ noteUnreadable: false, row: { note: 'good', status: 'claimed' } });
        expect(by(none.id)).toMatchObject({ noteUnreadable: false, row: { note: null, status: 'claimed' } });
        expect(by(bad.id)).toMatchObject({ noteUnreadable: true, row: { note: null, status: 'refused', reason: 'note-unreadable' } });
        expect(await x.repo.getAction(bad.id)).toMatchObject({ status: 'refused', reason: 'note-unreadable' });
      });
    });

    describe('replaceMirror', () => {
      it('a stale takenAt is not applied', async () => {
        const c = randomUUID(); const p = randomUUID();
        expect(await repo.replaceMirror('roster', [roster(p)], { takenAt: '2026-10-16T08:30:00.000Z', consoleId: c }))
          .toEqual({ applied: true, rows: 1 });
        for (const t of ['2026-10-16T08:30:00.000Z', '2026-10-16T08:00:00.000Z']) {
          expect((await repo.replaceMirror('roster', [roster(randomUUID())], { takenAt: t, consoleId: c })).applied).toBe(false);
        }
        expect((await repo.roster()).map((r) => r.personId)).toEqual([p]);
      });
      it('roster upserts by personId, keeps studentId/match, deactivates missing people', async () => {
        const [p1, p2] = [randomUUID(), randomUUID()]; const sid = randomUUID(); const c = randomUUID();
        await repo.replaceMirror('roster', [roster(p1), roster(p2, 'Jamie')], { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
        await repo.setMatches([{ personId: p1, studentId: sid, match: 'manual' }]);
        const before = (await repo.roster()).find((r) => r.personId === p2)!;
        expect(before).toMatchObject({ active: true, studentId: null, match: 'none', firstName: 'Jamie', gender: 'male', grade: 9, kind: 'student' });
        await h.backdate('link_roster', p2, 'updated_at', ago(DAY));
        const r = await repo.replaceMirror('roster', [{ ...roster(p1, 'Alexander'), grade: 10 }],
          { takenAt: '2026-10-16T09:00:00.000Z', consoleId: c });
        expect(r).toEqual({ applied: true, rows: 1 });
        const after = await repo.roster();
        expect(after.find((x) => x.personId === p1)).toMatchObject({ firstName: 'Alexander', grade: 10, studentId: sid, match: 'manual', active: true });
        const gone = after.find((x) => x.personId === p2)!;
        expect(gone.active).toBe(false);
        expect(Date.now() - Date.parse(gone.updatedAt)).toBeLessThan(60_000);
        await repo.replaceMirror('roster', [roster(p1), roster(p2, 'Jamie')], { takenAt: '2026-10-16T10:00:00.000Z', consoleId: c });
        expect((await repo.roster()).find((x) => x.personId === p2)!.active).toBe(true);
      });
      it('rev 28: roster stores consentOn / notReceivedOn (updatedAt = push time); a later push without them stores null; a leader row null', async () => {
        const [stu, lead] = [randomUUID(), randomUUID()]; const c = randomUUID();
        await repo.replaceMirror('roster', [{ ...roster(stu), consentOn: '2026-03-12', notReceivedOn: '2026-02-01' },
          { ...roster(lead, 'Lee'), kind: 'leader' }],
          { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
        const r1 = await repo.roster();
        expect(r1.find((x) => x.personId === stu)).toMatchObject({ consentOn: '2026-03-12', notReceivedOn: '2026-02-01' });
        expect(r1.find((x) => x.personId === lead)).toMatchObject({ consentOn: null, notReceivedOn: null });
        expect(Date.now() - Date.parse(r1.find((x) => x.personId === stu)!.updatedAt)).toBeLessThan(60_000);
        // a push that carries dates for someone else: this student's absent dates replace to null
        await repo.replaceMirror('roster', [roster(stu), roster(lead, 'Lee'), { ...roster(randomUUID(), 'Kit'), consentOn: '2026-01-05' }],
          { takenAt: '2026-10-16T09:00:00.000Z', consoleId: c });
        expect((await repo.roster()).find((x) => x.personId === stu)).toMatchObject({ consentOn: null, notReceivedOn: null });
      });
      it('rev 30: category set / clear / keep; consent columns unaffected', async () => {
        const [a, b, c3] = [randomUUID(), randomUUID(), randomUUID()]; const c = randomUUID();
        const cat = async () => Object.fromEntries((await repo.roster()).map((x) => [x.personId, x.category]));
        await repo.replaceMirror('roster', [{ ...roster(a), category: 'Church Member' }, { ...roster(b, 'Jo'), category: 'Inactive' }, roster(c3, 'Kit')],
          { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
        expect(await cat()).toMatchObject({ [a]: 'Church Member', [b]: 'Inactive', [c3]: null });
        await repo.replaceMirror('roster', [roster(a), { ...roster(b, 'Jo'), category: 'Church Member' }, { ...roster(c3, 'Kit'), category: null }],
          { takenAt: '2026-10-16T09:00:00.000Z', consoleId: c });
        expect(await cat()).toMatchObject({ [a]: 'Church Member', [b]: 'Church Member', [c3]: null });
        await repo.replaceMirror('roster', [{ ...roster(a), category: null }, roster(c3, 'Kit')], { takenAt: '2026-10-16T10:00:00.000Z', consoleId: c });
        const r = await repo.roster();
        expect(r.find((x) => x.personId === a)!.category).toBeNull();
        expect(r.find((x) => x.personId === b)).toMatchObject({ active: false, category: 'Church Member' });
      });
      it('rev 30: category keys leave consent, dates and dncSince as they would be without them', async () => {
        const [a, b] = [randomUUID(), randomUUID()]; const c = randomUUID();
        await repo.replaceMirror('roster', [{ ...roster(a), consent: 'contact', consentOn: '2026-03-12', category: 'Inactive' },
          { ...roster(b, 'Jo'), consent: 'ok', category: null }], { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
        const r = await repo.roster();
        expect(r.find((x) => x.personId === a)).toMatchObject({ consent: 'contact', consentOn: '2026-03-12', category: 'Inactive' });
        expect(r.find((x) => x.personId === a)!.dncSince).toBeTruthy();
        expect(r.find((x) => x.personId === b)).toMatchObject({ consent: 'ok', consentOn: null, category: null });
        expect(r.find((x) => x.personId === b)!.dncSince ?? null).toBeNull();
      });
      it('rev 28 (R3 I2): a roster push carrying no dates at all (built before the console knew its app rev) keeps the stored dates', async () => {
        const stu = randomUUID(); const c = randomUUID();
        await repo.replaceMirror('roster', [{ ...roster(stu), consentOn: '2026-03-12', notReceivedOn: '2026-02-01' }],
          { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
        await repo.replaceMirror('roster', [roster(stu)], { takenAt: '2026-10-16T09:00:00.000Z', consoleId: c });
        expect((await repo.roster()).find((x) => x.personId === stu)).toMatchObject({ consentOn: '2026-03-12', notReceivedOn: '2026-02-01' });
      });
      it('rev 28 (R3 I3): a sticky contact flag (unknown pushed) keeps its dates too, so the pair stays consistent', async () => {
        const [a, b] = [randomUUID(), randomUUID()]; const c = randomUUID();
        await repo.replaceMirror('roster', [{ ...roster(a), consent: 'contact', consentOn: '2026-03-12' }, { ...roster(b, 'Jo'), consent: 'ok', consentOn: '2026-01-01' }],
          { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
        await repo.replaceMirror('roster', [{ ...roster(a), consent: 'unknown' }, { ...roster(b, 'Jo'), consent: 'ok', consentOn: '2026-01-02' }],
          { takenAt: '2026-10-16T09:00:00.000Z', consoleId: c });
        const rows = await repo.roster();
        expect(rows.find((x) => x.personId === a)).toMatchObject({ consent: 'contact', consentOn: '2026-03-12' });
        expect(rows.find((x) => x.personId === b)).toMatchObject({ consentOn: '2026-01-02' });
      });
      it('L2 T15a: dncSince is stamped on each change into or out of DNC, kept otherwise, and kept on a dropped row', async () => {
        const [a, b, d, n] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]; const c = randomUUID();
        const at = (rows: LinkRosterRow[], id: string) => rows.find((x) => x.personId === id)!;
        await repo.replaceMirror('roster', [{ ...roster(a), consent: 'ok' }, { ...roster(b, 'Jo'), consent: 'contact' }, { ...roster(d, 'Kit'), consent: 'all' }],
          { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
        let r = await repo.roster();
        expect(at(r, a).dncSince ?? null).toBeNull(); // a new non-DNC row
        const bSince = at(r, b).dncSince!; // a new DNC row gets the time
        expect(Date.now() - Date.parse(bSince)).toBeLessThan(60_000);
        await h.backdate('link_roster', b, 'dnc_since', ago(DAY));
        await h.backdate('link_roster', d, 'dnc_since', ago(DAY));
        const bOld = at(await repo.roster(), b).dncSince!, dOld = at(await repo.roster(), d).dncSince!;
        // a -> contact (into DNC), b stays contact (unchanged), b's sibling d dropped from the push (kept), n new and ok
        await repo.replaceMirror('roster', [{ ...roster(a), consent: 'contact' }, { ...roster(b, 'Jo'), consent: 'contact' }, { ...roster(n, 'Lu'), consent: 'ok' }],
          { takenAt: '2026-10-16T09:00:00.000Z', consoleId: c });
        r = await repo.roster();
        expect(Date.now() - Date.parse(at(r, a).dncSince!)).toBeLessThan(60_000);
        expect(at(r, b).dncSince).toBe(bOld);
        expect(at(r, d)).toMatchObject({ active: false, consent: 'all', dncSince: dOld });
        expect(at(r, n).dncSince ?? null).toBeNull();
        // OP-1: a lift (contact -> ok) stamps a new time too; an unknown push keeps the sticky flag and its stamp
        await repo.replaceMirror('roster', [{ ...roster(a), consent: 'unknown' }, { ...roster(b, 'Jo'), consent: 'ok' }],
          { takenAt: '2026-10-16T10:00:00.000Z', consoleId: c });
        r = await repo.roster();
        expect(at(r, b).consent).toBe('ok');
        expect(at(r, b).dncSince).not.toBe(bOld);
        expect(Date.now() - Date.parse(at(r, b).dncSince!)).toBeLessThan(60_000);
        expect(at(r, a).consent).toBe('contact');
      });
      it('rev 36: mergeRoster writes a row exactly as replaceMirror does, turns only `gone` inactive and leaves mirrorState', async () => {
        const [a, b, x, y, other, gone] = Array.from({ length: 6 }, () => randomUUID()) as [string, string, string, string, string, string];
        const c = randomUUID();
        const old = (p: string, q: string): LinkRosterPushRow[] => [{ ...roster(p), consent: 'contact', consentOn: '2026-03-12', category: 'Inactive' },
          { ...roster(q, 'Jo'), consent: 'ok' }];
        const next = (p: string, q: string): LinkRosterPushRow[] => [{ ...roster(p, 'Alexa'), consent: 'unknown', grade: 10 },
          { ...roster(q, 'Jo'), consent: 'all', consentOn: '2026-04-01', category: 'Church Member' }];
        const rest = [roster(other, 'Kit'), roster(gone, 'Lu')];
        await repo.replaceMirror('roster', [...old(a, b), ...old(x, y), ...rest], { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
        await repo.replaceMirror('roster', [...next(a, b), ...old(x, y), ...rest], { takenAt: '2026-10-16T09:00:00.000Z', consoleId: c });
        const state = await repo.mirrorState();
        expect(await repo.mergeRoster(next(x, y), [gone])).toBe(2);
        const rows = await repo.roster();
        const of = (id: string) => { const { personId: _p, updatedAt: _u, dncSince, ...r } = rows.find((z) => z.personId === id)!; return { ...r, dnc: !!dncSince }; };
        expect(of(x)).toEqual(of(a));
        expect(of(y)).toEqual(of(b));
        expect(of(x)).toMatchObject({ consent: 'contact', consentOn: '2026-03-12', firstName: 'Alexa', grade: 10 });
        expect(of(y)).toMatchObject({ consent: 'all', dnc: true, category: 'Church Member' });
        expect(of(gone)).toMatchObject({ active: false });
        expect(of(other)).toMatchObject({ active: true });
        expect(await repo.mirrorState()).toEqual(state);
      });
      describe('26 Dec 2026: a full roster push leaves unchanged rows alone', () => {
        const T = (n: number) => `2026-10-${String(10 + n)}T08:00:00.000Z`;
        const base = (p: string): LinkRosterPushRow => ({ ...roster(p), consent: 'ok', consentOn: '2026-03-12', category: 'Student' });
        const rowOf = async (p: string) => (await repo.roster()).find((x) => x.personId === p)!;
        const aged = ago(2 * DAY);
        /** Push `was`, age the row, push `next`: what is stored, and whether the row was written again. */
        const twice = async (was: Partial<LinkRosterPushRow>, next: Partial<LinkRosterPushRow>) => {
          const [p, other] = [randomUUID(), randomUUID()], c = randomUUID(), n = (await repo.mirrorState()).length ? 5 : 0;
          const keep: LinkRosterPushRow = { ...roster(other, 'Kit'), consentOn: '2026-01-05' }; // so every push carries a date
          await repo.replaceMirror('roster', [{ ...base(p), ...was }, keep], { takenAt: T(n), consoleId: c });
          await h.backdate('link_roster', p, 'updated_at', aged);
          await repo.replaceMirror('roster', [{ ...base(p), ...next }, keep], { takenAt: T(n + 1), consoleId: c });
          const r = await rowOf(p);
          return { r, wrote: Date.parse(r.updatedAt) !== Date.parse(aged) };
        };
        it('the same row again is not written; mirrorState still moves on', async () => {
          const { r, wrote } = await twice({}, {});
          expect(wrote).toBe(false);
          expect(r).toMatchObject({ active: true, consent: 'ok', consentOn: '2026-03-12', category: 'Student' });
          expect((await repo.mirrorState())[0]).toMatchObject({ kind: 'roster', takenAt: T(1), rowCount: 2 });
        });
        it('a do-not-contact row pushed unknown or blank is kept as it is and not written', async () => {
          for (const consent of ['unknown', undefined] as const) {
            await h.cleanup(); h = await make(); repo = h.repo;
            const { r, wrote } = await twice({ consent: 'contact' }, { consent, consentOn: undefined });
            expect(wrote).toBe(false);
            expect(r).toMatchObject({ consent: 'contact', consentOn: '2026-03-12' });
          }
        });
        const changes: [string, Partial<LinkRosterPushRow>, Partial<LinkRosterPushRow>][] = [
          ['first name', {}, { firstName: 'Alexa' }], ['last name', {}, { lastName: 'Dummyton' }], ['gender', {}, { gender: null }],
          ['grade', {}, { grade: null }], ['kind', {}, { kind: 'leader' }], ['category cleared', {}, { category: null }],
          ['consent to contact', {}, { consent: 'contact' }], ['consent off contact', { consent: 'all' }, { consent: 'ok' }],
          ['contact to all', { consent: 'contact' }, { consent: 'all' }], ['consent ok to unknown', {}, { consent: 'unknown' }],
          ['consent never read to unknown', { consent: undefined }, { consent: 'unknown' }],
          ['consent date gone', {}, { consentOn: undefined }], ['consent date moved', {}, { consentOn: '2026-03-13' }],
          ['Not Received set while consent was never read', { consent: undefined }, { consent: 'unknown', notReceivedOn: '2026-02-01' }],
          ['Not Received set, consent never read before or now', { consent: undefined }, { consent: undefined, notReceivedOn: '2026-02-01' }],
        ];
        for (const [what, was, next] of changes) it(`a changed row is written: ${what}`, async () => {
          const { r, wrote } = await twice(was, next);
          expect(wrote).toBe(true);
          const want = { ...base(r.personId), ...next };
          expect(r).toMatchObject({ firstName: want.firstName, lastName: want.lastName, gender: want.gender, grade: want.grade, kind: want.kind,
            consent: want.consent ?? null, consentOn: want.consentOn ?? null, notReceivedOn: want.notReceivedOn ?? null, category: want.category ?? null });
        });
        it('an inactive person who is back is written; one missing from the push is stamped once, then left', async () => {
          const [p, other] = [randomUUID(), randomUUID()], c = randomUUID();
          await repo.replaceMirror('roster', [base(p), base(other)], { takenAt: T(0), consoleId: c });
          await repo.replaceMirror('roster', [base(other)], { takenAt: T(1), consoleId: c });
          expect(await rowOf(p)).toMatchObject({ active: false });
          await h.backdate('link_roster', p, 'updated_at', aged);
          await repo.replaceMirror('roster', [base(other)], { takenAt: T(2), consoleId: c });
          expect(Date.parse((await rowOf(p)).updatedAt)).toBe(Date.parse(aged));
          await repo.replaceMirror('roster', [base(p), base(other)], { takenAt: T(3), consoleId: c });
          expect(await rowOf(p)).toMatchObject({ active: true });
          expect(Date.parse((await rowOf(p)).updatedAt)).toBeGreaterThan(Date.parse(aged));
        });
        it('the 90-day purge of a dropped person counts from the drop, not from the last change', async () => {
          const [p, other] = [randomUUID(), randomUUID()], c = randomUUID();
          await repo.replaceMirror('roster', [base(p), base(other)], { takenAt: T(0), consoleId: c });
          await h.backdate('link_roster', p, 'updated_at', ago(200 * DAY));
          await repo.replaceMirror('roster', [base(p), base(other)], { takenAt: T(1), consoleId: c });
          await repo.replaceMirror('roster', [base(other)], { takenAt: T(2), consoleId: c });
          await repo.housekeep();
          expect(await rowOf(p)).toMatchObject({ active: false });
        });
        it('mergeRoster (a few people read just now) stamps an unchanged row: no mirror time covers it', async () => {
          const p = randomUUID(), c = randomUUID();
          await repo.replaceMirror('roster', [base(p)], { takenAt: T(0), consoleId: c });
          await h.backdate('link_roster', p, 'updated_at', aged);
          await repo.mergeRoster([base(p)], []);
          expect(Date.now() - Date.parse((await rowOf(p)).updatedAt)).toBeLessThan(60_000);
        });
        it('rosterAsOf: the rows with the last full push that landed; a push that did not land moves nothing', async () => {
          expect(await repo.rosterAsOf()).toEqual({ rows: [], takenAt: null });
          const p = randomUUID(), c = randomUUID();
          await repo.replaceMirror('roster', [base(p)], { takenAt: T(1), consoleId: c });
          expect(await repo.rosterAsOf()).toEqual({ rows: await repo.roster(), takenAt: T(1) });
          expect((await repo.replaceMirror('roster', [base(p)], { takenAt: T(0), consoleId: c })).applied).toBe(false);
          expect((await repo.rosterAsOf()).takenAt).toBe(T(1));
          const soon = ahead(4 * 60_000); // a console clock 4 minutes fast is let in: never later than when it landed
          await repo.replaceMirror('roster', [base(p)], { takenAt: soon, consoleId: c });
          expect(Date.parse((await repo.rosterAsOf()).takenAt!)).toBeLessThan(Date.parse(soon));
        });
      });
      it('services, groups and flows replace fully; mirrorState shows each kind', async () => {
        const c = randomUUID();
        const svc = (id: string): LinkServiceRow => ({ serviceTimeId: id, serviceId: randomUUID(), name: 'Friday Night',
          startsAt: '2026-10-16T08:30:00.000Z', ymd: '2026-10-16', rooms: [{ id: randomUUID(), name: 'Main' }],
          checkedIn: [{ personId: randomUUID(), roomId: randomUUID() }] });
        const grp = (id: string): Omit<LinkGroupRow, 'history'> => ({ groupId: id, name: 'Year 9 Girls', grade: 9, gender: 'female',
          meets: 'Monday', members: [{ personId: randomUUID(), name: 'Alex Sample', leader: false }], thisWeek: 'none',
          lastReport: { reportId: randomUUID(), date: '2026-10-12', time: '18:30', didNotMeet: false, attendees: [],
            guests: 0, serviceTimeId: null, editable: true, blocked: null } });
        const flow = (id: string): Omit<LinkFlowRow, 'grade' | 'gender' | 'mobile' | 'mobileIsParent'> => ({ rowId: id, flowId: randomUUID(), flowName: 'New people', stepId: randomUUID(),
          stepName: 'Call', stepOrder: 1, personId: randomUUID(), name: 'Alex Sample', due: '2026-10-20', assignedTo: 'Sam' });
        const [s1, s2, g1, g2, f1, f2] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
        const s1Row = svc(s1); const g1Row = grp(g1); const f1Row = { ...flow(f1), due: null, personId: null };
        await repo.replaceMirror('services', [s1Row], { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
        await repo.replaceMirror('groups', [g1Row], { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
        await repo.replaceMirror('flows', [f1Row], { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
        expect(await repo.services()).toEqual([s1Row]);
        // A push without the UX-batch fields (an older console) reads back with their empty values.
        expect(await repo.groups()).toEqual([{ ...g1Row, history: [] }]);
        expect(await repo.flows()).toEqual([{ ...f1Row, grade: null, gender: null, mobile: null, mobileIsParent: false, consent: null, textedOn: null, serviceVisits: null }]);
        await repo.replaceMirror('services', [svc(s2)], { takenAt: '2026-10-16T09:00:00.000Z', consoleId: c });
        await repo.replaceMirror('groups', [{ ...grp(g2), grade: null, gender: null, lastReport: null }], { takenAt: '2026-10-16T09:00:00.000Z', consoleId: c });
        await repo.replaceMirror('flows', [flow(f2)], { takenAt: '2026-10-16T09:00:00.000Z', consoleId: c });
        expect((await repo.services()).map((s) => s.serviceTimeId)).toEqual([s2]);
        expect(await repo.groups()).toEqual([expect.objectContaining({ groupId: g2, grade: null, gender: null, lastReport: null })]);
        expect((await repo.flows()).map((f) => f.rowId)).toEqual([f2]);
        const st = await repo.mirrorState();
        for (const kind of ['services', 'groups', 'flows'] as const) {
          const s = st.find((x) => x.kind === kind)!;
          expect(s).toMatchObject({ consoleId: c, rowCount: 1 });
          expect(Date.parse(s.takenAt)).toBe(Date.parse('2026-10-16T09:00:00.000Z'));
          expect(typeof s.appliedAt).toBe('string');
        }
        expect(st.find((x) => x.kind === 'roster')).toBeUndefined();
        // UX batch: history, flow grade/gender/mobile (encrypted at rest in Supabase) and checked-in names round-trip
        const lr = g1Row.lastReport!;
        const g3 = { ...grp(randomUUID()), history: [lr, { ...lr, reportId: randomUUID(), date: '2026-10-05' }] };
        const f3 = { ...flow(randomUUID()), grade: 6, gender: 'female' as const, mobile: '0412345678', mobileIsParent: true };
        const s3 = { ...svc(randomUUID()), checkedIn: [{ personId: randomUUID(), roomId: randomUUID(), firstName: 'Jo', lastName: 'Ng' }] };
        await repo.replaceMirror('groups', [g3], { takenAt: '2026-10-16T09:30:00.000Z', consoleId: c });
        await repo.replaceMirror('flows', [f3], { takenAt: '2026-10-16T09:30:00.000Z', consoleId: c });
        await repo.replaceMirror('services', [s3], { takenAt: '2026-10-16T09:30:00.000Z', consoleId: c });
        expect(await repo.groups()).toEqual([g3]);
        expect(await repo.flows()).toEqual([{ ...f3, consent: null, textedOn: null, serviceVisits: null }]);
        expect(await repo.services()).toEqual([s3]);
        // Rev 13: serviceVisits round-trips (0 stays 0, null stays null)
        const f4 = { ...flow(randomUUID()), serviceVisits: 0 }, f5 = { ...flow(randomUUID()), serviceVisits: 3 };
        await repo.replaceMirror('flows', [f4, f5], { takenAt: '2026-10-16T09:45:00.000Z', consoleId: c });
        expect((await repo.flows()).map((x) => x.serviceVisits).sort()).toEqual([0, 3]); // ties broken by random rowId, so order-free
        // B18 / X10: rows: [] is a full replace that means "none now"
        expect(await repo.replaceMirror('flows', [], { takenAt: '2026-10-16T10:00:00.000Z', consoleId: c })).toEqual({ applied: true, rows: 0 });
        expect(await repo.flows()).toEqual([]);
        expect((await repo.mirrorState()).find((x) => x.kind === 'flows')).toMatchObject({ rowCount: 0 });
      });
    });

    describe('consent lookup', () => {
      it('Consents Other (migration 0033): a kind other answer is stored and read back whole', async () => {
        const p = JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'elvanto-link', 'push-consent-lookup-other.json'), 'utf8'));
        const requestId = randomUUID();
        await repo.putConsentLookup({ requestId, kind: 'other', page: 1, pageSize: 25, total: p.total, rows: p.rows, takenAt: p.takenAt, consoleId: randomUUID() });
        expect(await repo.consentLookup(requestId)).toEqual({ requestId, kind: 'other', page: 1, pageSize: 25, total: 2, rows: p.rows, takenAt: p.takenAt });
      });
    });

    describe('applyResults', () => {
      const FIX = join(__dirname, '..', 'fixtures', 'elvanto-link');
      const fx = (f: string) => JSON.parse(readFileSync(join(FIX, f), 'utf8'));
      const req = fx('result-request.json') as { consoleId: string; results: ResultItem[] };
      const TYPES: Record<string, ActionType> = { '1': 'checkIn', '3': 'submitReport', '4': 'editReport', '5': 'completeStep',
        '6': 'firstTimerCheckIn', '7': 'checkIn', '8': 'checkIn', '9': 'checkIn', a: 'checkIn' };
      const fid = (n: string) => `0a000000-0000-4000-8000-00000000000${n}`;
      /** Inserts the fixture rows, leases them to the fixture console, and resolves row a to sent (so its repeat is final). */
      async function seed() {
        for (const [n, type] of Object.entries(TYPES)) await repo.insertAction(newRow({ id: fid(n), type }));
        await repo.claim(claimArgs({}, req.consoleId as ReturnType<typeof randomUUID>));
        await repo.applyResults(req.consoleId, [{ id: fid('a'), outcome: 'unclear', sentLogKey: 'k:a' }], new Date());
        expect(await repo.applyResults(randomUUID(), [{ id: fid('a'), outcome: 'resolved', landed: true }], new Date()))
          .toEqual({ applied: [fid('a')], ignored: [] });
      }

      it('replays result-request.json: the reply parses and each row follows §3.3', async () => {
        await seed();
        const now = new Date();
        const reply = await repo.applyResults(req.consoleId, req.results, now);
        expect(ResultResponse.parse(reply)).toEqual(fx('result-response.json'));
        const get = async (n: string) => (await repo.getAction(fid(n)))!;
        expect(await get('1')).toMatchObject({ status: 'sent', reason: null,
          sentLogKey: 'checkIn:service:57000000-0000-4000-8000-000000000001:9e000000-0000-4000-8000-000000000001' });
        expect(await get('3')).toMatchObject({ status: 'sent', reportId: '7e000000-0000-4000-8000-000000000003' });
        expect(await get('6')).toMatchObject({ status: 'sent', personId: '9e000000-0000-4000-8000-000000000005' });
        expect(await get('7')).toMatchObject({ status: 'sent', reason: 'already' });
        expect(await get('4')).toMatchObject({ status: 'refused', reason: 'report-changed', detail: 'This report changed in Elvanto.' });
        expect(await get('8')).toMatchObject({ status: 'unclear', detail: 'Elvanto may not have saved this.',
          sentLogKey: 'checkIn:service:57000000-0000-4000-8000-000000000001:9e000000-0000-4000-8000-000000000003' });
        expect(await get('5')).toMatchObject({ status: 'sent', sentLogKey: 'complete:ys:f7000000-0000-4000-8000-000000000001' });
        expect(await get('a')).toMatchObject({ status: 'sent', sentLogKey: 'k:a' });
        for (const n of ['1', '3', '6', '7', '4', '8', '5']) expect((await get(n)).resultAt).not.toBeNull();
        const retry = await get('9');
        expect(retry).toMatchObject({ status: 'pending', reason: 'awaiting-approval', leaseOwner: null, leaseUntil: null });
        expect(Math.abs(Date.parse(retry.retryAt!) - (now.getTime() + 300_000))).toBeLessThan(1000);
      });

      it('a repeat of the same final results is all already-final with no change', async () => {
        await seed();
        await repo.applyResults(req.consoleId, req.results, new Date());
        const final = req.results.filter((r) => r.outcome !== 'retry');
        const before = await repo.listActions({ ids: final.map((r) => r.id) });
        const again = await repo.applyResults(req.consoleId, final, new Date(Date.now() + 5000));
        expect(again).toEqual({ applied: [], ignored: final.map((r) => ({ id: r.id, why: 'already-final' })) });
        expect(await repo.listActions({ ids: final.map((r) => r.id) })).toEqual(before);
        // the retried row is pending again: nobody holds its lease
        expect((await repo.applyResults(req.consoleId, req.results.filter((r) => r.outcome === 'retry'), new Date())).ignored)
          .toEqual([{ id: fid('9'), why: 'not-leased' }]);
      });

      it('another console is not-leased; unknown id is unknown-id; a new outcome on a final row is bad-transition', async () => {
        const a = await repo.insertAction(newRow());
        const owner = claimArgs();
        await repo.claim(owner);
        const before = await repo.getAction(a.id);
        const unknown = randomUUID();
        const r = await repo.applyResults(randomUUID(), [{ id: a.id, outcome: 'sent', sentLogKey: 'k' },
          { id: unknown, outcome: 'already' }], new Date());
        expect(r).toEqual({ applied: [], ignored: [{ id: a.id, why: 'not-leased' }, { id: unknown, why: 'unknown-id' }] });
        expect(await repo.getAction(a.id)).toEqual(before);
        // the owner's result still counts after its lease ended
        await h.backdate('link_outbox', a.id, 'lease_until', ago(60_000));
        expect(await repo.applyResults(owner.console.consoleId, [{ id: a.id, outcome: 'refused', reason: 'no-room' }], new Date()))
          .toEqual({ applied: [a.id], ignored: [] });
        expect(await repo.applyResults(owner.console.consoleId, [{ id: a.id, outcome: 'already' }], new Date()))
          .toEqual({ applied: [], ignored: [{ id: a.id, why: 'bad-transition' }] });
        expect(await repo.getAction(a.id)).toMatchObject({ status: 'refused', reason: 'no-room' });
      });

      it('resolved on an unclear row works from a second console (landed and not landed)', async () => {
        const x = await repo.insertAction(newRow());
        const y = await repo.insertAction(newRow());
        const owner = claimArgs();
        await repo.claim(owner);
        await repo.applyResults(owner.console.consoleId, [{ id: x.id, outcome: 'unclear', sentLogKey: 'k:x' },
          { id: y.id, outcome: 'unclear', sentLogKey: 'k:y' }], new Date());
        expect(await repo.applyResults(randomUUID(), [{ id: x.id, outcome: 'resolved', landed: true },
          { id: y.id, outcome: 'resolved', landed: false }], new Date())).toEqual({ applied: [x.id, y.id], ignored: [] });
        expect(await repo.getAction(x.id)).toMatchObject({ status: 'sent', sentLogKey: 'k:x' });
        expect(await repo.getAction(y.id)).toMatchObject({ status: 'refused', reason: 'not-landed' });
      });

      it('writes only the result columns: the stored note and attempts are kept', async () => {
        const a = await repo.insertAction(newRow({ note: 'keep me' }));
        const owner = claimArgs();
        await repo.claim(owner);
        await repo.applyResults(owner.console.consoleId, [{ id: a.id, outcome: 'sent', sentLogKey: 'k' }], new Date());
        expect(await h.peekNote(a.id)).toBe('keep me');
        expect(await repo.getAction(a.id)).toMatchObject({ status: 'sent', attempts: 1, leaseOwner: owner.console.consoleId });
      });
    });

    describe('setMatches / log', () => {
      it('setMatches writes studentId and match', async () => {
        const p = randomUUID(); const sid = randomUUID();
        await repo.replaceMirror('roster', [roster(p)], { takenAt: ago(1000), consoleId: randomUUID() });
        await repo.setMatches([{ personId: p, studentId: sid, match: 'auto' }]);
        expect((await repo.roster())[0]).toMatchObject({ studentId: sid, match: 'auto' });
        await repo.setMatches([{ personId: p, studentId: null, match: 'none' }]);
        expect((await repo.roster())[0]).toMatchObject({ studentId: null, match: 'none' });
      });
      it('setMatches moves a student between rows when the assignee comes first (CY-A2)', async () => {
        const a = randomUUID(); const b = randomUUID(); const sid = randomUUID();
        await repo.replaceMirror('roster', [roster(a), roster(b)], { takenAt: ago(1000), consoleId: randomUUID() });
        await repo.setMatches([{ personId: b, studentId: sid, match: 'auto' }]);
        await repo.setMatches([{ personId: a, studentId: sid, match: 'auto' }, { personId: b, studentId: null, match: 'none' }]);
        const rows = await repo.roster();
        expect(rows.find((r) => r.personId === a)).toMatchObject({ studentId: sid, match: 'auto' });
        expect(rows.find((r) => r.personId === b)).toMatchObject({ studentId: null, match: 'none' });
      });
      it('setMatches swaps two students in one push (CY-A2)', async () => {
        const a = randomUUID(); const b = randomUUID(); const s1 = randomUUID(); const s2 = randomUUID();
        await repo.replaceMirror('roster', [roster(a), roster(b)], { takenAt: ago(1000), consoleId: randomUUID() });
        await repo.setMatches([{ personId: a, studentId: s1, match: 'auto' }, { personId: b, studentId: s2, match: 'auto' }]);
        await repo.setMatches([{ personId: a, studentId: s2, match: 'manual' }, { personId: b, studentId: s1, match: 'manual' }]);
        const rows = await repo.roster();
        expect(rows.find((r) => r.personId === a)).toMatchObject({ studentId: s2, match: 'manual' });
        expect(rows.find((r) => r.personId === b)).toMatchObject({ studentId: s1, match: 'manual' });
      });
      it('setMatches still refuses a student held by a row outside the push', async () => {
        const a = randomUUID(); const b = randomUUID(); const sid = randomUUID();
        await repo.replaceMirror('roster', [roster(a), roster(b)], { takenAt: ago(1000), consoleId: randomUUID() });
        await repo.setMatches([{ personId: b, studentId: sid, match: 'auto' }]);
        await expect(repo.setMatches([{ personId: a, studentId: sid, match: 'auto' }])).rejects.toThrow();
        expect((await repo.roster()).find((r) => r.personId === b)).toMatchObject({ studentId: sid });
      });
      it('addLog / listLog filter by range, user, event; newest first; limit', async () => {
        const u = randomUUID();
        const a = logRow({ userId: u, at: '2026-10-16T08:00:00.000Z', event: 'identity', leaderId: randomUUID(),
          leaderName: 'Sam', prevLeaderId: randomUUID(), prevLeaderName: 'Cody', targetKind: null, targetId: null,
          targetName: null, outcome: 'logged' });
        const b = logRow({ userId: u, at: '2026-10-16T09:00:00.000Z', outboxId: randomUUID() });
        const c = logRow({ at: '2026-10-16T10:00:00.000Z', deviceId: null, deviceLabel: null });
        const d = logRow({ at: '2026-10-18T10:00:00.000Z' });
        await repo.addLog([a, b, c, d]);
        await repo.addLog([]);
        await repo.addLog([{ ...a, outcome: 'again' }]); // A8 / APP-71: on conflict (id) do nothing
        const range = { from: '2026-10-16T00:00:00.000Z', to: '2026-10-17T00:00:00.000Z', limit: 2000 };
        const all = await repo.listLog(range);
        expect(all.map((l) => l.id)).toEqual([c.id, b.id, a.id]);
        expect(all[2]).toEqual(a);
        expect((await repo.listLog({ ...range, userId: u })).map((l) => l.id)).toEqual([b.id, a.id]);
        expect((await repo.listLog({ ...range, event: 'identity' })).map((l) => l.id)).toEqual([a.id]);
        expect((await repo.listLog({ ...range, limit: 1 })).map((l) => l.id)).toEqual([c.id]);
        const ob = randomUUID();
        const e = logRow({ at: '2026-10-16T11:00:00.000Z', outboxId: ob });
        await repo.addLog([e]);
        expect((await repo.listLog({ ...range, outboxId: ob })).map((l) => l.id)).toEqual([e.id]); // B8 follow-up
      });
    });
  });
}
