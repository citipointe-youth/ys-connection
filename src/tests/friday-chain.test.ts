// B7 (11 Dec 2026): the Friday chain as one joined test. The phone's real API calls, the server in memory mode, and a stand-in console playing
// /sync/claim, /sync/push, /sync/result and /sync/texts. Only Date is faked (no sleeps). Fictional names only.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { startMemoryServer } from './helpers/memory-server';
import { standInConsole } from './helpers/stand-in-console';
import { brisbaneElvanto } from './helpers/brisbane-elvanto';

const fx = (f: string): any => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'elvanto-link', f), 'utf8'));
const BNE = (ymd: string, hhmm: string) => new Date(`${ymd}T${hhmm}:00+10:00`);
const FRI = '2026-12-11', SAT = '2026-12-12';
const TOKEN = 'Fr' + 'i7'.repeat(20);
const id = (n: number) => `5b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// Three new families (student sub = id(n1), parent sub = id(n2)): A saves and texts, B is declined while waiting, C is declined while claimed.
const FAM = { A: [101, 102], B: [201, 202], C: [301, 302] } as const;
/** The console's plan row for a family: the fixture row with its ids and name swapped. `saved` = approve steps done, the parent text ready. */
const planRow = (fam: keyof typeof FAM, saved = false) => {
  const [s, p] = FAM[fam];
  let t = JSON.stringify(fx('push-intake.json').rows[0]).replaceAll('5b000000-0000-4000-8000-000000000001', id(s)).replaceAll('5b000000-0000-4000-8000-000000000002', id(p)).replaceAll('Ava Sample', `${fam} Sample`);
  const row = JSON.parse(t);
  row.status = 'ready'; row.holds = []; // Ready: nothing for a person to look at
  if (saved) for (const st of row.steps) st.state = st.key.startsWith('complete:parent:') ? 'todo' : 'done';
  return row;
};
const textKey = (fam: keyof typeof FAM) => planRow(fam).steps.find((s: any) => s.key.startsWith('complete:parent:')).key as string;
const saveKeys = (fam: keyof typeof FAM) => planRow(fam).steps.slice(0, 2).map((s: any) => s.key) as string[];

describe('Friday chain: intake save, parent text, quiet hours, Decline, step 0 (B7)', () => {
  const saved = { t: process.env['LINK_SYNC_TOKEN'] };
  let srv: Awaited<ReturnType<typeof startMemoryServer>>;
  let con: ReturnType<typeof standInConsole>;
  const phone = (method: string, path: string, body?: unknown) => srv.as('admin', method, path, body);
  const batch = async (items: unknown[]) => (await phone('POST', '/link/batch', { device: { id: 'dev-1', label: 'iPhone' }, sentAt: new Date().toISOString(), items })).body.results as any[];
  const act = (type: string, payload: unknown, leaderId: string | null = null) => ({ kind: 'action', id: randomUUID(), type, payload, note: null, leaderId });
  const save = (fam: keyof typeof FAM) => act('intakeSave', { date: FRI, row: id(FAM[fam][0]), confirmed: saveKeys(fam), one: false });
  const text = (fam: keyof typeof FAM) => act('intakeText', { date: FRI, row: id(FAM[fam][0]), key: textKey(fam) });
  const decline = (fam: keyof typeof FAM) => act('intakeMark', { mode: 'intake', date: FRI, row: id(FAM[fam][0]), mark: 'decline' });
  const pushPlan = (rows: unknown[]) => con.push('intakePlan', { date: FRI, cut: false, inputs: fx('push-intake.json').inputs, rows });
  // The outbox itself (a cancelled row is not in the phone's lists), by type, for one family.
  const statusOf = async (fam: keyof typeof FAM, type: string) =>
    (await srv.c.repos.link.listActions({ types: [type as never] })).filter((a) => (a.payload as any).row === id(FAM[fam][0])).map((a) => a.status);

  beforeAll(async () => {
    process.env['LINK_SYNC_TOKEN'] = TOKEN;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BNE(FRI, '19:50'));
    srv = await startMemoryServer({ intakeAdmin: 'on', flows: 'admin' });
    const s = await srv.c.repos.settings.getSettings();
    await srv.c.repos.settings.updateSettings({ ministryConfig: { ...s.ministryConfig, elvanto: brisbaneElvanto() } } as never);
    con = standInConsole(srv.base, TOKEN, { intakeSave: 'live', intakeText: 'live', intakeMark: 'live', completeStep: 'live' });
  });
  afterAll(async () => {
    vi.useRealTimers();
    await srv.close();
    if (saved.t === undefined) delete process.env['LINK_SYNC_TOKEN']; else process.env['LINK_SYNC_TOKEN'] = saved.t;
  });

  it('1. 19:50: a new family is in the plan, the phone saves it, the console claims it and answers sent', async () => {
    await con.claim(0); // the console says hello (capabilities live)
    expect((await pushPlan([planRow('A'), planRow('B'), planRow('C')])).applied).toBe(true);
    const [r] = await batch([save('A')]);
    expect(r).toMatchObject({ outcome: 'saved' });
    const got = await con.claim();
    expect(got.map((g) => g.type)).toEqual(['intakeSave']);
    expect(got[0]!.payload.row).toBe(id(FAM.A[0]));
    await con.sent(got[0]!.id, saveKeys('A')[1]!);
    expect(await statusOf('A', 'intakeSave')).toEqual(['sent']);
  });

  it('2. the console pushes the plan again with the parent text ready; the picker offers it', async () => {
    vi.setSystemTime(BNE(FRI, '20:10'));
    await pushPlan([planRow('A', true), planRow('B'), planRow('C')]);
    const pick = await phone('GET', `/link/hub/pick?kind=text&date=${FRI}`);
    expect(pick.status).toBe(200);
    expect(JSON.stringify(pick.body)).toContain(id(FAM.A[0]));
  });

  it('3. 21:40: the text is queued but the claim holds it; C is claimed; B is declined while waiting, C while claimed', async () => {
    vi.setSystemTime(BNE(FRI, '21:40'));
    await pushPlan([planRow('A', true), planRow('B'), planRow('C')]);
    expect((await batch([text('A'), save('C')])).map((r) => r.outcome)).toEqual(['saved', 'saved']);
    const got = await con.claim();
    expect(got.map((g) => g.type)).toEqual(['intakeSave']); // A's text is held (quiet hours); only C's save goes out
    expect(got[0]!.payload.row).toBe(id(FAM.C[0]));
    expect(await statusOf('A', 'intakeText')).toEqual(['pending']);

    expect((await batch([save('B'), text('B')])).map((r) => r.outcome)).toEqual(['saved', 'saved']);
    const [b] = await batch([decline('B')]);
    expect(b).toMatchObject({ outcome: 'saved', cancelled: 2, inFlight: 0 });
    expect([await statusOf('B', 'intakeSave'), await statusOf('B', 'intakeText')]).toEqual([['cancelled'], ['cancelled']]);

    const [c] = await batch([decline('C')]);
    expect(c).toMatchObject({ outcome: 'saved', cancelled: 0, inFlight: 1 }); // already with the console: cannot be stopped
    expect(await statusOf('C', 'intakeSave')).toEqual(['claimed']);
    await con.sent(got[0]!.id, saveKeys('C')[1]!); // the console's later answer still applies
    expect(await statusOf('C', 'intakeSave')).toEqual(['sent']);
    const marks = await con.claim(); // the console mirrors the two Declines; B's cancelled save and text never reach it, A's text is still held
    expect(marks.map((g) => g.type)).toEqual(['intakeMark', 'intakeMark']);
    for (const m of marks) await con.already(m.id);
    expect(await statusOf('B', 'intakeMark')).toEqual(['sent']); // answered, as the real console does
  });

  it('4. 07:05 next morning: the held text is handed out, answered, and listed in /sync/texts (B and C have none)', async () => {
    vi.setSystemTime(BNE(SAT, '07:05'));
    await pushPlan([planRow('A', true), planRow('B'), planRow('C')]);
    const got = await con.claim();
    expect(got.map((g) => [g.type, g.payload.row])).toEqual([['intakeText', id(FAM.A[0])]]);
    await con.sent(got[0]!.id, textKey('A'));
    expect(await statusOf('A', 'intakeText')).toEqual(['sent']);
    expect(await con.texts()).toEqual([{ row: expect.any(String), ymd: SAT }]);
    expect(await statusOf('B', 'intakeText')).toEqual(['cancelled']);
  });

  it("5. step 0 across two years: last year's New People step 0 is a consent step (refused until checked); two years back is ordinary", async () => {
    const NP = (y: number) => `Brisbane - Youth - New People ${y}`;
    const row = (n: number, y: number, person: number) => ({ rowId: id(900 + n), flowId: id(910 + n), flowName: NP(y), stepId: id(920 + n), stepName: 'Step 0 - wait 7 days', stepOrder: 1,
      personId: id(930 + person), name: `Kid${n} Sample`, due: null, assignedTo: '', grade: 8, gender: 'female', mobile: '0400000001', mobileIsParent: false, consent: 'unknown' });
    const rows = [row(1, 2026, 1), row(2, 2025, 2), row(3, 2024, 3)];
    await con.push('flows', { rows, steps: [] });
    const flows = (await phone('GET', '/link/flows')).body.rows as any[];
    expect(rows.map((r) => flows.find((f) => f.rowId === r.rowId)?.consentStep)).toEqual([true, true, false]);
    const leaderId = (await srv.c.repos.leaders.findActive())[0]!.id;
    const complete = async (r: (typeof rows)[number]) => { const x = (await batch([act('completeStep', { rowId: r.rowId, flowId: r.flowId, stepId: r.stepId, personId: r.personId, notePrivate: false }, leaderId)]))[0]; return x; };
    expect((await complete(rows[1]!)).code).toBe('CONSENT_CHECK_FIRST');
    expect((await complete(rows[0]!)).code).toBe('CONSENT_CHECK_FIRST');
    expect((await complete(rows[2]!)).outcome).toBe('saved');
    vi.setSystemTime(BNE(SAT, '07:10'));
    await con.push('flows', { rows: [rows[0]!], steps: [] }); // last year's step 0 is empty now: nothing left to check
    expect(((await phone('GET', '/link/flows')).body.rows as any[]).map((f) => f.rowId)).toEqual([rows[0]!.rowId]);
  });
});
