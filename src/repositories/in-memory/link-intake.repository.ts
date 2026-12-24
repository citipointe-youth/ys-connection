// X19 (T4): in-memory intake plans (memory mode; never saved to disk). Plain detail (only the Supabase repo
// encrypts). Deep-clones on every read and write.
import { declinedOf, type ILinkIntakeRepository, type IntakeDateRow, type IntakeMode, type IntakePushMeta, type IntakeRowLite, type IntakeRowWrite }
  from '../interfaces/link-intake.repository';

const clone = <T>(v: T): T => structuredClone(v);
const k2 = (mode: IntakeMode, date: string) => `${mode}|${date}`;

export class InMemoryLinkIntakeRepository implements ILinkIntakeRepository {
  private d = new Map<string, IntakeDateRow>();
  private r = new Map<string, { lite: IntakeRowLite; detail: unknown }>(); // mode|date|key
  private viewed: string | null = null;
  constructor(private clock: () => Date = () => new Date()) {}

  async replace(mode: IntakeMode, m: IntakePushMeta, rows: IntakeRowWrite[], opts: { undoOpen?: Set<string>; keepOpen?: boolean; keepMost?: boolean } = {}) {
    const prev = this.d.get(k2(mode, m.date));
    if (prev?.takenAt && Date.parse(m.takenAt) <= Date.parse(prev.takenAt)) return { applied: false, rows: 0 };
    const ask0 = prev?.refreshAskedAt ?? null, ask = ask0 && Date.parse(m.takenAt) < Date.parse(ask0) ? ask0 : null; // kept when this read began before it
    if (rows.length ? opts.keepMost : opts.keepOpen) {
      const had = [...this.r.values()].filter((x) => x.lite.mode === mode && x.lite.date === m.date).map((x) => x.lite), now = new Set(rows.map((x) => x.key));
      const gone = had.filter((x) => (rows.length ? !now.has(x.key) : x.status !== 'done' && !x.declined)).length;
      const kept = !rows.length || (gone >= 3 && rows.length < had.length / 2) ? gone : 0;
      if (kept) { this.d.set(k2(mode, m.date), { ...prev!, refreshAskedAt: ask }); return { applied: false, rows: 0, kept }; }
    }
    const now = this.clock().toISOString();
    const held = new Map<string, boolean>();
    for (const [k, x] of [...this.r]) if (k.startsWith(k2(mode, m.date) + '|')) { held.set(x.lite.key, x.lite.declined); this.r.delete(k); }
    for (const x of rows) {
      const { detail, ...rest } = x;
      const done = x.status === 'done';
      this.r.set(`${k2(mode, m.date)}|${x.key}`, { lite: { ...clone(rest), declined: declinedOf(held, x, opts.undoOpen), mode, date: m.date, takenAt: m.takenAt, doneAt: done ? now : null },
        detail: done ? null : clone(detail) });
    }
    this.d.set(k2(mode, m.date), { mode, date: m.date, takenAt: m.takenAt, consoleId: m.consoleId, rowCount: rows.length, cut: m.cut,
      inputsFrom: m.inputs?.from ?? null, inputsAt: m.inputs?.at ?? null, refreshAskedAt: ask });
    return { applied: true, rows: rows.length };
  }
  async setDeclined(mode: IntakeMode, date: string, key: string, declined: boolean) {
    const x = this.r.get(`${k2(mode, date)}|${key}`);
    if (!x) return false;
    x.lite.declined = declined;
    return true;
  }
  async dates(mode?: IntakeMode) {
    return clone([...this.d.values()].filter((x) => !mode || x.mode === mode).sort((a, b) => b.date.localeCompare(a.date)));
  }
  async rows(mode: IntakeMode, date?: string) {
    return clone([...this.r.values()].map((x) => x.lite).filter((x) => x.mode === mode && (!date || x.date === date))
      .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title) || a.key.localeCompare(b.key)));
  }
  async detail(mode: IntakeMode, date: string, key: string) {
    const x = this.r.get(`${k2(mode, date)}|${key}`);
    return x ? { row: clone(x.lite), detail: clone(x.detail), unreadable: false } : null;
  }
  async askRefresh(mode: IntakeMode, date: string) {
    const now = this.clock();
    const prev = this.d.get(k2(mode, date));
    if (prev?.refreshAskedAt && now.getTime() - Date.parse(prev.refreshAskedAt) < 20 * 60_000) return { asked: false, at: prev.refreshAskedAt };
    this.d.set(k2(mode, date), prev ? { ...prev, refreshAskedAt: now.toISOString() } : { mode, date, takenAt: null, consoleId: null,
      rowCount: 0, cut: false, inputsFrom: null, inputsAt: null, refreshAskedAt: now.toISOString() });
    return { asked: true, at: now.toISOString() };
  }
  async markViewed() { this.viewed = this.clock().toISOString(); }
  async viewedAt() { return this.viewed; }
  async purge(before: string, openBefore: string) {
    let open = 0;
    for (const [k, x] of this.r) if ((x.lite.date < before && x.lite.status === 'done') || x.lite.date < openBefore) { if (x.lite.status !== 'done' && !x.lite.declined) open++; this.r.delete(k); }
    const kept = new Set([...this.r.values()].map((x) => k2(x.lite.mode, x.lite.date)));
    for (const [k, x] of this.d) if (x.date < before && !kept.has(k) && (x.rowCount > 0 || !x.takenAt || x.date < openBefore)) this.d.delete(k);
    return open;
  }
  async clear() { this.d.clear(); this.r.clear(); this.viewed = null; }
}
