// L5 T2: migration 0065 (new_people, new_person_leaders, the newp_unfinished feed kind).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FEED_KINDS } from '../core/entities/notice';
import { LATEST_MIGRATION } from '../core/schema-version';

const dir = join(__dirname, '..', '..', 'supabase', 'migrations');
const sql = readFileSync(join(dir, '0065_new_people.sql'), 'utf8');
const sql63 = readFileSync(join(dir, '0063_notices_feed.sql'), 'utf8');
const kinds = (s: string) => {
  const at = s.indexOf('add constraint notices_kind_check');
  expect(at).toBeGreaterThan(-1);
  return new Set([...s.slice(at, s.indexOf('));', at)).matchAll(/'(\w+)'/g)].map((m) => m[1]));
};
const tableBody = (name: string) => { const at = sql.indexOf(`create table if not exists ${name} (`); return sql.slice(at, sql.indexOf(');', at)); };

describe('migration 0065 (new people)', () => {
  it('two tables with RLS', () => {
    expect(sql).toMatch(/create table if not exists new_people \(/);
    expect(sql).toMatch(/create table if not exists new_person_leaders \(/);
    expect(sql.match(/enable row level security/g)).toHaveLength(2);
    expect(sql).toMatch(/create index if not exists new_people_created_at on new_people \(created_at\)/);
  });
  it('kind check = notice + FEED_KINDS, with newp_unfinished, and 0063 is a subset', () => {
    const k = kinds(sql);
    expect(k).toEqual(new Set(['notice', ...FEED_KINDS]));
    expect(k.has('newp_unfinished')).toBe(true);
    for (const x of kinds(sql63)) expect(k.has(x), x).toBe(true);
  });
  it('adds no notices column', () => expect(sql).not.toMatch(/alter table notices\s+add column/i));
  it('is additive', () => expect(sql).not.toMatch(/drop table|drop column|rename/i));
  it('no PII columns', () => {
    for (const t of ['new_people', 'new_person_leaders']) expect(tableBody(t).replace(/--.*$/gm, '')).not.toMatch(/phone|mobile|dob|birth|address|school|medical|parent/i);
  });
  it('LATEST_MIGRATION is 0065 or later', () => expect(Number(LATEST_MIGRATION)).toBeGreaterThanOrEqual(65)); // L7 rebase: 0066 follows it
});
