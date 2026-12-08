import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadIndexHtml, loadFns } from './helpers/extract-fn';

// L3 Y20 (RB-B8): a foreground read retries a 503 once after a pause; a quiet read does not; a stale copy says so.
function apiKit(fetchImpl: (path: string) => Promise<unknown>) {
  const src = loadIndexHtml();
  const cache = src.match(/^const Cache = \(\(\) => \{[\s\S]*?^\}\)\(\);/m)![0];
  const api = src.match(/^const API = \(\(\) => \{[\s\S]*?^\}\)\(\);/m)![0];
  const section = src.match(/^const SECTION_OF = \{[\s\S]*?^\};/m)![0];
  const fetchStub = vi.fn((path: string) => fetchImpl(path));
  const np = { start: 0 };
  // eslint-disable-next-line no-new-func
  const kit = new Function('fetch', 'np', `
    const _npStart = () => { np.start++; }, _npDone = () => {}, _errReport = () => {}, _plainErr = (m, s, c, said) => said, _lsGet = () => 'tok';
    const _errRoute = () => '', _handleAuthExpired = () => {}, S = {}, _isDoor = () => false;
    ${section}\n${api}\n${cache}\nreturn { API, Cache };`)(fetchStub, np);
  return { ...kit, fetchStub, np } as { API: any; Cache: any; fetchStub: typeof fetchStub; np: { start: number } };
}
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const fail = (status: number) => ({ ok: false, status, statusText: 'x', json: async () => ({}) });

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('L3 reads retry gently', () => {
  it('503 retries once after a delay (1000 + rand*1000)', async () => {
    vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0.5);
    let n = 0;
    const { API, fetchStub } = apiKit(async () => (n++ === 0 ? fail(503) : ok([1])));
    const p = API.get('/students');
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1499);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(await p).toEqual([1]);
  });
  it('quiet does not retry and shows no loading bar', async () => {
    const { API, fetchStub, np } = apiKit(async () => fail(503));
    await expect(API.get('/link/status', { quiet: true })).rejects.toBeTruthy();
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(np.start).toBe(0);
  });
  it('a stale copy is marked; the next success clears the mark', async () => {
    let mode = 'ok';
    const { API, Cache } = apiKit(async () => (mode === 'ok' ? ok(['old']) : fail(503)));
    await API.get('/students');
    // expire the 30 s copy, so the next read goes to the wire
    const realNow = Date.now;
    vi.spyOn(Date, 'now').mockReturnValue(realNow() + 60_000);
    mode = 'down';
    expect(await API.get('/students', { quiet: true })).toEqual(['old']);
    expect(Cache.servedStale.has('/students')).toBe(true);
    mode = 'ok';
    vi.spyOn(Date, 'now').mockReturnValue(realNow() + 120_000);
    await API.get('/students');
    expect(Cache.servedStale.has('/students')).toBe(false);
  });
  it('M1: a fresh batch load clears the stale mark too', async () => {
    const { API, Cache } = apiKit(async () => ok({ results: { students: ['new'] } }));
    Cache.servedStale.add('/students');
    await API.batch(['/students']);
    expect(Cache.get('/students')).toEqual(['new']);
    expect(Cache.servedStale.has('/students')).toBe(false);
  });
});

describe('L3 setApp says when a copy is old', () => {
  it('a needed path in servedStale puts the note first', () => {
    const src = loadFns(['_staleNote', '_stHtml', 'esc', '_lkTime'], `var Cache = { servedStale: new Set(['/students']) }; var S = { page: 'students' }; var _pageNeeds = () => ['/students']; var _siteHHMM = () => '09:00';`);
    expect(src._staleNote()).toContain('refresh. Showing the last copy.'); // the apostrophe is escaped
    expect(src._staleNote()).toContain('st st-wait');
    const html = loadIndexHtml();
    const setApp = html.slice(html.indexOf('function setApp(h) {'), html.indexOf('function setApp(h) {') + 600);
    expect(setApp).toContain('else if (h) h = _staleNote() + h;');
  });
});
