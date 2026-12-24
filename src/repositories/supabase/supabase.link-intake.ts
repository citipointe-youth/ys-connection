// X19 (T4): Supabase intake plans (migration 0021, RLS on). `detail` is the whole pushed row as JSON, encrypted with
// field-crypto (AAD 'link_intake_rows.detail:<mode>:<date>:<key>'); one blob covers the phones, the DOB and the step keys.
// A detail that will not decrypt reads as unreadable (logged with the row key only), never failing the whole read.
import type { SqlClient } from './client';
import { cachedTable } from './table-cache';
import { toIso } from './client';
import { chunk } from './bulk';
import { maybeDecrypt, maybeEncrypt } from '../../utils/field-crypto';
import { declinedOf, type ILinkIntakeRepository, type IntakeDateRow, type IntakeMode, type IntakePushMeta, type IntakeRowLite, type IntakeRowWrite, type PlanStatus }
  from '../interfaces/link-intake.repository';

type Row = Record<string, any>;
const iso = (v: unknown) => (v == null ? null : toIso(v));
const ymd = (v: unknown) => (typeof v === 'string' ? v.slice(0, 10) : toIso(v).slice(0, 10));
export const detailAad = (mode: string, date: string, key: string) => `link_intake_rows.detail:${mode}:${date}:${key}`;

function toLite(r: Row): IntakeRowLite {
  return { mode: r.mode as IntakeMode, date: ymd(r.date), key: r.key, status: r.status as PlanStatus, title: r.title,
    reason: r.reason ?? '', outcome: r.outcome ?? '', personId: r.person_id ?? null, family: r.family ?? null,
    fromApp: r.from_app, hasText: r.has_text, declined: r.declined === true, svc6m: r.svc6m ?? null,
    stepsLeft: r.steps_left ?? null, parentId: r.parent_id ?? null, takenAt: toIso(r.taken_at), doneAt: iso(r.done_at) };
}
function toDate(r: Row): IntakeDateRow {
  return { mode: r.mode as IntakeMode, date: ymd(r.date), takenAt: iso(r.taken_at), consoleId: r.console_id ?? null,
    rowCount: r.row_count, cut: r.cut, inputsFrom: r.inputs_from ?? null, inputsAt: iso(r.inputs_at),
    refreshAskedAt: iso(r.refresh_asked_at) };
}

export class SupabaseLinkIntakeRepository implements ILinkIntakeRepository {
  constructor(private sql: SqlClient) {}

  async replace(mode: IntakeMode, m: IntakePushMeta, rows: IntakeRowWrite[], opts: { undoOpen?: Set<string>; keepOpen?: boolean; keepMost?: boolean } = {}) {
    return this.sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${`link_intake:${mode}:${m.date}`}))`;
      const [st] = await tx`
        select ${m.takenAt}::timestamptz <= taken_at as stale from link_intake_dates where mode = ${mode} and date = ${m.date}`;
      if (st?.stale) return { applied: false, rows: 0 };
      if (rows.length ? opts.keepMost : opts.keepOpen) {
        const [o] = rows.length
          ? await tx`select count(*) filter (where key::text <> all(${rows.map((x) => x.key.toLowerCase())}::text[]))::int as n, count(*)::int as had from link_intake_rows where mode = ${mode} and date = ${m.date}`
          : await tx`select count(*)::int as n from link_intake_rows where mode = ${mode} and date = ${m.date} and status <> 'done' and not declined`;
        if (rows.length ? o!.n >= 3 && rows.length < o!.had / 2 : o!.n) {
          await tx`update link_intake_dates set refresh_asked_at = null where mode = ${mode} and date = ${m.date} and refresh_asked_at <= ${m.takenAt}::timestamptz`;
          return { applied: false, rows: 0, kept: o!.n as number };
        }
      }
      const held = new Map<string, boolean>((await tx`
        delete from link_intake_rows where mode = ${mode} and date = ${m.date} returning key, declined`).map((r) => [r.key as string, r.declined === true]));
      for (const b of chunk(rows)) {
        await tx`insert into link_intake_rows ${tx(b.map((x) => {
          const done = x.status === 'done';
          return { mode, date: m.date, key: x.key, status: x.status, title: x.title, reason: x.reason, outcome: x.outcome, person_id: x.personId, family: x.family, from_app: x.fromApp,
            has_text: x.hasText, declined: declinedOf(held, x, opts.undoOpen), svc6m: x.svc6m ?? null,
            steps_left: x.stepsLeft ?? null, parent_id: x.parentId ?? null, taken_at: m.takenAt, done_at: done ? new Date().toISOString() : null,
            detail: done ? null : maybeEncrypt(JSON.stringify(x.detail), detailAad(mode, m.date, x.key)) };
        }))}`;
      }
      await tx`
        insert into link_intake_dates (mode, date, taken_at, console_id, row_count, cut, inputs_from, inputs_at, refresh_asked_at, applied_at)
        values (${mode}, ${m.date}, ${m.takenAt}, ${m.consoleId}, ${rows.length}, ${m.cut}, ${m.inputs?.from ?? null},
                ${m.inputs?.at ?? null}, null, now())
        on conflict (mode, date) do update set taken_at = excluded.taken_at, console_id = excluded.console_id,
          row_count = excluded.row_count, cut = excluded.cut, inputs_from = excluded.inputs_from, inputs_at = excluded.inputs_at,
          refresh_asked_at = case when excluded.taken_at >= link_intake_dates.refresh_asked_at then null else link_intake_dates.refresh_asked_at end, applied_at = now()`;
      return { applied: true, rows: rows.length };
    });
  }

  async setDeclined(mode: IntakeMode, date: string, key: string, declined: boolean) {
    return this.sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${`link_intake:${mode}:${date}`}))`; // the same lock as replace()
      const r = await tx`update link_intake_rows set declined = ${declined} where mode = ${mode} and date = ${date} and key = ${key} returning key`;
      return r.length > 0;
    });
  }

  async dates(mode?: IntakeMode) {
    const rows = await cachedTable(this.sql, 'link_intake_dates', this.sql`order by date desc, mode`);
    return rows.filter((r) => !mode || r.mode === mode).map(toDate);
  }

  async rows(mode: IntakeMode, date?: string) {
    const s = this.sql;
    return (await s`
      select mode, date, key, status, title, reason, outcome, person_id, family, from_app, has_text, declined, svc6m, steps_left, parent_id, taken_at, done_at from link_intake_rows
      where mode = ${mode} ${date ? s`and date = ${date}` : s``} order by date, title, key`).map(toLite);
  }

  async detail(mode: IntakeMode, date: string, key: string) {
    const [r] = await this.sql`select * from link_intake_rows where mode = ${mode} and date = ${date} and key = ${key}`;
    if (!r) return null;
    try {
      const plain = maybeDecrypt(r.detail, detailAad(mode, date, key));
      return { row: toLite(r), detail: plain == null ? null : JSON.parse(plain), unreadable: false };
    } catch {
      return { row: toLite(r), detail: null, unreadable: true };
    }
  }

  async askRefresh(mode: IntakeMode, date: string) {
    const [r] = await this.sql`
      insert into link_intake_dates (mode, date, refresh_asked_at) values (${mode}, ${date}, now())
      on conflict (mode, date) do update set refresh_asked_at = case
        when link_intake_dates.refresh_asked_at is null or link_intake_dates.refresh_asked_at < now() - interval '20 minutes' then now()
        else link_intake_dates.refresh_asked_at end
      returning refresh_asked_at, refresh_asked_at = now() as asked`;
    return { asked: r!.asked === true, at: iso(r!.refresh_asked_at)! };
  }

  async markViewed() {
    await this.sql`insert into link_intake_view (id, viewed_at) values (1, now()) on conflict (id) do update set viewed_at = now()`;
  }
  async viewedAt() {
    const [r] = await this.sql`select viewed_at from link_intake_view where id = 1`;
    return iso(r?.viewed_at);
  }

  // Unprocessed rows (needs-you, ready) are kept until openBefore; their date stays so the hub still lists them.
  // ponytail: no advisory lock, so a push to an old date racing the date delete could orphan its rows; old dates are rarely pushed.
  async purge(before: string, openBefore: string) {
    const gone = await this.sql`delete from link_intake_rows where (date < ${before} and status = 'done') or date < ${openBefore} returning status, declined`;
    await this.sql`delete from link_intake_dates d where date < ${before} and not exists (select 1 from link_intake_rows r where r.mode = d.mode and r.date = d.date)
      and (row_count > 0 or taken_at is null or date < ${openBefore})`;
    return gone.filter((r) => r.status !== 'done' && !r.declined).length;
  }

  async clear() {
    await this.sql.begin(async (tx) => {
      await tx`delete from link_intake_rows`;
      await tx`delete from link_intake_dates`;
      await tx`delete from link_intake_view`;
    });
  }
}
