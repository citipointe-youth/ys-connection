// ID Checks list + leader pages (Task 13): pills, empty states, Resume, author-only Edit, two-tap Delete, "Last time",
// the cache bypass and escaping. Real function bodies from public/index.html, stubbed scope.
import { describe, it, expect } from 'vitest';
import { loadIndexHtml, extractFn } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const FNS = ['esc', '_isQO', '_icJs', '_icSectionTitle', '_icSecLabel', '_icGet', '_icListHtml', '_icRows', '_icMergeIa78', '_icOpenLeader', '_icLastTime', '_icEntryBody', '_icNoteGifts', '_icGiftName', '_icGifts', '_icPicksText', '_icGiftGrp', '_icGiftTags', '_icAnswered', '_icHistCard', '_icLeaderHtml', '_icDelete', '_icWaitFlying', '_icDraftKey'];
const CONSTS = ['_IC', '_IC_GROUPS', '_IC_PILL', '_IC_BTN'].map((n) => HTML.match(new RegExp(`^const ${n} = .*$`, 'm'))![0]).join('\n');

function load(env: Record<string, any> = {}) {
  const bands: Record<string, number[]> = { g79: [7, 8, 9], b79: [7, 8, 9], g1012: [10, 11, 12], b1012: [10, 11, 12] };
  const scope = { fmtDay: (v: string) => 'D:' + v, icS: (k: string) => '<i>' + k + '</i>', S: { user: { id: 'u1', role: 'oversight' } },
    quadGrades: (q: string) => bands[q] || [], quadGender: (q: string) => (q[0] === 'g' ? 'female' : q[0] === 'b' ? 'male' : null), ...env };
  const src = FNS.map((n) => extractFn(HTML, n)).join('\n');
  return new Function('__env', `with (__env) { ${CONSTS}\n${src}\n return { ${FNS.join(', ')}, _IC }; }`)(scope) as Record<string, any>;
}
const F = load();

// An overview row (GET /id-checks/overview) and a list row (GET /id-checks).
const ov = (o: Record<string, any> = {}) => ({ id: 'l1', name: 'Sample Dummyton', gender: 'female', grades: [8], groups: ['g79'], ticked: true, lastCheckOn: '2026-10-16', dueOn: '2027-02-15', status: 'onTrack', inProgress: false, ...o });
const row = (o: Record<string, any> = {}) => ({ id: 'l1', name: 'Sample Dummyton', gender: 'female', grades: [8], groups: ['g79'], lastCheckOn: '2026-10-16', dueOn: '2027-02-15', status: 'onTrack', inProgress: null, ...o });
const list = (leaders: any[], cycleStart = '2026-10-01') => ({ leaders, questions: [], rhythm: { cycleStart, intervalMonths: 4 }, today: '2026-10-30' });
/** Paint the list with these overview rows, the group button and the list reply. */
function paint(ovRows: any[], opts: { group?: string; admin?: boolean; listRows?: any[]; cycleStart?: string; f?: Record<string, any> } = {}) {
  const f = opts.f || F;
  f._IC.ov = { leaders: ovRows, rhythm: { cycleStart: '2026-10-01', intervalMonths: 4 }, today: '2026-10-30', viewerQuad: null };
  f._IC.group = opts.group || 'all';
  return f._icListHtml(list(opts.listRows || [], opts.cycleStart ?? '2026-10-01'), !!opts.admin);
}

describe('list page (all leaders)', () => {
  it('the footer explains the lock only when a row is locked, and the old wording is gone', () => {
    for (const admin of [false, true]) {
      const h = paint([ov(), ov({ id: 'b', ticked: false })], { admin });
      expect(h).toContain(admin ? 'Not ticked for you. Tick yourself in Assign leaders.' : 'Notes need a tick. Rows with a lock are not ticked for you.');
      expect(h).not.toContain('Showing leaders ticked for this login.');
      expect(paint([ov()], { admin })).not.toMatch(/Not ticked for you|Rows with a lock/);
    }
  });
  it('M-1: quad oversight with no ticks gets the ask-the-admin text, not the group text', () => {
    const qo = load({ S: { user: { id: 'u1', role: 'oversight', quad: 'g79' } } });
    expect(paint([], { group: 'g79', f: qo })).toContain('No leaders are ticked for you yet. Ask the admin.');
  });
  it('the list body draws no heading of its own (the frame draws the one)', () => {
    expect(paint([ov()])).not.toContain('class="sh"');
  });
  it('one pill per status', () => {
    const want: Record<string, string> = {
      overdue: '<span class="pill bad">Overdue</span>', dueSoon: '<span class="pill warn">Due soon</span>',
      never: '<span class="pill neutral">Never</span>', onTrack: '<span class="pill ok">On track</span>',
    };
    for (const [st, pill] of Object.entries(want)) expect(paint([ov({ status: st })]), st).toContain(pill);
  });
  it('an open check adds In progress; the Last check line shows; no group pill (T11)', () => {
    const h = paint([ov({ status: 'overdue', inProgress: true })]);
    expect(h).toContain('<span class="pill bad">Overdue</span><span class="pill info">In progress</span>');
    expect(paint([ov()])).not.toContain('In progress');
    expect(paint([ov()])).not.toContain('ic-pill');
    expect(paint([ov()])).toContain('Last check D:2026-10-16 · Due D:2027-02-15');
    expect(paint([ov({ lastCheckOn: null, status: 'never' })])).toContain('Due now');
    expect(paint([ov({ lastCheckOn: null, status: 'never' })])).not.toContain('Never checked');
    expect(paint([ov({ lastCheckOn: null })])).not.toContain('Last check');
  });
  it('T11: no group pills, no oversight initials, no explainer paragraph', () => {
    const h = paint([ov({ groups: ['g79', 'g1012'] })]);
    expect(h).not.toMatch(/ic-pill|ic-chip|>JG<|>SG</);
    expect(h).not.toContain('Private catch-up');
  });
  it('ticked row opens; unticked row is aria-disabled with a lock', () => {
    const h = paint([ov({ id: 'a', name: 'Ticked Sample' }), ov({ id: 'b', name: 'Locked Sample', ticked: false })]);
    const [t, l] = h.split('<div class="card rc').slice(1);
    expect(t).not.toContain('aria-disabled');
    expect(t).not.toContain('ic-lock');
    expect(l).toContain('aria-disabled="true"');
    expect(l).toContain('ic-lock');
    expect(l).toContain('onclick="_icOpenLeader(&quot;b&quot;)"'); // still fires the toast
    expect(l).not.toContain("go('idcheck-leader')");
  });
  it('name uses the ellipsis class (60 characters never wrap)', () => {
    expect(paint([ov({ name: 'W'.repeat(60) })])).toContain('class="lk-nm rc-go ic-nm"');
  });
  it('group filter keeps only matching rows; a leader with no groups shows only under All', () => {
    const rows = [ov({ id: 'a', name: 'Aaa', groups: ['g79'] }), ov({ id: 'b', name: 'Bbb', groups: ['b1012'] }), ov({ id: 'c', name: 'Ccc', groups: [] }), ov({ id: 'd', name: 'Ddd', groups: ['g79', 'g1012'] })];
    const names = (g: string) => [...paint(rows, { group: g }).matchAll(/>(?:<span class="ic-lock"[^>]*>[^<]*<\/span> )?([ABCD]{1}[a-z]{2})<\/button>/g)].map((m) => m[1]);
    expect(names('all')).toEqual(['Aaa', 'Bbb', 'Ccc', 'Ddd']);
    expect(names('g79')).toEqual(['Aaa', 'Ddd']);
    expect(names('g1012')).toEqual(['Ddd']);
    expect(names('b79')).toEqual([]);
  });
  it('empty roster: a plain card, never undefined or NaN', () => {
    expect(paint([], { admin: true })).toContain('No leaders yet.');
    expect(paint([])).toContain('No leaders are ticked for you yet. Ask the admin.');
    expect(paint([ov({ groups: ['b79'] })], { group: 'g79' })).toContain('No leaders in this group.');
    for (const h of [paint([]), paint([ov()], { cycleStart: '' })]) { expect(h).not.toContain('undefined'); expect(h).not.toContain('NaN'); }
  });
  it('Assign leaders only for an admin', () => {
    expect(paint([ov()], { admin: false })).not.toContain('Assign leaders');
    expect(paint([ov()], { admin: true })).toMatch(/onclick="go\('idcheck-grid'\)">Assign leaders</);
  });
  it('no start date: a plain note for oversight, a Set the start date button for admin', () => {
    expect(paint([ov()], { cycleStart: '' })).toContain('No start date is set yet, so due dates count from each last check.');
    expect(paint([ov()], { cycleStart: '' })).not.toContain('_icSetStart');
    expect(paint([ov()], { cycleStart: '', admin: true })).toContain('onclick="_icSetStart()">Set the start date<');
    expect(paint([ov()], { admin: true })).not.toContain('start date');
  });
});

describe('IA-78 merge', () => {
  it('appends exactly the list leader missing from the overview, ticked, with its own group pill', () => {
    const merged = F._icMergeIa78([ov({ id: 'a' })], [row({ id: 'a' }), row({ id: 'z', name: 'Snr Sample', gender: 'male', grades: [11], groups: ['b1012'], status: 'overdue', inProgress: { entryId: 'e', authorName: 'x', mine: true } })]);
    expect(merged.map((r: any) => r.id)).toEqual(['a', 'z']);
    expect(merged[1]).toMatchObject({ id: 'z', ticked: true, groups: ['b1012'], status: 'overdue', inProgress: true, ia78: true });
    expect(F._icMergeIa78([ov({ id: 'a' })], [row({ id: 'a' })])).toHaveLength(1);
  });
  it('the merged row shows on the ID Checks tab even though the quad oversight group is another group', () => {
    const h = paint([ov({ id: 'a', groups: ['g79'] })], { group: 'g79', listRows: [row({ id: 'z', name: 'Snr Sample', gender: 'male', grades: [11], groups: ['b1012'] })] });
    expect(h).toContain('Snr Sample');
    expect(h).not.toContain('ic-pill');
  });
  it('a leader with no gender or grades gets no group pill', () => {
    expect(F._icMergeIa78([], [row({ id: 'n', gender: null, grades: [], groups: [] })])[0].groups).toEqual([]);
  });
});

describe('_icOpenLeader', () => {
  const run = (rows: any[], id: string) => {
    const toasts: string[] = [], gos: string[] = [], calls: string[] = [];
    const f = load({ toast: (m: string) => toasts.push(m), go: (p: string) => gos.push(p), API: { get: (p: string) => { calls.push(p); return Promise.resolve({}); } } });
    f._IC.ov = { leaders: rows }; f._IC.data = list([]); f._IC.group = 'all';
    f._icOpenLeader(id);
    return { toasts, gos, calls, f };
  };
  it('a locked row toasts the exact text and makes no call and no navigation', () => {
    const r = run([ov({ id: 'b', ticked: false })], 'b');
    expect(r.toasts).toEqual(['Notes need a tick for you. Ask the admin.']);
    expect(r.gos).toEqual([]);
    expect(r.calls).toEqual([]);
    expect(r.f._IC.leaderId).toBeNull();
  });
  it('the admin is told to tick themselves, still no call and no navigation', () => {
    const f = load({ S: { user: { id: 'u1', role: 'admin' } }, toast: (m: string) => toasts.push(m), go: (p: string) => gos.push(p) });
    const toasts: string[] = [], gos: string[] = [];
    f._IC.ov = { leaders: [ov({ id: 'b', ticked: false })] }; f._IC.data = list([]); f._IC.group = 'all';
    f._icOpenLeader('b');
    expect(toasts).toEqual(['Not ticked for you. Tick yourself in Assign leaders.']);
    expect(gos).toEqual([]);
  });
  it('an id missing from the rows is treated as locked (fails closed)', () => {
    const r = run([ov({ id: 'a' })], 'nope');
    expect(r.toasts).toEqual(['Notes need a tick for you. Ask the admin.']);
    expect(r.gos).toEqual([]);
    expect(r.f._IC.leaderId).toBeNull();
  });
  it('a ticked row opens the leader page', () => {
    const r = run([ov({ id: 'a' })], 'a');
    expect(r.toasts).toEqual([]);
    expect(r.gos).toEqual(['idcheck-leader']);
    expect(r.f._IC.leaderId).toBe('a');
  });
});

const chk = (o: Record<string, any> = {}) => ({ id: 'c1', leaderId: 'l1', leaderName: 'Sample Dummyton', kind: 'check', heldOn: '2026-10-20', finished: false, authorId: 'u1', authorName: 'Ova Sight', mine: true, content: { answers: {}, nextTime: '' }, createdAt: '', updatedAt: '2026-10-20T01:00:00Z', ...o });
const leaderData = (entries: any[]) => ({
  leader: { id: 'l1', name: 'Sample Dummyton' }, entries,
  questions: [{ key: 'faith', title: 'FAITH', subtitle: 'their walk with God', questions: [{ key: 'faith01', text: 'How is it going?' }] }],
});

describe('leader page', () => {
  it('Start ID check with no own unfinished check; Resume opens the own one', () => {
    const start = F._icLeaderHtml(leaderData([chk({ finished: true })]), 'u1');
    expect(start).toContain(`onclick="_icNew('check')">Start ID check<`);
    const resume = F._icLeaderHtml(leaderData([chk({ id: 'c2' }), chk({ finished: true })]), 'u1');
    expect(resume).toContain(`onclick="_icEdit(&quot;c2&quot;)">Resume ID check<`);
    // someone else's unfinished check is not a Resume for me
    const other = F._icLeaderHtml(leaderData([chk({ mine: false, authorId: 'u2', authorName: 'Codeman' })]), 'u1');
    expect(other).toContain('Start ID check');
    expect(other).toContain('In progress (Codeman)');
  });
  it('Add note and Export, no safeguarding line', () => {
    const h = F._icLeaderHtml(leaderData([]), 'u1');
    expect(h).toContain(`onclick="_icNew('note')">Add note<`);
    expect(h).toContain(`onclick="_icExportOpen(&quot;l1&quot;)">Export<`);
    expect(h).not.toContain('safeguarding policy');
  });
  it('Edit only on own entries; Delete on every entry', () => {
    const h = F._icLeaderHtml(leaderData([chk({ id: 'mine1' }), chk({ id: 'theirs1', mine: false, authorId: 'u2', authorName: 'Codeman' })]), 'u1');
    expect(h).toContain(`_icEdit(&quot;mine1&quot;)`);
    expect(h).not.toContain(`_icEdit(&quot;theirs1&quot;)`);
    expect(h).toContain(`_icDelete(&quot;mine1&quot;)`);
    expect(h).toContain(`_icDelete(&quot;theirs1&quot;)`);
  });
  it('the previous finished check in full, next-time notes first; history in the given (newest first) order with kind words', () => {
    const fin = chk({ id: 'f1', finished: true, heldOn: '2026-09-01', content: { answers: { faith01: { asked: true, note: 'Going well' } }, nextTime: 'Ask about camp' } });
    const note = chk({ id: 'n1', kind: 'note', heldOn: '2026-10-25', content: { text: 'Quick word' } });
    const h = F._icLeaderHtml(leaderData([note, fin]), 'u1');
    const top = h.slice(h.indexOf('Last finished check'), h.indexOf('History'));
    expect(top).toContain('D:2026-09-01');
    expect(top.indexOf('Ask about camp')).toBeLessThan(top.indexOf('Going well'));
    expect(top).toContain('FAITH – their walk with God');
    const hist = h.slice(h.indexOf('History'));
    expect(hist).toContain('D:2026-10-25 · Note');
    expect(hist).not.toContain('D:2026-09-01 · Check'); // the newest finished check shows once, under Last finished check
    expect(top).toContain('class="card rc drop open" id="ic-h-f1"');
    expect(top).toContain('_icDelete(&quot;f1&quot;)');
    expect(hist).toContain('<span class="drop-chev"><i>chevr</i></span>');
    const two = F._icLeaderHtml(leaderData([note, chk({ id: 'f2', finished: true, heldOn: '2026-10-01' }), fin]), 'u1');
    const h2 = two.slice(two.indexOf('History'));
    expect(h2.indexOf('D:2026-10-25 · Note')).toBeLessThan(h2.indexOf('D:2026-09-01 · Check')); // older finished ones stay in History, newest first
    expect(h2).not.toContain('ic-h-f2');
  });
  it('a category comment sits in its own labelled block, not styled as a question', () => {
    const e = chk({ finished: true, content: { answers: {}, nextTime: '', sections: { faith: 'All good' } } });
    const h = F._icEntryBody(e, [{ key: 'faith', title: 'FAITH', subtitle: 'their walk with God', questions: [] }]);
    expect(h).toContain('<div class="ic-note"><span class="fl">Faith comments</span>All good</div>');
  });
  it('a question ticked with no note reads Asked', () => {
    const fin = chk({ finished: true, content: { answers: { faith01: { asked: true, note: '' } }, nextTime: '' } });
    expect(F._icEntryBody(fin, leaderData([]).questions)).toContain('>Asked<');
  });
});

describe('_icLastTime', () => {
  const ans = (a: any) => ({ answers: { faith01: a }, nextTime: '' });
  it('picks the newest other check where the key was asked or noted, finished or not', () => {
    const es = [
      chk({ id: 'old', heldOn: '2026-01-01', finished: true, content: ans({ asked: false, note: 'old note' }) }),
      chk({ id: 'mid', heldOn: '2026-05-01', finished: false, content: ans({ asked: true, note: '' }) }),
      chk({ id: 'cur', heldOn: '2026-10-01', content: ans({ asked: true, note: 'current' }) }),
    ];
    expect(F._icLastTime(es, 'cur', 'faith01')).toEqual({ on: '2026-05-01', note: '', asked: true, picks: [] });
  });
  it('skips the current entry, notes, and an answer that is neither ticked nor noted; null when none', () => {
    const es = [
      chk({ id: 'cur', heldOn: '2026-10-01', content: ans({ asked: true, note: 'x' }) }),
      chk({ id: 'blank', heldOn: '2026-09-01', content: ans({ asked: false, note: '   ' }) }),
      chk({ id: 'n', kind: 'note', heldOn: '2026-09-15', content: { text: 'faith01' } }),
    ];
    expect(F._icLastTime(es, 'cur', 'faith01')).toBeNull();
    expect(F._icLastTime([], 'cur', 'faith01')).toBeNull();
    es.push(chk({ id: 'ok', heldOn: '2026-08-01', content: ans({ asked: false, note: 'kept' }) }));
    expect(F._icLastTime(es, 'cur', 'faith01')).toEqual({ on: '2026-08-01', note: 'kept', asked: false, picks: [] });
    es.unshift(chk({ id: 'pk', heldOn: '2026-09-15', content: ans({ asked: false, note: '', picks: ['helps'] }) }));
    expect(F._icLastTime(es, 'cur', 'faith01')).toEqual({ on: '2026-09-15', note: '', asked: false, picks: ['helps'] }); // a picks-only answer counts
  });
});

describe('read view shows picks as tags above the note (A7)', () => {
  const qs = [{ key: 'gifts', title: 'GIFTS', subtitle: '', questions: [{ key: 'gifts01', text: 'Primary?', picks: true }] }];
  const gifts = [{ key: 'helps', name: 'Helps / serving', group: 'love' }];
  const body = (a: any) => { F._IC.data = { gifts }; return F._icEntryBody(chk({ finished: true, content: { answers: { gifts01: a }, nextTime: '' } }), qs); };
  it('picks as tags, Asked only when neither picks nor note', () => {
    const h = body({ asked: true, note: '', picks: ['helps', 'gone'] });
    expect(h).toContain('<span class="ic-gp-t ic-t-love">Helps / serving</span>');
    expect(h).toContain('<span class="ic-gp-t ic-t-other">gone</span>');
    expect(h).not.toContain('>Asked<');
    expect(body({ asked: true, note: '' })).toContain('>Asked<');
    expect(body({ asked: false, note: '', picks: ['helps'] })).toContain('Helps / serving'); // picks alone make it answered
    expect(body({ asked: true, note: 'A note', picks: ['helps'] })).toContain('A note');
  });
  it('a gift name with markup is escaped', () => {
    F._IC.data = { gifts: [{ key: 'helps', name: '<b>x</b>', group: 'love' }] };
    const h = F._icEntryBody(chk({ finished: true, content: { answers: { gifts01: { asked: true, note: '', picks: ['helps'] } }, nextTime: '' } }), qs);
    expect(h).not.toContain('<b>x</b>');
    expect(h).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
});

describe('_icGet never serves the 30 s cache', () => {
  it('with a primed Cache entry for /id-checks it still calls the network', async () => {
    const start = HTML.indexOf('const Cache = (() => {');
    const Cache = new Function(`${HTML.slice(start, HTML.indexOf('})();', start) + 5)}\nreturn Cache;`)();
    Cache.set('/id-checks', { stale: true });
    const net: string[] = [];
    const API = { get: (p: string) => { const c = Cache.get(p); if (c !== null) return Promise.resolve(c); net.push(p); return Promise.resolve({ fresh: true }); } };
    const f = load({ Cache, API });
    expect(await f._icGet('/id-checks')).toEqual({ fresh: true });
    expect(net).toEqual(['/id-checks']);
  });
});

describe('two-tap Delete', () => {
  it('the first tap arms "Delete for good?", the second deletes and drops the local draft', async () => {
    const btn: any = { dataset: {}, textContent: 'Delete', disabled: false };
    const dels: string[] = [], removed: string[] = [];
    const f = load({
      document: { getElementById: () => btn }, API: { del: (p: string) => { dels.push(p); return Promise.resolve({}); } },
      localStorage: { removeItem: (k: string) => removed.push(k) }, toast: () => {}, renderIdCheckLeader: () => {},
    });
    await f._icDelete('c1');
    expect(btn.textContent).toBe('Delete for good?');
    expect(dels).toEqual([]);
    await f._icDelete('c1');
    expect(dels).toEqual(['/id-checks/entries/c1']);
    expect(removed).toEqual(['ysc.ic.u1.c1']);
  });
});

describe('escaping', () => {
  it('every name in the output goes through esc()', () => {
    const bad = '<b>x</b>';
    const outs = [
      (F._IC.ov = { leaders: [ov({ name: bad })] }, F._IC.group = 'all', F._icListHtml(list([]), false)),
      F._icLeaderHtml({ ...leaderData([chk({ authorName: bad, mine: false, authorId: 'u2', content: { answers: { faith01: { asked: true, note: bad } }, nextTime: bad } }), chk({ id: 'n', kind: 'note', content: { text: bad } })]), leader: { id: 'l1', name: bad } }, 'u1'),
    ];
    for (const h of outs) { expect(h).not.toContain(bad); expect(h).toContain('&lt;b&gt;x&lt;/b&gt;'); }
  });
});

describe('Delete waits for an in-flight save', () => {
  it('the delete request goes out only after the flying save settles', async () => {
    const btn: any = { dataset: { armed: '1' }, textContent: '', disabled: false };
    const order: string[] = [];
    const f = load({
      document: { getElementById: () => btn }, API: { del: () => { order.push('del'); return Promise.resolve({}); } },
      localStorage: { removeItem: () => {} }, toast: () => {}, renderIdCheckLeader: () => {},
    });
    f._IC.flying.c1 = new Promise<void>((r) => setTimeout(() => { order.push('save'); r(); }, 20));
    await f._icDelete('c1');
    expect(order).toEqual(['save', 'del']);
  });
});
