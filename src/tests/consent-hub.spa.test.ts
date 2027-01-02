// Consent hub (2026-10-23, design.md): the pure helpers. One row per family, a stage per child; Needs action reasons; search per child.
import { describe, it, expect, vi } from 'vitest';
import { loadIndexHtml, loadFns } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const STAGES = HTML.match(/^const HUB_STAGES = .*$/m)![0] + '\n' + HTML.match(/^const HUB_INACT = [\s\S]*?^};$/m)![0]; // rev 28: _hubDeclBtn reads the choice buttons' constants
const NAMES = ['esc', '_hubFold', '_hubAddDays', '_hubFriday', '_hubFriAfter', '_hubMarkOk', '_hubStage', '_hubStray', '_hubTexted', '_hubTextNext', '_hubReasons', '_hubNext', '_hubFamilies', '_hubModel', '_hubSearch',
  '_ikAct', '_ikOpenAct', '_ikChip', '_ikReasons', '_ikAnd', '_ikFormName', 'tidyName', '_ikClSplit', '_ikFixText'];
const F = loadFns(NAMES, `${STAGES}\nconst _lkSeen = (x) => x; const IK_FIX_REASON = {}; const _ikSeenLine = () => ''; var S = { settings: { ministryConfig: { structure: { serviceDayOfWeek: 5, consentCutoff: '09:00' } } } };`, NAMES);
const P = (n: number) => `9e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CUT = (y: string) => Date.parse(y + 'T06:30:00+10:00'); // Friday 06:30 Brisbane
const irow = (o: any = {}) => ({ key: P(100 + (o.n || 0)), status: 'done', title: 'Ava Sample', reason: '', outcome: '', hasText: false, personId: P(1), family: null, actions: [], ...o });
const crow = (o: any = {}) => ({ key: P(1), status: 'ready', title: 'Ava Sample', reason: '', outcome: '', actions: [], personId: P(1), family: null, ...o });
const flow = (o: any = {}) => ({ rowId: P(200), personId: P(1), name: 'Sample, Ava', consentStep: true, consentFriday: '2026-10-23', notReceivedOk: false, dnc: false, due: '2026-10-16', ...o });
const kid = (o: any = {}) => ({ name: 'Ava Sample', personId: P(1), intake: null, consent: null, flow: null, mis: null, ...o });

describe('stage of a child', () => {
  it('cut-off boundary: Consent week until Friday 06:30:00.000, Decided from that instant', () => {
    const c = kid({ intake: { date: '2026-10-16', row: irow() }, flow: flow() });
    expect(F._hubStage(c, CUT('2026-10-23') - 1, CUT, true)).toBe('consent');
    expect(F._hubStage(c, CUT('2026-10-23'), CUT, true)).toBe('decided');
  });
  it('no flow row and no consent row: the Friday is the intake date + 7', () => {
    expect(F._hubFriday(kid({ intake: { date: '2026-10-16', row: irow() } }))).toBe('2026-10-23');
  });
  it('Form in = needs-you; Add to Elvanto = ready or the parent text still to send; Record consent = an outcome', () => {
    expect(F._hubStage(kid({ intake: { date: '2026-10-16', row: irow({ status: 'needs-you' }) } }), 0, CUT, true)).toBe('form');
    expect(F._hubStage(kid({ intake: { date: '2026-10-16', row: irow({ status: 'ready' }) } }), 0, CUT, true)).toBe('elvanto');
    expect(F._hubStage(kid({ intake: { date: '2026-10-16', row: irow({ hasText: true }) } }), 0, CUT, true)).toBe('elvanto');
    expect(F._hubStage(kid({ consent: { date: '2026-10-23', row: crow({ outcome: 'Contact allowed' }) } }), 0, CUT, true)).toBe('decided');
  });
  it('Done = step 0 complete: the consent row is done, or past the Friday the person is off step 0 (flows known)', () => {
    expect(F._hubStage(kid({ consent: { date: '2026-10-23', row: crow({ status: 'done', outcome: 'No contact' }) } }), 0, CUT, true)).toBe('done');
    const off = kid({ intake: { date: '2026-10-16', row: irow() } });
    expect(F._hubStage(off, CUT('2026-10-23'), CUT, true)).toBe('done');
    expect(F._hubStage(off, CUT('2026-10-23'), CUT, false)).toBe('decided'); // flows unknown: never assume done
    expect(F._hubStage(off, CUT('2026-10-23') - 1, CUT, true)).toBe('consent'); // before the Friday: just saved, flows may lag
  });
});

describe('Needs action reasons', () => {
  it('a hold, a mismatch, and a refused write with its real reason; no parent form yet is said plainly (R2 2026-10-30)', () => {
    const st = {};
    expect(F._hubReasons(kid({ intake: { date: 'd', row: irow({ status: 'needs-you', reason: 'Waiting for parent form' }) } }), st, {})).toEqual([['hold', 'No parent form yet']]);
    expect(F._hubReasons(kid({ intake: { date: 'd', row: irow({ status: 'needs-you', reason: 'Check the match' }) } }), st, {})).toEqual([['hold', 'Check the match']]);
    expect(F._hubReasons(kid({ mis: { row: {}, i: 0 } }), st, {})[0][0]).toBe('differs');
    const refused = crow({ actions: [{ type: 'consentSave', status: 'refused', reason: 'unknown', detail: 'The profile has no consent date field.' }] });
    expect(F._hubReasons(kid({ consent: { date: 'd', row: refused } }), st, {})).toEqual([['refused', 'The profile has no consent date field.']]);
  });
});

describe('families', () => {
  const src = {
    lists: {
      'intake|2026-10-16': { date: '2026-10-16', rows: [irow({ n: 1, title: 'Jo Sample', personId: P(1), family: P(9) }), irow({ n: 2, title: 'Bo Sample', personId: P(2), family: P(9) })] },
      'consent|2026-10-23': { date: '2026-10-23', rows: [crow({ key: P(1), title: 'Jo Sample', status: 'done', outcome: 'Contact allowed' }), crow({ key: P(2), title: 'Bo Sample', outcome: 'No contact' })] },
    },
    flows: [flow({ personId: P(2), name: 'Sample, Bo' }), flow({ rowId: P(201), personId: P(3), name: 'Other, Kim' })],
    mis: [{ personId: P(2) }, { personId: P(4) }],
  };
  it('mixed family: siblings sharing a parent form are one family in its earliest stage; each child keeps its own stage', () => {
    const M = F._hubModel(src, CUT('2026-10-23') - 1, CUT, {}, {});
    const f = M.fams.find((x: any) => x.kids.length === 2);
    expect(f.title).toBe('Jo Sample & Bo Sample');
    expect(f.kids.map((c: any) => c.stage)).toEqual(['done', 'decided']);
    expect(f.stage).toBe('decided');
    expect(f.needs).toBe(true); // Bo's profile differs
  });
  it('a step-0 person in no plan is a family of one ("Last, First" -> "First Last"); an unknown mismatch is loose', () => {
    const M = F._hubModel(src, 0, CUT, {}, {});
    expect(M.fams.some((f: any) => f.title === 'Kim Other' && f.kids[0].flow)).toBe(true);
    expect(M.loose).toEqual([1]);
  });
  it('rev 37: a clash row is its own row, never "differs" on the family (its form matches)', () => {
    const M = F._hubModel({ ...src, mis: [{ personId: P(2), diffs: [], bothDates: true }] }, CUT('2026-10-23') - 1, CUT, {}, {});
    expect(M.loose).toEqual([0]);
    expect(M.fams.flatMap((f: any) => f.kids).every((c: any) => !c.mis)).toBe(true);
  });
  it('rev 37: a declined person\'s clash row still shows (their profile is wrong either way); an ordinary mismatch stays hidden', () => {
    const lists = { 'intake|2026-10-16': { date: '2026-10-16', rows: [irow({ n: 1, title: 'Jo Sample', personId: P(1), declined: true })] } };
    const loose = (m: any) => F._hubModel({ lists, flows: [], mis: [{ personId: P(1), ...m }] }, 0, CUT, {}, {}).loose;
    expect(loose({ diffs: [], bothDates: true })).toEqual([0]);
    expect(loose({ diffs: [], notReceived: '07/10/2026' })).toEqual([0]);
    expect(loose({ diffs: ['opt-outs'] })).toEqual([]);
  });
});

describe('next step', () => {
  it('one primary action per child', () => {
    expect(F._hubNext({ ...kid({ intake: { date: 'd', row: irow({ status: 'ready' }) } }), stage: 'elvanto' })).toEqual(['save', 'Save to Elvanto']);
    expect(F._hubNext({ ...kid({ intake: { date: 'd', row: irow({ hasText: true }) } }), stage: 'elvanto' })).toEqual(['text', 'Text parent']);
    expect(F._hubNext({ ...kid({ consent: { date: 'd', row: crow({ outcome: 'Contact allowed' }) } }), stage: 'decided' })).toEqual(['consent', 'Mark consent']);
    expect(F._hubNext({ ...kid({ flow: flow({ notReceivedOk: true }) }), stage: 'decided' })).toEqual(['mark', 'Mark not received']);
    expect(F._hubNext({ ...kid({ mis: { row: {}, i: 0 } }), stage: 'done' })).toEqual(['fix', 'Make profile match']);
    expect(F._hubNext({ ...kid(), stage: 'consent' })).toBeNull();
  });
});

describe('search per child', () => {
  it('a multi-child form gives one hit per child, found by either name, words in any order', () => {
    const M = { fams: [], loose: [] };
    const forms = [{ name: 'Jo & Bo Sample' }, { name: 'Sample, Kim', formName: '' }];
    expect(F._hubSearch(M, forms, 'bo').forms).toEqual([{ i: 0, name: 'Bo Sample' }]);
    expect(F._hubSearch(M, forms, 'sample').forms.map((h: any) => h.name)).toEqual(['Jo Sample', 'Bo Sample', 'Kim Sample']);
    expect(F._hubSearch(M, forms, 'sample kim').forms).toEqual([{ i: 1, name: 'Kim Sample' }]);
    expect(F._hubSearch(M, forms, '  ')).toBeNull();
  });
});

// Task 10 adds its bulk helpers to LANDING_NAMES (ruling R5).
const LANDING_NAMES = ['_hubSendHtml', 'esc', '_hubFold', '_hubAddDays', '_hubFriday', '_hubStage', '_hubStray', '_hubTexted', '_hubTextNext', '_hubReasons', '_hubNext', '_hubFamilies', '_hubModel', '_hubSearch',
  '_ikAct', '_ikOpenAct', '_ikChip', '_ikReasons', '_ikAnd', '_ikFormName', 'tidyName', '_ikClSplit', '_ikFixText',
  '_hubRows', '_hubM', '_hubNrBtn', '_hubNrRows', '_hubNrWeek', '_hubSnapApply', '_hubChip', '_hubFamRow', '_hubWhy', '_hubSvcLine', '_hubChoiceBtns', '_hubChoicePending', '_hubChoicesFor', '_hubChoiceOn', '_icJs', '_ikClNeeds', '_ikBlkNow', '_ikBlkPid', '_ikClBlocksHtml', '_ikClAllLinked', '_hubDeclBtn', '_hubDeclHtml', '_hubSaveTag', '_hubBodyHtml', '_hubLoneParents', '_hubBulkAt', '_hubBulkN', '_hubBulkHtml', '_hubBulkBtn', '_hubTextAll', '_hubWk', '_hubInWeek', '_lkWeekStart', '_lkAddDays', '_ikClDecl'];
describe('landing', () => {
  const env = (I: any) => loadFns(LANDING_NAMES,
    `${STAGES}\nconst IK_FIX_REASON = {}; const _ikSeenLine = () => ''; const __I = ${JSON.stringify(I)}; const _ik = () => __I; const _ikSt = () => ({});
     const _lk = {}; const _ikLk = (k) => (_lk[k] = _lk[k] || { kind: k, st: 'idle', res: null }); const _ikLkBusy = () => false;
     const _lkSeen = (x) => x; const _lkDay = (x) => x; const icS = () => ''; const _ikFormRowEnd = () => '';
     const _ikClRow = (f, i) => '<div class="unl">' + i + '</div>'; const _ikMisRow = (m, i) => '<div class="mis">' + i + '</div>';
     const _usRows = [{ id: 'u1' }];`, // _siteDay / _siteInstant / _consentCutoff: loadFns brings the real site-time helpers itself
    ['_hubSnapApply', '_hubBodyHtml', '_ikLk']);
  const I = { hub: { lists: { 'intake|2026-10-16': { date: '2026-10-16', rows: [{ key: P(101), status: 'needs-you', title: 'Ava Sample', reason: 'Check the match', outcome: '', hasText: false, personId: null, family: null, actions: [] }] } }, flows: [] }, fixes: {}, hubQ: '', hubWk: 'all' };
  it('Needs action counts families, unlinked forms, loose mismatches and unsent forms; stage groups show counts', () => {
    const F2 = env(I);
    F2._hubSnapApply({ live: true, kinds: { unlinked: { rows: [{ subId: P(5) }], total: 1, takenAt: 't' }, mismatches: { rows: [{ personId: P(77) }], total: 1, takenAt: 't' }, forms: null } });
    const h = F2._hubBodyHtml().replace(/<[^>]*>/g, '');
    expect(h).toContain('Needs action (4)');
    expect(h).toContain('Form in (0)'); // 2 Jan 2027: a family in Needs action is listed once, there
    expect(h.split('Ava Sample')).toHaveLength(2);
    expect(h).toContain('Done (0)');
  });
  it('rev 37: a clash has no week of its own, so it shows in every week view; an ordinary old mismatch does not', () => {
    const F2 = env({ ...I, hubWk: 'cur' }), rows = [{ personId: P(77), submitted: '2026-01-02', diffs: [], bothDates: true }, { personId: P(78), submitted: '2026-01-02', diffs: ['opt-outs'] }];
    F2._hubSnapApply({ live: true, kinds: { mismatches: { rows, total: 2, takenAt: 't' }, forms: null } });
    const h = F2._hubBodyHtml();
    expect(h).toContain('<div class="mis">0</div>'); expect(h).not.toContain('<div class="mis">1</div>');
  });
  it('Needs action is a collapsed details by default (count in the summary), open when remembered', () => {
    const F2 = env(I);
    F2._hubSnapApply({ live: true, kinds: { unlinked: { rows: [{ subId: P(5) }], total: 1, takenAt: 't' }, mismatches: { rows: [], total: 0, takenAt: 't' }, forms: null } });
    expect(F2._hubBodyHtml()).toMatch(/<details class="lk-done" ontoggle="_hubToggle\('need', this.open\)"><summary>Needs action \(\d+\)/);
    const F3 = env({ ...I, hubOpen: { need: true } });
    F3._hubSnapApply({ live: true, kinds: { forms: null } });
    expect(F3._hubBodyHtml()).toContain(`<details class="lk-done" open ontoggle="_hubToggle('need'`);
  });
  it('fallback: a snapshot from an older console is not applied (the caller warms the on-demand lookups)', () => {
    const F2 = env(I);
    expect(F2._hubSnapApply({ live: false, kinds: {} })).toBe(false);
    expect(F2._hubSnapApply(null)).toBe(false);
    expect(F2._ikLk('unlinked').res).toBeNull();
  });
  it('landing top bar: Text all N parents (hub.bulk counts, this week only); none when N = 0', () => {
    const r = { key: P(102), status: 'ready', title: 'Bo Sample', reason: '', outcome: '', hasText: true, personId: P(2), family: null, actions: [{ type: 'intakeSave', status: 'sent' }] };
    const mk = (date: string) => env({ ...I, hub: { lists: { ['intake|' + date]: { date, rows: [r] } }, flows: [], bulk: { text: { [date]: { n: 1, assume: 0 } } } }, hubWk: 'cur' });
    const body = (F2: any) => { F2._hubSnapApply({ live: true, kinds: { forms: null } }); return F2._hubBodyHtml(); };
    expect(body(mk(new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Brisbane' })))).toContain(`onclick="_hubBulkOpen('text', 'cur')">Text all 1 parent</button>`);
    expect(body(mk('2026-01-01'))).not.toContain(`_hubBulkOpen('text', 'cur')`); // the stage group's own button stays as it was
    expect(body(env(I))).not.toContain('Text all');
  });
  it('search shows families and per-child form hits; nothing found says so', () => {
    const F2 = env({ ...I, hubQ: 'zz' });
    F2._hubSnapApply({ live: true, kinds: { forms: { rows: [{ name: 'Jo & Bo Sample' }], total: 1, takenAt: 't' } } });
    expect(F2._hubBodyHtml()).toContain('Nobody matches');
  });
});

describe('Parents to text (25 Dec 2026): on Parent Consent step 1 with no family on the lists, display only', () => {
  const PF = 'Youth - Parent Consent 2026', PAR = P(301);
  const step1 = (o: any = {}) => ({ rowId: P(401), flowId: 'pf', stepId: 'p1', stepOrder: 1, flowName: PF, stepName: '1. Text', personId: PAR, name: 'Sample, Codeman', due: '2026-12-11', dnc: false, ...o });
  const irowP = (o: any = {}) => ({ key: P(102), status: 'ready', title: 'Bo Sample', reason: '', outcome: '', hasText: false, personId: P(2), family: null, parentId: null, actions: [], ...o });
  const body = (o: { flows: any; rows?: any[]; wk?: string; on?: boolean; failed?: string[]; base?: string; bulk?: any; open?: any; noList?: boolean }) => {
    const I2 = { hub: { lists: o.noList ? {} : { 'intake|2026-12-11': { date: '2026-12-11', rows: o.rows || [] } }, flows: o.flows, bulk: o.bulk }, fixes: {}, hubQ: '', hubWk: o.wk || 'cur', hubFailed: o.failed || [], hubOpen: o.open || {} };
    const st = { settings: { ministryConfig: { elvanto: { baseUrl: o.base ?? 'https://your-org.elvanto.com.au/', peopleFlowPrefix: 'Youth - New People 2026', consentFlowPrefix: PF } } } };
    const F2 = loadFns([...LANDING_NAMES, '_lkFlowKind', '_lkFirstStep'],
      `${STAGES}\nvar S = ${JSON.stringify(st)}; const IK_FIX_REASON = {}; const _ikSeenLine = () => ''; const __I = ${JSON.stringify(I2)}; const _ik = () => __I; const _ikSt = () => ({});
       const LINK = { flows: __I.hub.flows || [], fSteps: [{ flowId: 'pf', stepId: 'p1', stepOrder: 1, flowName: '${PF}' }, { flowId: 'pf', stepId: 'p2', stepOrder: 2, flowName: '${PF}' }] };
       const _ikModuleOn = () => ${o.on !== false}; const _lkCapOff = () => false;
       const _ikLk = () => ({ st: 'idle', res: null }); const _ikLkBusy = () => false; const _lkSeen = (x) => x; const _lkDay = (x) => 'day ' + x; const icS = () => ''; const _usRows = [];`, ['_hubBodyHtml']);
    return F2._hubBodyHtml() as string;
  };
  const fold = (h: string) => /<details class="lk-done"[^>]*ontoggle="_hubToggle\('parents'[\s\S]*?<\/details>/.exec(h)?.[0] ?? '';
  it('listed with its count in every week view, closed at first, with name, due date and Open in Elvanto', () => {
    for (const wk of ['cur', 'last', 'all']) {
      const f = fold(body({ flows: [step1()], wk }));
      expect(f).toContain('Parents to text (1)');
      expect(f).toContain('Codeman Sample');
      expect(f).toContain('day 2026-12-11');
      expect(f).toContain(`href="https://your-org.elvanto.com.au/admin/people/person/?id=${PAR}" target="_blank" rel="noopener"`);
      expect(f).not.toContain(' open ');
    }
    expect(fold(body({ flows: [step1()], open: { parents: true } }))).toContain(' open ');
  });
  it('display only: nothing in it opens the step sheet or sends, and no count or Text all changes', () => {
    const o = { rows: [irowP()], bulk: { text: { '2026-12-11': { n: 2, assume: 0 } } }, wk: 'all' };
    const h = body({ ...o, flows: [step1()] }), f = fold(h);
    expect(f).not.toMatch(/onclick|<button/);
    expect(h.replace(f, '')).toBe(body({ ...o, flows: [] }));
  });
  it.each([['ready', {}], ['done', { status: 'done' }], ['needs-you', { status: 'needs-you' }], ['declined', { declined: true }]])('a parent with an intake row (%s) is not listed', (_n, o) => {
    expect(fold(body({ flows: [step1()], rows: [irowP({ parentId: PAR, ...o })] }))).toBe('');
  });
  it('not listed: do not contact, step 2, another flow (last year, New People), no person', () => {
    const no = [step1({ dnc: true }), step1({ stepId: 'p2', stepOrder: 2 }), step1({ flowId: 'old', stepId: 'o1', flowName: 'Youth - Parent Consent 2025' }),
      step1({ flowId: 'np', stepId: 'n1', flowName: 'Youth - New People 2026' }), step1({ personId: null })];
    expect(fold(body({ flows: no }))).toBe('');
  });
  it('no fold: flows not read, New youth & consent off, or an intake list that failed to load (its parents would look missing)', () => {
    expect(fold(body({ flows: null }))).toBe('');
    expect(fold(body({ flows: [step1()], on: false }))).toBe('');
    expect(fold(body({ flows: [step1()], failed: ['intake|2026-12-04'] }))).toBe('');
  });
  it('no fold while the parents on the lists are not known: no intake list here (console off or old), or an open row from before 0078', () => {
    expect(fold(body({ flows: [step1()], noList: true }))).toBe('');
    expect(fold(body({ flows: [step1()], rows: [irowP({ stepsLeft: null })] }))).toBe('');
    expect(fold(body({ flows: [step1()], rows: [irowP({ stepsLeft: null, status: 'done' })] }))).toContain('(1)');
  });
  it('the name is escaped; no link without an https address', () => {
    const f = fold(body({ flows: [step1({ name: '<b>Sample</b>' })], base: 'javascript:x' }));
    expect(f).toContain('&lt;b&gt;');
    expect(f).not.toContain('<b>');
    expect(f).not.toContain('href');
  });
});

describe('final-review fixes', () => {
  it('I2: a snapshot with a null kind is not "applied", so the caller warms the lookup (no false all-clear)', () => {
    const F2 = loadFns(['_hubSnapApply'], `const _ikLk = (k) => (globalThis.__lk = globalThis.__lk || {})[k] || ((globalThis.__lk[k]) = { st: 'idle', res: null }); const _ikLkBusy = () => false;`, ['_hubSnapApply']);
    const k = { rows: [], total: 0, takenAt: 't' };
    expect(F2._hubSnapApply({ live: true, kinds: { unlinked: k, mismatches: k, forms: null } })).toBe(false);
    expect(F2._hubSnapApply({ live: true, kinds: { unlinked: k, mismatches: k, forms: k } })).toBe(true);
  });
  it('I1: the tick/flush reload goes to the hub on the landing and to the family page when one is open', () => {
    const calls: string[] = [];
    (globalThis as any).__calls = calls;
    const mk = (key: any) => loadFns(['_ikReload'], `const __I = { key: ${JSON.stringify(key)} }; const _ik = () => __I; const _ikLoad = () => globalThis.__calls.push('ik'); const _hubLoad = () => globalThis.__calls.push('hub');`, ['_ikReload']);
    mk(null)._ikReload(); mk('flow:abc')._ikReload(); mk('fam-1')._ikReload();
    expect(calls).toEqual(['hub', 'hub', 'ik']);
    expect(HTML).not.toMatch(/S\.page === 'link-intake'\) _ikLoad\(true\)/);
    expect(HTML).not.toMatch(/any && S\.page === 'link-intake'\) _ikLoad\(true\)/);
  });
});

describe('family page', () => {
  const NAMES2 = ['esc', '_hubNextHtml', '_hubStray', '_hubTexted', '_ikTextOpen', '_hubKidMore', '_hubMarkOk', '_hubFriday', '_hubFriAfter', '_hubAddDays', '_hubUnlinkIdx', '_ikTextStep', '_ikIsText', '_ikTodo', '_ikStepText'];
  const mk = (I: any) => loadFns(NAMES2, `const __I = ${JSON.stringify(I)}; const _ik = () => __I; const _ikSt = () => ({}); const icS = () => '';
    const _ikTextBlock = () => ''; const _ikSaveHtml = (det, list, st, label) => '<button>' + label + '</button>';
    let __m = ''; const modal = (h) => { __m = h; }; const _ikSheetHtml = (t) => t;
    const _ikLk = () => ({ res: { rows: [{ subId: 's', linked: { personId: 'p1' } }] } }); const _hubRows = (k) => _ikLk(k).res.rows;`,
    [...NAMES2, '__I']);
  const det = (steps: any[]) => ({ row: { key: 'k1', title: 'Ava Sample' }, detail: { steps }, actions: [] });
  const text = { key: 'complete:parent:x', state: 'todo', text: 'Text', sms: { name: 'Jo Sample', last3: '123' } };
  it('only the parent text left: the one primary button is Text parent; the sheet is an intakeText for that step', () => {
    const F2 = mk({ tab: 'intake', det: det([text]) });
    expect(F2._hubNextHtml(F2.__I.det, null, {})).toContain('Text parent');
    F2._ikTextOpen();
    expect(F2.__I.sheet).toEqual({ type: 'intakeText', key: 'k1', keys: ['complete:parent:x'], one: false });
  });
  it('steps still to save: the primary is Save to Elvanto (Mark consent on a consent row)', () => {
    expect(mk({ tab: 'intake' })._hubNextHtml(det([{ key: 'a', state: 'todo', text: 'Approve' }, text]), null, {})).toContain('Save to Elvanto');
    expect(mk({ tab: 'consent' })._hubNextHtml(det([{ key: 'a', state: 'todo', text: 'Approve' }]), null, {})).toContain('Mark consent');
  });
  it('More: Remove from New People for a step-0 child, Unlink for a console-linked form, Mark not received when it is not the next step', () => {
    const F2 = mk({});
    const h = F2._hubKidMore({ personId: 'p1', flow: { rowId: 'r', notReceivedOk: true, dnc: false }, next: ['consent', 'Mark consent'] });
    expect(h.join('')).toContain('Remove from New People');
    expect(h.join('')).toContain('_ikClUnlink(0)');
    expect(h.join('')).toContain('Mark not received');
  });
});

describe('bulk buttons', () => {
  // task 8: the counts come from the server picker (hub.bulk); the SPA only sums the dates in M.
  const bulk = { save: { d: { n: 1, assume: 0 } }, text: { d: { n: 2, assume: 0 } }, consent: { e: { n: 1, assume: 0 } }, approve: { e: { n: 1, assume: 0 } } };
  const B = loadFns(['esc', '_hubBulkAt', '_hubBulkN', '_hubBulkBtn', '_hubTextAll', '_hubBulkHtml', '_hubInWeek', '_lkWeekStart', '_lkAddDays'], `const _hubNrBtn = () => '', _hubWk = () => 'all', _ik = () => ({ saBusy: false, hub: { bulk: ${JSON.stringify(bulk)} } });`, ['_hubBulkN', '_hubBulkHtml']);
  const M = { fams: [{ kids: [{ intake: { date: 'd', row: {} } }] }, { kids: [{ consent: { date: 'e', row: {} } }] }] };
  it('the counts sum hub.bulk over the dates in M', () => {
    expect(['save', 'text', 'consent', 'approve'].map((k) => B._hubBulkN(M, k))).toEqual([1, 2, 1, 1]);
    expect(B._hubBulkN({ fams: [] }, 'save')).toBe(0);
  });
  it('22 Nov: Record consent shows Approve all beside Save all', () => {
    expect(B._hubBulkHtml('decided', M)).toContain('Approve all 1');
  });
  it('the Add to Elvanto group shows Save all (Text all is the strip above, once); Record consent shows Save all; the others none', () => {
    const h = B._hubBulkHtml('elvanto', M).replace(/<[^>]*>/g, '|');
    expect(h).toContain('Save all 1'); expect(h).not.toContain('Text all');
    expect(B._hubBulkHtml('decided', M)).toContain('Save all 1');
    expect(B._hubBulkHtml('consent', M)).toBe('');
  });
});
describe('stray fix 2026-10-24: a consent form matched to ONE existing student', () => {
  const stray = crow({ key: P(9), personId: P(9), title: 'Kody Dummyton', outcome: '' });
  it('is Record consent at once (before the cut-off too), its one button is Approve to <name>, and Save all leaves it out', () => {
    const c = kid({ name: 'Kody Dummyton', personId: P(9), consent: { date: '2026-10-23', row: stray } });
    expect(F._hubStage(c, CUT('2026-10-23') - 1, CUT, true)).toBe('decided');
    expect(F._hubNext(c)).toEqual(['consent', 'Approve to Kody Dummyton']);
    expect(F._hubStray(crow({ outcome: 'Contact allowed' }))).toBe(false);
    expect(F._hubStray(crow({ status: 'needs-you', reason: 'Unmatched consent form' }))).toBe(false);
  });
});
describe('one way in: Flow steps', () => {
  const mk = (page: string, on: boolean) => loadFns(['_lkHubOwned'], `const S = { page: '${page}' }; const _ikModuleOn = () => ${on};
    const _lkFirstStep = (k) => (k === 'parent' ? { flowId: 'pf', stepId: 'p1' } : null);`, ['_lkHubOwned']);
  it('step 0 and Parent Consent step 1 are the hub\'s on Flow steps; the hub itself and other flows are not', () => {
    const F2 = mk('link-flows', true);
    expect(F2._lkHubOwned({ consentStep: true })).toBe(true);
    expect(F2._lkHubOwned({ flowId: 'pf', stepId: 'p1' })).toBe(true);
    expect(F2._lkHubOwned({ flowId: 'other', stepId: 'x' })).toBe(false);
    expect(mk('link-intake', true)._lkHubOwned({ consentStep: true })).toBe(false); // the hub's own Remove / Mark consent use the sheet
  });
  it('without New youth & consent (module off) step 0 stays completable on Flow steps', () => {
    expect(mk('link-flows', false)._lkHubOwned({ consentStep: true })).toBe(false);
  });
});

describe('Sending X of N (fix round 24 Oct, Task 5)', () => {
  const STG = STAGES, KINDS = HTML.match(/^const IK_LK_KINDS = .*$/m)![0];
  const mkGo = (type: string, outcomes: string[], key: any = null, page = 'link-intake') => {
    const F2 = loadFns(['_ikSaveAllGo', '_ikOutcome'], `
      const S = { page: '${page}' };
      const __I = { key: ${JSON.stringify(key)}, sa: { type: '${type}', items: ${JSON.stringify(outcomes.map((o, i) => ({ key: 'k' + i, title: 'T' + i, payload: { date: 'd', row: 'k' + i } })))} } };
      const _ik = () => __I; const closeModal = () => {}; const _ikQFind = () => null;
      let __n = 0; const _lkUuid = () => 'id' + (__n++);
      const __out = ${JSON.stringify(outcomes)};
      const _ikPost = (items) => Promise.resolve(items.map((it, i) => ({ kind: 'action', id: it.id, outcome: __out[Number(it.id.slice(2))] })));
      const _ikLocal = () => {}; const toast = () => {}; const _ikDraw = () => {}; const _ikLoad = () => {}; const _hubLoad = () => {};`, ['_ikSaveAllGo', '_ik']);
    return F2;
  };
  const body = (hubSend: any) => loadFns(['esc', '_hubBodyHtml', '_hubLoneParents', '_hubSendHtml', '_hubAddDays', '_hubWk', '_hubInWeek', '_lkWeekStart', '_lkAddDays'], `${STG}
    const __I = { hubSend: ${JSON.stringify(hubSend)}, hubQ: '' }; const _ik = () => __I; const _ikSt = () => ({});
    const _hubM = () => ({ fams: [], loose: [], declined: [] }); const _hubRows = () => []; const _hubBulkHtml = () => ''; const _hubBulkBtn = () => ''; const _hubTextAll = () => '';
    const _hubSearch = () => ({ fams: [], forms: [] }); const _hubFamRow = () => ''; const icS = () => '';`, ['_hubBodyHtml', '_ik']);
  it('Save all from the hub records the saved ids; the strip reads "Saving 1 of 3…"; Text all says Sending', async () => {
    const F2 = mkGo('consentSave', ['saved', 'replay', 'saved', 'duplicate']);
    await F2._ikSaveAllGo();
    expect(F2._ik().hubSend).toEqual({ verb: 'Saving', ids: ['id0', 'id1', 'id2'], done: 0 });
    const b = body(F2._ik().hubSend);
    expect(b._hubBodyHtml().startsWith('<div class="strip" role="status">Saving 1 of 3…</div>')).toBe(true);
    const t = mkGo('intakeText', ['saved']);
    await t._ikSaveAllGo();
    expect(t._ik().hubSend.verb).toBe('Sending');
    // not from the hub (a row page) or nothing saved: no strip
    const r = mkGo('consentSave', ['saved'], 'some-row'); await r._ikSaveAllGo(); expect(r._ik().hubSend).toBeUndefined();
    const z = mkGo('consentSave', ['duplicate']); await z._ikSaveAllGo(); expect(z._ik().hubSend).toBeUndefined();
  });
  const poll = (hubSend: any, fresh: string) => loadFns(['_hubSendPoll'], `const __I = { hubSend: ${JSON.stringify(hubSend)} }; const _ikSt = () => (globalThis.__unseen ? null : { console: { lastSeenAt: new Date().toISOString() } }); // L2-SPA CH-B6
    globalThis.__urls = []; const API = { fresh: (u) => { globalThis.__urls.push(u); return ${fresh}; } };`, ['_hubSendPoll', '__I']);
  it('a poll counts final rows from one /link/actions?ids= read; X = done + 1, capped at N', async () => {
    const P2 = poll({ verb: 'Saving', ids: ['a', 'b', 'c'], done: 0 }, `Promise.resolve([{ id: 'a', status: 'sent' }, { id: 'b', status: 'cancelled' }, { id: 'c', status: 'claimed' }])`);
    await P2._hubSendPoll(P2.__I);
    expect((globalThis as any).__urls).toEqual(['/link/actions?ids=a,b,c']);
    expect(P2.__I.hubSend.done).toBe(2);
    expect(body(P2.__I.hubSend)._hubBodyHtml()).toContain('Saving 3 of 3…');
  });
  it('all final: "Done: 3 of 3." once, then the strip clears; a refused or unclear row says why to open it', async () => {
    const P2 = poll({ verb: 'Saving', ids: ['a', 'b', 'c'], done: 0 }, `Promise.resolve([{ id: 'a', status: 'sent' }, { id: 'b', status: 'sent' }, { id: 'c', status: 'sent' }])`);
    await P2._hubSendPoll(P2.__I);
    const b = body(P2.__I.hubSend);
    expect(b._hubBodyHtml()).toContain('<div class="strip" role="status">Done: 3 of 3.</div>');
    expect(b._hubBodyHtml()).not.toContain('role="status"');
    expect(b._ik().hubSend).toBeNull();
    const Q = poll({ verb: 'Saving', ids: ['a', 'b', 'c'], done: 0 }, `Promise.resolve([{ id: 'a', status: 'sent' }, { id: 'b', status: 'refused' }, { id: 'c', status: 'sent' }])`);
    await Q._hubSendPoll(Q.__I);
    expect(body(Q.__I.hubSend)._hubBodyHtml()).toContain('Done: 3 of 3, 1 not saved: open it to see why.');
  });
  it('a failed actions read keeps the last count', async () => {
    const P2 = poll({ verb: 'Saving', ids: ['a', 'b'], done: 1 }, `Promise.reject(new Error('down'))`);
    await P2._hubSendPoll(P2.__I);
    expect(P2.__I.hubSend.done).toBe(1);
  });
  it('a fresh hub (no hubSend) shows no strip; search results never show it', () => {
    expect(body(undefined)._hubBodyHtml()).not.toContain('role="status"');
    const b = body({ verb: 'Saving', ids: ['a'], done: 0 }); b._ik().hubQ = 'zz';
    expect(b._hubBodyHtml()).not.toContain('role="status"');
  });
  it('_ikSchedule stays busy while the batch is open, not once it is done', () => {
    const sch = (hubSend: any) => {
      const F2 = loadFns(['_ikSchedule'], `${KINDS}
        const S = { page: 'link-intake' }; const __I = { resend: {}, hubSend: ${JSON.stringify(hubSend)}, fixPoll: 1 }; const _ik = () => __I;
        const _ikOpenAct = () => false; const _ikLkPoll = () => {}; const _ikFixPoll = () => {};`, ['_ikSchedule', '_ik']);
      F2._ikSchedule();
      const on = !!F2._ik().poll; clearTimeout(F2._ik().poll); return on;
    };
    expect(sch({ verb: 'Saving', ids: ['a', 'b'], done: 1 })).toBe(true);
    expect(sch({ verb: 'Saving', ids: ['a', 'b'], done: 2 })).toBe(false);
    expect(sch(undefined)).toBe(false);
    expect(sch({ verb: 'Saving', ids: ['a', 'b'], done: 1, stale: true })).toBe(false); // review #3: polling stops
  });
  it('L2-SPA CH-B6: console unseen over 10 min = "Still saving — check back later." and the poll stops', async () => {
    const one = `Promise.resolve([{ id: 'a', status: 'sent' }, { id: 'b', status: 'claimed' }])`;
    const P2 = poll({ verb: 'Saving', ids: ['a', 'b'], done: 1 }, one);
    (globalThis as any).__unseen = true; // console never seen
    try { await P2._hubSendPoll(P2.__I); } finally { (globalThis as any).__unseen = false; }
    expect(P2.__I.hubSend.stale).toBe(true);
    expect(body(P2.__I.hubSend)._hubBodyHtml()).toContain('<div class="strip" role="status">Still saving — check back later.</div>');
  });
});

describe('save tag on the landing row (operator 2026-10-24)', () => {
  const T = loadFns(['esc', '_hubSaveTag', '_ikAct', '_ikOpenAct'], '', ['_hubSaveTag']);
  const act = (o: any) => ({ id: 'x', type: 'consentSave', status: 'pending', reason: null, createdAt: '2026-10-24T01:00:00Z', ...o });
  const tag = (actions: any[], intake: any[] = []) => T._hubSaveTag(kid({ consent: { date: 'd', row: crow({ actions }) },
    intake: intake.length ? { date: 'd', row: irow({ actions: intake }) } : null })).replace(/<[^>]*>/g, '').replace(/&#39;/g, "'");
  it("Saving… while queued or claimed, Saved when sent, Didn't save when refused or unclear, nothing with no save", () => {
    expect(tag([act({})])).toBe('Saving…');
    expect(tag([act({ status: 'claimed' })])).toBe('Saving…');
    expect(tag([act({ status: 'sent' })])).toBe('Saved');
    expect(tag([act({ status: 'refused', reason: 'needs-you' })])).toBe("Didn't save");
    expect(tag([act({ status: 'unclear' })])).toBe("Didn't save");
    expect(tag([])).toBe('');
    expect(tag([act({ type: 'intakeAnswer', status: 'pending' })])).toBe(''); // an answer is not a save
  });
  it('the newest save of the child wins across its intake and consent rows', () => {
    expect(tag([act({ status: 'sent' })], [act({ type: 'intakeSave', status: 'refused', createdAt: '2026-10-23T01:00:00Z' })])).toBe('Saved');
    expect(tag([act({ status: 'sent', createdAt: '2026-10-22T01:00:00Z' })], [act({ type: 'intakeText', status: 'pending' })])).toBe('Saving…');
  });
});

// 19 Nov 2026: "England, April Taylor & Marcus, Bella" - April done, Bella's parent text (Sat 14 Nov) is held by the 13 Nov plan.
describe('late-text hold: the app and the console agree which consent week it is', () => {
  const NOW = Date.parse('2026-11-19T17:23:00+10:00'); // Thu, the day of the screenshot
  const cut = (y: string) => Date.parse(y + 'T09:00:00+10:00');
  const lateRow = (o: any = {}) => crow({ key: P(2), title: 'Marcus, Bella', status: 'needs-you', reason: 'Parent texted late (14/11/2026)? Check in Elvanto', textedOn: '2026-11-14', personId: P(2), family: P(9), ...o });
  const src = (extra: any = {}) => ({
    lists: {
      'intake|2026-11-06': { date: '2026-11-06', rows: [irow({ n: 1, title: 'England, April Taylor', personId: P(1), family: P(9) }), irow({ n: 2, title: 'Marcus, Bella', personId: P(2), family: P(9) })] },
      'consent|2026-11-13': { date: '2026-11-13', rows: [crow({ key: P(1), title: 'England, April Taylor', status: 'done', outcome: 'Contact allowed' }), lateRow(extra.row)] },
    },
    flows: extra.flows || [], mis: [],
  });
  it('the texted Friday is the first youth night after the text (Sat 14 Nov -> Fri 20 Nov), whatever the 13 Nov list says', () => {
    expect(F._hubFriAfter('2026-11-14')).toBe('2026-11-20');
    expect(F._hubFriAfter('2026-11-13')).toBe('2026-11-20'); // a text ON the Friday counts for the next one
    const bella = kid({ personId: P(2), consent: { date: '2026-11-13', row: lateRow() } });
    expect(F._hubFriday(bella)).toBe('2026-11-20');
    // a step-0 row that still says 13 Nov (no textedOn sent) does not pull it back
    expect(F._hubFriday(kid({ ...bella, flow: flow({ personId: P(2), consentFriday: '2026-11-13' }) }))).toBe('2026-11-20');
  });
  it('Bella is in Consent week (not Record consent) with no Mark consent offered; April stays Done; the hold reason is shown', () => {
    const M = F._hubModel(src(), NOW, cut, {}, {});
    const fam = M.fams[0];
    expect(fam.kids.map((c: any) => c.stage)).toEqual(['done', 'consent']);
    expect(fam.kids[1].next).toBeNull();
    // 21 Nov (Tom): waiting for its own Friday is not "needs action"
    expect(fam.kids[1].reasons).toEqual([['waiting', 'Parent texted late (14/11/2026)? Check in Elvanto']]);
    expect(fam.needs).toBe(false);
    expect(fam.stage).toBe('consent');
  });
  it('once that Friday has passed and the console still holds it, it needs action again', () => {
    const fam = F._hubModel(src(), cut('2026-11-20') + 1, cut, {}, {}).fams[0];
    expect(fam.kids[1].reasons).toEqual([['hold', 'Parent texted late (14/11/2026)? Check in Elvanto']]);
    expect(fam.needs).toBe(true);
  });
  it('a Done child is never "needs action" because of an old intake hold (Kaity Gray, 21 Nov)', () => {
    const s = { lists: {
      'intake|2026-11-13': { date: '2026-11-13', rows: [irow({ n: 1, status: 'needs-you', reason: 'Same person?', personId: P(1) })] },
      'consent|2026-11-20': { date: '2026-11-20', rows: [crow({ status: 'done', outcome: 'Contact allowed' })] },
    }, flows: [], mis: [] };
    const fam = F._hubModel(s, NOW, cut, {}, {}).fams[0];
    expect(fam.kids[0].stage).toBe('done');
    expect(fam.needs).toBe(false);
  });
  it('...but a Done child with a refused save still needs action (review)', () => {
    const s = { lists: {
      'intake|2026-11-13': { date: '2026-11-13', rows: [irow({ n: 1, status: 'done', personId: P(1), actions: [{ id: 'a1', type: 'intakeSave', status: 'refused', reason: 'x' }] })] },
      'consent|2026-11-20': { date: '2026-11-20', rows: [crow({ status: 'done', outcome: 'Contact allowed' })] },
    }, flows: [], mis: [] };
    const fam = F._hubModel(s, NOW, cut, {}, {}).fams[0];
    expect(fam.kids[0].stage).toBe('done');
    expect(fam.kids[0].reasons.some((r: any) => r[0] === 'refused')).toBe(true);
    expect(fam.needs).toBe(true);
  });
  it('even once Friday has passed, a row the console still holds has no live Mark consent', () => {
    const M = F._hubModel(src(), cut('2026-11-20') + 1, cut, {}, {});
    expect(M.fams[0].kids[1].stage).toBe('decided');
    expect(M.fams[0].kids[1].next).toBeNull();
    const ready = F._hubModel(src({ row: { status: 'ready', reason: '', outcome: 'No reply: assume consent' } }), cut('2026-11-20') + 1, cut, {}, {});
    expect(ready.fams[0].kids[1].next).toEqual(['consent', 'Mark consent']); // a ready row keeps its button
  });
  it('Mark not received (server flag) waits for the same Friday', () => {
    const c = kid({ personId: P(2), consent: { date: '2026-11-13', row: lateRow() }, flow: flow({ personId: P(2), consentFriday: '2026-11-13', notReceivedOk: true }) });
    vi.useFakeTimers(); vi.setSystemTime(NOW); try { expect(F._hubMarkOk(c)).toBe(false); vi.setSystemTime(cut('2026-11-20') + 1); expect(F._hubMarkOk(c)).toBe(true); } finally { vi.useRealTimers(); }
  });
  it('labels: "Last, First Middle" titles read First Middle Last everywhere on the card; the pill uses the given first name only', () => {
    const M = F._hubModel(src(), NOW, cut, {}, {});
    const fam = M.fams[0];
    expect(fam.title).toBe('April Taylor England & Bella Marcus');
    expect(fam.kids.map((c: any) => c.name)).toEqual(['April Taylor England', 'Bella Marcus']);
    expect(fam.kids.map((c: any) => c.name.split(' ')[0])).toEqual(['April', 'Bella']);
  });
});

// Admin handover L3-1 (C4 hub week default, C5 confirm copy, C3 hub late-hold copy).
describe('L3-1 hub week default (C4)', () => {
  const wk = (stored: string | null) => { (globalThis as any).__stored = stored; return loadFns(['_hubWk'], `const __I = {}; const _ik = () => __I; const localStorage = { getItem: () => globalThis.__stored };`)._hubWk(); };
  it("_hubWk() defaults to 'cur'; a stored 'all' or 'last' is kept", () => {
    expect(wk(null)).toBe('cur');
    expect(wk('junk')).toBe('cur');
    expect(wk('all')).toBe('all');
    expect(wk('last')).toBe('last');
    expect(wk('cur')).toBe('cur');
  });
});

describe('L3-1 confirm copy (C5)', () => {
  const W = 'Writes to Elvanto.', U = "Can't be undone from the app.";
  const lines = (h: string) => [...h.matchAll(/<div class="ik-line[^"]*">([\s\S]*?)<\/div>/g)].map((m) => m[1]);
  const base = `var __m = ''; const modal = (h) => { __m = h; }; const closeModal = () => {}; const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const icS = () => ''; const _lkDay = (d) => d; const _ikTagHtml = () => ''; const _ikDTag = () => null; const _ikD26 = () => ''; const _icJs = (x) => JSON.stringify(x);`;
  const IK_UNDO = (HTML.match(/^const IK_UNDO = .*?;/m)?.[0] ?? "");
  it('IK_UNDO is the one shared constant', () => { expect(IK_UNDO).toBe(`const IK_UNDO = "Can't be undone from the app.";`); });
  it('Save all consents and Save all families (bulk confirm)', async () => {
    const go = async (kind: string, items: any[]) => {
      (globalThis as any).__r = { items, skipped: [] };
      const F = loadFns(['_hubBulkOpen'], `${base}${IK_UNDO}\nconst I = { saBusy: false, hub: {}, resend: {} }; const _ik = () => I, _ikDraw = () => {}, _here = () => ({}), _still = () => true, toast = () => {};
        const API = { fresh: () => Promise.resolve(globalThis.__r) }; const _ikSaveAllGo = () => {}, _ikSaveAllGroups = () => '', _ikSkipToast = () => '', _ikSkipLabel = () => ''; const __get = () => __m;`, ['_hubBulkOpen', '__get']);
      await F._hubBulkOpen(kind);
      return lines(F.__get());
    };
    const it2 = [{ key: 'a', title: 'Sample Dummyton' }, { key: 'b', title: 'Ava Dummyton' }];
    expect(await go('consent', it2)).toContain(`${W} Records consent for 2. ${U}`);
    expect(await go('save', it2)).toContain(`${W} ${U}`);
    expect(await go('approve', it2)).toContain(`${W} ${U}`);
    expect((await go('approve', it2)).join('|')).not.toContain('Records consent');
    expect((await go('text', it2)).join('|')).toContain(`${W} Each one sends the consent text`);
    expect(await go('text', it2)).toContain('Texts go out 7 am to 9:30 pm. Later ones wait until 7 am.'); // B3
    expect(await go('save', it2)).not.toContain('Texts go out 7 am to 9:30 pm. Later ones wait until 7 am.');
    expect((await go('text', it2)).join('|')).toContain("They can't be recalled.");
  });
  it('single save sheets: consent says Records consent for 1, family and one step do not', () => {
    const open = (fn: string, I: any) => {
      const F = loadFns(['_ikSheetHtml', fn], `${base}${IK_UNDO}\nconst I = ${JSON.stringify(I)}; const _ik = () => I; const _ikSt = () => ({}); const _ikSaveBlock = () => ''; const _ikTextBlock = () => '';
        const _ikTodo = () => [{ key: 'k1', text: 'Step' }]; const _ikAlone = () => [{ key: 'k1', text: 'Step' }]; const _ikNameChanges = () => []; const _ikTextStep = () => ({ key: 'k1', text: 'T' }); const _ikStepText = () => 'T'; const __get = () => __m;`, [fn, '__get']);
      F[fn](0);
      return lines(F.__get());
    };
    const det = { row: { key: 'r', title: 'Sample Dummyton' }, detail: { outcome: '' } };
    expect(open('_ikSaveOpen', { tab: 'consent', det, list: {} })).toContain(`${W} Records consent for 1. ${U}`);
    expect(open('_ikSaveOpen', { tab: 'intake', det, list: {} })).toContain(`${W} ${U}`);
    expect(open('_ikOneOpen', { tab: 'intake', det, list: {} })).toContain(`${W} ${U}`);
  });
  it('This week sheet Run: consent mode names the consent rows, intake mode does not', () => {
    const sheet = (mode: string) => {
      const F = loadFns(['_cwSheet'], `${base}${IK_UNDO}\nconst I = { cw: { mode: '${mode}', date: '2026-12-04' } }; const _ik = () => I;
        const _cwCounts = () => ({ save: 2, text: 1, record: 3, assume: 1, move: 4, held: 0, holds: {}, unclear: 0, nearPurge: 0 }); const _cwLook = () => []; const _arSheetHtml = () => ''; const __get = () => __m;`, ['_cwSheet', '__get']);
      F._cwSheet();
      return lines(F.__get());
    };
    expect(sheet('consent')).toContain(`${W} Records consent for 4. ${U}`);
    expect(sheet('intake')).toContain(`${W} ${U}`);
    expect(sheet('intake').join('|')).not.toContain('Records consent');
  });
  it('Decline, Approve/Decline in Elvanto and the Inactive choices confirm', async () => {
    const decl = loadFns(['_hubDeclAsk'], `${base}${IK_UNDO}\nconst I = {}; const _ik = () => I; const _hubDeclForm = () => ({ subId: 's', submitted: '2026-12-01' }); const _hubM = () => ({ fams: [] }); const _lkCanRemove = () => false; const _hubDeclAll = () => {}; const __get = () => __m;`, ['_hubDeclAsk', '__get']);
    decl._hubDeclAsk('intake', '2026-12-04', 'k', 'Sample Dummyton');
    expect(lines(decl.__get())).toContain("Cancels this person's waiting saves and parent texts. Undo is under the Declined chip."); // B6
    expect(decl.__get()).not.toContain('Writes to Elvanto');
    for (const dec of ['approve', 'decline']) {
      const blk = loadFns(['_ikBlkOpen'], `${base}${IK_UNDO}\nconst I = {}; const _ik = () => I; const _ikLk = () => ({ res: { rows: [{ subId: 's', name: 'Form', blocks: [{ i: 0, name: 'Sample Dummyton', personId: 'p' }] }] } }); const _ikBlkPid = () => 'p'; const _ikFormName = (n) => n; const __get = () => __m;`, ['_ikBlkOpen', '__get']);
      blk._ikBlkOpen(0, 0, dec);
      expect(lines(blk.__get())).toContain(`${W} ${U}`);
    }
    const ch = loadFns(['_hubChoiceAsk'], `${base}${IK_UNDO}\n${HTML.match(/^const HUB_CHOICE = \{[\s\S]*?^\};$/m)![0]}\nconst I = {}; const _ik = () => I; const API = { fresh: () => Promise.resolve({ detail: { consent: 'x' } }) }; const __get = () => __m;`, ['_hubChoiceAsk', '__get']);
    await ch._hubChoiceAsk('2026-12-04', 'k', 'Sample Dummyton', 'visitor');
    const l = lines(ch.__get());
    expect(l).toHaveLength(3);
    expect(l[2]).toBe(`${W} ${U}`);
    await ch._hubChoiceAsk('2026-12-04', 'k', 'Sample Dummyton', 'addToStep0');
    expect(lines(ch.__get())).toHaveLength(2);
  });
  it('the single Text the parent sheet also says it writes to Elvanto', () => {
    const F = loadFns(['_ikSheetHtml', '_ikTextOpen'], `${base}${IK_UNDO}\nconst I = { det: { row: { key: 'r' }, detail: {} }, list: {} }; const _ik = () => I; const _ikSt = () => ({}); const _ikTextBlock = () => ''; const _ikTextStep = () => ({ key: 'k' }); const _ikStepText = () => 'T'; const __get = () => __m;`, ['_ikTextOpen', '__get']);
    F._ikTextOpen();
    expect(F.__get()).toContain("Writes to Elvanto. Elvanto sends the consent text. It can't be recalled.");
  });
});

describe('L3-1 late hold copy (C3 hub)', () => {
  it("the passed late hold says a late text can't be assumed from the app; the not-passed text is unchanged", () => {
    const mk = (passed: boolean) => loadFns(['_ikHoldReason'], `const IK_VERDICT_HOLDS = []; const _hubLate = () => ({ next: true, passed: ${passed}, fri: '2026-11-20' }); const _lkDay = () => 'Fri 20 Nov';`)._ikHoldReason({ holds: [{ text: 'Parent texted late (14/11/2026)? Check in Elvanto' }] });
    const passed = mk(true);
    expect(passed).toBe("Check Elvanto. A late text can't be assumed from the app.");
    expect(passed).not.toMatch(/console|clears/i);
    expect(mk(false)).toBe('Wait for the Fri 20 Nov check, or look in Elvanto.');
  });
});

describe('every card shows an action or a reason (25 Dec 2026)', () => {
  const FN = [...NAMES, '_hubChip', '_hubSaveTag', '_hubFamRow', '_hubWhy', '_hubFlowCard', '_hubKidNow', '_hubKidMore', '_hubUnlinkIdx', '_hubOffAsk', '_hubOffGo', '_ikFamilyPage',
    '_lkFlowFree', '_lkFlowAct', '_lkStepBlock', '_lkConsentWait', '_lkCanRemove', '_lkCanComplete'];
  const mk = (I: any = {}) => loadFns([...new Set(FN)], `${STAGES}
    const S = { page: 'link-intake', user: { role: 'admin' }, settings: { ministryConfig: { structure: { serviceDayOfWeek: 5, consentCutoff: '09:00' } } } };
    const LK_FLOW_TYPES = ['completeStep', 'removeFromFlowStep'], IK_FIX_REASON = {}, IK_HOLD = {}, LINK = { fres: {} }, __q = [], __modals = [];
    const __I = Object.assign({ head: { consoleLinkRev: 36 }, hub: { flows: [], lists: {} } }, ${JSON.stringify(I)}), _ik = () => __I, _ikSt = () => ({});
    const _lkSeen = (x) => x, _lkDay = (x) => x, icS = () => '', _ikSeenLine = () => '', _hubChoicePending = () => false, _hubSvcLine = () => '', _hubDeclBtn = () => '', _hubChoiceBtns = () => '', _hubRows = () => [];
    const _lkQGet = () => __q, _lkHubOwned = () => false, _lkMemOff = () => false, _lkCapOff = () => false, _lkPeopleFlowFound = () => true, _lkUuid = () => 'new-id';
    const _lkPush = (it) => { __q.push(it); }, closeModal = () => {}, modal = (h) => { __modals.push(h); }, _ikDraw = () => {};
    const _hubStripHtml = () => '', _ikBanner = () => '', _ikAns = () => ({}), _ikFamilyHtml = () => 'FAMILY', _ikConsentHtml = () => 'CONSENT', _ikResultHtml = () => '', progBar = () => '';`,
    [...new Set(FN), '_ik', 'LINK', '__q', '__modals']);
  const text = (h: string) => h.replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
  const NAME = 'Sample <b>Codeman', FRI = '2026-10-23', BEFORE = CUT(FRI) - 1000, AFTER = Date.parse('2026-10-23T09:00:00+10:00');
  const FLOWS: Record<string, any> = { none: null, free: {}, dnc: { dnc: true, consent: 'contact' }, nameDnc: { dnc: true, consent: 'ok' }, consentDone: { consent: 'ok', consentDone: true },
    openAction: { openAction: { id: 'a', type: 'completeStep', status: 'pending' } }, updating: { hold: 'updating' }, withAdmin: { hold: 'withAdmin' }, noDates: { consentFriday: null, due: null } };
  const ROWS: Record<string, any> = { none: null, needs: { status: 'needs-you', reason: 'Check the match' }, ready: { status: 'ready', outcome: 'Contact allowed' }, done: { status: 'done' } };
  const INTAKES: Record<string, any> = { none: null, needs: { status: 'needs-you', reason: '' }, ready: { status: 'ready' }, text: { status: 'done', hasText: true }, done: { status: 'done' } };

  it('every stage, consent row, step-0 state, side of the cut-off and console', () => {
    vi.useFakeTimers();
    try {
      const seen = new Set<string>(), bad: string[] = [];
      for (const rev of [35, 36]) {
        const X = mk({ head: { consoleLinkRev: rev } });
        for (const now of [BEFORE, AFTER]) for (const [ik, i] of Object.entries(INTAKES)) for (const [rk, r] of Object.entries(ROWS)) for (const [fk, f] of Object.entries(FLOWS)) for (const known of [true, false]) {
          if ((!i && !r && !f) || (f && !known)) continue;
          vi.setSystemTime(now);
          X._ik().hub.flows = known ? [] : null;
          const c: any = kid({ name: NAME, intake: i && { date: '2026-10-16', row: irow(i) }, consent: r && { date: FRI, row: crow(r) }, flow: f && flow(f) });
          c.stage = X._hubStage(c, now, () => AFTER, known); c.next = X._hubNext(c); c.reasons = X._hubReasons(c, {}, {});
          seen.add(c.stage);
          const why = X._hubWhy(c), row = X._hubFamRow({ title: 'T', kids: [c, { ...c, name: 'Dummyton' }] }, 0), id = [rev, now === BEFORE ? 'before' : 'after', ik, rk, fk, known, c.stage].join('/');
          if (!c.next && !c.reasons.length && !why && !(c.stage === 'done' && !f)) bad.push(id);
          if (!c.next && !c.reasons.length && why && !text(row).includes(why)) bad.push('row ' + id);
          if (row.includes('<b>')) bad.push('esc ' + id);
          if (f) {
            Object.assign(X._ik(), { hubFam: { kids: [c] }, hubKid: 0 });
            const card = X._hubFlowCard();
            if (card.includes('<b>') || !text(card.split('<details')[0])) bad.push('card ' + id);
            if ((fk === 'dnc' || fk === 'nameDnc') && /Complete step 0|Mark consent/.test(card)) bad.push('dnc completes ' + id);
          }
        }
      }
      expect(bad).toEqual([]);
      expect([...seen].sort()).toEqual(['consent', 'decided', 'done', 'elvanto', 'form']);
    } finally { vi.useRealTimers(); }
  });

  const at = (I: any, f: any, o: any = {}) => {
    const X = mk(I), c: any = kid({ name: NAME, flow: flow(f), stage: 'decided', reasons: [], ...o });
    Object.assign(X._ik(), { hubFam: { kids: [c] }, hubKid: 0 });
    return { X, c };
  };
  it('a parent text already sent: no second Text parent button, and the card says why', () => {
    const sent = { intake: { date: '2026-10-16', row: irow({ status: 'done', hasText: true, actions: [{ id: 't', type: 'intakeText', status: 'sent' }] }) }, stage: 'elvanto' };
    const { X, c } = at({}, {}, sent);
    expect(X._hubNext(c)).toBeNull();
    expect(X._hubWhy(c)).toBe('Text sent. Waiting for the console.');
    c.intake.row.actions[0].status = 'refused';
    expect(X._hubNext(c)).toEqual(['text', 'Text parent']);
  });
  it('do not contact on step 0: one button, one confirm, and never a visitor flag of its own', () => {
    const { X, c } = at({}, { dnc: true, consent: 'all' });
    expect(X._hubNext(c)).toEqual(['off', 'Take off New People']);
    expect(text(X._hubFlowCard())).toContain('Do not contact. Take off New People');
    c.next = X._hubNext(c); expect(text(X._hubFamRow({ title: 'T', kids: [c] }, 0))).toContain('Take off New People'); // the row names it too (IA-6)
    X._hubOffAsk();
    expect(X.__modals[0]).toContain('Take Sample &lt;b&gt;Codeman off New People?');
    expect(text(X.__modals[0])).toContain('Moves them to Visitors in Elvanto if they are New People. They stay do not contact.');
    expect(X.__q).toEqual([]);
    X._hubOffGo(); X._hubOffGo();
    expect(X.__q).toEqual([{ kind: 'action', id: 'new-id', type: 'removeFromFlowStep', payload: { rowId: P(200), flowId: null, stepId: null, personId: P(1) }, note: null, leaderId: null, _f: P(200) }].map((x) => ({ ...x, payload: { ...x.payload, flowId: undefined, stepId: undefined } })));
    expect(X._hubNext(c)).toBeNull();
    expect(text(X._hubFlowCard())).toContain('Waiting for the console.');
    X.__q.length = 0; X.LINK.fres[P(200)] = { type: 'removeFromFlowStep', status: 'refused', detail: 'No <i>contact' }; // refused: the reason, and the button again
    expect(X._hubFlowCard()).toContain('No &lt;i&gt;contact');
    expect(text(X._hubFlowCard())).toContain('Take off New People');
  });
  it('not offered: a console before 36, a name-only do not contact, an open consent row, someone who can be contacted', () => {
    const off = (I: any, f: any, o: any = {}) => { const { X, c } = at(I, f, o); return (X._hubNext(c) || [])[0] === 'off'; };
    expect(off({ head: { consoleLinkRev: 35 } }, { dnc: true, consent: 'contact' })).toBe(false);
    expect(off({ head: null }, { dnc: true, consent: 'contact' })).toBe(false);
    expect(off({}, { dnc: true, consent: 'ok' })).toBe(false);
    expect(off({}, { dnc: true, consent: 'contact' }, { consent: { date: FRI, row: crow({ outcome: 'No contact' }) } })).toBe(false);
    expect(off({}, { dnc: false, consent: 'unknown' })).toBe(false);
  });
  it('consent already on the profile: Complete step 0; when it cannot be sent, why', () => {
    const { X, c } = at({}, { consent: 'ok', consentDone: true });
    expect(X._hubNext(c)).toEqual(['mark', 'Complete step 0']);
    expect(text(X._hubFlowCard())).toContain('Consent is on the profile. Complete step 0');
    c.flow.consent = 'unknown';
    expect(X._hubNext(c)).toBeNull();
    expect(X._hubWhy(c)).toContain('Do the consent check first');
  });
  it('an emptied consent week: the plain reason, and Mark consent once the server takes it', () => {
    vi.useFakeTimers(); vi.setSystemTime(AFTER);
    try {
      const { X, c } = at({}, { consent: 'unknown' }, { intake: { date: '2026-10-16', row: irow() } });
      expect(X._hubNext(c)).toBeNull();
      expect(text(X._hubFlowCard())).toContain('Not in the consent list for 2026-10-23. Tap Refresh.');
      c.flow.notReceivedOk = true;
      expect(X._hubNext(c)).toEqual(['mark', 'Mark not received']);
      expect(text(X._hubFlowCard())).toContain('No consent reply by 2026-10-23.');
    } finally { vi.useRealTimers(); }
  });
  it('a finished form row of someone still on step 0 opens their card, not "Done. Nothing more to save."', () => {
    const { X, c } = at({ key: 'k', tab: 'intake', det: { row: { key: 'k', status: 'done' }, detail: null, actions: [] } }, { consent: 'ok', consentDone: true }, { intake: { date: '2026-10-16', row: irow() } });
    expect(X._ikFamilyPage()).toContain('Complete step 0');
    X._ik().det.detail = {}; expect(X._ikFamilyPage()).toBe('FAMILY');
    X._ik().det = { ...X._ik().det, detail: null, unreadable: true }; expect(X._ikFamilyPage()).toBe('FAMILY');
    X._ik().det.unreadable = false; Object.assign(c, { flow: null, stage: 'done' }); expect(X._ikFamilyPage()).toBe('FAMILY');
  });
});

describe('an old Pending form shows in every week view until dealt with (25 Dec 2026)', () => {
  const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const mk = (hubWk: string) => {
    const X = loadFns(LANDING_NAMES, `${STAGES}
     const IK_FIX_REASON = {}; const _ikSeenLine = () => ''; const __I = { hub: { lists: {}, flows: [] }, fixes: {}, hubQ: '', hubWk: '${hubWk}' }; const _ik = () => __I; const _ikSt = () => ({});
     const _lk = {}; const _ikLk = (k) => (_lk[k] = _lk[k] || { kind: k, st: 'idle', res: null }); const _ikLkBusy = () => false; const _lkSeen = (x) => x; const _lkDay = (x) => x; const icS = () => '';
     const _ikFormRowEnd = () => ''; const _ikClRow = (f, i) => '<div class="unl">' + f.subId + '</div>'; const _ikMisRow = () => ''; const _usRows = [];`, ['_hubSnapApply', '_hubBodyHtml']);
    X._hubSnapApply({ live: true, kinds: { mismatches: { rows: [], total: 0, takenAt: 't' }, forms: null, unlinked: { total: 4, takenAt: 't', rows: [
      { subId: 'old', submitted: day(70) }, { subId: 'mid', submitted: day(30) }, { subId: 'edge', submitted: day(61) }, { subId: 'gone', submitted: day(70), declined: true }] } } });
    const h = X._hubBodyHtml();
    return { ids: [...h.matchAll(/class="unl">(\w+)</g)].map((m: any) => m[1]), n: Number(/Needs action \((\d+)\)/.exec(h)![1]) };
  };
  it('over 63 days: every view and counted; 30 or 61 days: only All; a declined one never', () => {
    expect(mk('cur')).toEqual({ ids: ['old'], n: 1 });
    expect(mk('last')).toEqual({ ids: ['old'], n: 1 });
    expect(mk('all')).toEqual({ ids: ['old', 'mid', 'edge'], n: 3 });
  });
});
