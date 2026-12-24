// The intake / consent plan store on both repositories: a push can never quietly empty or halve a week (0078, rev 36). The Supabase half
// runs where LINK_TEST_DATABASE_URL is set (CI's throwaway Postgres, every migration applied), never on production.
import { describe, it, expect, afterAll } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { InMemoryLinkIntakeRepository } from '../repositories/in-memory/link-intake.repository';
import { SupabaseLinkIntakeRepository } from '../repositories/supabase/supabase.link-intake';
import { PG_ARRAY_TYPES } from '../repositories/supabase/pg-arrays';
import type { ILinkIntakeRepository, IntakeRowWrite } from '../repositories/interfaces/link-intake.repository';

const row = (key: string, o: Partial<IntakeRowWrite> = {}): IntakeRowWrite => ({ key, status: 'ready', title: 'Codeman Sample', reason: '', outcome: '', fromApp: false,
  hasText: false, personId: null, family: null, detail: null, ...o });
const meta = (date: string, hour: number) => ({ date, takenAt: `2001-02-10T0${hour}:00:00.000Z`, consoleId: randomUUID(), cut: false, inputs: null });

function suite(name: string, make: () => ILinkIntakeRepository) {
  describe(`intake store (${name})`, () => {
    const [A, B, C, D, E] = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string];
    it('keeps stepsLeft and parentId; null when the push had none', async () => {
      const r = make();
      await r.replace('intake', meta('2001-02-02', 1), [row(A, { stepsLeft: false, parentId: B }), row(C)]);
      const got = new Map((await r.rows('intake', '2001-02-02')).map((x) => [x.key, [x.stepsLeft ?? null, x.parentId ?? null]]));
      expect(got).toEqual(new Map([[A, [false, B]], [C, [null, null]]]));
    });
    it('keepOpen: an empty push leaves a week with unfinished rows, and clears a finished or declined one', async () => {
      const r = make();
      await r.replace('consent', meta('2001-02-03', 1), [row(A), row(B, { status: 'done' })]);
      expect(await r.replace('consent', meta('2001-02-03', 2), [], { keepOpen: true })).toMatchObject({ applied: false, kept: 1 });
      expect(await r.rows('consent', '2001-02-03')).toHaveLength(2);
      await r.setDeclined('consent', '2001-02-03', A, true);
      expect(await r.replace('consent', meta('2001-02-03', 3), [], { keepOpen: true })).toMatchObject({ applied: true });
    });
    it('keepMost: a push that drops 3 or more rows and leaves under half is refused; a small change is not', async () => {
      const r = make(), five = [A, B, C, D, E].map((k) => row(k));
      await r.replace('intake', meta('2001-02-04', 1), five);
      expect(await r.replace('intake', meta('2001-02-04', 2), [row(A)], { keepMost: true })).toMatchObject({ applied: false, kept: 4 });
      expect(await r.replace('intake', meta('2001-02-04', 3), five.slice(0, 3), { keepMost: true })).toMatchObject({ applied: true, rows: 3 });
      expect(await r.replace('intake', meta('2001-02-04', 4), [row(A)])).toMatchObject({ applied: true, rows: 1 });
    });
    it('purge counts only rows nobody finished or declined, and keeps an emptied date until the later limit', async () => {
      const r = make();
      await r.replace('intake', meta('2000-01-01', 1), [row(A), row(B, { status: 'done' }), row(C, { declined: true })]);
      await r.replace('consent', meta('2001-01-05', 1), []);
      expect(await r.purge('2001-01-20', '2000-06-01')).toBe(1);
      expect((await r.dates('consent')).map((x) => x.date)).toContain('2001-01-05');
    });
  });
}

suite('memory', () => new InMemoryLinkIntakeRepository(() => new Date('2001-02-10T05:00:00.000Z')));
const URL = process.env['LINK_TEST_DATABASE_URL'];
if (URL && !URL.includes('ltcblcudlzlzfcyzlhpc')) {
  process.env['FIELD_ENCRYPTION_KEY'] ??= randomBytes(32).toString('base64');
  // The options production uses (client.ts): no type download, our own array types.
  const sql = postgres(URL, { max: 2, prepare: false, fetch_types: false, types: PG_ARRAY_TYPES, onnotice: () => {} });
  afterAll(async () => { await sql`delete from link_intake_rows where date < '2001-03-01'`; await sql`delete from link_intake_dates where date < '2001-03-01'`; await sql.end(); });
  suite('supabase', () => new SupabaseLinkIntakeRepository(sql as never));
}
