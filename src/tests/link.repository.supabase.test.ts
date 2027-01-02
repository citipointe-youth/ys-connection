import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { SupabaseLinkRepository } from '../repositories/supabase/supabase.link';
import { maybeDecrypt } from '../utils/field-crypto';
import { claimArgs, describeLinkRepo } from './helpers/link-repo-suite';

const ROOT = join(__dirname, '..', '..');
const src = readFileSync(join(ROOT, 'src', 'repositories', 'supabase', 'supabase.link.ts'), 'utf8');
const migration = readFileSync(join(ROOT, 'supabase', 'migrations', '0017_elvanto_link.sql'), 'utf8').replace(/\r\n/g, '\n');

/** One method's source, from its `async name(` to the next method (L1: each check looks inside its own slice). */
function method(name: string): string {
  const start = src.indexOf(`  async ${name}(`);
  if (start < 0) throw new Error(`no method ${name}`);
  const next = src.slice(start + 1).search(/\n  (async )?[a-zA-Z_]+\(/);
  return next < 0 ? src.slice(start) : src.slice(start, start + 1 + next);
}
const flat = (s: string) => s.replace(/\s+/g, ' ');

describe('SupabaseLinkRepository SQL text', () => {
  it('BK1: a door search (addRoster) never blanks a stored grade; the full roster build (replaceMirror) still can', () => {
    expect(flat(method('addRoster'))).toContain('grade = coalesce(excluded.grade, link_roster.grade)');
    expect(flat(src)).toContain('grade = excluded.grade, kind = excluded.kind');
  });
  it('rev 36: the full roster and a refresh write rows through one upsert (upsertRoster), under the same lock', () => {
    expect(method('replaceMirror')).toContain('upsertRoster(tx,');
    const m = method('mergeRoster');
    expect(m).toContain('upsertRoster(tx,');
    expect(m).toContain("'link_mirror:roster'");
    expect(flat(m)).toContain('set active = false, updated_at = now() where active and person_id in');
    expect(m).not.toContain('link_mirror_state');
  });
  it('claim: one transaction; console heartbeat on the DB clock', () => {
    const c = flat(method('claim'));
    expect(c).toContain('.begin(');
    expect(c).toContain('last_seen_at = now()');
  });
  it('26 Dec: a claim with nothing pending or claimed is the heartbeat alone; any open row takes the whole transaction', async () => {
    const run = async (open: boolean) => {
      const sent: string[] = [];
      const sql = Object.assign((s: TemplateStringsArray) => { const q = flat(s.join('?')); sent.push(q); return Promise.resolve(/as open/.test(q) ? [{ open }] : []); },
        { json: (v: unknown) => v, begin: async (f: (tx: unknown) => unknown) => { sent.push('begin'); return f(sql); } });
      const swept: never[] = [];
      expect(await new SupabaseLinkRepository(sql as never).claim(claimArgs({ max: 0, swept }))).toEqual([]);
      return sent;
    };
    const idle = await run(false);
    expect(idle).toHaveLength(2);
    expect(idle[0]).toContain("from link_outbox where status in ('pending', 'claimed')");
    expect(idle[1]).toContain('insert into link_console');
    const busy = await run(true);
    expect(busy[1]).toBe('begin');
    expect(busy[2]).toContain('insert into link_console');
    expect(busy.filter((q) => /update link_outbox/.test(q)).length).toBeGreaterThanOrEqual(5); // three too-old sweeps, lease-lost, the renewal
  });
  it('lastSeen asks for one time, never the console rows, and is null with no console', async () => {
    const sent: string[] = [];
    const run = (at: Date | null) => new SupabaseLinkRepository(((s: TemplateStringsArray) => { sent.push(s.join('?')); return Promise.resolve([{ at }]); }) as never).lastSeen();
    expect(await run(new Date('2027-01-02T03:04:05Z'))).toBe('2027-01-02T03:04:05.000Z');
    expect(await run(null)).toBeNull();
    expect(new Set(sent)).toEqual(new Set(['select max(last_seen_at) as at from link_console']));
  });
  it('rev 32: claim inserts health (sql.json), keeps the stored one when the claim has none, and toConsole reads it', () => {
    const c = flat(method('claim'));
    expect(c).toContain('poll_seconds, capabilities, link_rev, health)');
    expect(c).toContain('${c.linkRev}, ${c.health ? this.j(c.health) : null})');
    expect(c).toContain('health = coalesce(excluded.health, link_console.health)');
    expect(src).toMatch(/function toConsole[^]*?health: r\.health \?\? null/);
  });
  it('0070 adds link_console.health and widens the prompt_sends kind check by health only (one alter statement, drop if exists)', () => {
    const sql = readFileSync(join(ROOT, 'supabase', 'migrations', '0070_console_health.sql'), 'utf8').replace(/\r\n/g, '\n');
    expect(sql).toContain('alter table link_console add column if not exists health jsonb;');
    expect(sql).toMatch(/alter table prompt_sends drop constraint if exists prompt_sends_kind_check,\s+add constraint prompt_sends_kind_check/);
    const kinds = [...sql.slice(sql.indexOf('check (kind in')).matchAll(/'(\w+)'/g)].map((m) => m[1]);
    expect(kinds).toEqual(['consentText', 'consentRecord', 'silent', 'dnc_lift', 'newp', 'newp_nudge', 'health']);
    expect(sql).not.toMatch(/\b(drop table|rename|alter column)\b/i);
  });
  it('claim sweep: too-old on created_at, lease-lost on lease_until (not the claiming console), both on the DB clock, in id order with skip locked', () => {
    const c = flat(method('claim'));
    const sw = flat(method('sweepTooOld')); // S-2 (n6): the too-old UPDATE moved into sweepTooOld; claim calls it in its tx
    expect(sw).toMatch(/set status = 'refused', reason = 'too-old'.*where id in \( select id from link_outbox where status = 'pending' and created_at < now\(\) - make_interval\(days => \$\{[^}]+\}\) and type not in \('completeStep','removeFromFlowStep','reassignStep'\) order by id for update skip locked\)/);
    // C13: the flow types wait flowDays (14), the rest cutoffDays (3)
    expect(sw).toMatch(/created_at < now\(\) - make_interval\(days => \$\{flowDays\}\) and type in \('completeStep','removeFromFlowStep','reassignStep'\) order by id for update skip locked/);
    expect(c).toMatch(/set status = 'unclear', reason = 'lease-lost'.*where id in \( select id from link_outbox where status = 'claimed' and lease_until < now\(\) - make_interval\(secs => \$\{[^}]+\}\) and lease_owner <> \$\{c\.consoleId\} order by id for update skip locked\)/);
  });
  it('Y7 renew: locks the own live leases in id order with skip locked (no deadlock with applyResults)', () => {
    expect(flat(method('claim'))).toContain("updated_at = now() where id in (select id from link_outbox where status = 'claimed' and lease_owner = ${c.consoleId} and lease_until >= now() order by id for update skip locked)");
  });
  it('RB-Q1 housekeep: roster after 90 days on updated_at, notes after 30 days on created_at, log after 400 days on at; claim purges nothing', () => {
    expect(flat(method('claim'))).not.toContain('delete from link_log');
    expect(flat(method('claim'))).not.toContain('delete from link_roster');
    const c = flat(method('housekeep'));
    expect(c).toMatch(/delete from link_roster where active = false and match in \('none','ignored'\) and updated_at < now\(\) - interval '90 days'/);
    expect(c).toMatch(/update link_outbox set note = null where status in \('sent','refused','shadowed','cancelled'\) and note is not null and created_at < now\(\) - interval '30 days'/);
    expect(c).toContain("delete from link_log where at < now() - interval '400 days'");
  });
  it('Y3-S1: housekeep runs the three note wipes first, and a failing statement does not skip the ones after it (one throw at the end)', async () => {
    const ran: string[] = [];
    const sql = (async (parts: TemplateStringsArray) => {
      const q = flat(parts.join('?'));
      ran.push(q);
      if (ran.length === 1) throw new Error('lock wait');
      return [];
    }) as never;
    await expect(new SupabaseLinkRepository(sql).housekeep()).rejects.toThrow();
    expect(ran).toHaveLength(6);
    expect(ran[0]).toContain('set note = null');
    expect(ran[1]).toContain('set note = null'); // L2 T20a: the phoneEdit wipe
    expect(ran[2]).toContain('set note = null');
  });
  it('claim lease: due rows on the DB clock, reclaim same console only, oldest first, skip locked', () => {
    const c = flat(method('claim'));
    expect(c).toContain('retry_at is null or retry_at <= now()');
    expect(c).toMatch(/or \(status = 'claimed' and lease_owner = \$\{c\.consoleId\}\)\)/); // C01 rev 12: own leases, live or ended
    expect(c).toMatch(/order by \(status = 'claimed'\), created_at, id limit \$\{a\.max\} for update skip locked/);
    expect(c).toContain('lease_until = now() + make_interval(secs => ');
  });
  it('I-1 fix 8: the lease stamps claimed_at on a pending row only', () => {
    expect(flat(method('claim'))).toContain("claimed_at = case when status = 'pending' then now() else claimed_at end");
  });
  it('B4 / APP-3: claim does not lease a checkOut while an older checkIn for the same person and service is open', () => {
    expect(flat(method('claim'))).toMatch(/and not \(o\.type = 'checkOut' and exists \( select 1 from link_outbox i where i\.type = 'checkIn' and i\.person_id = o\.person_id and i\.payload->>'serviceTimeId' = o\.payload->>'serviceTimeId' and i\.status in \('pending','claimed'\) and \(i\.created_at, i\.id\) < \(o\.created_at, o\.id\)\)\)/);
  });
  it('1 Dec 2026: claim does not lease a report while an older add/remove for its group is open', () => {
    expect(flat(method('claim'))).toMatch(/and not \(o\.type in \('submitReport','editReport'\) and exists \( select 1 from link_outbox i where i\.type in \('addGroupMember','removeGroupMember'\) and i\.payload->>'groupId' = o\.payload->>'groupId' and i\.status in \('pending','claimed'\) and \(i\.created_at, i\.id\) < \(o\.created_at, o\.id\)\)\)/);
  });
  it('insertAction: on conflict (id) do nothing, the open-row predicate exactly as the link_outbox_open_uq index', () => {
    const pred = "status in ('pending','claimed','unclear')";
    expect(migration).toContain(`link_outbox_open_uq on link_outbox(dedupe_key)\n  where ${pred}`);
    const ins = flat(method('insertAction'));
    expect(ins).toContain('on conflict (id) do nothing returning *');
    expect(ins).toContain(pred);
    expect(ins).toContain('link_outbox_open_uq');
    expect(ins).not.toMatch(/new Date\(|Date\.now\(/); // the DB sets created_at
  });
  it('insertAction encrypts the note with the outbox AAD and the row id', () => {
    expect(flat(method('insertAction'))).toContain('maybeEncrypt(n.note, noteAad(n.id))');
    expect(src).toContain("const noteAad = (id: string) => 'link_outbox.note:' + id;");
  });
  it('listActions: newest first', () => expect(flat(method('listActions'))).toContain('order by created_at desc, id desc'));
  it('listActions: dueBy leaves a waiting retry in the database', () => expect(flat(method('listActions'))).toContain('and (retry_at is null or retry_at <= ${f.dueBy})'));
  it('addLog: on conflict (id) do nothing', () => expect(flat(method('addLog'))).toContain('on conflict (id) do nothing'));
  it('writes jsonb only via sql.json()', () => {
    expect(src).toContain('sql.json(');
    expect(src).not.toContain('::jsonb');
    expect(src).not.toContain('JSON.stringify(');
  });
  it('never logs a value: one warn line, a row id only', () => {
    expect(src).not.toMatch(/\bconsole\./); // \b: `link_console.health` (0070) is a column, not the logger
    expect(src.match(/logger\.\w+\(/g)).toEqual(['logger.warn(', 'logger.warn(', 'logger.warn(']);
    expect(src).toContain("logger.warn('readNote: note unreadable', { id })"); // C9: a row id only
    expect(src).toContain("logger.warn('flow mobile unreadable', { rowId: r.row_id })");
    expect(src).toContain("logger.warn('takeNote: note unreadable', { id })"); // L2 T20a: a row id only
    const consent = readFileSync(join(__dirname, '..', 'repositories', 'supabase', 'supabase.link-consent.ts'), 'utf8'); // rev 6
    expect(consent).not.toMatch(/console\./);
    expect(consent.match(/logger\.\w+\(/g)).toEqual(['logger.warn(', 'logger.warn(']);
    expect(consent).toContain("logger.warn('consent lookup unreadable', { requestId })");
    expect(consent).not.toContain('::jsonb'); // rows are an encrypted TEXT column, never jsonb
  });
  it('applyResults: one transaction, row locked, applyOutcome, guarded update', () => {
    const body = flat(method('applyResults'));
    expect(body).toContain('.begin(');
    expect(body).toMatch(/select \* from link_outbox where id = \$\{[^}]+\} for update/);
    expect(body).toContain('applyOutcome(');
    expect(body).toMatch(/where id = \$\{[^}]+\} and status = \$\{/);
    expect(body).toMatch(/and lease_owner = \$\{consoleId\}/);
  });
  it('applyResults writes only the result columns (an unexpected column throws)', () => {
    expect(src).toContain('throw new Error(`applyResults: unexpected column ${k}`)');
    expect(flat(method('applyResults'))).toContain('RESULT_COLS[k as keyof OutboxRow] ?? fail(k)');
  });
  it('T4: a flow mobile is encrypted on write and decrypted on read, bound to its row', () => {
    expect(src).toContain("const mobileAad = (rowId: string) => 'link_flow_people.mobile:' + rowId;");
    expect(flat(method('replaceMirror'))).toContain('mobile: maybeEncrypt(f.mobile ?? null, mobileAad(f.rowId))');
    expect(flat(method('flows'))).toContain('mobile: readMobile(r)');
    expect(src).toContain('maybeDecrypt(r.mobile, mobileAad(r.row_id))');
  });
  it('T6: the flows push drops assignments whose (flow, person) it no longer carries, in the same transaction', () => {
    expect(flat(method('replaceMirror'))).toMatch(/delete from link_flow_assign a where not exists \( select 1 from link_flow_people f where f\.flow_id = a\.flow_id and f\.person_id = a\.person_id\)/);
  });
  it('CY-A2: setMatches releases every changed row before assigning, in one transaction', () => {
    const m = flat(method('setMatches'));
    expect(m).toContain('.begin(');
    const release = m.indexOf('set student_id = null where person_id in ${tx(changes.map((c) => c.personId))}');
    expect(release).toBeGreaterThan(-1);
    expect(release).toBeLessThan(m.indexOf('set student_id = ${c.studentId}'));
  });
  it('T13: declining inserts on conflict do nothing; undo deletes by person id', () => {
    expect(flat(method('setLeaderDeclined'))).toContain('insert into link_declined_leaders (person_id, declined_by) values (${personId}, ${byUser}) on conflict (person_id) do nothing');
    expect(flat(method('setLeaderDeclined'))).toContain('delete from link_declined_leaders where person_id = ${personId}');
    expect(flat(method('declinedLeaders'))).toContain('select person_id from link_declined_leaders');
  });
  it('F1: claimCreate inserts on conflict do nothing (the person id is the key)', () => {
    expect(flat(method('claimCreate'))).toContain("on conflict (person_id) do update set created_at = now() where link_created_students.student_id is null and link_created_students.created_at < now() - interval '5 minutes' returning person_id");
    expect(flat(method('settleCreate'))).toContain('and student_id is null'); // a release never drops a finished claim
  });
});

// DB block (ledger 24, V2): run ONCE by the operator on the real database, only in the window after the prod build
// has applied 0017 and before the New person switch leaves Off (the link tables are empty until the practice Friday).
// Skipped unless LINK_TEST_DATABASE_URL is set. It never runs a migration, refuses production unless
// LINK_TEST_ALLOW_PROD=1, refuses unless all 8 link tables are empty, truncates only those 8 tables (before each test
// and once more at the end), and holds at most 2 connections. No other table is read or written.
const URL = process.env['LINK_TEST_DATABASE_URL'];
const PROD_REF = 'ltcblcudlzlzfcyzlhpc';
if (URL && URL.includes(PROD_REF) && process.env['LINK_TEST_ALLOW_PROD'] !== '1') {
  throw new Error('LINK_TEST_DATABASE_URL points at production. Set LINK_TEST_ALLOW_PROD=1 to run V2 there (ledger 24: only '
    + 'after 0017 has landed and before the switch leaves Off).');
}
const TABLES = ['link_outbox', 'link_roster', 'link_services', 'link_groups', 'link_flow_people', 'link_console',
  'link_mirror_state', 'link_log'] as const;
const KEY: Record<string, string> = { link_outbox: 'id', link_roster: 'person_id', link_log: 'id' };

if (URL) {
  process.env['FIELD_ENCRYPTION_KEY'] ??= randomBytes(32).toString('base64');
  // One client for the whole run (max 2 connections), shared by every harness.
  const sql = postgres(URL, { max: 2, prepare: false, onnotice: () => {} });
  const truncate = () => sql.unsafe(`truncate ${TABLES.join(', ')}`);
  let ready = false; // set only once every check passed: nothing is ever truncated before that

  describe('ILinkRepository on a real database (V2)', () => {
    beforeAll(async () => {
      for (const t of TABLES) {
        const [r] = await sql`select to_regclass(${'public.' + t}) is not null as ok`;
        if (!r?.ok) throw new Error(`0017 not applied: table ${t} is missing. Push so the prod build applies 0017, then run again.`);
      }
      for (const t of TABLES) {
        const [r] = await sql`select exists (select 1 from ${sql(t)}) as used`;
        if (r?.used) {
          throw new Error(`${t} is not empty. Refusing to run: this run is only for the empty window after 0017 lands and `
            + 'before the practice Friday (the switch still Off). Nothing was changed.');
        }
      }
      ready = true;
    }, 30_000);
    afterAll(async () => {
      try { if (ready) await truncate(); } finally { await sql.end({ timeout: 5 }); }
    }, 30_000);

    it('26 Dec: a roster push that fails part way leaves the rows, their stamps and the push time as they were', async () => {
      await truncate();
      const repo = new SupabaseLinkRepository(sql), c = '00000000-0000-4000-8000-000000000601';
      const p = (n: number, o: object = {}) => ({ personId: `00000000-0000-4000-8000-00000000000${n}`, firstName: 'Alex', lastName: 'Sample', gender: 'male', grade: 9, kind: 'student', consent: 'ok', ...o });
      await repo.replaceMirror('roster', [p(1), p(2)], { takenAt: '2026-10-16T08:00:00.000Z', consoleId: c });
      await sql`update link_roster set updated_at = now() - interval '30 hours'`;
      const before = await repo.rosterAsOf();
      await expect(repo.replaceMirror('roster', [p(1, { consent: 'contact' }), p(3, { personId: 'not-an-id' })], { takenAt: '2026-10-17T08:00:00.000Z', consoleId: c })).rejects.toThrow();
      expect(await repo.rosterAsOf()).toEqual(before);
      expect(before.takenAt).toBe('2026-10-16T08:00:00.000Z');
    });

    describeLinkRepo('supabase', async (opts) => {
      if (!ready) throw new Error('V2 checks did not pass; not touching the database.');
      await truncate();
      const base = (n: string, id: string) => maybeDecrypt(n, 'link_outbox.note:' + id)!;
      const repo = new SupabaseLinkRepository(sql, opts?.decrypt
        ? { decrypt: (n, id) => opts.decrypt!(base(n, id), id) } : {});
      return {
        repo,
        backdate: async (table, id, column, iso) => {
          await sql`update ${sql(table)} set ${sql(column)} = ${iso} where ${sql(KEY[table]!)} = ${id}`;
        },
        peekNote: async (id) => {
          const [r] = await sql`select note from link_outbox where id = ${id}`;
          return r?.note == null ? null : base(r.note as string, id);
        },
        cleanup: async () => {}, // the shared client is ended once, after the last test
      };
    });
  });
} else {
  describe.skip('ILinkRepository (supabase) - set LINK_TEST_DATABASE_URL to run V2 (ledger 24)', () => { it('skipped', () => {}); });
}
