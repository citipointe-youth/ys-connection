// 3 Dec (503 bursts): when Save all / Text all / consent Save all skips EVERY row, the toast names why: grouped, counts only, no names.
// Task 8: the skip reasons now come from the server picker (hub-pick.ts gate, tested in hub-pick.test.ts); the SPA groups what it is told.
import { describe, it, expect } from 'vitest';
import { loadFns } from './helpers/extract-fn';

function env(skipped: { title: string; why: string }[]) {
  const toasts: string[] = [];
  (globalThis as any).__e = { skipped, toasts };
  const F = loadFns(['_hubBulkOpen', '_ikSkipLabel', '_ikSkipToast'], `const __e = globalThis.__e; const I = { saBusy: false, hub: {}, resend: {} };
    const _ik = () => I, _ikDraw = () => {}, _here = () => ({}), _still = () => true, _ikHoldReason = () => '';
    const API = { fresh: () => Promise.resolve({ items: [], skipped: __e.skipped }) };
    const toast = (m) => __e.toasts.push(m), modal = () => {}, esc = (s) => String(s), _ikSaveAllGo = () => {}, _ikSaveAllGroups = () => '', _ikD26 = () => '';`, ['_hubBulkOpen']);
  return { F, toasts };
}
const skip = (n: number, why: string) => [...Array(n)].map((_, i) => ({ title: 'Sample Dummyton' + i, why }));

describe('bulk run that skips every row', () => {
  it('Save all: the toast groups the reasons with counts and names nobody', async () => {
    const e = env([...skip(3, 'nothing to save'), ...skip(2, 'need a choice')]);
    await e.F._hubBulkOpen('consent');
    expect(e.toasts).toEqual(['5 not saved: 3 nothing to save, 2 need a choice']);
    expect(e.toasts[0]).not.toMatch(/Sample/);
  });
  it('Text all: not sent, same grouping', async () => {
    const e = env(skip(1, 'over 2 hours old (tap Refresh)'));
    await e.F._hubBulkOpen('text');
    expect(e.toasts).toEqual(['1 not sent: 1 over 2 hours old (tap Refresh)']);
    expect(e.toasts[0]).not.toMatch(/Sample/);
  });
});
