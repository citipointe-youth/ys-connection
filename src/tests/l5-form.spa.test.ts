// L5 T18: New person form order, "Grade and gender first" early mode, missing-field marks (CI-Q5, CI-Q6, CI-?1, CI-?3,
// WD-?3, BK-Q5, Y-?4, G1-2). Runs the REAL functions from index.html against a small fake DOM.
import { describe, it, expect } from 'vitest';
import { extractFn, loadIndexHtml, SITE_TIME_SRC, withPlain } from './helpers/extract-fn';

const html = loadIndexHtml();
const FNS = ['_nyModeOf', '_nyMode', '_nyOn', '_nyEarlyOn', '_nyEarlyCheck', '_nyEarlyFire', '_nyEarlyDiscard', '_nyInput', '_nyMarkMissing',
  '_nyDobMask', '_nyDobIso', '_nyDobShow', '_nyDobError', '_nyToday', '_nyDobProblem', '_nyHost', '_nyHostHtml', '_nyHostDraw', '_nyPickHost',
  '_nyMessage', '_nyErrorText', 'toAuMobile', 'tidyName', '_nyFieldMsgs', '_nyRaw', '_nyShowMsgs', '_nyRead', 'nySend', 'nyReset', 'nyOpen',
  'nyBack', 'nySibling', 'renderNewYouth'];
const FIELDS = ['firstName', 'lastName', 'dob', 'gender', 'grade', 'school', 'mobile', 'parentFirst', 'parentLast', 'parentMobile', 'parentGender',
  'street', 'suburb', 'state', 'postcode', 'medicalNotes'];
const FULL: Record<string, string> = { firstName: 'Avery', lastName: 'Sample', dob: '01/01/2012', gender: 'f', grade: '8', school: 'S',
  mobile: '0412345678', parentFirst: 'Pat', parentLast: 'Sample', parentMobile: '0498765432' };

function el(id: string) {
  const attrs: Record<string, string> = {}, cls = new Set<string>();
  return { id, value: '', textContent: '', focused: 0, scrolled: 0, inert: true, style: {} as any, attrs, cls,
    setAttribute(k: string, v: string) { attrs[k] = v; }, getAttribute(k: string) { return attrs[k] ?? null; },
    focus() { this.focused++; }, scrollIntoView() { this.scrolled++; },
    classList: { remove: (c: string) => cls.delete(c), add: (c: string) => cls.add(c), contains: (c: string) => cls.has(c) } };
}
function harness(opts: { early?: boolean; fine?: boolean; post?: (p: string, b: any) => Promise<any> } = {}) {
  const S: any = { user: { id: 'u1', role: 'admin' }, page: 'new-youth',
    settings: { ministryConfig: { modules: { newYouthForms: 'on', newPersonEarly: opts.early ? 'on' : 'off' } } } };
  const els: Record<string, any> = {};
  for (const f of FIELDS) { els['ny-' + f] = el('ny-' + f); els['ny-' + f + '-err'] = el('ny-' + f + '-err'); }
  els['ny-send'] = Object.assign(el('ny-send'), { disabled: false, isConnected: true });
  const rest = [el('r1'), el('r2')]; rest.forEach((r) => r.cls.add('ny-early-off'));
  const posts: Array<[string, any]> = [], dels: string[] = [], sets: Array<[string, string]> = [], pages: string[] = [], toasts: string[] = [], cacheDel: string[] = [];
  const doc = {
    getElementById: (id: string) => els[id] ?? null,
    querySelector: (q: string) => (q === '[aria-invalid="true"]' ? Object.values(els).find((e: any) => e.attrs['aria-invalid'] === 'true') ?? null : null),
    querySelectorAll: (q: string) => (q === '.ny-rest' ? rest : []),
  };
  const API = {
    post: (p: string, b: any) => { posts.push([p, b]); return opts.post ? opts.post(p, b) : Promise.resolve({ student: 'sent', parent: 'sent' }); },
    del: (p: string) => { dels.push(p); return Promise.resolve({ ok: true }); },
  };
  const store: Record<string, string> = {};
  const ls = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { sets.push([k, v]); store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };
  const factory = new Function('S', 'API', 'toast', 'document', 'localStorage', 'setApp', 'shell', 'esc', 'go', 'window', 'NY_ALLERGIES',
    'NY_CONDITIONS', 'getMyLeaderId', '_lkMyName', '_lkIamPick', '_gradeList', 'NY_ERR_IDS', '_lkUuid', 'Cache', 'matchMedia',
    `var toastErr = toast; let NY = { keep: null, sibling: false, sending: false, result: null, last: null, error: null, unknown: false };
    ${SITE_TIME_SRC}
    ${withPlain(FNS.map((n) => extractFn(html, n)).join('\n'))}
    return { ${FNS.join(', ')}, get NY() { return NY; }, set NY(v) { NY = v; } };`);
  let n = 0;
  const h = factory(S, API, (m: string) => toasts.push(m), doc, ls, (x: string) => pages.push(x), (x: string) => x, (x: any) => String(x),
    (p: string) => { S.page = p; }, { scrollTo() {} }, [], [], () => 'L1', () => 'Host', () => {}, () => [7, 8, 9, 10, 11, 12],
    ['mobile', 'parentMobile', 'postcode', 'parentFirst', 'parentLast'], () => '00000000-0000-4000-8000-00000000000' + (++n),
    { del: (k: string) => cacheDel.push(k) }, () => ({ matches: !!opts.fine }));
  const fill = (v: Record<string, string>) => { for (const [k, x] of Object.entries(v)) els['ny-' + k].value = x; };
  return { h, S, els, rest, posts, dels, sets, store, pages, toasts, cacheDel, fill, last: () => pages[pages.length - 1] ?? '' };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('L5 T18 CI-Q6 field order', () => {
  it('First name, Gender, Grade come first on the student card', () => {
    const t = harness(); t.h.renderNewYouth();
    const o = t.last(), at = (id: string) => o.indexOf(`id="ny-${id}"`);
    expect(at('firstName')).toBeGreaterThan(-1);
    expect(at('firstName')).toBeLessThan(at('gender'));
    expect(at('gender')).toBeLessThan(at('grade'));
    expect(at('grade')).toBeLessThan(at('lastName'));
    expect(at('grade')).toBeLessThan(at('dob'));
  });
});

describe('L5 T18 G1-2 early mode', () => {
  it('off: nothing greyed', () => {
    const t = harness(); t.h.renderNewYouth();
    expect(t.last()).not.toContain('ny-early-off');
  });
  it('on: the rest is greyed and inert until the three are valid', () => {
    const t = harness({ early: true }); t.h.renderNewYouth();
    const o = t.last();
    expect(o.match(/class="ny-rest ny-early-off" inert/g)?.length).toBe(2); // the rest of the student card, then parent + Send
    expect(o.indexOf('ny-early-off')).toBeGreaterThan(o.indexOf('id="ny-grade"'));
  });
  it('one POST once first name, gender and grade are in; a second edit sends no second POST', async () => {
    const t = harness({ early: true });
    t.fill({ gender: 'f', grade: '8' }); t.h._nyInput();
    expect(t.posts).toHaveLength(0); // CI-?1: the first name is in the leaders' notice, so it is needed too
    t.fill({ firstName: 'avery' }); t.h._nyInput();
    expect(t.posts).toEqual([['/intake/new-people', { requestId: t.h.NY.reqId, firstName: 'Avery', grade: 8, gender: 'f' }]]);
    expect(t.rest.every((r) => !r.cls.has('ny-early-off') && r.inert === false)).toBe(true);
    t.fill({ firstName: 'Averyl' }); t.h._nyInput();
    expect(t.posts).toHaveLength(1);
  });
  it('off: typing never posts', () => {
    const t = harness(); t.fill(FULL); t.h._nyInput();
    expect(t.posts).toHaveLength(0);
  });
  it('a failed early post still un-greys and keeps the id for the Send', async () => {
    const t = harness({ early: true, post: () => Promise.reject(new Error('x')) });
    t.fill({ firstName: 'Avery', gender: 'm', grade: '9' }); t.h._nyInput(); await tick();
    expect(t.rest.every((r) => !r.cls.has('ny-early-off'))).toBe(true);
    expect(t.h.NY.reqId).toMatch(/^0{8}-/);
  });
  it('a re-drawn form with a live early id is not greyed', () => {
    const t = harness({ early: true }); t.h.NY.reqId = 'x'; t.h.renderNewYouth();
    expect(t.last()).not.toContain('ny-early-off');
  });
});

describe('L5 T18 Send and the early id', () => {
  it('nySend uses NY.reqId, and clears it on success', async () => {
    const t = harness(); t.fill(FULL); t.h.NY.reqId = '11111111-1111-4111-8111-111111111111';
    await t.h.nySend({ preventDefault() {} });
    const send = t.posts.find(([p]) => p === '/intake/new-youth')!;
    expect(send[1].requestId).toBe('11111111-1111-4111-8111-111111111111');
    expect(t.h.NY.reqId).toBeNull();
  });
  it('CI-X1: after a Send the door re-reads the new-people summary', async () => {
    const t = harness(); t.fill(FULL);
    await t.h.nySend({ preventDefault() {} });
    expect(t.cacheDel).toContain('/intake/new-people');
  });
  it('nyReset with a live early id sends DELETE; after a success it does not', async () => {
    const t = harness(); t.h.NY.reqId = 'abc';
    t.h.nyReset();
    expect(t.dels).toEqual(['/intake/new-people/abc']);
    expect(t.h.NY.reqId).toBeFalsy();
    const u = harness(); u.fill(FULL); u.h.NY.reqId = 'def';
    await u.h.nySend({ preventDefault() {} });
    u.h.nyReset();
    expect(u.dels).toEqual([]);
  });
});

describe('L5 T18 CI-Q5 missing fields', () => {
  it('every missing field is marked, the first is scrolled to and focused on a fine pointer', async () => {
    const t = harness({ fine: true }); t.fill({ firstName: 'Avery', gender: 'f', school: 'S' });
    await t.h.nySend({ preventDefault() {} });
    expect(t.posts).toHaveLength(0);
    for (const f of ['lastName', 'dob', 'grade', 'mobile', 'parentFirst', 'parentLast', 'parentMobile']) expect(t.els['ny-' + f].attrs['aria-invalid']).toBe('true');
    for (const f of ['firstName', 'gender', 'school']) expect(t.els['ny-' + f].attrs['aria-invalid']).not.toBe('true');
    expect(t.els['ny-lastName-err'].textContent).toBe('Add the last name.');
    expect(t.els['ny-grade'].scrolled).toBe(1); // N1: the first missing in form order
    expect(t.els['ny-grade'].focused).toBe(1);
  });
  it('coarse pointer: scrolled, not focused (no keyboard pop)', async () => {
    const t = harness(); t.fill({ firstName: 'Avery' });
    await t.h.nySend({ preventDefault() {} });
    expect(t.els['ny-gender'].scrolled).toBe(1);
    expect(t.els['ny-gender'].focused).toBe(0);
  });
  it('typing in a marked field clears its mark', () => {
    const t = harness(); t.els['ny-lastName'].attrs['aria-invalid'] = 'true'; t.els['ny-lastName-err'].textContent = 'Add the last name.';
    t.fill({ lastName: 'S' }); t.h._nyInput({ target: t.els['ny-lastName'] });
    expect(t.els['ny-lastName'].attrs['aria-invalid']).toBe('false');
    expect(t.els['ny-lastName-err'].textContent).toBe('');
  });
});

describe('L5 T18 BK-Q5 the half-typed form', () => {
  it('re-opening keeps what was typed (memory only)', () => {
    const t = harness(); t.fill({ firstName: 'Avery', lastName: 'Sam' }); t.h._nyInput();
    t.h.nyOpen(); t.h.renderNewYouth();
    expect(t.h.NY.keep.firstName).toBe('Avery');
    expect(t.last()).toContain('value="Sam"');
  });
  it('no storage write while typing; the Send writes only the ysc.nyReq marker (C-B9), never the surname or phones', async () => {
    const t = harness({ early: true }); t.fill(FULL); t.h._nyInput();
    expect(t.sets).toHaveLength(0);
    await t.h.nySend({ preventDefault() {} });
    expect(t.sets.every(([k]) => k.startsWith('ysc.nyReq.'))).toBe(true);
    expect(t.sets.map(([, v]) => v).join()).not.toMatch(/Sample|0412|0498/);
  });
});

describe('L5 T18 copy and layout', () => {
  it('CI-?3 C: the parent line is a plain hint, no checkbox', () => {
    const r = extractFn(html, 'renderNewYouth'), card = r.slice(r.indexOf('Parent or guardian'), r.lastIndexOf('id="ny-send"'));
    expect(card).toContain('The student has texted or called their parent to say where they are.');
    expect(card).not.toContain('checkbox');
  });
  it('WD-?3 A: the success card has the grey line', () => {
    const t = harness(); t.h.NY.result = { student: 'sent', parent: 'sent' }; t.h.NY.last = { firstName: 'Avery', lastName: 'Sample' };
    t.h.renderNewYouth();
    expect(t.last()).toContain('<p class="lk-sub">On check-in once approved.</p>');
    for (const student of ['failed', 'unconfirmed']) { // unconfirmed: nothing may be waiting for approval
      t.h.NY.result = { student, parent: 'skipped' }; t.h.renderNewYouth();
      expect(t.last()).not.toContain('On check-in once approved.');
    }
  });
  it('Y-?4 A: one column, max 680, every size', () => {
    const t = harness(); t.h.renderNewYouth();
    expect(t.last()).toContain('<form id="ny-form" style="max-width:680px;margin:0 auto"');
    expect(t.last()).toContain('<div class="ph w-form"><h1>New person</h1></div>'); // step 7 re-run: the title lines up with the form at 1180+
  });
});

describe('L5 fixer (review-L5-T18-T22 B1, I2, I3, N1; marker)', () => {
  it('B1: early on, a failed student send, Back to the form: the rest is live again (the same early row)', async () => {
    const t = harness({ early: true, post: (p) => Promise.resolve(p === '/intake/new-youth' ? { student: 'failed', parent: 'failed' } : { id: 'x' }) });
    t.fill(FULL); t.h._nyInput(); await tick();
    const early = t.h.NY.reqId;
    await t.h.nySend({ preventDefault() {} });
    expect(t.h.NY.reqId).toBe(early); // carry (review-L5 re-check nit): kept, so Back reuses it and no row is left behind
    t.h.nyBack();
    expect(t.h.NY.reqId).toBe(early);
    expect(t.posts.filter(([p]) => p === '/intake/new-people').length).toBe(1);
    expect(t.dels).toEqual([]);
  });
  it('carry (review-L5 re-check nit): a stale marker or an old-shape one holding a name is removed on read', () => {
    for (const v of [{ id: 'a', firstName: 'Avery', at: Date.now() }, { id: 'b', h: '1', at: Date.now() - 864e5 - 1000 }]) {
      const t = harness(); t.store['ysc.nyReq.u1'] = JSON.stringify(v);
      t.h.renderNewYouth();
      expect(t.store['ysc.nyReq.u1']).toBeUndefined();
      expect(t.last()).not.toContain("didn't finish");
    }
    const t = harness(); t.store['ysc.nyReq.u1'] = JSON.stringify({ id: 'c', h: '1', at: Date.now() });
    t.h.renderNewYouth();
    expect(t.store['ysc.nyReq.u1']).toBeDefined(); // a current marker stays and shows its card
    expect(t.last()).toContain("didn't finish");
  });
  it('I3 + I2: an unknown outcome never discards its id; when the marker id wins, the new early row is discarded after the answer', async () => {
    let fail = true;
    const t = harness({ early: true, post: (p) => (p === '/intake/new-youth' && fail ? Promise.reject(Object.assign(new Error('x'), { status: 502 })) : Promise.resolve({ student: 'sent', parent: 'sent' })) });
    t.fill(FULL); t.h._nyInput(); await tick();
    const first = t.h.NY.reqId;
    await t.h.nySend({ preventDefault() {} });
    expect(t.h.NY.unknown).toBe(true);
    t.h.nyReset();
    expect(t.dels).toEqual([]);
    fail = false;
    t.fill(FULL); t.h._nyInput(); await tick();
    const second = t.h.NY.reqId;
    expect(second).not.toBe(first);
    await t.h.nySend({ preventDefault() {} });
    expect(t.posts.filter(([p]) => p === '/intake/new-youth').map(([, b]) => b.requestId)).toEqual([first, first]);
    expect(t.dels).toEqual(['/intake/new-people/' + second]);
  });
  it('N1: missing fields follow the form order (gender before last name)', async () => {
    const t = harness(); t.fill({ ...FULL, gender: '', lastName: '' });
    await t.h.nySend({ preventDefault() {} });
    expect(t.toasts).toContain('Add the gender');
  });
  it('the C-B9 marker holds the id, hash and time only, never a first name', async () => {
    const t = harness(); t.fill(FULL);
    await t.h.nySend({ preventDefault() {} });
    const m = JSON.parse(t.sets.find(([k]) => k.startsWith('ysc.nyReq.'))![1]);
    expect(Object.keys(m).sort()).toEqual(['at', 'h', 'id']);
  });
});
