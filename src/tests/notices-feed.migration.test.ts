// L1 T2: migration 0063 (notices feed shape + the round's push kinds). Text checks always run; the real-DB block runs where
// LINK_TEST_DATABASE_URL is set (CI's throwaway Postgres, never prod), in its own schema, dropped after.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { LATEST_MIGRATION } from '../core/schema-version';

const dir = join(__dirname, '..', '..', 'supabase', 'migrations');
const read = (f: string) => readFileSync(join(dir, f), 'utf8');
const SQL = read('0063_notices_feed.sql');
const count = (needle: string) => SQL.split(needle).length - 1;
const checkOf = (name: string) => SQL.slice(SQL.indexOf(`add constraint ${name}`)).split(';')[0]!;

describe('0063 text', () => {
  it('drops and re-adds each named constraint once', () => {
    for (const c of ['notices_kind_check', 'notices_one_recipient_check', 'notices_ref_len_check', 'alert_sends_kind_check', 'prompt_sends_kind_check']) {
      expect(count(`drop constraint if exists ${c}`), c).toBe(1);
      expect(count(`add constraint ${c}`), c).toBe(1);
    }
  });
  it('each check carries every kind', () => {
    for (const k of ['notice', 'dnc', 'dnc_lift', 'newp', 'newp_assign', 'newp_nudge']) expect(checkOf('notices_kind_check')).toContain(`'${k}'`);
    for (const k of ['bday', 'lgrem', 'dnc', 'newp_assign']) expect(checkOf('alert_sends_kind_check')).toContain(`'${k}'`);
    for (const k of ['consentText', 'consentRecord', 'silent', 'dnc_lift', 'newp', 'newp_nudge']) expect(checkOf('prompt_sends_kind_check')).toContain(`'${k}'`);
  });
  it('is additive, idempotent in form, and the latest', () => {
    expect(SQL).not.toMatch(/concurrently/i);
    expect(count('add column if not exists')).toBe(5);
    expect(SQL).toContain('create unique index if not exists notices_feed_key_uq');
    expect(Number(LATEST_MIGRATION)).toBeGreaterThanOrEqual(63); // L2 merge: 0064 (L2) follows it
  });
});

const URL = process.env['LINK_TEST_DATABASE_URL'];
const PROD_REF = 'ltcblcudlzlzfcyzlhpc';
describe.skipIf(!URL || URL.includes(PROD_REF))('0063 on a real Postgres', () => {
  it('applies twice and enforces the shape', async () => {
    const sql = postgres(URL!, { max: 1, onnotice: () => {} });
    const schema = `nf0063_${randomBytes(4).toString('hex')}`;
    try {
      await sql.unsafe(`create schema ${schema}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(`set local search_path to ${schema}, public`);
        await tx.unsafe('create table users (id uuid primary key)');
        await tx.unsafe('create table leaders (id uuid primary key)');
        for (const f of ['0028_notices.sql', '0029_notice_push.sql', '0056_leader_alerts.sql', '0058_prompt_sends.sql']) await tx.unsafe(read(f));
        await tx.unsafe(SQL);
        await tx.unsafe(SQL);
        const [l1, l2, u1] = [randomUUID(), randomUUID(), randomUUID()];
        await tx`insert into leaders (id) values (${l1}), (${l2})`;
        await tx`insert into users (id) values (${u1})`;
        const ins = (kind: string, leader: string | null, user: string | null, key: string | null) => tx.savepoint((sp) =>
          sp`insert into notices (title, body, recipients, sender_id, kind, to_leader_id, to_user_id, key)
             values ('t', 'b', '{}', 'system', ${kind}, ${leader}, ${user}, ${key}) on conflict do nothing`);
        await expect(ins('bogus', l1, null, null)).rejects.toThrow();
        expect((await ins('dnc', l1, null, 'k')).count).toBe(1);
        expect((await ins('dnc', l1, null, 'k')).count).toBe(0);
        expect((await ins('dnc', l2, null, 'k')).count).toBe(1);
        await expect(ins('dnc', l1, u1, null)).rejects.toThrow();
        await tx`insert into alert_sends (kind, key, leader_id) values ('dnc', 'k', ${l1})`;
        await expect(tx.savepoint((sp) => sp`insert into alert_sends (kind, key, leader_id) values ('newp', 'k', ${l1})`)).rejects.toThrow();
        await tx`insert into prompt_sends (kind, key) values ('silent', 'k')`;
        await expect(tx.savepoint((sp) => sp`insert into prompt_sends (kind, key) values ('dnc', 'k')`)).rejects.toThrow();
      });
    } finally {
      await sql.unsafe(`drop schema if exists ${schema} cascade`);
      await sql.end();
    }
  });
});
