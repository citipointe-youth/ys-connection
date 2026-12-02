// 3 Dec (503 bursts): when Save all / Text all / consent Save all skips EVERY row, the toast names why: grouped, counts only, no names.
import { describe, it, expect } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const NAMES = ['_hubBulkOpen', '_ikSaveAllItems', '_ikSaveBlock', '_ikTextBlock', '_ikSkipLabel', '_ikSkipToast', '_ikOpenOf', '_ikOpenAct', '_ikTodo', '_ikTextStep', '_ikIsText'];
const DATE = '2026-11-27';
const OLD = 'Over 2 hours old. Tap Refresh.';
const step = (key: string, state = 'todo') => ({ key, action: 'complete', role: 'student', text: 't', state, alone: false, locked: false, sms: null, alts: [] });
const det = (title: string, status: string, o: any = {}) => ({ row: { key: 'k-' + title, title, status, reason: '' }, actions: [],
  detail: { holds: status === 'needs-you' ? [{ role: 'student', text: 'Same person?' }] : [], steps: [step('complete:student:x')], ...o } });

function env(dets: any[], o: { list?: any; kind?: string } = {}) {
  const toasts: string[] = [], modals: string[] = [];
  (globalThis as any).__e = { dets, toasts, modals, list: o.list ?? { takenAt: '2026-11-27T00:00:00Z', stale: false } };
  const F = loadFns(NAMES, `const __e = globalThis.__e; const I = { saBusy: false, hub: { lists: { ['consent|${DATE}']: __e.list, ['intake|${DATE}']: __e.list } }, resend: {} };
    const _ik = () => I, _ikSt = () => ({ consoleLinkRev: 28 }), _ikRev = () => 28, _ikOldConsole = () => 'old', _ikDraw = () => {}, _here = () => ({}), _still = () => true;
    const _hubM = () => ({}), _hubWkM = (m) => m, HUB_DEFAULT = 'Stays Inactive after the save', _ikModuleOn = () => true;
    const _ikHoldReason = (d) => ((d && d.holds) || []).length ? 'Sort the lines at the top first.' : '';
    const _hubBulkRows = () => __e.dets.map((d) => [${JSON.stringify(o.kind === 'text' ? 'intake' : 'consent')}, { date: '${DATE}', row: d.row }]);
    const API = { fresh: (u) => Promise.resolve(__e.dets.find((d) => u.includes(encodeURIComponent(d.row.key)))) };
    const toast = (m) => __e.toasts.push(m), modal = (h) => __e.modals.push(h), esc = (s) => String(s), _ikSaveAllGo = () => {}, _ikSaveAllGroups = () => '', _ikD26 = () => '';`,
    ['_hubBulkOpen']);
  return { F, toasts, modals };
}

describe('bulk run that skips every row', () => {
  it('Save all: the toast groups the reasons with counts and names nobody', async () => {
    const dets = [...Array(3)].map((_, i) => det('Ava Sample' + i, 'ready', { steps: [] })), more = [...Array(2)].map((_, i) => det('Ben Dummyton' + i, 'needs-you'));
    const e = env([...dets, ...more], { list: { takenAt: '2026-11-27T00:00:00Z', stale: true } });
    await e.F._hubBulkOpen('consent');
    expect(e.toasts).toEqual(['5 not saved: 5 over 2 hours old (tap Refresh)']);
    const e2 = env([...dets, ...more]);
    await e2.F._hubBulkOpen('consent');
    expect(e2.toasts).toEqual(['5 not saved: 3 nothing to save, 2 need a choice']);
  });
  it('Text all: not sent, same grouping', async () => {
    const e = env([det('Cy Sample', 'ready', { steps: [step('complete:parent:x')] })], { list: { takenAt: null, stale: true }, kind: 'text' });
    await e.F._hubBulkOpen('text');
    expect(e.toasts).toEqual(['1 not sent: 1 over 2 hours old (tap Refresh)']);
    expect(e.toasts[0]).not.toMatch(/Sample/);
  });
});
