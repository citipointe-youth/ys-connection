// End of night: migration 0074 (last name, the pick's carry-over stamp, two wider checks).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (f: string) => readFileSync(join(__dirname, '..', '..', 'supabase', 'migrations', f), 'utf8');
const SQL = read('0074_end_of_night.sql');
const kinds = (s: string) => [...s.slice(s.indexOf('add constraint prompt_sends_kind_check')).matchAll(/'(\w+)'/g)].map((m) => m[1]);

describe('0074 text', () => {
  it('adds two nullable columns', () => {
    expect(SQL).toContain('alter table new_people add column if not exists last_name text;');
    expect(SQL).toContain('alter table new_person_leaders add column if not exists flow_at timestamptz;');
  });
  it('widens the checks: every older value stays', () => {
    expect(SQL).toContain("check (how in ('accept', 'assign', 'pick'))");
    expect(kinds(SQL)).toEqual([...kinds(read('0070_console_health.sql')), 'newp_follow']);
  });
  it('is additive', () => expect(SQL).not.toMatch(/concurrently|drop table|drop column|truncate|delete from|insert into/i));
});
