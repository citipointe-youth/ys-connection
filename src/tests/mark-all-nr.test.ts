// 24 Dec 2026: "Mark all not received": the one picker behind the hub button and Auto-record (hub-pick.ts notReceivedAll).
// Fictional names only.
import { describe, it, expect } from 'vitest';
import { dncTest, notReceivedAll, type HubList, type HubRow, type NrFlow } from '../services/hub-pick';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';
import type { LinkRosterRow } from '../core/link-types';

const NOW_YMD = '2026-12-24';
const cut = (ymd: string) => Date.parse(`${ymd}T06:00:00+10:00`);
const f = (rowId: string, over: Partial<NrFlow> = {}): NrFlow => ({ rowId, flowId: 'fl', stepId: 's0', personId: 'p-' + rowId, name: 'Sample ' + rowId,
  dnc: false, notReceivedOk: true, consentFriday: '2026-12-04', textedOn: '2026-11-27', openAction: null, hold: null, ...over });
const list = (date: string, rows: HubRow[] = [], takenAt = '2026-12-24T01:00:00.000Z'): HubList => ({ date, takenAt, stale: false, rows });
const row = (key: string, over: Partial<HubRow> = {}): HubRow =>
  ({ key, status: 'ready', title: 'Dummyton, Jo', reason: '', outcome: '', hasText: false, declined: false, personId: null, family: null, actions: [], ...over });
const LISTS = { 'consent|2026-12-04': list('2026-12-04') };
const snap = (over: Record<string, unknown> = {}) => ({ kinds: { forms: { rows: [] }, mismatches: { rows: [] }, unlinked: { rows: [] }, ...over } });
const NONE = dncTest([]);
const run = (flows: NrFlow[], o: { lists?: Record<string, HubList>; snap?: unknown; dnc?: ReturnType<typeof dncTest> } = {}) => {
  const r = notReceivedAll(flows, o.lists ?? LISTS, 'snap' in o ? o.snap : snap(), { cut, today: NOW_YMD, dnc: o.dnc ?? NONE });
  return r && { ids: r.rows.map((x) => x.rowId), left: r.left };
};

describe('notReceivedAll', () => {
  it('takes a passed Friday with a recorded parent text; no recorded text stays one by one', () => {
    expect(run([f('a'), f('b', { textedOn: null })])).toEqual({ ids: ['a'], left: ['b'] });
  });
  it('a row the batch would refuse (not passed, open consent row, consent on the profile) is in neither list', () => {
    expect(run([f('a', { notReceivedOk: false })])).toEqual({ ids: [], left: [] });
  });
  it('never a do-not-contact person: by flag, or by the name of a do-not-contact roster row', () => {
    expect(run([f('a', { dnc: true })])).toEqual({ ids: [], left: [] });
    const r = { personId: 'p-x', firstName: 'Sample', lastName: 'a', consent: 'contact' } as LinkRosterRow;
    expect(run([f('a')], { dnc: dncTest([r]) })!.ids).toEqual([]);
  });
  it('something already on its way, or with the admin, is left alone', () => {
    expect(run([f('a', { openAction: {} }), f('b', { hold: 'updating' }), f('c', { hold: 'withAdmin' })])!.ids).toEqual([]);
  });
  it('a consent form of theirs on file (linked, mismatch, or linked by the console) is never "no reply"', () => {
    expect(run([f('a')], { snap: snap({ forms: { rows: [{ personId: 'p-a' }] } }) })).toEqual({ ids: [], left: ['a'] });
    expect(run([f('a')], { snap: snap({ mismatches: { rows: [{ personId: 'P-A' }] } }) })!.ids).toEqual([]);
    expect(run([f('a')], { snap: snap({ unlinked: { rows: [{ linked: { personId: 'p-a' } }] } }) })!.ids).toEqual([]);
    expect(run([f('a')], { snap: snap({ unlinked: { rows: [{ linked: { personId: 'p-z' }, linkedIds: ['p-z', 'p-a'] }] } }) })!.ids).toEqual([]);
    expect(run([f('a')], { snap: snap({ unlinked: { rows: [{ linked: null, blocks: [{ personId: 'p-a', linkedId: null }] }] } }) })!.ids).toEqual([]);
  });
  it('the form lists not read: nothing at all (null), never a guess', () => {
    expect(run([f('a')], { snap: null })).toBeNull();
    expect(run([f('a')], { snap: snap({ forms: null }) })).toBeNull();
  });
  it('an unfinished intake is left; a declined person is in neither list', () => {
    const with_ = (r: Partial<HubRow>) => ({ ...LISTS, 'intake|2026-11-27': list('2026-11-27', [row('k', { personId: 'p-a', ...r })]) });
    expect(run([f('a')], { lists: with_({ status: 'needs-you' }) })).toEqual({ ids: [], left: ['a'] });
    expect(run([f('a')], { lists: with_({ status: 'done', hasText: true }) })!.ids).toEqual([]);
    expect(run([f('a')], { lists: with_({ status: 'done' }) })!.ids).toEqual(['a']);
    expect(run([f('a')], { lists: with_({ declined: true }) })).toEqual({ ids: [], left: [] });
  });
  it("that Friday's list must have been read after its cut-off: a reply that came late may not be in an older one", () => {
    const early = { 'consent|2026-12-04': list('2026-12-04', [], '2026-12-03T19:59:00.000Z') };
    expect(run([f('a')], { lists: early })).toEqual({ ids: [], left: ['a'] });
    expect(run([f('a')], { lists: { 'consent|2026-12-04': { ...list('2026-12-04'), takenAt: null } } })!.ids).toEqual([]);
    expect(run([f('a', { consentFriday: '2026-11-13' })], { lists: {} })!.ids).toEqual(['a']); // cleared out long ago: nothing left to wait for
    expect(run([f('a', { consentFriday: '2026-12-18' })], { lists: {} })!.ids).toEqual([]); // a recent Friday never read
  });
});

describe('the hub button', () => {
  const env = (o: { ids?: string[]; left?: string[]; lid?: string | null; act?: Record<string, any>; capOff?: boolean; nr?: null } = {}) => {
    const flows = ['a', 'b', 'c'].map((k) => ({ rowId: k, flowId: 'fl', stepId: 's0', personId: 'p-' + k, name: `Sample<${k}>`, consentStep: true }));
    const x: any = { I: { hub: { nr: o.nr === null ? null : { ids: o.ids ?? ['a', 'b'], left: o.left ?? ['c'] } } }, flows, o, modal: [], pushed: [], toasts: [], iam: 0, drawn: 0 };
    (globalThis as any).__n = x;
    const F = loadFns(['_hubNrRows', '_hubNrBtn', '_hubNrOpen', '_hubNrGo', '_lkFlowFree'], `const X = globalThis.__n, _ikFormName = (s) => s, IK_UNDO = "Can't be undone from the app.";
      const _ik = () => X.I, _ikDraw = () => { X.drawn++; }, esc = (s) => String(s).replace(/</g, '&lt;'), modal = (h) => X.modal.push(h), closeModal = () => {}, toast = (m) => X.toasts.push(m), LINK = {};
      const _lkFlowRow = (id) => X.flows.find((r) => r.rowId === id) || null, _lkFlowAct = (r) => (X.o.act || {})[r.rowId] || null, _lkCapOff = () => !!X.o.capOff;
      const getMyLeaderId = () => (X.o.lid === undefined ? 'L1' : X.o.lid), _lkIamPick = () => { X.iam++; }, _lkPush = (it, last) => X.pushed.push([it, last]); let _n = 0; const _lkUuid = () => 'id' + (++_n);`,
      ['_hubNrBtn', '_hubNrOpen', '_hubNrGo']);
    return { F, x };
  };
  it('counts only the rows the server picked that are still free; none = no button', () => {
    expect(env().F._hubNrBtn()).toContain('Mark all 2 not received');
    expect(env({ act: { a: { status: 'queued' } } }).F._hubNrBtn()).toContain('Mark all 1 not received');
    expect(env({ ids: [] }).F._hubNrBtn()).toBe('');
    expect(env({ nr: null }).F._hubNrBtn()).toBe('');
    expect(env({ capOff: true }).F._hubNrBtn()).toBe('');
  });
  it('the confirm names everyone (escaped), says what it writes, and names who is left out', () => {
    const { F, x } = env();
    F._hubNrOpen();
    expect(x.modal[0]).toContain('Sample&lt;a>');
    expect(x.modal[0]).toContain('Consent not received');
    expect(x.modal[0]).toContain('completes step 0');
    expect(x.modal[0]).toContain("Can't be undone from the app.");
    expect(x.modal[0]).toMatch(/Not included[^<]*Sample&lt;c>/);
    expect(x.pushed).toHaveLength(0);
  });
  it('asks who you are first', () => {
    const { F, x } = env({ lid: null });
    F._hubNrOpen();
    expect(x.iam).toBe(1);
    expect(x.modal).toHaveLength(0);
  });
  it('sends one Complete per person, signed, never with its own notReceived; at most 50', () => {
    const { F, x } = env();
    F._hubNrGo();
    expect(x.pushed.map((p: any) => p[0])).toEqual(['a', 'b'].map((k, i) => ({ kind: 'action', id: 'id' + (i + 1), type: 'completeStep',
      payload: { rowId: k, flowId: 'fl', stepId: 's0', personId: 'p-' + k, notePrivate: false }, note: null, leaderId: 'L1', _f: k })));
    expect(x.pushed.map((p: any) => p[1])).toEqual([false, true]);
    const big = env({ ids: Array.from({ length: 60 }, (_, i) => 'r' + i) });
    big.x.flows = Array.from({ length: 60 }, (_, i) => ({ rowId: 'r' + i, name: 'Sample' }));
    big.F._hubNrGo();
    expect(big.x.pushed).toHaveLength(50);
  });
  it('sits in the Decision strip beside Save all', () => {
    expect(loadIndexHtml()).toMatch(/stage === 'decided' \? [^;]*_hubNrBtn\(\)/);
  });
});
