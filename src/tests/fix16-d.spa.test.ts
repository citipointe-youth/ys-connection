// Fix round 16 Oct 2026, lane D (Link core + door + New person): run from the REAL page source.
import { describe, it, expect, vi } from 'vitest';
import { loadFns } from './helpers/extract-fn';

describe('F-02(a) door: a double tap checks in one person and keeps the row in place', () => {
  const prelude = `
    var S = { user: { role: 'quad' } }; let LINK = { svc: 'S', people: { S: { people: [
      { personId: 'tom', name: 'Tom LDummyton', checkedIn: false },
      { personId: 'pat', name: 'Pat LDummyton', checkedIn: false }] } }, q: { search: 'ldummyton' }, refusals: {} };
    let Q = [];
    const pushed = [];
    function _lkSvc() { return { serviceTimeId: 'S', serviceId: 'SV' }; }
    function _lkQGet() { return Q.slice(); }
    function _lkQSet(q) { Q = q.slice(); }
    function _lkQueuedIdx(q, svc, pid) { return q.findIndex((it) => it.payload && it.payload.personId === pid); }
    function _lkTakeBack() { return false; }
    function _lkRefreshView() {}
    function _lkPush(it) { pushed.push(it); Q.push(it); }
    function _lkTapToast() {}
    function getMyLeaderId() { return null; }
    function _lkUuid() { return 'id' + pushed.length; }
    function _lkMerge(people, q) { return people.map((p) => q.some((it) => it.payload.personId === p.personId) ? Object.assign({}, p, { checkedIn: true, queued: true }) : p); }
    function _lkFilter(l) { return l; }
    function setT(ms) { LINK.doorAt = Date.now() - ms; }
    function state() { return { pushed, Q }; }`;
  const f = loadFns(['_lkCheck', '_lkLists'], prelude, ['_lkCheck', '_lkLists', 'setT', 'state']);

  it('a second tap on the same row within 600 ms is a no-op (no undo)', () => {
    f._lkCheck('tom', 'checkIn');
    f._lkCheck('tom', 'checkIn'); // would take the queued item back
    expect(f.state().pushed.length).toBe(1);
    expect(f.state().Q.map((x: any) => x.payload.personId)).toEqual(['tom']);
  });
  it('the tapped row stays where it is in the match list (R2-G6: a search lists checked-in matches too) and is in Checked in', () => {
    expect(f._lkLists().due.map((p: any) => p.personId)).toEqual(['tom', 'pat']);
    f.setT(700);
    const l = f._lkLists();
    expect(l.due.map((p: any) => p.personId)).toEqual(['tom', 'pat']);
    expect(l.done.map((p: any) => p.personId)).toEqual(['tom']);
  });
  it('another person can be tapped straight away', () => {
    f._lkCheck('pat', 'checkIn');
    expect(f.state().pushed.length).toBe(2);
  });
});

describe('F-06 / F-34 nySend', () => {
  const prelude = `
    const full = { host: '', firstName: 'Tom', lastName: 'L', dob: '2010-01-01', gender: 'm', grade: 9, school: 'S', mobile: '0412345678',
      parentFirst: 'Pat', parentLast: 'L', parentMobile: '0412345679' };
    let NY = { sending: false }; let LINK = { ldrs: null }; const S = { page: 'new-youth', user: { id: 'u' } };
    const navigator = { onLine: true };
    const posts = [], toasts = [];
    let release;
    function _nyRead() { return Object.assign({}, full); }
    function getMyLeaderId() { return 'L1'; }
    function _lkLoadLeaders() { return new Promise((r) => { release = () => { LINK.ldrs = []; r(); }; }); }
    function _nyHost() { return 'Host'; }
    function _nyPickHost() {}
    function _nyDobProblem() { return ''; }
    function _nyToday() { return '2026-10-16'; }
    function _nyFieldMsgs() { return { block: {} }; }
    function _nyShowMsgs() {}
    function toast(t) { toasts.push(t); }
    const document = { getElementById() { return null; }, querySelector() { return null; } };
    const API = { post(u, b) { posts.push(b); return Promise.resolve({}); } };
    function renderNewYouth() {}
    function _nyMessage() { return { lines: [] }; }
    function _nyErrorText(e) { return { text: String(e), unsent: true }; }
    function rel() { release(); }
    function st() { return { posts, toasts }; }
    function offline() { navigator.onLine = false; full.host = 'Host'; }`;
  it('F-06: two taps while the leaders load give one POST', async () => {
    const f = loadFns(['nySend'], prelude, ['nySend', 'rel', 'st']);
    const a = f.nySend();
    const b = f.nySend();
    await Promise.resolve();
    f.rel();
    await a; await b;
    expect(f.st().posts.length).toBe(1);
  });
  it('F-34: offline stays on the form and sends nothing', async () => {
    const f = loadFns(['nySend'], prelude, ['nySend', 'st', 'offline']);
    f.offline();
    await f.nySend();
    expect(f.st().posts.length).toBe(0);
    expect(f.st().toasts).toEqual(["You're offline. Nothing was sent."]);
  });
});

describe('F-11 / F-12 / F-51 the no-link line', () => {
  const prelude = `
    const LK_OFFLINE_MS = 15 * 60000;
    let S = { user: { role: 'admin' } };
    let LINK = { status: null };
    function _lkSeen() { return '5:15 am'; } function _lkTime() { return '5:15 am'; } function _lkDay() { return 'Thu 3 Dec'; } function _siteDay() { return ''; }
    function icS() { return ''; }
    function esc(s) { return String(s); }
    function role(r) { S.user.role = r; }
    function setSt(st) { LINK.status = st; }`;
  const f = loadFns(['_lkBoss', '_lkOfflineSince', '_lkBanner', '_lkOfflineHtml', '_lkConsoleLine'], prelude, ['_lkBanner', '_lkOfflineHtml', 'role', 'setSt']);
  const old = new Date(Date.now() - 20 * 60000).toISOString();
  const st = (c: any) => ({ console: { lastSeenAt: old, capabilities: {}, consoles: 1, ...c } });
  const text = (h: string) => h.replace(/<[^>]+>/g, '');
  it('F-11: online with a 20-minute-old lastSeenAt shows no line (admin, Home and Check-in)', () => {
    f.role('admin');
    expect(f._lkBanner(['checkIn'], st({ online: true }))).toBe('');
    f.setSt(st({ online: true }));
    expect(f._lkOfflineHtml()).toBe('');
  });
  it('F-12 / L5 RB-Q4: one console line by age, the same on every link screen and for every role', () => {
    for (const r of ['admin', 'leader']) {
      f.role(r);
      expect(text(f._lkBanner(['checkIn', 'checkOut'], st({ online: false })))).toBe('Console offline since 5:15 am. Taps send when it is back. Use the kiosk tonight.');
      expect(text(f._lkBanner(['submitReport'], st({ online: false })))).toBe('Console offline since 5:15 am. Taps send when it is back.');
      expect(f._lkBanner(['checkIn'], { console: null })).toBe(''); // never seen: the admin page covers it
    }
  });
  it('F-51: the Home offline line is role=status, not alert', () => {
    f.role('admin');
    f.setSt(st({ online: false }));
    const h = f._lkOfflineHtml();
    expect(h).toContain('role="status"');
    expect(text(h)).toBe('No link to Elvanto since 5:15 am. Your taps send later.');
  });
});

describe('F-13 the pill', () => {
  const prelude = `
    let LINK = { red: false, flash: true, people: {}, gres: {}, fres: {}, mres: {} }; var S = { user: { role: 'admin' } };
    function _lkQGet() { return []; }
    function set(x) { Object.assign(LINK, x); }`;
  const f = loadFns(['_lkPill', '_stHtml', 'esc', '_lkTime'], prelude, ['_lkPill', 'set']);
  it('a pending row of mine gives "Waiting to send", never "All saved"', () => {
    f.set({ flash: true, people: { S: { people: [{ mine: true, action: { status: 'pending' } }], leaders: [] } } });
    expect(f._lkPill()).toContain('Waiting to send'); // L3 WD-X1: four states
    expect(f._lkPill()).not.toContain('All saved');
    f.set({ people: {}, fres: { F: { status: 'claimed' } } });
    expect(f._lkPill()).toContain('Sending…'); // L3 WD-X1: four states
    f.set({ fres: {} });
  });
  it('step 7 CI-Q7: a Lifegroup report waiting or sending draws no title-row pill (the card says it)', () => {
    f.set({ people: {}, gres: { G: { status: 'pending' }, H: { status: 'claimed' } } });
    expect(f._lkPill()).toBe('');
    f.set({ gres: {} });
  });
  // L3 Y13 (WD-X3): the rows say Saved; the pill draws nothing once confirmed.
  it('once confirmed, no pill', () => {
    f.set({ people: { S: { people: [{ mine: true, action: { status: 'sent' } }, { mine: false, action: { status: 'pending' } }] } }, gres: {} });
    expect(f._lkPill()).toBe('');
  });
});

describe('F-28 a past service is read-only for check-out', () => {
  const prelude = `
    var S = { user: { role: 'quad' } }; let LINK = { svc: 'S', services: [], refusals: {} };
    function _lkSvcDay() { return '2026-10-16'; }
    function _lkCapOff() { return false; }
    function _lkStatusTone() { return ''; }
    function _lkStatusHtml() { return ''; }
    function _lkLastSeen() { return ''; }
    function esc(s) { return String(s); }
    function _gradeWord() { return 'Grade'; }
    function day(d) { LINK.services = [{ serviceTimeId: 'S', ymd: d }]; }`;
  const f = loadFns(['_lkRowHtml'], prelude, ['_lkRowHtml', 'day']);
  const p = { personId: 'tom', name: 'Tom', grade: 9, checkedIn: true, action: { status: 'sent', type: 'checkIn' }, mine: false };
  it('Fri 9 Oct: no Check out; today: Check out', () => {
    f.day('2026-10-09');
    expect(f._lkRowHtml(p)).not.toContain('Check out');
    f.day('2026-10-16');
    expect(f._lkRowHtml(p)).toContain('Check out');
  });
});

describe('F-35 refusals: "Tell the admin." for non-admin logins', () => {
  // L3 WD-X1: the reason table holds [boss, plain]; no rewrite layer.
  const prelude = `
    let S = { user: { role: 'quad', quad: 'b79' } };
    function _lkSay(b, p) { return S.user.role === 'admin' || S.user.role === 'oversight' ? b : p; }
    function role(r) { S.user.role = r; }`;
  const f = loadFns(['_lkStatusText', '_lkTellAdmin'], prelude, ['_lkStatusText', 'role']);
  const h = (reason: string, x: any = {}) => f._lkStatusText({ status: 'refused', reason, ...x });
  it('grade / quad / leader logins', () => {
    for (const r of ['grade', 'quad', 'leader']) {
      f.role(r);
      expect(h('locked')).toBe("This isn't connected yet. Tell the admin.");
      expect(h('too-old')).toBe('Too late to send. Tell the admin.');
      expect(h('x', { message: 'Do this in Elvanto for now.' })).toBe('Tell the admin.');
      expect(h('step-moved')).toBe('This step changed. Reload and try again.');
      expect(h('multi-service')).toBe('Tell the admin.');
      expect(h('assignee-needed')).toBe('Tell the admin.'); // r21 review #1
    }
  });
  it('admin / oversight keep "Do it in Elvanto."', () => {
    for (const r of ['admin', 'oversight']) {
      f.role(r);
      expect(h('too-old')).toBe('Too late to send. Do it in Elvanto.');
      expect(h('needs-you', { type: 'completeStep' })).toMatch(/already completed once.*Only complete it in Elvanto if they need it again/);
      expect(h('assignee-needed')).toBe("Pick who gets the next step, or Elvanto's usual pick, then Complete again.");
    }
  });
});

describe('GAP-3 honest ETA', () => {
  it('the pending line says "Usually under a minute." outside the window', () => {
    const f = loadFns(['_lkStatusText', '_lkTellAdmin'], `function _lkOutsideWindow() { return true; } function _lkTime() { return ''; }`, ['_lkStatusText']);
    expect(f._lkStatusText({ status: 'pending', reason: null })).toBe('Waiting to send'); // L3 WD-X1: four states (no ETA line)
  });
});

describe('F-33 a phone that cannot store taps says so once', () => {
  const prelude = `
    let LINK = { memOnly: false, mem: {} };
    const S = { user: { id: 'u1' } };
    const toasts = [];
    function toast(t) { toasts.push(t); }
    const localStorage = { setItem() { throw new Error('QuotaExceededError'); }, removeItem() { throw new Error('blocked'); } };
    function t() { return toasts; }`;
  const f = loadFns(['_lkKey', '_lkQSet'], prelude, ['_lkQSet', 't']);
  it('one toast however many taps', () => {
    f._lkQSet([{ id: 1 }]);
    f._lkQSet([{ id: 1 }, { id: 2 }]);
    expect(f.t()).toEqual(["This phone can't keep taps. Keep the app open until nothing is waiting."]); // L3 Y13: no All saved pill any more
  });
});

describe('F-19 the admin status: an error with no status shows Try again, not Loading', () => {
  const prelude = `
    let LINK = { status: null, statusErr: null, adm: {} };
    let fail = true;
    const API = { fresh() { return fail ? Promise.reject(new Error('Network down')) : Promise.resolve({ console: null, mirrors: {} }); } };
    function _lkRefreshView() {}
    function progBar(t) { return 'PROGBAR ' + t; }
    function esc(s) { return String(s); }
    function ok() { fail = false; }`;
  const f = loadFns(['_lkStatusLoad', '_lkAdmStatusHtml'], prelude, ['_lkStatusLoad', '_lkAdmStatusHtml', 'ok']);
  it('loading, then the error with Try again', async () => {
    expect(f._lkAdmStatusHtml()).toContain('PROGBAR');
    await f._lkStatusLoad();
    const h = f._lkAdmStatusHtml();
    expect(h).toContain('Network down');
    expect(h).toContain('Try again');
    expect(h).not.toContain('PROGBAR');
  });
});

describe('F-02 r1: holds are per row', () => {
  const prelude = `
    var S = { user: { role: 'quad' } }; let LINK = { svc: 'S', people: { S: { people: [] } }, q: { search: '' }, refusals: {} };
    let Q = []; const pushed = [];
    function _lkSvc() { return { serviceTimeId: 'S', serviceId: 'SV' }; }
    function _lkQGet() { return Q.slice(); }
    function _lkQSet(q) { Q = q.slice(); }
    function _lkQueuedIdx(q, svc, pid) { return q.findIndex((it) => it.payload && it.payload.personId === pid); }
    function _lkTakeBack() { return false; }
    function _lkRefreshView() {}
    function _lkPush(it) { pushed.push(it); Q.push(it); }
    function _lkTapToast() {}
    function getMyLeaderId() { return null; }
    function _lkUuid() { return 'id' + pushed.length; }
    function state() { return { pushed, Q }; }`;
  it("tap A's timer never clears tap B's hold: a quick double tap on B does not undo B", () => {
    vi.useFakeTimers();
    try {
      const f = loadFns(['_lkCheck'], prelude, ['_lkCheck', 'state']);
      f._lkCheck('a', 'checkIn');
      vi.advanceTimersByTime(300);
      f._lkCheck('b', 'checkIn');
      vi.advanceTimersByTime(330); // A's timer has fired; B was tapped 330 ms ago
      f._lkCheck('b', 'checkIn');
      expect(f.state().Q.map((x: any) => x.payload.personId)).toEqual(['a', 'b']);
    } finally { vi.useRealTimers(); }
  });
  it('the Undo button is held only on the tapped row', () => {
    const f = loadFns(['_lkRowHtml'], `var S = { user: { role: 'quad' } }; let LINK = { svc: 'S', refusals: {} }; function _gradeWord() { return 'Grade'; } function _lkCapOff() { return false; } function _lkStatusTone() { return ''; }
      function _lkStatusHtml() { return ''; } function _lkLastSeen() { return ''; } function esc(s) { return String(s); } function _lkSvcDay() { return '2026-10-16'; }`, ['_lkRowHtml']);
    const row = f._lkRowHtml({ personId: 'b', name: 'B', grade: 9, checkedIn: true, queued: true, action: { status: 'queued', type: 'checkIn' } });
    expect(row).toContain("LINK.doorHeld==='b'");
  });
});
