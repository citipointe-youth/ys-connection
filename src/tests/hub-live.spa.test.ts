// Consent hub stays put while it works: More stays open, a focused search box holds nothing back, Save all marks every row at once.
// Fictional names only.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const HK = 'consent|2026-11-27';

describe('More stays open', () => {
  it('both More folds read and write I.moreOpen, and another family starts closed', () => {
    for (const f of ['_hubMoreHtml', '_hubFlowCard']) expect(extractFn(HTML, f)).toContain(`<details class="lk-done"\${_ik().moreOpen ? ' open' : ''} ontoggle="_ik().moreOpen = this.open"><summary>More `);
    expect(extractFn(HTML, '_hubOpen')).toContain('I.moreOpen = false');
  });
});

describe('a redraw while the search box has focus', () => {
  const draw = (id: string, key: string | null) => {
    const els: any = { 'ik-page': { innerHTML: '', contains: () => true }, 'hub-top': { innerHTML: '' }, 'hub-res': { innerHTML: '' } };
    (globalThis as any).__els = els; (globalThis as any).__a = { tagName: 'INPUT', type: 'search', id };
    const F = loadFns(['_ikDraw'], `const S = { page: 'link-intake' }; const __I = { key: ${JSON.stringify(key)} }; const _ik = () => __I; const _usPaint = () => {};
      const document = { activeElement: globalThis.__a, getElementById: (i) => globalThis.__els[i] || null };
      const _ikPageHtml = () => 'PAGE'; const _hubTopHtml = () => 'TOP'; const _hubBodyHtml = () => 'BODY';`, ['_ikDraw', '_ik']);
    F._ikDraw();
    return { els, I: F._ik() };
  };
  it('the search box: status and results repaint, the box itself is not touched, nothing is left pending', () => {
    const r = draw('hub-q', null);
    expect([r.els['hub-top'].innerHTML, r.els['hub-res'].innerHTML, r.els['ik-page'].innerHTML, r.I.pendingDraw]).toEqual(['TOP', 'BODY', '', false]);
  });
  it('any other field, or an open family, waits as before', () => {
    expect(draw('ik-name', null).I.pendingDraw).toBe(true);
    expect(draw('hub-q', 'k1').I.pendingDraw).toBe(true);
  });
  it('the page is the search box, #hub-top, then #hub-res', () => {
    expect(extractFn(HTML, '_hubPage')).toContain('<div id="hub-top">${_hubTopHtml()}</div><div id="hub-res">${_hubBodyHtml()}</div>');
  });
});

describe('Save all marks every row at once', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ key: 'k' + i, actions: [] as any[] }));
  const go = (n: number, post: (items: any[]) => Promise<any>) => {
    (globalThis as any).__post = post;
    return loadFns(['esc', '_ikSaveAllGo', '_ikOutcome', '_hubKeepPend', '_hubBulkBtn'], `const S = { page: 'link-intake' };
      const __I = { key: null, hub: { lists: { '${HK}': { rows: ${JSON.stringify(rows(n))} } } },
        sa: { type: 'consentSave', items: ${JSON.stringify(rows(n).map((r) => ({ key: r.key, title: r.key, payload: { date: '2026-11-27', row: r.key } })))} } };
      const _ik = () => __I; const closeModal = () => {}; const _ikQFind = () => null; const _ikSame = () => false; let __n = 0; const _lkUuid = () => 'id' + (__n++);
      const _ikPost = (x) => globalThis.__post(x); const toast = () => {}; const _ikDraw = () => {}; const _ikLoad = () => {}; const _hubLoad = () => {}; const _hubBulkN = () => 3;`,
      ['_ikSaveAllGo', '_ik', '_hubKeepPend', '_hubBulkBtn']);
  };
  const marked = (F: any) => F._ik().hub.lists[HK].rows.filter((r: any) => r.actions.length).map((r: any) => r.key);
  const ok = (items: any[]) => items.map((i) => ({ kind: 'action', id: i.id, outcome: 'saved' }));

  it('25 rows are marked before the first reply; a second Save all cannot start', async () => {
    let open: (v: any) => void = () => {};
    const F = go(25, (items) => new Promise((r) => { open = () => r(ok(items)); }));
    const p = F._ikSaveAllGo();
    expect(marked(F)).toHaveLength(25);
    expect(F._hubBulkBtn({}, 'consent', () => 'Save all 3')).toContain(' disabled');
    open(0); await new Promise((r) => setTimeout(r, 0)); open(0); await p;
    expect(marked(F)).toHaveLength(25);
  });
  it('a refused row and a chunk that did not send lose the mark and say why', async () => {
    let n = 0;
    const F = go(21, (items) => (n++ ? Promise.reject({ status: 503 }) : Promise.resolve(ok(items).map((r, i) => (i ? r : { ...r, outcome: 'refused', message: 'Read it again.' })))));
    await F._ikSaveAllGo();
    expect(marked(F)).toHaveLength(19);
    expect(F._ik().saErr).toEqual({ k0: 'Read it again.', k20: 'Not sent yet. It goes again by itself.' });
  });
  it('a load that does not carry the action yet keeps the mark; one that does, or 10 s after the reply, ends it', async () => {
    const F = go(2, (items) => Promise.resolve(ok(items))), I = F._ik();
    await F._ikSaveAllGo();
    I.hub.lists = { [HK]: { rows: [{ key: 'k0', actions: [{ id: 'id0', status: 'sent' }] }, { key: 'k1', actions: [] }] } };
    F._hubKeepPend(I);
    expect(I.hub.lists[HK].rows.map((r: any) => r.actions.map((a: any) => a.status))).toEqual([['sent'], ['pending']]);
    expect(I.hubPend.map((x: any) => x.key)).toEqual(['k1']);
    I.hubPend[0].at -= 11e3;
    I.hub.lists = { [HK]: { rows: [{ key: 'k1', actions: [] }] } };
    F._hubKeepPend(I);
    expect(marked(F)).toEqual([]);
    expect(I.hubPend).toEqual([]);
  });
});

describe('Save all: a row that did not save says why on the row', () => {
  const draw = (kids: any[]) => {
    const F = loadFns(['esc', '_hubFamRow', '_hubSaveTag', '_ikAct', '_ikOpenAct'], `const __I = globalThis.__I; const _ik = () => __I; const icS = () => ''; const _lkDay = (x) => x;
      const _hubChip = () => ''; const _hubChoicePending = () => false; const _hubSvcLine = () => ''; const _hubChoiceBtns = () => ''; const _hubWhy = () => ''; const IK_HOLD = {};`, ['_hubFamRow']);
    return F._hubFamRow({ title: 'Sample Dummyton', date: '', kids }, 0).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  };
  const run = async (reply: (items: any[]) => Promise<any>, lists: any) => {
    (globalThis as any).__post = reply;
    const F = loadFns(['esc', '_ikSaveAllGo', '_ikOutcome', '_ikAct'], `const S = { page: 'link-intake' };
      const __I = { key: null, saErr: {}, saWas: {}, hub: { lists: ${JSON.stringify(lists)} }, sa: { type: 'consentSave', items: [{ key: 'k0', title: 'Sample Dummyton', payload: { date: '2026-11-27', row: 'k0' } }] } };
      const _ik = () => __I; const closeModal = () => {}; const _ikQFind = () => null; const _ikSame = () => false; const _lkUuid = () => 'new'; const _ikPost = (x) => globalThis.__post(x);
      const toast = () => {}; const _ikDraw = () => {}; const _ikLoad = () => {}; const _hubLoad = () => {};`, ['_ikSaveAllGo', '_ik']);
    await F._ikSaveAllGo();
    return ((globalThis as any).__I = F._ik());
  };
  const refuse = (items: any[]) => Promise.resolve(items.map((i) => ({ kind: 'action', id: i.id, outcome: 'refused', message: 'Read it again.' })));
  const kid = (I: any, o: any = {}) => ({ name: 'Sample Dummyton', reasons: [], consent: { row: I.hub.lists[HK].rows[0] }, ...o });
  const plain = { [HK]: { rows: [{ key: 'k0', actions: [] }] } };

  it('refused: the reason is drawn under the name; with two children it names the child', async () => {
    const I = await run(refuse, plain);
    expect(draw([kid(I)])).toContain('Read it again.');
    expect(draw([kid(I), { name: 'Liam Sample', reasons: [] }])).toContain('Sample Dummyton: Read it again.');
  });
  it('not sent: the words are drawn, and go once the resend lands', async () => {
    const I = await run(() => Promise.reject({ status: 503 }), plain);
    expect(draw([kid(I)])).toContain('Not sent yet. It goes again by itself.');
    I.hub.lists[HK].rows[0].actions = [{ id: 'new', type: 'consentSave', status: 'pending', createdAt: '2026-11-27T00:00:00.000Z' }];
    const t = draw([kid(I)]);
    expect(t).toContain('Saving…');
    expect(t).not.toContain('Not sent yet');
  });
  it('an earlier intake save still reads Saved, and the refused consent save still says why', async () => {
    const I = await run(refuse, plain);
    const t = draw([kid(I, { intake: { row: { key: 'i0', actions: [{ id: 'old', type: 'intakeSave', status: 'sent', createdAt: '2026-11-20T00:00:00.000Z' }] } } })]);
    expect(t).toContain('Saved');
    expect(t).toContain('Read it again.');
  });
});
