import { describe, it, expect } from 'vitest';
import { runtimeDbUrl } from '../repositories/supabase/client';

describe('runtimeDbUrl (7 Dec 2026 pool outages): runtime on Supavisor transaction mode', () => {
  it('moves the Supabase session pooler (5432) to transaction mode (6543), leaving the rest untouched', () => {
    expect(runtimeDbUrl('postgresql://postgres.ref:pw123@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres'))
      .toBe('postgresql://postgres.ref:pw123@aws-0-ap-southeast-2.pooler.supabase.com:6543/postgres');
  });
  it('leaves direct hosts, other ports and non-URLs alone', () => {
    for (const u of ['postgresql://u:p@db.example.test:5432/postgres', 'postgresql://u:p@x.pooler.supabase.com:6543/postgres', 'not a url'])
      expect(runtimeDbUrl(u)).toBe(u);
  });
});
