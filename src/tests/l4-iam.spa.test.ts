// L4 T13 (FL-?3 A, FL-B6, VA-Q1, HC-Q5): "Who are you?" waits for Home's numbers and is remembered per device.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const SRC = loadIndexHtml();
function mk(role = 'quad', me: string | null = null) {
  (globalThis as any).__l4i = { prompts: 0, me };
  return loadFns(['_homeReady', '_quadIamPrompt'], `
    var E = globalThis.__l4i;
    var S = { user: { id: 'u1', role: '${role}' }, page: 'home' };
    var document = { querySelector: () => (E.sheet ? {} : null) };
    var _previewStash = null, _homeReadyFor = null;
    var localStorage = { getItem: () => null, setItem() {} };
    function getMyLeaderId() { return E.me; }
    function _lkIamPick() { E.prompts++; }
    function render() {}
  `, ['_homeReady', '_quadIamPrompt', 'E', 'S']);
}

describe('L4 T13 Who are you', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it('no prompt before Home paints', () => {
    expect(extractFn(SRC, 'doLogin')).not.toMatch(/_quadIamPrompt,\s*500/);
    expect(extractFn(SRC, 'boot')).not.toContain('_quadIamPrompt');
    expect(extractFn(SRC, '_renderHomeInner')).toContain('_homeReady()');
  });
  it('prompt 400 ms after homeReady, once per login', () => {
    const f = mk();
    f._homeReady();
    vi.advanceTimersByTime(399);
    expect(f.E.prompts).toBe(0);
    vi.advanceTimersByTime(1);
    expect(f.E.prompts).toBe(1);
    f._homeReady();
    vi.advanceTimersByTime(1000);
    expect(f.E.prompts).toBe(1);
    f.S.user = { id: 'u2', role: 'quad' }; // a new login
    f._homeReady();
    vi.advanceTimersByTime(400);
    expect(f.E.prompts).toBe(2);
  });
  it('no prompt if the user left Home or opened a sheet in the 400 ms (review-L4 #7)', () => {
    const f = mk();
    f._homeReady();
    f.S.page = 'students';
    vi.advanceTimersByTime(400);
    expect(f.E.prompts).toBe(0);
    const g = mk();
    g._homeReady();
    g.E.sheet = true;
    vi.advanceTimersByTime(400);
    expect(g.E.prompts).toBe(0);
  });
  it('no prompt when a pick is saved, or for other roles', () => {
    const f = mk('quad', 'L1');
    f._homeReady();
    f._quadIamPrompt();
    vi.advanceTimersByTime(1000);
    expect(f.E.prompts).toBe(0);
    const a = mk('admin');
    a._homeReady();
    vi.advanceTimersByTime(1000);
    expect(a.E.prompts).toBe(0);
  });
  it('copy', () => {
    expect(extractFn(SRC, '_lkIamPick')).toContain('Pick your name to see your students.');
  });
});
