// T13: migration 0073 link_declined_leaders (0072 belongs to the routing guard lane; the gap is merged at integration).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SQL = readFileSync(join(__dirname, '..', '..', 'supabase', 'migrations', '0073_link_declined_leaders.sql'), 'utf8');

describe('0073 text', () => {
  it('creates the table keyed on the person id, with RLS on', () => {
    expect(SQL).toContain('create table if not exists link_declined_leaders');
    expect(SQL).toMatch(/person_id\s+uuid primary key/);
    expect(SQL).toContain('alter table link_declined_leaders enable row level security');
  });
  it('has no foreign key: a roster rebuild must not touch the declines', () => {
    expect(SQL).not.toMatch(/references/i);
  });
  it('is additive, comment included', () => {
    expect(SQL).not.toMatch(/concurrently|drop table|drop column|truncate|delete from|update |insert into/i);
    const comments = SQL.split('\n').map((l) => l.split('--')[1] ?? '').join('\n');
    expect(comments).not.toMatch(/truncate|delete|drop|update|insert/i);
  });
});
