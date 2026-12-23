// Auto run (spec 2026-12-07-auto-run-design.md section 3): the schedule on the tick (save look + go pushes, missed, prune),
// the save / record / text pass (3.2-3.3), Skip, promptHold, state.
// Pushes and run state carry counts and dates only, never a name, and never a `kind` key (`_navRoute` rejects it).
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Actor } from '../core/entities/user';
import type { MinistryConfig } from '../core/ministry-config';
import { BadRequestError, ForbiddenError, ModuleDisabledError, NotFoundError } from '../core/errors/app-error';
import type { AutoRun, AutoRunCounts, AutoRunKind, AutoRunState, IAutoRunRepository } from '../repositories/interfaces/auto-run.repository';
import type { ILinkIntakeRepository } from '../repositories/interfaces/link-intake.repository';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { INoticePushRepository, ISettingsRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import type { ErrorLogService } from './error-log.service';
import { newest } from './console-health';
import { INTAKE_STALE_MS, type IntakeService } from './link-intake.service';
import type { PickItem } from './hub-pick';
import type { LinkService } from './link.service';
import { adminSubs } from './alert-run.service';
import { can } from './access-control';
import { toActor } from './auth.service';
import { consentsHubOn } from '../core/module-tree';
import { addDays, brisbaneToday, instantOf, weekdayOf } from './link-rules';
import { chunk } from '../repositories/supabase/bulk';
import { readVapid, sendToSubs, webPushSender, type PushSender } from './push-send';

const MIN = 60_000;
const KEEP_MS = 30 * 86_400_000;
const CHUNK = 20;
const CAP = 50; // every bulk path caps at 50
const LEASE_MS = 2 * MIN;
const TYPE_OF = { save: 'intakeSave', record: 'consentSave', text: 'intakeText', notReceived: 'completeStep' } as const;
const FINAL = ['sent', 'refused', 'cancelled', 'unclear'];
const WHY = { 'module-off': 'the module is switched off', 'capability-off': 'the church PC cannot do it yet',
  'stale-plan': 'the plan was too old, open the list to refresh' } as const;
const DEVICE = { id: 'auto-run', label: 'Auto run' };
/** Kind -> the intake mode its plan lives in (askRefresh, the push's `mode`). */
const MODE_OF = { save: 'intake', record: 'consent' } as const;
const NAME = { save: 'Auto-save', record: 'Auto-record' } as const;
const TAG = { save: 'autoSave', record: 'autoRecord' } as const;
const KINDS: AutoRunKind[] = ['save', 'record'];
/** The module the kind's run writes through (M-5: a run, its pushes and its prompt hold are all off with it). */
const moduleOn = (kind: AutoRunKind, m: MinistryConfig['modules']) => kind === 'save' ? m.intakeAdmin === 'on' : consentsHubOn(m);

export interface AutoRunDeps {
  runs: IAutoRunRepository;
  settings: Pick<ISettingsRepository, 'getSettings'>;
  users: Pick<IUserRepository, 'findAll' | 'findById' | 'findByRole'>;
  subs: Pick<INoticePushRepository, 'findAll' | 'delete'>;
  intake: Pick<IntakeService, 'pick' | 'counts' | 'notReceived'>;
  intakeRepo: Pick<ILinkIntakeRepository, 'askRefresh' | 'dates'>;
  link: Pick<LinkService, 'batch' | 'flows' | 'consentSnapshot'>;
  linkRepo: Pick<ILinkRepository, 'getAction' | 'listConsoles'>;
  errorLog: Pick<ErrorLogService, 'record'>;
  sender?: PushSender;
  env?: Record<string, string | undefined>;
  clock?: () => number;
}
export interface RunView { date: string; state: AutoRunState; counts: AutoRun['counts']; at: string; skippedBy: string | null }
export interface AutoRunService {
  tick(now: Date, deadline: number): Promise<void>;
  skip(actor: Actor, body: unknown): Promise<{ state: AutoRunState; cancelled: number; notStopped: number }>;
  promptHold(kind: AutoRunKind, date: string): Promise<'pass' | 'wait' | 'done'>;
  state(): Promise<{ save: RunView | null; record: RunView | null }>;
}

/** When this kind runs on `date`. Record: never before that day's consent cut-off (24 Dec 2026), as it needs a list read after it. */
const timeOf = (cfg: MinistryConfig, kind: AutoRunKind, date: string) => {
  const s = cfg.structure, T = instantOf(date, cfg.autoRun[kind].at!, s.timeZone);
  return kind === 'record' ? Math.max(T, instantOf(date, s.consentCutoff, s.timeZone)) : T;
};
/** Decision 2: the latest service day D (candidates: 8 days ago to tomorrow) with instantOf(D, at) - 30m <= now. Null = Off. */
export function planOf(cfg: MinistryConfig, kind: AutoRunKind, now: Date): { date: string; T: number } | null {
  const at = cfg.autoRun[kind].at;
  if (!at) return null;
  const tz = cfg.structure.timeZone, today = brisbaneToday(now, tz);
  let best: { date: string; T: number } | null = null;
  for (let i = -8; i <= 1; i++) {
    const date = addDays(today, i);
    if (weekdayOf(date) !== cfg.structure.serviceDayOfWeek) continue;
    const T = timeOf(cfg, kind, date);
    if (T - 30 * MIN <= now.getTime() && (!best || T > best.T)) best = { date, T };
  }
  return best;
}

/** The deterministic outbox id of one auto item (lower-case uuid from a sha256), so a repeat pass replays instead of doubling. */
export function autoId(kind: AutoRunKind, date: string, phase: 'save' | 'record' | 'text' | 'notReceived', rowKey: string): string {
  const h = createHash('sha256').update(`auto:${kind}:${date}:${phase}:${rowKey}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** The setting was saved early enough for this plan: before T-30m (save) / T (record). A null stamp is never eligible. */
const eligible = (kind: AutoRunKind, setAt: string | null, T: number) =>
  !!setAt && Date.parse(setAt) < (kind === 'save' ? T - 30 * MIN : T);

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longDate = (ymd: string) => `${DAYS[weekdayOf(ymd)]} ${Number(ymd.slice(8))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`;

const SkipBody = z.object({ kind: z.literal('save'), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

export function makeAutoRun(d: AutoRunDeps): AutoRunService {
  const clock = d.clock ?? Date.now;
  const sender = d.sender ?? webPushSender;
  const env = d.env ?? process.env;

  /** One payload to every admin sub. No VAPID = nothing sent (the run still goes, Q1); never depends on the notices module. */
  async function pushAdmins(kind: AutoRunKind, date: string, body: string): Promise<void> {
    const vapid = readVapid(env);
    if (!vapid) return;
    const [subs, users] = await Promise.all([d.subs.findAll(), d.users.findAll()]);
    await sendToSubs(adminSubs(subs, users), JSON.stringify({ title: NAME[kind], body, tag: TAG[kind], screen: 'consentweek', mode: MODE_OF[kind], date }),
      { sender, vapid, repo: d.subs });
  }
  const missedPush = (kind: AutoRunKind, date: string) =>
    pushAdmins(kind, date, `${NAME[kind]} for ${longDate(date)} didn't run (no check-in from the church PC). Open the list to run it.`);

  /** The save kind's look + go pushes and `missed`; the record kind's `missed` only (its run lives in Task 6). */
  async function schedule(kind: AutoRunKind, cfg: MinistryConfig, now: Date): Promise<void> {
    const plan = planOf(cfg, kind, now);
    if (!plan || !moduleOn(kind, cfg.modules)) return;
    const { date, T } = plan, t = now.getTime(), cfgKind = cfg.autoRun[kind];
    if (!eligible(kind, cfgKind.setAt, T)) return;
    const row = await d.runs.get(kind, date), iso = now.toISOString(), hhmm = cfgKind.at!;

    if (t >= T + 120 * MIN) { // missed: no run came in time
      if (row ? !['noticed', 'warned'].includes(row.state) : false) return;
      const won = row ? !!(await d.runs.update(kind, date, { states: ['noticed', 'warned'] }, { state: 'missed' }))
        : await d.runs.insert({ kind, date, state: 'missed', noticedAt: null, warnedAt: null, counts: {} });
      if (won) await missedPush(kind, date);
      return;
    }
    if (kind === 'record') return;

    const text = cfg.autoRun.save.text;
    if (t < T - 15 * MIN) { // look window [T-30m, T-15m)
      if (row) return;
      const c = await d.intake.counts(date);
      if (!(await d.runs.insert({ kind, date, state: 'noticed', noticedAt: iso, warnedAt: null, counts: { needLook: c.needLook } }))) return;
      if (c.needLook > 0) await pushAdmins(kind, date, `${NAME.save} at ${hhmm}: ${c.needLook} need a look first. Tap to open.`);
      await d.intakeRepo.askRefresh(MODE_OF.save, date);
      return;
    }
    // go window [T-15m, T+2h): the first tick warns; the run itself (at >= T, warned 10 minutes) is Task 6
    if (row && row.state !== 'noticed') return;
    const c = await d.intake.counts(date);
    const looked = (row?.counts.needLook ?? 0) > 0; // the look push went only when it had something to say
    const counts = { ...row?.counts, picked: c.save };
    const won = row ? !!(await d.runs.update(kind, date, { states: ['noticed'] }, { state: 'warned', warnedAt: iso, counts }))
      : await d.runs.insert({ kind, date, state: 'warned', noticedAt: null, warnedAt: iso, counts });
    if (!won) return;
    await pushAdmins(kind, date, `${NAME.save} at ${hhmm}: ${c.save} will go${text ? ', then parents texted' : ''}${!looked && c.needLook > 0 ? `, ${c.needLook} need a look` : ''}. Tap to skip.`);
    await d.intakeRepo.askRefresh(MODE_OF.save, date);
  }

  // ---- the pass (spec 3.2-3.3). Every state change is ONE conditional update, so a Skip, a second tick or a lapsed lease can
  // only ever stop or repeat work whose ids are deterministic (a repeat replays, never doubles).
  type Phase = 'save' | 'record' | 'text';
  interface Item { id: string; it: PickItem; nr?: boolean } // nr = an older step-0 student with no reply (completeStep), part of a record pass
  interface Tally { ok: number; assumed: number; nr: number; refused: number }
  interface Ctx { kind: AutoRunKind; date: string; now: Date; deadline: number; cfg: MinistryConfig; actor: Actor; lease: string; mine: AutoRun }
  const leaseOf = (now: Date) => new Date(now.getTime() + LEASE_MS).toISOString();

  const fail = async (kind: AutoRunKind, date: string, from: AutoRunState, why: keyof typeof WHY) => {
    if (await d.runs.update(kind, date, { states: [from] }, { state: 'failed' })) await pushAdmins(kind, date, `${NAME[kind]} didn't run (${WHY[why]})`);
  };
  /** The result push: record always (once); save only when something needs the admin (Q4). */
  async function resultPush(kind: AutoRunKind, date: string, c: AutoRunCounts): Promise<void> {
    const bad = (c.refused ?? 0) + (c.left ?? 0), saved = c.saved ?? 0, a = c.assumed ?? 0, nr = c.notReceived ?? 0;
    if (kind === 'record') await pushAdmins('record', date, `Consent recorded for ${longDate(date)}: ${saved - a - nr} recorded, ${a} assumed, ${nr ? `${nr} not received, ` : ''}${saved} moved on${bad ? `, ${bad} not done` : ''}`);
    else if (bad) await pushAdmins('save', date, `Auto-save: ${saved} saved, ${bad} need you.`);
  }
  /** Nothing to do this tick (stale plan, saves not final): give the lease back so the next tick can take it, and ask for a fresh plan
   *  (the console does no timed plan push in the service window). The only ask of the pass: each one is a whole read of the date on the console. */
  async function wait(c: Ctx): Promise<void> {
    await d.intakeRepo.askRefresh(MODE_OF[c.kind], c.date);
    await d.runs.update(c.kind, c.date, { states: [c.mine.state] }, { leaseUntil: null });
  }

  /** One phase's items in chunks of 20: a heartbeat before each (null = Skip or a lost row: stop), none after the deadline. */
  async function post(c: Ctx, phase: Phase, state: 'running' | 'saved', items: Item[], progress: (r: Tally) => AutoRunCounts) {
    const r = { ok: 0, assumed: 0, nr: 0, refused: 0, stale: 0, unavail: 0, stopped: false, cut: false };
    for (const part of chunk(items, CHUNK)) {
      if (clock() > c.deadline - 15000) { r.cut = true; break; }
      if (!(await d.runs.update(c.kind, c.date, { states: [state] }, { leaseUntil: c.lease, counts: progress(r) }))) { r.stopped = true; break; }
      let res: { id: string; outcome: string; code?: string }[];
      try {
        res = (await d.link.batch(c.actor, { items: part.map((x) => ({ kind: 'action', id: x.id, type: TYPE_OF[x.nr ? 'notReceived' : phase], payload: x.it.payload, note: null, leaderId: null })), device: DEVICE }, { auto: true })).results;
      } catch { r.cut = true; break; } // a DB fault (503): the ids make the next tick's retry safe
      // I-2: a Skip that landed while this chunk was being inserted never saw its rows; cancel them now (the result is not needed)
      if ((await d.runs.get(c.kind, c.date))?.state !== state) {
        const live: string[] = [];
        for (const x of part) { const a = await d.linkRepo.getAction(x.id); if (a && ['pending', 'claimed'].includes(a.status)) live.push(x.id); }
        if (live.length) await d.link.batch(c.actor, { items: live.map((id) => ({ kind: 'cancel', id })), device: DEVICE }).catch(() => {});
        r.stopped = true; break;
      }
      for (const x of part) {
        const o = res.find((y) => y.id === x.id);
        // M-1: a replay of a save the console already refused / could not read is not a save (a resumed pass re-picks it)
        const dead = o?.outcome === 'replay' && ['refused', 'unclear'].includes((await d.linkRepo.getAction(x.id))?.status ?? '');
        if (o && !dead && ['saved', 'replay', 'duplicate'].includes(o.outcome)) { r.ok++; if (x.it.assume) r.assumed++; if (x.nr) r.nr++; }
        else { r.refused++; if (o?.code === 'INTAKE_STALE') r.stale++; if (o?.code === 'LINK_UNAVAILABLE') r.unavail++; }
      }
    }
    return r;
  }

  /** The older step-0 students with no reply. None when Flow steps is off or the console can't Complete; a failed read is logged and leaves them for next
   *  week's run or the button: it never holds up that Friday's own list. */
  async function older(c: Ctx): Promise<PickItem[]> {
    try {
      if (newest(await d.linkRepo.listConsoles())?.capabilities.completeStep !== 'live') return [];
      return await d.intake.notReceived({ flows: () => d.link.flows(c.actor), snapshot: () => d.link.consentSnapshot(c.actor) });
    } catch (e) {
      if (!(e instanceof ModuleDisabledError)) await d.errorLog.record({ category: 'server', code: 'auto-run-error', route: 'alerts', count: 1 }).catch(() => {});
      return [];
    }
  }

  /** The save (kind save) or record (kind record) pass on a `running` row we hold the lease of. */
  async function savePass(c: Ctx): Promise<void> {
    const { kind, date, mine } = c, base = mine.counts, resume = mine.ids.length > 0;
    // 24 Dec 2026: a list read before the cut-off still has the no-replies as "Waiting": wait for one read after it (and under 2 h old), never finish with 0.
    if (kind === 'record' && !resume && Date.parse((await d.intakeRepo.dates('consent')).find((x) => x.date === date)?.takenAt ?? '1970-01-01')
      < Math.max(instantOf(date, c.cfg.structure.consentCutoff, c.cfg.structure.timeZone), c.now.getTime() - INTAKE_STALE_MS)) return wait(c);
    const pk = await d.intake.pick(kind === 'save' ? 'save' : 'consent', { date });
    let items: Item[] = pk.items.map((it) => ({ it, id: autoId(kind, date, kind, it.key) }));
    if (kind === 'record') items = [...items, ...(await older(c)).map((it) => ({ it, nr: true, id: autoId(kind, date, 'notReceived', it.key) }))];
    if (resume) { const planned = new Set(mine.ids); items = items.filter((x) => planned.has(x.id)); } // the same ids, never a new row
    items = items.slice(0, CAP);
    const saved0 = base.saved ?? 0, assumed0 = base.assumed ?? 0, nr0 = base.notReceived ?? 0;
    if (!items.length && saved0 === 0 && pk.skipped.some((s) => /over 2 hours old/.test(s.why))) return wait(c); // the plan is stale: retry each tick
    const picked = resume ? base.picked ?? items.length : items.length;
    const counts = (x: Tally): AutoRunCounts => ({ ...base, picked, saved: saved0 + x.ok, refused: x.refused,
      ...(kind === 'record' ? { assumed: assumed0 + x.assumed, ...(nr0 + x.nr ? { notReceived: nr0 + x.nr } : {}) } : {}) });
    if (!resume && items.length && !(await d.runs.update(kind, date, { states: ['running'] }, { ids: items.map((x) => x.id), counts: counts({ ok: 0, assumed: 0, nr: 0, refused: 0 }) }))) return;
    const r = await post(c, kind, 'running', items, counts);
    if (r.stopped) return;
    const c2 = counts(r);
    if (r.cut) { await d.runs.update(kind, date, { states: ['running'] }, { counts: c2 }); return; } // budget or DB fault: stay running
    if (r.ok === 0 && saved0 === 0 && r.refused > 0) {
      if (r.stale > 0) return wait(c); // any item IntakeStale: the plan is old, no rows, ask again (M-3)
      if (r.unavail === r.refused) return fail(kind, date, 'running', 'capability-off');
    }
    const text = kind === 'save' && c.cfg.autoRun.save.text; // read now, when the save phase ends
    const won = await d.runs.update(kind, date, { states: ['running'] }, { state: text ? 'saved' : 'done', counts: c2, ...(text ? { leaseUntil: null } : {}) });
    if (!won) return;
    if (!text) return resultPush(kind, date, c2);
    if (picked === 0) { // no saves picked: the text pass goes at once
      const m = await d.runs.update(kind, date, { states: ['saved'] }, { leaseUntil: c.lease });
      if (m) await textStep({ ...c, mine: m });
    }
  }

  /** The text step on a `saved` row (3.3): every save id final and a plan push after the newest result, then one text pass. */
  async function textStep(c: Ctx): Promise<void> {
    const { date, mine } = c, base = mine.counts;
    const acts = await Promise.all(mine.ids.map((id) => d.linkRepo.getAction(id)));
    const taken = (await d.intakeRepo.dates('intake')).find((x) => x.date === date)?.takenAt ?? null;
    const last = Math.max(0, ...acts.map((a) => (a?.resultAt ? Date.parse(a.resultAt) : 0)));
    if (!acts.every((a) => !a || FINAL.includes(a.status)) || !taken || Date.parse(taken) <= last) return wait(c);
    const pk = await d.intake.pick('text', { date });
    const items = pk.items.map((it) => ({ it, id: autoId('save', date, 'text', it.key) }));
    if (items.length && !(await d.runs.update('save', date, { states: ['saved'] }, { ids: [...new Set([...mine.ids, ...items.map((x) => x.id)])] }))) return;
    const texted0 = base.texted ?? 0, refused0 = base.refused ?? 0;
    const r = await post(c, 'text', 'saved', items, (x) => ({ ...base, texted: texted0 + x.ok }));
    if (r.stopped) return;
    if (r.cut) { await d.runs.update('save', date, { states: ['saved'] }, { counts: { ...base, texted: texted0 + r.ok } }); return; }
    const c2 = { ...base, texted: texted0 + r.ok, refused: refused0 + r.refused };
    if (await d.runs.update('save', date, { states: ['saved'] }, { state: 'done', counts: c2 })) await resultPush('save', date, c2);
  }

  /** At or after T+2h a row that is still working is closed: stale / unfinished saves, or the text deadline (3.3). */
  async function closeLate(kind: AutoRunKind, date: string, row: AutoRun | null): Promise<void> {
    if (!row) return; // no row at all: schedule() sets missed
    if (row.state === 'saved') {
      // the text step never ran (the console did not re-push after the saves, so the list shows no text-ready rows): the saves are the upper bound
      const listed = (await d.intake.counts(date)).text, n = row.counts.texted === undefined ? Math.max(listed, row.counts.saved ?? 0) : listed, c = { ...row.counts, left: n };
      if (await d.runs.update(kind, date, { states: ['saved'] }, { state: 'done', counts: c }) && n > 0)
        await pushAdmins('save', date, `Auto-save: ${n} parents not texted yet. Open the list.`);
    } else if (row.state === 'running') {
      const c = row.counts, saved = c.saved ?? 0;
      if (saved === 0) return fail(kind, date, 'running', 'stale-plan'); // nothing ever landed: the plan never came fresh
      // ponytail: a pass cut for 2 h closes as done with the unposted rest as `left`; a retry is the admin's manual Run
      const c2 = { ...c, left: Math.max(0, (c.picked ?? 0) - saved - (c.refused ?? 0)) };
      if (await d.runs.update(kind, date, { states: ['running'] }, { state: 'done', counts: c2 })) await resultPush(kind, date, c2);
    }
  }

  /** Claim this kind's row for the pass (or close it when late) and run it. */
  async function pass(kind: AutoRunKind, cfg: MinistryConfig, now: Date, deadline: number): Promise<void> {
    const plan = planOf(cfg, kind, now);
    if (!plan || !eligible(kind, cfg.autoRun[kind].setAt, plan.T)) return;
    const { date, T } = plan, t = now.getTime(), lease = leaseOf(now), row = await d.runs.get(kind, date);
    if (t >= T + 120 * MIN) return closeLate(kind, date, row);
    if (t < T) return;
    if (row?.state === 'saved' && !cfg.autoRun.save.text) { // Text turned Off since the saves: nothing is texted (no push)
      await d.runs.update(kind, date, { states: ['saved'] }, { state: 'done', leaseUntil: null });
      return;
    }
    const going = row?.state === 'running' || row?.state === 'saved';
    let mine: AutoRun | null = null;
    if (!row) {
      if (kind === 'record' && await d.runs.insert({ kind, date, state: 'running', noticedAt: null, warnedAt: null, counts: {}, leaseUntil: lease }))
        mine = await d.runs.get(kind, date);
    } else if (row.state === 'warned') {
      if (row.warnedAt && Date.parse(row.warnedAt) <= t - 10 * MIN) mine = await d.runs.update(kind, date, { states: ['warned'] }, { state: 'running', leaseUntil: lease });
    } else if (going) mine = await d.runs.update(kind, date, { states: [row.state], leaseBefore: now.toISOString() }, { leaseUntil: lease });
    if (!mine) return;
    if (!moduleOn(kind, cfg.modules)) return fail(kind, date, mine.state, 'module-off');
    const admin = (await d.users.findByRole('admin'))[0];
    if (!admin || admin.status !== 'active') { // no push: the Error log is the only trace
      if (await d.runs.update(kind, date, { states: [mine.state] }, { state: 'failed' })) await d.errorLog.record({ category: 'server', code: 'auto-run-failed', route: 'alerts', count: 1 });
      return;
    }
    const c: Ctx = { kind, date, now, deadline, cfg, actor: toActor(admin), lease, mine };
    return mine.state === 'saved' ? textStep(c) : savePass(c);
  }

  const view = async (r: AutoRun): Promise<RunView> => ({ date: r.date, state: r.state, counts: r.counts, at: r.updatedAt,
    skippedBy: r.state === 'skipped' && r.byUser ? (await d.users.findById(r.byUser))?.displayName ?? null : null });

  return {
    async tick(now, deadline) {
      try {
        await d.runs.prune(new Date(now.getTime() - KEEP_MS).toISOString()); // before anything that needs push config
        const cfg = (await d.settings.getSettings()).ministryConfig;
        let bad = false;
        for (const kind of KINDS) { try { await schedule(kind, cfg, now); await pass(kind, cfg, now, deadline); } catch { bad = true; } } // one kind failing never stops the other
        if (bad) throw new Error('auto-run');
      } catch {
        await d.errorLog.record({ category: 'server', code: 'auto-run-error', route: 'alerts', count: 1 }).catch(() => {});
      }
    },

    async skip(actor, body) {
      if (!can(actor, 'intake:admin')) throw new ForbiddenError('Only the admin can skip an auto run.');
      const p = SkipBody.safeParse(body);
      if (!p.success) throw new BadRequestError('Only an Auto-save can be skipped.');
      const { kind, date } = p.data;
      const won = await d.runs.update(kind, date, { states: ['noticed', 'warned', 'running', 'saved'] }, { state: 'skipped', byUser: actor.id });
      if (!won) {
        const row = await d.runs.get(kind, date);
        if (!row) throw new NotFoundError('No auto run for that date.');
        return { state: row.state, cancelled: 0, notStopped: 0 };
      }
      // Only ids that reached the outbox can be cancelled (the plan wrote ids before it posted them).
      let cancelled = 0, notStopped = 0;
      const live: string[] = [];
      for (const id of won.ids) { const a = await d.linkRepo.getAction(id); if (a && ['pending', 'claimed'].includes(a.status)) live.push(id); } // a sent or final row is done, not "could not be stopped"
      for (const part of chunk(live, CHUNK)) {
        try {
          const { results } = await d.link.batch(actor, { items: part.map((id) => ({ kind: 'cancel', id })), device: DEVICE });
          for (const r of results) r.outcome === 'cancelled' ? cancelled++ : notStopped++;
        } catch { notStopped += part.length; } // a DB fault: the row is already skipped; say what was not stopped
      }
      return { state: 'skipped', cancelled, notStopped };
    },

    /** Spec 3.6 / Decision 6: what the console's own prompt for this kind and date does while an auto run is due. */
    async promptHold(kind, date) {
      const cfg = (await d.settings.getSettings()).ministryConfig, k = cfg.autoRun[kind];
      if (!k.at || !moduleOn(kind, cfg.modules) || !eligible(kind, k.setAt, timeOf(cfg, kind, date))) return 'pass';
      const row = await d.runs.get(kind, date);
      // M-9: no row and a date the tick will never run (not a service day, or outside [T-24h, T+2h)): do not hold the console's prompt.
      // Not planOf(now): the console's prompt can come before the plan window (06:30 vs auto-record 07:30), and must wait then.
      const T = timeOf(cfg, kind, date), now = clock();
      if (!row && (weekdayOf(date) !== cfg.structure.serviceDayOfWeek || now < T - 24 * 60 * MIN || now >= T + 120 * MIN)) return 'pass';
      if (!row || ['noticed', 'warned', 'running', 'saved'].includes(row.state)) return 'wait';
      // I-1: a save run that texted nobody (Text off) leaves the console's parent-text prompt to go
      return row.state === 'done' && !(kind === 'save' && !cfg.autoRun.save.text) ? 'done' : 'pass';
    },

    async state() {
      const save = await d.runs.latest('save'), record = await d.runs.latest('record'); // M-5: the 5 s poll, one read at a time
      return { save: save ? await view(save) : null, record: record ? await view(record) : null };
    },
  };
}
