// T18 / T19 (YS fix round 10 Dec): a report that ticks a student whose add has not landed waits for the add. Harness copied from
// fix16-e.spa.test.ts (no lane edits a shared test file) with _lkFlushNow / _lkLateSettle added.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadIndexHtml, extractFn, SITE_TIME_SRC, withPlain } from './helpers/extract-fn';

const FNS = ['esc', 'progBar', '_nyModeOf', '_nyMode', '_nyOn', '_linkModeOf', '_linkOn', '_linkAdminOn', 'moreItems', 'setMyLeaderId', '_vgSnap', '_vgActive',
  '_lkFresh', '_lkTime', '_lkDay', 'fmtDay', '_lkSvcLabel', '_lkStatusText', '_lkTellAdmin', '_lkStatusTone', '_lkCap', '_lkCapOff', '_lkLastSeen', '_lkSeen', '_lkOutsideWindow',
  '_lkBanner', '_lkKey', '_lkQGet', '_lkQSet', '_lkUuid', '_lkPush', '_lkSchedule', '_lkTakeBack', '_lkQueuedIdx', '_lkSending', '_lkMerge', '_lkApply',
  '_lkBoot', '_lkDrain', '_lkActions', '_lkFlush', '_lkLateSettle', '_lkSwitchedOff', '_lkFailed', '_lkRetry', '_lkResults', '_lkPill', '_stHtml', '_lkLogoutGuard', '_lkClear', '_lkSoftReset', '_lkOnPage',
  '_lkRefreshView', '_lkTop', '_lkPh', '_lkSvc', '_lkFilter', '_lkLists', '_lkListHtml', '_lkDoneHtml', '_lkDoorWide', '_lkFine', '_lkListPaint', '_lkDoorRefocus', '_lkSearchHtml', '_lkResultPoll', '_lkWaitMap', '_lkCiWaiting', '_lkConsoleLine', '_lkReportBtn', '_lkRfRestore', '_lkFlowShort', '_lkCallText', '_lkDoneRowsHtml', '_lkDoneToggle', '_lkSetSearch', '_lkRowHtml', '_lkCheck', '_lkUndo',
  '_lkLeadersView', '_lkLeaderState', '_lkTickedCount', '_lkLeadersHtml', '_lkLeadersFoot', '_lkLeadersDraw',
  '_lkTickLeader', '_lkTickAll', '_lkLeadersSubmit', '_lkOpenLeaders', '_lkTickStop', '_lkStatusHtml',
  '_lkSwitchGuard', '_lkSwitchLeader', '_lkIamPick', '_lkIamListHtml', '_lkIamFilter', '_lkLoadLeaders', '_lkIamUse', '_lkMyName', '_lkAddDays',
  '_lkLastReportLabel', '_lkAddReport', '_lkCatFilter', '_lkCat', '_lkTint', '_lkWeekStart', '_lkWeeks', '_lkReports', '_lkReportOn', '_lkWeekReports', '_lkWeekReport', '_lkReportDateFor', '_lkReportHtml', '_lkWeekBodyHtml', '_lkWeekGo', '_lkGroup', '_lkGroupAct', '_lkGroupsHtml', '_lkPaused', '_lkOwed', '_lkMetOn', '_lkOnWay',  '_lkGroupHtml', '_lkNoteCount',
  '_lkFormHtml', '_lkFirstLast', '_lkRfRows', '_lkRfListHtml', '_lkRfBarText', '_lkRfDraw', '_lkRfGuestStep', '_lkRfWeek', '_lkSwS', '_lkSwE', '_lkRfMore', '_lkRfRemove', '_lkPaintGroups', '_lkOpenGroup', '_lkGroupsBack', '_lkNewReport', '_lkEditReport', '_lkFormOpen',
  '_lkRfDate', '_lkRfDnm', '_lkRfTick', '_lkRfSvc', '_lkRfNote', '_lkReportSend', '_lkReportUndo', '_lkReportCancel',
  '_lkTapToast', '_lkToastExpire', '_lkToastDraw', '_lkToastUndo', '_lkSvcDay', '_lkNotToday', '_lkDayCheck', '_lkNoTonight', '_lkTakeServices', '_lkLoadPeople', '_lkPickService', '_lkPickHtml', '_lkPickFoot',   '_lkToday', '_lkFlowRow', '_lkFlowAct', '_lkFlowGroups', '_lkFirstName', '_lkSmsHref', '_lkTextHref', '_lkMyFlowRows', '_lkFlowDue', '_lkFlowRowHtml', '_lkSameTag', '_lkFlowDrop', '_lkFlowsHtml', '_lkHomeFlowsHtml', '_lkCanComplete', '_lkHubOwned', '_lkReassign', '_lkFits', '_lkPickList', '_lkAdmins', '_lkReassignElv', '_lkPicked', '_lkAssignSave', '_lkRevLine', '_busGradeChip', 'fmtPhone', '_drop', 'helpTip', '_lkStepHtml', '_lkOpenStep', '_lkStepDraw', '_lkStepNote', '_lkComplete', '_lkStepSend',
  '_lkStepUndo', '_lkStepCancel', '_lkPaintFlows', '_lkStepActions', 'lgDisplayName', '_lkWord',
  'renderLink', '_lkTickStart', '_lkStatusLoad', '_lkLoadGroups', '_lkHomeFlows', '_lkHomeDraw', '_lkHomeLgHtml', '_lkHomeLgLoad', '_lkMeetsMin', '_lkLoadFlows', '_lkAdmFresh', '_lkLastFriday', '_lkAt', '_lkLogWho', '_lkLogRowHtml', '_lkLogFile', '_lkLogAoa',
  '_lkLogExport', '_lkEvents', '_lkVerb', '_lkAdmStatusHtml', '_lkAdmMatchHtml', '_lkLinkSel', '_lkLinkBoxHtml', '_lkAdmLogListHtml', '_lkAdmLogHtml', '_lkAdminHtml',
  '_lkMemberRows', '_lkMemOff', '_lkMembersLoad', '_lkYpDraw', '_genderHidden', '_genderPolicy', '_lkMemQueue', '_lkMemRemove', '_lkMemKeep',
  // run 2026-10-15 lane B: DNC, flow filters, bulk Complete, Remove from step, console offline
  '_lkBoss', '_lkOfflineSince', '_lkOfflineHtml', '_lkFlowTypes', '_lkStepBlock', '_lkPeopleFlowFound', '_lkConsentWait', '_lkNotReceived', '_lkNotReceivedText', '_lkFlowFree', '_lkCanRemove', '_lkFlowVisible', '_lkFlowKind', '_lkFirstStep', '_lkFfGet',
  '_lkFfHtml', '_lkFfPick', '_lkFqGet', '_lkFqSet', '_lkFqHit', '_lkFlowShown', '_lkFlowBucket', '_lkTickable', '_lkSelIds', '_lkSel', '_lkSelAll', '_lkSelClear', '_lkFlowsDraw',
  '_lkBulkOpen', '_lkBulkSend', '_lkRemoveHtml', '_lkRemoveAsk', '_lkRemoveBack', '_lkRemoveSend', '_lkStepBtns', 'dncChip', 'dncBanner',
  '_structure', 'gradeBands', '_juniorMin', '_ikModuleOn', '_lkYpAdd', '_lkYpSet', '_lkYouthFilter', '_lkLoadGroups', '_lkRfBack', '_lkDraftKey', '_lkDraftGet', '_lkDraftDrop'];

const SVC = { serviceTimeId: '11111111-1111-4111-8111-111111111111', serviceId: '22222222-2222-4222-8222-222222222222',
  name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z', ymd: '2026-10-16' };
const P = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const BODY = withPlain(SITE_TIME_SRC + '\n' + FNS.map((n) => extractFn(loadIndexHtml(), n)).join('\n'), FNS);
// APP-49: the real constant, read from the page (a copy here would hide a change).
const LK_DOOR_TYPES_SRC = ['LK_DOOR_TYPES', 'LK_MEM_TYPES', 'LK_GROUP_TYPES', 'LK_FLOW_TYPES', 'LK_FF', 'LK_CATS', 'LK_OFFLINE_MS']
  .map((n) => loadIndexHtml().match(new RegExp(`^const ${n} = .*;`, 'm'))![0]).join('\n');

interface Env { storage: Map<string, string>; failStorage?: boolean; quota?: boolean; post?: (path: string, body: any, ms?: number) => Promise<any>;
  fresh?: (path: string) => Promise<any>;
  role?: string; mode?: string; modules?: Record<string, string>; leaderId?: string | null; }

function makeEnv(e: Partial<Env> = {}) {
  const env: Env = { storage: e.storage ?? new Map(), ...e } as Env;
  const calls = { posts: [] as any[], toasts: [] as string[], modals: [] as string[], closed: 0, asks: [] as string[], apps: [] as string[], gos: [] as string[], els: {} as Record<string, any> };
  const ls = {
    getItem: (k: string) => { if (env.failStorage) throw new Error('blocked'); return env.storage.has(k) ? env.storage.get(k)! : null; },
    setItem: (k: string, v: string) => { if (env.failStorage) throw new Error('blocked'); if (env.quota) throw new Error('QuotaExceededError'); env.storage.set(k, String(v)); },
    key: (i: number) => [...env.storage.keys()][i] ?? null,
    __fresh: (p: string) => (env.fresh ? env.fresh(p) : Promise.reject(new Error('no'))),
    get length() { return env.storage.size; },
    removeItem: (k: string) => { if (env.failStorage) throw new Error('blocked'); env.storage.delete(k); },
  };
  const prelude = `
    const navPush = () => {};
    const navBack = () => { __calls.gos.push('back'); };
    const S = { user: { id: 'u1', role: ${JSON.stringify(env.role ?? 'grade')} }, page: 'home',
      settings: { ministryConfig: { modules: Object.assign({ newYouthForms: ${JSON.stringify(env.mode ?? 'on')} }, ${JSON.stringify(env.modules ?? {})}) } } };
    let LINK = _lkFresh();
    ${LK_DOOR_TYPES_SRC}
    const localStorage = __ls;
    const navigator = { userAgent: 'Mozilla/5.0 (iPhone) Safari/604.1' };
    const document = { getElementById: (id) => __calls.els[id] || null, visibilityState: 'visible' };
    const API = { post: (p, b, ms) => __post(p, b, ms), fresh: (p) => __ls.__fresh ? __ls.__fresh(p) : Promise.reject(new Error('no')), get: () => Promise.reject(new Error('no')) };
    const setApp = (h) => __calls.apps.push(h);
    const go = (p) => __calls.gos.push(p);
    const shell = (h) => h;
    const toast = (m) => __calls.toasts.push(m);
    const modal = (h) => __calls.modals.push(h);
    const closeModal = () => { __calls.closed++; };
    const icS = (k) => '<svg data-ic="' + k + '"></svg>';
    const L = (k) => k;
    const _busOn = () => false;
    const _prayersOn = () => true;
    const _deviceId = () => 'dev-1';
    const _deviceLabel = () => 'iPhone · Safari';
    let __leader = ${JSON.stringify(env.leaderId ?? null)};
    const getMyLeaderId = () => __leader;
    const _lkAsk = (t, yes, no) => { __calls.asks.push(t + ' | ' + yes + ' | ' + no); return Promise.resolve(__answers.shift()); };
    function __get() { return { S, LINK }; }
  `;
  const post = env.post ?? (() => Promise.resolve({ results: [] }));
  const answers: any[] = [];
  const fns = new Function('__ls', '__post', '__calls', '__answers',
    `${prelude}\n${BODY}\nreturn { ${[...FNS, '__get'].join(', ')} };`,
  )(ls, (p: string, b: any, ms?: number) => { calls.posts.push({ p, b, ms }); return post(p, b, ms); }, calls, answers);
  return { fns, calls, env, answers, get: () => fns.__get() as { S: any; LINK: any } };
}

const html = loadIndexHtml();
const strip = (h: string) => h.replace(/<[^>]*>/g, '').replace(/&#39;/g, "'").replace(/\s+/g, ' ');

afterEach(() => { vi.useRealTimers(); });

const G = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const RSVC = [
  { serviceTimeId: P(50), serviceId: P(51), name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z', ymd: '2026-10-16', isDefault: true },
  { serviceTimeId: P(52), serviceId: P(53), name: 'Tue LG', startsAt: '2026-10-13T08:30:00.000Z', ymd: '2026-10-13', isDefault: true },
];
const grp = (over: any = {}) => ({ groupId: G(1), name: 'Yr 9 Girls', meets: 'Tue 6:30 PM', grade: 9, gender: 'female',
  members: [{ personId: P(61), name: 'Ava Example', leader: false }, { personId: P(62), name: 'Dana Testleader', leader: true },
    { personId: P(63), name: 'Ben Sample', leader: false }],
  thisWeek: 'reported', defaultDate: '2026-10-13', openAction: null,
  lastReport: { reportId: G(9), date: '2026-10-13', time: '18:30', didNotMeet: false, attendees: [P(61), P(62)], guests: 2,
    serviceTimeId: null, editable: true, blocked: null }, history: [], ...over });
const setup = (leaderId: string | null = 'L1', over: any = {}, e: Partial<Env> = {}) => {
  const h = makeEnv({ leaderId, ...e });
  const L = h.get().LINK;
  L.today = '2026-10-16'; L.services = RSVC; L.ldrs = [{ id: 'L1', fullName: 'Cody Codeman', active: true }];
  L.groups = [grp(over)]; L.gid = G(1);
  return h;
};

const ADD = P(70), ADD_NAME = 'Zed Sample';
const WARN = 'They are a guest on this report but will show up as selectable for the next report';
const members = (extra: any[] = [], changes: any[] = []) => ({ groupId: G(1), canEdit: true, changes,
  members: [{ personId: P(61), name: 'Example, Ava', leader: false }, { personId: P(62), name: 'Testleader, Dana', leader: true }, ...extra] });
const answer = (id: string, outcome: string, status = 'pending') => ({ kind: 'action', id, outcome, ...(outcome === 'refused' ? { message: 'No.' } : { action: { id, type: 'addGroupMember', status, reason: null } }) });
// a phone with the add queued and a new report ticking the added student
const adding = (mode: 'new' | 'edit' = 'new', e: Partial<Env> = {}) => {
  const h = setup('L1', {}, e);
  const L = h.get().LINK;
  L.gm[G(1)] = members();
  h.fns._lkMemQueue(G(1), ADD, 'addGroupMember', ADD_NAME);
  if (mode === 'edit') h.fns._lkEditReport(G(9)); else h.fns._lkNewReport('2026-10-16');
  L.rf.ticks[ADD] = true; L.rf.ticks[P(61)] = true;
  return h;
};
const sentTypes = (h: any) => h.calls.posts.flatMap((x: any) => x.b.items.map((i: any) => i.type));

describe('T18 notes placeholder', () => {
  it('asks for first/last name of guests on a meeting report, keeps the reason example when the group did not meet', () => {
    const h = setup();
    h.fns._lkNewReport('2026-10-16');
    expect(h.fns._lkFormHtml()).toContain('placeholder="Please put first/last name of guests"');
    h.fns._lkRfDnm(true);
    expect(h.fns._lkFormHtml()).toContain('placeholder="e.g. school camp"');
  });
});

describe('T19 new report: the add lands first, then the report sends with them ticked', () => {
  it('Send keeps the report on the phone behind the add, says so, and leaves the student out of attendees for now', () => {
    const h = adding();
    h.fns._lkReportSend();
    const q = h.fns._lkQGet(), rep = q.find((i: any) => i.type === 'submitReport');
    expect(q.map((i: any) => i.type)).toEqual(['addGroupMember', 'submitReport']);
    expect(rep.payload.attendees).toEqual([P(61)]);
    expect(rep._late).toEqual([{ pid: ADD, id: q[0].id, name: ADD_NAME, at: expect.any(Number) }]);
    const a = h.fns._lkGroupAct(h.get().LINK.groups[0]);
    expect(strip(h.fns._lkStatusHtml(a, ''))).toContain('Adding Zed Sample to the group, then sending…');
  });
  it('the report is not posted while the add is pending, and goes with them ticked once it is sent', async () => {
    let state = 'pending';
    const h = adding('new', {
      post: async (_p: string, b: any) => ({ results: b.items.map((i: any) => answer(i.id, 'saved')) }),
      fresh: async (p: string) => { const id = decodeURIComponent(p.split('ids=')[1]!); return [{ id, status: state }]; },
    });
    h.fns._lkReportSend();
    await h.fns._lkFlush();
    expect(sentTypes(h)).toEqual(['addGroupMember']);          // only the add went
    await h.fns._lkFlush();
    expect(sentTypes(h)).toEqual(['addGroupMember']);          // add still pending: the report waits
    state = 'sent';
    await h.fns._lkFlush();
    expect(sentTypes(h)).toEqual(['addGroupMember', 'submitReport']);
    const sent = h.calls.posts[h.calls.posts.length - 1].b.items[0];
    expect(sent.payload.attendees.sort()).toEqual([P(61), ADD].sort());
    expect(sent._late).toBeUndefined();                         // phone-only fields never go
    expect(h.calls.toasts.join('|')).not.toContain('without');
  });
  it('add fails: the report goes without them and the leader is told', async () => {
    const h = adding('new', { post: async (_p: string, b: any) => ({ results: b.items.map((i: any) => i.type === 'addGroupMember' ? answer(i.id, 'refused') : answer(i.id, 'saved')) }) });
    h.fns._lkReportSend();
    await h.fns._lkFlush();               // sends the add: refused at once
    await h.fns._lkFlush();               // settles the report: sent without them
    const sent = h.calls.posts[h.calls.posts.length - 1].b.items[0];
    expect(sent.type).toBe('submitReport');
    expect(sent.payload.attendees).toEqual([P(61)]);
    expect(h.calls.toasts.join('|')).toContain('Report sent without them: Zed Sample could not be added to the group');
  });
  it('a posted add that never answers holds the report for 10 min from its post (server createdAt), then it goes without them ("not added in time")', async () => {
    let created = new Date().toISOString();
    const h = adding('new', { post: async (_p: string, b: any) => ({ results: b.items.map((i: any) => answer(i.id, 'saved')) }),
      fresh: async (p: string) => p.includes('/actions?') ? [{ id: decodeURIComponent(p.split('ids=')[1]!), status: 'pending', createdAt: created }] : members() });
    h.fns._lkReportSend();
    await h.fns._lkFlush();
    await h.fns._lkFlush();
    expect(sentTypes(h)).toEqual(['addGroupMember']);           // just posted: still held
    created = new Date(Date.now() - 11 * 60000).toISOString();
    await h.fns._lkFlush();
    expect(sentTypes(h)).toEqual(['addGroupMember', 'submitReport']);
    expect(h.calls.toasts.join('|')).toContain('Zed Sample was not added in time');
  });
  it('a failing /link/actions read cannot reset the 10 min clock: the report goes without them once the tap is 11 min old', async () => {
    const h = adding('new', { post: async (_p: string, b: any) => ({ results: b.items.map((i: any) => answer(i.id, 'saved')) }), fresh: async (p: string) => p.includes('/actions?') ? Promise.reject(new Error('offline')) : members() });
    h.fns._lkReportSend();
    h.fns._lkQSet(h.fns._lkQGet().filter((i: any) => i.type !== 'addGroupMember')); // the add was posted before the app closed
    const L = h.get().LINK; Object.keys(L.mres).forEach((k) => delete L.mres[k]);
    await h.fns._lkFlush();
    expect(sentTypes(h)).toEqual([]);                          // 1 min old: still held
    const q = h.fns._lkQGet(); q[0]._late[0].at = Date.now() - 11 * 60000; h.fns._lkQSet(q);
    await h.fns._lkFlush();
    expect(sentTypes(h)).toEqual(['submitReport']);
    expect(h.calls.toasts.join('|')).toContain('was not added in time');
  });
  it('an add still queued (phone offline for 11 min) never times out: the report is held and the add goes first', async () => {
    const h = adding('new', { post: async (_p: string, b: any) => ({ results: b.items.map((i: any) => answer(i.id, 'saved')) }), fresh: async () => [] });
    h.fns._lkReportSend();
    const q = h.fns._lkQGet(); q.forEach((i: any) => { i._at = new Date(Date.now() - 11 * 60000).toISOString(); }); h.fns._lkQSet(q);
    await h.fns._lkFlush();
    expect(sentTypes(h)).toEqual(['addGroupMember']);
    expect(h.fns._lkQGet().map((i: any) => i.type)).toEqual(['submitReport']);
    expect(h.fns._lkQGet()[0]._late).toHaveLength(1);
    expect(h.calls.toasts.join('|')).not.toContain('Report sent without');
  });
  it('an add taken out of the queue unsent (Stop adding) releases the report at once, without them', async () => {
    const h = adding('new', { post: async (_p: string, b: any) => ({ results: b.items.map((i: any) => answer(i.id, 'saved')) }), fresh: async () => [] });
    h.fns._lkReportSend();
    h.fns._lkQSet(h.fns._lkQGet().filter((i: any) => i.type !== 'addGroupMember'));
    await h.fns._lkFlush();
    expect(sentTypes(h)).toEqual(['submitReport']);
    expect(h.calls.posts[0].b.items[0].payload.attendees).toEqual([P(61)]);
    expect(h.calls.toasts.join('|')).toContain('could not be added to the group');
  });
  it('after a reload (queue kept, no mres) the held report resumes from the server answer', async () => {
    const h = adding('new', { post: async (_p: string, b: any) => ({ results: b.items.map((i: any) => answer(i.id, 'saved')) }), fresh: async (p: string) => [{ id: decodeURIComponent(p.split('ids=')[1]!), status: 'sent' }] });
    h.fns._lkReportSend();
    h.fns._lkQSet(h.fns._lkQGet().filter((i: any) => i.type !== 'addGroupMember')); // the add was posted before the app closed
    const L = h.get().LINK; Object.keys(L.mres).forEach((k) => delete L.mres[k]);
    const q = h.fns._lkQGet(); q[0]._late[0].id = P(90); h.fns._lkQSet(q);
    await h.fns._lkFlush();
    expect(h.calls.posts[0].b.items[0].payload.attendees.sort()).toEqual([P(61), ADD].sort());
  });
  it('Undo on the waiting report removes it from the phone', () => {
    const h = adding();
    h.fns._lkReportSend();
    h.fns._lkReportUndo();
    expect(h.fns._lkQGet().map((i: any) => i.type)).toEqual(['addGroupMember']);
  });
});

describe('T19 existing report (edit): a guest now, selectable next time', () => {
  it('adding a student on an edit warns with the exact text (toast and form), not "Added X and ticked"', () => {
    const h = adding('edit');
    const L = h.get().LINK;
    L.youth = [{ personId: ADD, name: ADD_NAME, grade: 9 }]; L.yp = { gid: G(1), q: '', grade: '' };
    h.fns._lkYpAdd(ADD);
    expect(h.calls.toasts).toContain(WARN);
    expect(h.calls.toasts.join('|')).not.toContain('and ticked');
    expect(strip(h.fns._lkFormHtml())).toContain(WARN);
  });
  it('a new report: the row says Added (no toast over the sheet) and there is no guest warning', () => {
    const h = adding('new');
    const L = h.get().LINK;
    L.youth = [{ personId: ADD, name: ADD_NAME, grade: 9 }]; L.yp = { gid: G(1), q: '', grade: '' };
    h.fns._lkYpAdd(ADD);
    expect(h.calls.toasts).toEqual([]);
    expect(strip(h.fns._lkFormHtml())).not.toContain(WARN);
  });
  it('the edit waits for the add, then sends with them in attendees (the console turns a late joiner into a named guest)', async () => {
    const h = adding('edit', {
      post: async (_p: string, b: any) => ({ results: b.items.map((i: any) => answer(i.id, 'saved')) }),
      fresh: async (p: string) => [{ id: decodeURIComponent(p.split('ids=')[1]!), status: 'sent' }],
    });
    h.fns._lkReportSend();
    await h.fns._lkFlush();
    await h.fns._lkFlush();
    const sent = h.calls.posts[h.calls.posts.length - 1].b.items[0];
    expect(sent.type).toBe('editReport');
    expect(sent.payload.attendees).toContain(ADD);
  });
});

describe('T19 the next report form', () => {
  it('once the add has landed the student is a plain member option (not "Added"), unticked, A-Z by first name', () => {
    const h = setup();
    const L = h.get().LINK;
    L.gm[G(1)] = members([{ personId: ADD, name: 'Sample, Zed', leader: false }], [{ id: P(80), type: 'addGroupMember', personId: ADD, status: 'sent', reason: null }]);
    h.fns._lkNewReport('2026-10-16');
    const rows = h.fns._lkRfRows(h.get().LINK.groups[0]);
    expect(rows.find((r: any) => r.personId === ADD)).toMatchObject({ state: 'member', fl: ADD_NAME });
    expect(h.get().LINK.rf.ticks[ADD]).toBeUndefined();
    const f = strip(h.fns._lkFormHtml());
    expect(f).toContain(ADD_NAME);
    expect(f).not.toContain('Added');
  });
  it('a student already sent but not yet in the group push still shows as "adding", and ticking sends without a wait', () => {
    const h = setup();
    const L = h.get().LINK;
    L.gm[G(1)] = members([], [{ id: P(80), type: 'addGroupMember', personId: ADD, name: ADD_NAME, status: 'sent', reason: null }]);
    h.fns._lkNewReport('2026-10-16');
    L.rf.ticks[ADD] = true;
    h.fns._lkReportSend();
    const rep = h.fns._lkQGet().find((i: any) => i.type === 'submitReport');
    expect(rep.payload.attendees).toEqual([ADD]);
    expect(rep._late).toBeUndefined();
  });
});
