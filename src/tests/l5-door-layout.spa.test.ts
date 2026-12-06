// L5 T13: door layout by width and keyboard door mode (FL-B5, FL-Q4, FL-?1, IP-Q1, IP-X3, LT-B5, LT-Q2, LT-X3, Y-?3).
import { describe, it, expect } from 'vitest';
import { extractFn, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
function withStubs(names: string[], env: Record<string, any>): Record<string, any> {
  const g = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || (!names.includes(k) && !(k in globalThis))),
    get: (t, k) => (typeof k !== 'string' ? undefined : k in t ? t[k] : () => ''),
  });
  return new Function('__g', `with (__g) { ${names.map((n) => extractFn(html, n)).join('\n')}\nreturn { ${names.join(', ')} }; }`)(g);
}
function box(focused: boolean, fine: boolean) {
  const calls: string[] = [];
  const el: any = { value: 'mia', focus: () => { calls.push('focus'); env.document.activeElement = el; }, setSelectionRange: (a: number, b: number) => calls.push('sel' + a + '-' + b) };
  const env: any = {
    window: { matchMedia: (q: string) => ({ matches: q.includes('pointer:fine') ? fine : false }) },
    matchMedia: (q: string) => ({ matches: q.includes('pointer:fine') ? fine : false }),
    document: { getElementById: (id: string) => (id === 'lk-search' ? el : null), activeElement: focused ? el : {} },
  };
  return { calls, env, el };
}

describe('L5 T13 refocus (FL-B5, FL-?1, LT-B5, S14)', () => {
  it('refocus selects on fine pointer after Check in, Undo, Check out', () => {
    const b = box(false, true);
    withStubs(['_lkDoorRefocus', '_lkFine'], b.env)._lkDoorRefocus();
    expect(b.calls).toEqual(['focus', 'sel0-3']);
    expect(extractFn(html, '_lkCheck')).toContain('_lkDoorRefocus()'); // Check in and Check out
    expect(extractFn(html, '_lkUndo')).toContain('_lkDoorRefocus()');
  });
  it('coarse does not call focus()', () => {
    const away = box(false, false);
    withStubs(['_lkDoorRefocus', '_lkFine'], away.env)._lkDoorRefocus();
    expect(away.calls).toEqual([]);
    const held = box(true, false);
    withStubs(['_lkDoorRefocus', '_lkFine'], held.env)._lkDoorRefocus();
    expect(held.calls).toEqual(['sel0-3']);
  });
});

describe('L5 T13 keys (LT-X3, Y-?3)', () => {
  it('Esc clears, / focuses, Enter no-op', () => {
    const b = box(true, true);
    const set: string[] = [];
    let prevented = 0;
    const env = Object.assign(b.env, { S: { page: 'link-checkin' }, _lkSetSearch: (v: string) => set.push(v), _lkDoorRefocus: () => set.push('refocus') });
    const f = withStubs(['_lkSearchKey', '_lkDoorKey'], env);
    f._lkSearchKey({ key: 'Escape', target: b.el, preventDefault: () => prevented++ });
    expect(b.el.value).toBe('');
    expect(set).toEqual(['']);
    f._lkSearchKey({ key: 'Enter', target: b.el, preventDefault: () => prevented++ });
    expect(set).toEqual(['']);
    expect(prevented).toBe(2);
    f._lkDoorKey({ key: '/', target: { tagName: 'BODY' }, preventDefault: () => prevented++ });
    expect(set).toEqual(['', 'refocus']);
    f._lkDoorKey({ key: '/', target: { tagName: 'INPUT' }, preventDefault: () => prevented++ });
    expect(set).toEqual(['', 'refocus']);
    env.S.page = 'home';
    f._lkDoorKey({ key: '/', target: { tagName: 'BODY' }, preventDefault: () => prevented++ });
    expect(set).toEqual(['', 'refocus']);
    // fixer N-5: an open sheet, contentEditable and Ctrl/Cmd+/ leave the key alone
    env.S.page = 'link-checkin';
    f._lkDoorKey({ key: '/', ctrlKey: true, target: { tagName: 'BODY' }, preventDefault: () => prevented++ });
    f._lkDoorKey({ key: '/', target: { tagName: 'DIV', isContentEditable: true }, preventDefault: () => prevented++ });
    const gid = env.document.getElementById;
    env.document.getElementById = (id: string) => (id === 'modal-root' ? { children: [{}] } : gid(id));
    f._lkDoorKey({ key: '/', target: { tagName: 'BUTTON' }, preventDefault: () => prevented++ });
    expect(set).toEqual(['', 'refocus']);
  });
});

describe('L5 T13 layout (FL-Q4, IP-X3, LT-Q2, IP-Q1)', () => {
  const paint = (wide: boolean, fine = false) => {
    let out = '';
    const env: any = {
      LINK: { svc: 's1', services: [{}], q: { search: '' } }, esc: (x: any) => String(x),
      window: { matchMedia: (q: string) => ({ matches: q.includes('1024') ? wide : q.includes('pointer:fine') ? fine : false }) },
      matchMedia: (q: string) => ({ matches: q.includes('1024') ? wide : q.includes('pointer:fine') ? fine : false }),
      _lkSvc: () => ({ ymd: '2026-12-04' }), _lkSvcLabel: () => 'Fri 4 Dec · Youth Night 6:30 pm', setApp: (h: string) => { out = h; }, shell: (h: string) => h,
      _lkListHtml: () => '<p>due</p>', _lkDoneHtml: () => '<div class="lk-done">Checked in · 2</div>', _lkFirstTimeBtn: () => '<button>+ First time here</button>',
      _lkCapOff: () => false, icS: () => '', _lkPill: () => '',
    };
    withStubs(['_lkPaintDoor', '_lkSearchHtml', '_lkDoorWide', '_lkFine', '_lkPh'], env)._lkPaintDoor();
    return out;
  };
  it('grid markup has .lk-door and .lk-door-side', () => {
    const narrow = paint(false);
    expect(narrow).toContain('class="lk-door"');
    expect(narrow).toContain('class="lk-door-side" id="lk-side"');
    expect(narrow).not.toContain('Checked in · 2'); // phone: the Checked in list stays in #lk-list
    const wide = paint(true);
    expect(wide.slice(wide.indexOf('lk-door-side'))).toContain('Checked in · 2');
    expect(wide.indexOf('+ First time here')).toBeLessThan(wide.indexOf('id="lk-search"'));
  });
  it('kb strip text', () => {
    const out = paint(false);
    const strip = out.slice(out.indexOf('class="lk-svc-strip"'));
    expect(strip).toContain('lk-svc-title');
    expect(strip).toContain('Fri 4 Dec · Youth Night 6:30 pm');
    expect(strip).toContain('Change');
    expect(strip.indexOf('lk-svc-title')).toBeLessThan(strip.indexOf('Fri 4 Dec'));
  });
  it('the keyboard hint shows on a fine pointer only', () => {
    expect(paint(false, true)).toContain('Type a name · Tab · Enter. Esc clears.');
    expect(paint(false, false)).not.toContain('Type a name · Tab · Enter.');
  });
  it('search markup before list (the services load paints the search first)', () => {
    const f = extractFn(html, 'renderLinkCheckin');
    const load = f.slice(0, f.indexOf("API.fresh('/link/checkin')"));
    expect(load).toContain('_lkSearchHtml()');
    expect(load.indexOf('_lkSearchHtml()')).toBeLessThan(load.indexOf('progBar('));
  });
  it('the list paints both columns, and a width change repaints', () => {
    expect(extractFn(html, '_lkListHtml')).toContain('_lkDoorWide() ?');
    for (const fn of ['_lkRefreshView', '_lkSetSearch', '_lkDoneToggle']) expect(extractFn(html, fn)).toContain('_lkListPaint()');
    expect(html).toMatch(/matchMedia\('\(min-width:1024px\)'\)\.addEventListener\('change'/);
  });
});

// Step 7 FL-B5 / FL-?1: on a touch phone the tap's compat mousedown must not move focus off the search, so the coarse
// branch of _lkDoorRefocus (focus still on the box) selects the name. Every door control the finger hits cancels it.
describe('step 7 touch door keeps the search focused (FL-B5, FL-?1)', () => {
  const env: any = {
    LINK: { svc: 's1', refusals: {}, services: [] },
    esc: (s: any) => String(s), _gradeWord: () => 'Grade', _lkCapOff: () => false, _lkSvcDay: () => '2026-12-06',
    _lkSending: () => false, _lkStatusTone: () => '', _lkStatusHtml: () => '', _lkLastSeen: () => '',
  };
  const row = (p: any) => withStubs(['_lkRowHtml'], env)._lkRowHtml(Object.assign({ personId: 'p1', name: 'Ava', grade: 7 }, p));
  const tap = (html: string, label: string) => {
    const m = new RegExp(`<button[^>]*>${label}</button>`).exec(html);
    expect(m, label).not.toBeNull();
    return m![0];
  };
  it('Check in, Undo, Check out and the row tap all cancel the focus-moving mousedown', () => {
    const fresh = row({ checkedIn: false });
    const ins = row({ checkedIn: true, mine: true, action: { id: 'a', type: 'checkIn', status: 'pending' } });
    const done = row({ checkedIn: true, action: { id: 'a', type: 'checkIn', status: 'done' } });
    for (const b of [tap(fresh, 'Check in'), tap(ins, 'Undo'), tap(done, 'Check out')]) expect(b).toContain('onmousedown="event.preventDefault()"');
    expect(/<div class="li lk-row"[^>]*>/.exec(fresh)![0]).toContain('onmousedown="event.preventDefault()"');
  });
  it('coarse tap path: mousedown cancelled leaves focus on #lk-search and the name selected after Check in', () => {
    const b = box(true, false);
    const btn = tap(row({ checkedIn: false }), 'Check in');
    const handler = /onmousedown="([^"]+)"/.exec(btn)![1];
    let prevented = false;
    new Function('event', handler!)({ preventDefault: () => { prevented = true; } });
    if (!prevented) b.env.document.activeElement = {}; // the browser would focus the button
    withStubs(['_lkDoorRefocus', '_lkFine'], b.env)._lkDoorRefocus();
    expect(b.env.document.activeElement).toBe(b.el);
    expect(b.calls).toEqual(['sel0-3']);
  });
});
