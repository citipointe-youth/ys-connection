import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTION_TYPES } from '../core/link-contract';

const sql = readFileSync(join(__dirname, '..', '..', 'supabase', 'migrations', '0064_dnc_since_phone_edit.sql'), 'utf8');

describe('migration 0064 (dnc_since, phoneEdit)', () => {
  it('adds link_roster.dnc_since', () => expect(sql).toMatch(/add column (if not exists )?dnc_since timestamptz/i));
  it('the type check lists ACTION_TYPES as of rev 29 (0078 adds the rev 36 ones)', () => {
    const at = sql.indexOf('add constraint link_outbox_type_check'), check = sql.slice(at, sql.indexOf('));', at) + 2);
    expect(at).toBeGreaterThan(-1);
    expect(new Set([...check.matchAll(/'(\w+)'/g)].map((m) => m[1]))).toEqual(new Set(ACTION_TYPES.filter((t) => t !== 'rosterRefresh' && t !== 'profileSet' && t !== 'consentClear')));
  });
  it('is additive', () => expect(sql).not.toMatch(/drop table|drop column/i));
});
