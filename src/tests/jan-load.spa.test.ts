// January round Y11: a failed load says so, with Try again, on Home's Follow Up block and on Connect.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const fail = (status: number) => Object.assign(new Error('no'), { status });
const PATHS: string[] = JSON.parse(loadIndexHtml().match(/^const CONNECT_PATHS = (\[.*?\]);/m)![1]!.replace(/'/g, '"'));

async function home(o: { mine?: string | null; role?: string; followup?: number; pick?: number; leaders?: unknown[] }) {
  const E = { o, host: { innerHTML: 'old' } };
  (globalThis as any).__y11h = E;
  const { renderHomeFollowup } = loadFns(['renderHomeFollowup'], `var __E = globalThis.__y11h;
    var S = { user: { role: __E.o.role || 'quad', quad: 'g79' } };
    var document = { getElementById: () => __E.host };
    function _lkHomeFlows() {} function getMyLeaderId() { return __E.o.mine === undefined ? 'L1' : __E.o.mine; }
    function esc(x) { return String(x); } function helpTip() { return ''; }
    var Cache = { getStale: () => null };
    var API = { get: (p) => { const s = p.indexOf('/followup') >= 0 ? __E.o.followup : __E.o.pick;
      return s ? Promise.reject(Object.assign(new Error('no'), { status: s })) : Promise.resolve(__E.o.leaders || [{ id: 'L1', fullName: 'Lee Codeman' }]); } };`);
  await renderHomeFollowup();
  return E.host.innerHTML as string;
}

const isHomeCard = (h: string) => {
  expect(h).toContain('>Follow Up</div>');
  expect(h).toContain('<p>Could not load.</p>');
  expect(h).toContain('onclick="renderHomeFollowup()">Try again</button>');
};

describe('Y11 Home Follow Up', () => {
  it.each([429, 500])('the follow-up read failing with %s says so', async (s) => { isHomeCard(await home({ followup: s })); });
  it.each([429, 500])('the leader list failing with %s says so', async (s) => { isHomeCard(await home({ mine: null, pick: s })); });
  it('a 403 does what it did: the picker, or nothing for a Student leader', async () => {
    expect(await home({ followup: 403 })).toContain('Choose your name');
    expect(await home({ followup: 403, role: 'leader' })).toBe('');
    expect(await home({ mine: null, pick: 403 })).toBe('');
  });
  it('an empty leader list still empties the block', async () => { expect(await home({ mine: null, leaders: [] })).toBe(''); });
});

// Connect: the real loader, view and the QA 22 "load failed" rule that setApp applies.
async function connect(o: { status?: number; path?: string; stale?: boolean; data?: Record<string, unknown[]> }) {
  const E: any = { o, html: '', failed: new Set<string>() };
  (globalThis as any).__y11c = E;
  const f = loadFns(['renderConnect', 'loadConnectData', 'renderConnectView', '_chipGrades', '_csLeaderQ', '_csLeaderShows', '_skel', '_pageNeeds', '_loadFailedNow'], `var __E = globalThis.__y11c;
    var CONNECT_PATHS = ${JSON.stringify(PATHS)};
    var S = { page: 'leaders', user: { role: 'admin' } }; var PRAYER_PATHS = [], STUDENTS_PATHS = [], TREND_PATHS = [], IMPORT_PATHS = [], BIRTHDAYS_PATHS = [], ADMIN_PATHS = [];
    var _aS = { students: [], leaders: [], allocs: {}, gf: new Set(), df: new Set(), lq: '', missing: null };
    var Cache = { failed: __E.failed, get: () => null, getStale: (p) => (__E.o.stale ? (p === '/leaders' ? [{ id: 'l1', fullName: 'Amy Sample', grades: [8], gender: 'female' }] : []) : null) };
    var API = { get: (p) => { if (__E.o.status && (!__E.o.path || p === __E.o.path)) { if (__E.o.status >= 500) __E.failed.add(p); return Promise.reject(Object.assign(new Error('no'), { status: __E.o.status })); } return Promise.resolve((__E.o.data && __E.o.data[p]) || []); } };
    function _revalidateConnect() {} function _loadPinSet() { return Promise.resolve(false); } function _loadMissingLeaders() { return Promise.resolve(); }
    function shell(b) { return b; } function setApp(h) { __E.html = _loadFailedNow() ? 'GLOBAL LOAD FAILED' : h; }
    function _newYearBanner() { return ''; } function _missingLeadersHtml() { return ''; } const _cohortModel = () => 'grades-quads';
    function _vgActive() { return false; } function _vgGrades() { return []; } function _vgLeaders(l) { return l; } function _vgStudents(s) { return s; }
    function _vgBar() { return ''; } function userGrades() { return [8]; } function _hasAttended() { return true; }
    function quadGrades() { return [7, 8, 9]; } function quadGender() { return null; } function _gradeList() { return [7, 8, 9]; } function _pickByFirst() { return 0; }
    function L(k) { return k; } function helpTip() { return ''; } function esc(s) { return String(s); } function icS() { return ''; } function icEmpty() { return ''; }
    function _inactiveLeadersHtml() { return ''; } function _syncConnectThumb() {}
    var document = { activeElement: null, querySelectorAll: () => [], getElementById: () => null };`, ['renderConnect']);
  await f.renderConnect();
  return E.html as string;
}

const isConnectCard = (h: string) => {
  expect(h).toContain('<div class="ph-title">Connect</div>');
  expect(h).toContain('<p>Could not load.</p>');
  expect(h).toContain('onclick="renderConnect()">Try again</button>');
  expect(h).not.toContain('Everyone is allocated!');
};

describe('Y11 Connect', () => {
  it.each(PATHS.flatMap((p) => [[p, 429], [p, 500]] as const))('%s failing with %s says so', async (path, status) => { isConnectCard(await connect({ path, status })); });
  it('a saved copy stays on screen when the refresh fails', async () => {
    const h = await connect({ stale: true, status: 429 });
    expect(h).toContain('Amy Sample');
    expect(h).not.toContain('Could not load.');
  });
  it('empty lists that loaded show the usual words', async () => {
    const h = await connect({});
    expect(h).toContain('Everyone is allocated!');
    expect(h).toContain('No leaders match filters');
  });
});

// Y3: a connection counts only while its leader is active. The rows stay, so each leader's own list is unchanged.
const stu = (id: string, firstName: string) => ({ id, firstName, lastName: 'Sample', grade: 8, gender: 'female' });
const link = (studentId: string, leaderId: string, leaderActive?: boolean) => ({ studentId, leaderId, ...(leaderActive === undefined ? {} : { leaderActive }) });
const ROWS = [link('s1', 'off', false), link('s2', 'off', false), link('s2', 'l1', true), link('s3', 'old')];

describe('Y3 connected means an active leader', () => {
  it('Connect: only an inactive leader is not connected; with a second active one, or an old cached row, connected', async () => {
    const h = await connect({ data: {
      '/students?crossGrade=1': [stu('s1', 'Ada'), stu('s2', 'Bea'), stu('s3', 'Cam')],
      '/leaders': [{ id: 'l1', fullName: 'Amy Codeman', grades: [8], gender: 'female' }],
      '/connections?crossGrade=1': ROWS,
    } });
    expect(h).toContain('<div class="stat-v" style="color:var(--ok)">2</div>');
    expect(h).toContain('Students not Connected (1)');
    expect(h).toContain('data-name="ada sample"');
    expect(h).toMatch(/ada sample[\s\S]{0,400}? · service (\d+\/\d+|-)/); // 2 Jan 2027: youth attendance this term, beside the gender
    // the leader's own card still lists the student who also has an inactive leader
    expect(h.slice(h.indexOf('class="connect-grid"'))).toContain('Bea Sample');
  });
  it('the admin Home bars count the same way', () => {
    const line = extractFn(loadIndexHtml(), '_renderHomeInner').match(/const _connSet = .*/)![0];
    const set = new Function('conns', `${line}\n return _connSet;`)(ROWS) as Set<string>;
    expect([...set].sort()).toEqual(['s2', 's3']);
  });
  it('turning a leader off re-reads the connections at once', () => {
    expect(extractFn(loadIndexHtml(), 'submitEditLeader')).toContain("Cache.del('/leaders', '/connections', '/overview')");
  });
});

describe('Y10 an empty lifegroup list does not claim everyone was seen', () => {
  it('says Nobody marked away; the Friday line keeps its words', () => {
    const fn = extractFn(loadIndexHtml(), 'renderHomeFollowup');
    expect(fn).toContain("data.latestGrpDate ? 'Nobody marked away' : 'No lifegroup data yet'");
    expect(fn).toContain("data.latestSvcDate ? 'Everyone was seen' : 'No service data yet'");
  });
});
