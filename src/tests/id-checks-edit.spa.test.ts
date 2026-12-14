// ID check editor with autosave (Task 14): debounce, draft kept until the server confirms, retry, Finish ordering,
// draft restore only for the same login, logout sends, then clears, "Last time" and retired questions. Fake timers, stubbed API.put.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadIndexHtml, extractFn } from './helpers/extract-fn';
import { GIFTS } from '../core/spiritual-gifts';
import { ID_CHECK_SECTIONS } from '../core/id-check-questions';

const HTML = loadIndexHtml();
const FNS = ['esc', '_icJs', '_icDraftDropIf', '_icLetGo', '_icWaitFlying', '_icSectionTitle', '_icSecLabel', '_icSecLast', '_icLastTime', '_icMine', '_icDraftKey', '_icDraftGet', '_icDraftSave', '_icDraftDrop', '_icEd', '_icAnswered', '_icHasContent',
  '_icNew', '_icEdit', '_autosaveLine', '_icStatusText', '_icEditHtml', 'renderIdCheckEdit', '_icTouch', '_icSet', '_icAns', '_icSecNote', '_icGiftUpdate', '_icAsk', '_icNote', '_icSchedule',
  '_icPaint', '_icFlush', '_icPick', '_icGiftOpen', '_icGiftInner', '_icGiftPaintAll', '_icGiftName', '_icGifts', '_icPicksText', '_icLastLine', '_icGiftGrp', '_icGiftTags', '_icFinish', '_icClose', '_icWire', '_icResendDrafts', '_icClearLocal', '_icLogout', '_logoutLostText'];
const CONSTS = ['_IC', '_IC_BTN', '_IC_BACKOFF', '_IC_GIFTQ'].map((n) => HTML.match(new RegExp(`^const ${n} = .*$`, 'm'))![0]).join('\n');

const BANK = [{ key: 'faith', title: 'FAITH', subtitle: 'their walk with God', questions: [{ key: 'faith01', text: 'How is it going?' }, { key: 'faith02', text: 'Old question', retired: true }] }];

type Put = { path: string; body: any; resolve: (v?: any) => void; reject: (e: any) => void };
function setup(user = 'u1', store = new Map<string, string>()) {
  const puts: Put[] = [];
  const pages: string[] = [], toasts: string[] = [];
  let html = '';
  const status: any = { textContent: '', set innerHTML(v: string) { this.textContent = v.replace(/<[^>]*>/g, ''); } }; // L3 Y15: the status line is painted as markup (Saving dots)
  const env: Record<string, any> = {
    S: { user: { id: user, role: 'oversight' } },
    fmtDay: (v: string) => 'D:' + v, _siteDay: () => '2026-10-30', _siteHHMM: () => '14:14', icS: () => '', _lkUuid: () => 'e1',
    shell: (x: string) => x, setApp: (x: string) => { html = x; }, go: (p: string) => pages.push(p), navBack: () => pages.push('back'),
    toast: (m: string) => toasts.push(m), _here: () => ({}), _still: () => true,
    document: { getElementById: (id: string) => (id === 'ic-status' ? status : null), addEventListener: () => {}, querySelectorAll: () => [] },
    window: { addEventListener: () => {} },
    localStorage: {
      get length() { return store.size; }, key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
    },
    _icGet: () => Promise.resolve({ entries: [] }), // C-3: tests 3 and 4 script the leader read
    API: { put: (path: string, body: any) => new Promise((resolve, reject) => puts.push({ path, body: JSON.parse(JSON.stringify(body)), resolve, reject })) },
  };
  const src = FNS.map((n) => extractFn(HTML, n)).join('\n');
  const f = new Function('__env', `with (__env) { ${CONSTS}\n${src}\n return { _IC, ${FNS.join(', ')} }; }`)(env) as Record<string, any>;
  f._IC.uid = user; f._IC.leaderId = 'l1';
  f._IC.data = { questions: BANK, gifts: GIFTS };
  f._IC.leader = { leader: { id: 'l1', name: 'Sample Dummyton' }, entries: [] };
  return { f, env, puts, pages, toasts, store, status, html: () => html };
}
const ok = { updatedAt: '2026-10-30T04:14:00Z', finished: false };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('autosave', () => {
  it('one PUT 1.5 s after the last keystroke, always finished:false', async () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icNote('faith01', 'h');
    await vi.advanceTimersByTimeAsync(500);
    t.f._icNote('faith01', 'he');
    await vi.advanceTimersByTimeAsync(500);
    t.f._icNote('faith01', 'hello');
    await vi.advanceTimersByTimeAsync(1499);
    expect(t.puts).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.puts).toHaveLength(1);
    expect(t.puts[0]!.path).toBe('/id-checks/entries/e1');
    expect(t.puts[0]!.body).toMatchObject({ leaderId: 'l1', kind: 'check', heldOn: '2026-10-30', finished: false });
    expect(t.puts[0]!.body.content.answers.faith01).toEqual({ asked: true, note: 'hello' }); // a note counts as asked
  });
  it('the draft is on the phone before the reply and gone after a 2xx; the status says Saved', async () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icSet('nextTime', 'camp');
    expect(JSON.parse(t.store.get('ysc.ic.u1.e1')!)).toMatchObject({ uid: 'u1', leaderId: 'l1', content: { nextTime: 'camp' } });
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.store.has('ysc.ic.u1.e1')).toBe(true);
    t.puts[0]!.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.store.has('ysc.ic.u1.e1')).toBe(false);
    expect(t.status.textContent).toBe('Saved 2:14pm');
  });
  it('a change typed while the PUT is out keeps the draft (it holds newer text) and sends again', async () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icSet('nextTime', 'a');
    await vi.advanceTimersByTimeAsync(1500);
    t.f._icSet('nextTime', 'ab');
    t.puts[0]!.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(t.store.get('ysc.ic.u1.e1')!).content.nextTime).toBe('ab');
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.puts).toHaveLength(2);
    expect(t.puts[1]!.body.content.nextTime).toBe('ab');
  });
  it('a 503 keeps the draft, shows "Not saved, retrying" and retries after 2 s, 5 s, 15 s, then 30 s', async () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icSet('nextTime', 'x');
    await vi.advanceTimersByTimeAsync(1500);
    for (const [i, wait] of [[0, 2000], [1, 5000], [2, 15000], [3, 30000], [4, 30000]] as const) {
      t.puts[i]!.reject(Object.assign(new Error('busy'), { status: 503 }));
      await vi.advanceTimersByTimeAsync(0);
      expect(t.status.textContent).toBe('Not saved, retrying');
      expect(t.store.has('ysc.ic.u1.e1')).toBe(true);
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(t.puts, `before retry ${i + 1}`).toHaveLength(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.puts, `retry ${i + 1}`).toHaveLength(i + 2);
    }
  });
  it('a refused save (400) is not retried and says Not saved', async () => {
    const t = setup();
    t.f._icNew('note');
    t.f._icSet('text', 'x');
    await vi.advanceTimersByTimeAsync(1500);
    t.puts[0]!.reject(Object.assign(new Error('Too long'), { status: 400 }));
    await vi.advanceTimersByTimeAsync(60000);
    expect(t.puts).toHaveLength(1);
    expect(t.status.textContent).toBe('Not saved: Too long');
  });
});

describe('Finish check', () => {
  it('sends the pending save first, then finished:true, then the leader page; no later PUT carries finished:false', async () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icNote('faith01', 'note');
    const ed = t.f._IC.ed;
    const done = t.f._icFinish();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.puts.map((p) => p.body.finished)).toEqual([false]);
    t.puts[0]!.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.puts.map((p) => p.body.finished)).toEqual([false, true]);
    t.f._icNote('faith01', 'typed during finish'); // ignored by the server path: no autosave is scheduled while finishing
    t.puts[1]!.resolve({ ...ok, finished: true });
    await done;
    expect(t.pages).toEqual(['idcheck-edit', 'idcheck-leader']);
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.puts.slice(1).every((p) => p.body.finished === true)).toBe(true);
    expect(t.puts).toHaveLength(2);
    // even a flush that slips through (a leave-the-app event) sends nothing for a finished-here check
    ed.ver++;
    expect(await t.f._icFlush(ed)).toBe(true);
    expect(t.puts).toHaveLength(2);
    expect(t.store.get('ysc.ic.u1.e1')).toContain('typed during finish'); // the late text is kept on the phone, not lost
  });
  it('a pending retry is cleared by Finish', async () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icSet('nextTime', 'x');
    await vi.advanceTimersByTimeAsync(1500);
    t.puts[0]!.reject(Object.assign(new Error('busy'), { status: 503 }));
    await vi.advanceTimersByTimeAsync(0);
    const done = t.f._icFinish();
    await vi.advanceTimersByTimeAsync(0);
    t.puts[1]!.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    t.puts[2]!.resolve({ ...ok, finished: true });
    await done;
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.puts.map((p) => p.body.finished)).toEqual([false, false, true]);
    expect(t.store.size).toBe(0);
  });
  it('a failed save stops Finish: no finished:true is sent', async () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icSet('nextTime', 'x');
    const done = t.f._icFinish();
    await vi.advanceTimersByTimeAsync(0);
    t.puts[0]!.reject(Object.assign(new Error('offline'), {}));
    await done;
    expect(t.puts.map((p) => p.body.finished)).toEqual([false]);
    expect(t.pages).toEqual(['idcheck-edit']);
    expect(t.toasts[0]).toMatch(/not finished/);
  });
  it('an untouched check cannot be finished: no PUT, a toast, and the button starts disabled', async () => {
    const t = setup();
    t.f._icNew('check');
    await t.f._icFinish();
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.puts).toHaveLength(0);
    expect(t.pages).toEqual(['idcheck-edit']);
    expect(t.toasts[0]).toMatch(/at least one question/);
    expect(t.f._icHasContent({ answers: { a: { asked: false, note: ' ' } }, nextTime: '' })).toBe(false);
    expect(t.f._icHasContent({ answers: {}, nextTime: 'x' })).toBe(true);
    expect(t.f._icHasContent({ answers: { a: { asked: true, note: '' } } })).toBe(true);
  });
  it('re-editing a finished check never sends finished:true again', async () => {
    const t = setup();
    t.f._IC.leader.entries = [entry({ finished: true, content: { answers: { faith01: { asked: true, note: 'n' } }, nextTime: '' } })];
    t.f._icEdit('e1');
    await t.f._icFinish();
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.puts).toHaveLength(0);
  });
  it('Save and close saves then goes back, leaving the check in progress', async () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icSet('nextTime', 'x');
    const done = t.f._icClose();
    await vi.advanceTimersByTimeAsync(0);
    t.puts[0]!.resolve(ok);
    await done;
    expect(t.puts.map((p) => p.body.finished)).toEqual([false]);
    expect(t.pages).toEqual(['idcheck-edit', 'back']);
  });
});

const entry = (o: Record<string, any> = {}) => ({ id: 'e1', leaderId: 'l1', kind: 'check', heldOn: '2026-10-20', finished: false, authorId: 'u1', authorName: 'Ova Sight', mine: true, content: { answers: {}, nextTime: '' }, updatedAt: '2026-10-29T00:00:00Z', ...o });

describe('drafts on reopen', () => {
  it('a draft newer than the server copy is restored and re-sent', async () => {
    const store = new Map([['ysc.ic.u1.e1', JSON.stringify({ uid: 'u1', leaderId: 'l1', kind: 'check', at: '2026-10-30T00:00:00Z', heldOn: '2026-10-20', content: { answers: { faith01: { asked: true, note: 'unsent words' } }, nextTime: '' } })]]);
    const t = setup('u1', store);
    t.f._IC.leader.entries = [entry()];
    t.f._icEdit('e1');
    t.f.renderIdCheckEdit();
    expect(t.html()).toContain('unsent words');
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.puts[0]!.body.content.answers.faith01.note).toBe('unsent words');
  });
  it('an older draft than the server copy is ignored and removed', () => {
    const store = new Map([['ysc.ic.u1.e1', JSON.stringify({ uid: 'u1', at: '2026-10-01T00:00:00Z', heldOn: '2026-10-20', content: { answers: {}, nextTime: 'stale' } })]]);
    const t = setup('u1', store);
    t.f._IC.leader.entries = [entry({ content: { answers: {}, nextTime: 'server' } })];
    t.f._icEdit('e1');
    expect(t.f._IC.ed.content.nextTime).toBe('server');
    expect(store.has('ysc.ic.u1.e1')).toBe(false);
  });
  it('a draft stored by another login never restores, even under this login key', () => {
    const val = JSON.stringify({ uid: 'u2', at: '2026-10-30T00:00:00Z', heldOn: '2026-10-20', content: { answers: {}, nextTime: 'someone else' } });
    const t = setup('u1', new Map([['ysc.ic.u1.e1', val], ['ysc.ic.u2.e1', val]]));
    t.f._IC.leader.entries = [entry()];
    t.f._icEdit('e1');
    expect(t.f._IC.ed.content.nextTime).toBe('');
  });
  it('the draft key carries the login id', () => {
    expect(setup('u7').f._icDraftKey('abc')).toBe('ysc.ic.u7.abc');
  });
  it('logout removes every ysc.ic. key', () => {
    const t = setup('u1', new Map([['ysc.ic.u1.e1', '{}'], ['ysc.ic.u2.e9', '{}'], ['ysc.lkq.u1', '[]']]));
    t.f._icClearLocal();
    expect([...t.store.keys()]).toEqual(['ysc.lkq.u1']);
  });
  it('a pending save never goes out under another login', async () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icSet('nextTime', 'mine');
    t.env.S.user = { id: 'u2', role: 'oversight' };
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.puts).toHaveLength(0);
  });
  it('leader page load: an orphan draft is sent once, a covered or foreign one removed, a refused one removed', async () => {
    const d = (o: any) => JSON.stringify({ uid: 'u1', leaderId: 'l1', kind: 'note', at: '2026-10-30T00:00:00Z', heldOn: '2026-10-29', content: { text: 'x' }, tok: 't:3', ...o });
    const store = new Map([
      ['ysc.ic.u1.e9', d({ content: { text: 'offline note' } })],
      ['ysc.ic.u1.e8', d({ leaderId: 'other' })],
      ['ysc.ic.u1.e7', d({ at: '2026-10-01T00:00:00Z' })], // the server copy is newer
      ['ysc.ic.u1.e6', d({})], // someone else's entry
      ['ysc.ic.u1.e5', d({})], // the server refuses it
    ]);
    const t = setup('u1', store);
    const entries = [entry({ id: 'e7', updatedAt: '2026-10-29T00:00:00Z' }), entry({ id: 'e6', mine: false, authorId: 'u2' })];
    const n = t.f._icResendDrafts('l1', entries);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.puts.map((p) => p.path)).toEqual(['/id-checks/entries/e9']);
    expect(t.puts[0]!.body).toMatchObject({ leaderId: 'l1', kind: 'note', finished: false, content: { text: 'offline note' } });
    t.puts[0]!.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    t.puts[1]!.reject(Object.assign(new Error('bad'), { status: 400 }));
    expect(await n).toBe(1);
    expect([...store.keys()].sort()).toEqual(['ysc.ic.u1.e8']);
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.puts).toHaveLength(2); // no retry loop from the leader page
  });
  it('a 503 on a leader-page resend keeps the draft and does not loop', async () => {
    const store = new Map([['ysc.ic.u1.e9', JSON.stringify({ uid: 'u1', leaderId: 'l1', kind: 'note', at: '2026-10-30T00:00:00Z', heldOn: '2026-10-29', content: { text: 'n' }, tok: 't:1' })]]);
    const t = setup('u1', store);
    const n = t.f._icResendDrafts('l1', []);
    await vi.advanceTimersByTimeAsync(0);
    t.puts[0]!.reject(Object.assign(new Error('busy'), { status: 503 }));
    expect(await n).toBe(0);
    await vi.advanceTimersByTimeAsync(120000);
    expect(t.puts).toHaveLength(1);
    expect(store.has('ysc.ic.u1.e9')).toBe(true);
  });
});

describe('reopening an entry (review Important 1)', () => {
  const contentOf = (p: Put) => p.body.content.nextTime;
  it('offline save, Save and close, Resume, type, Finish: the old editor never sends again and the newest text wins', async () => {
    const t = setup();
    t.f._IC.leader.entries = [entry({ updatedAt: '2026-10-29T00:00:00Z' })];
    t.f._icEdit('e1');
    t.f._icSet('nextTime', 'old');
    await vi.advanceTimersByTimeAsync(1500);
    t.puts[0]!.reject(Object.assign(new Error('offline'), {}));
    await vi.advanceTimersByTimeAsync(0);
    const close = t.f._icClose();
    await vi.advanceTimersByTimeAsync(0);
    t.puts[1]!.reject(Object.assign(new Error('offline'), {}));
    await close;
    t.f._icLetGo(); // the leader page renders after Save and close
    t.f._icEdit('e1'); // Resume: the draft ("old") is newer than the server copy
    expect(t.f._IC.ed.content.nextTime).toBe('old');
    t.f._icSet('nextTime', 'old and new');
    const fin = t.f._icFinish();
    await vi.advanceTimersByTimeAsync(0);
    t.puts[2]!.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    t.puts[3]!.resolve({ ...ok, finished: true });
    await fin;
    await vi.advanceTimersByTimeAsync(300000); // well past every back-off of the first editor
    expect(t.puts.map((p) => [contentOf(p), p.body.finished])).toEqual([['old', false], ['old', false], ['old and new', false], ['old and new', true]]);
    expect(t.store.has('ysc.ic.u1.e1')).toBe(false);
  });
  it('an old editor whose PUT lands after the reopen does not remove the newer draft, and the newer body is sent after it', async () => {
    const t = setup();
    t.f._IC.leader.entries = [entry({ updatedAt: '2026-10-29T00:00:00Z' })];
    t.f._icEdit('e1');
    t.f._icSet('nextTime', 'old');
    await vi.advanceTimersByTimeAsync(1500); // PUT 0 ("old") is out, no reply yet
    t.f._icLetGo();
    t.f._icEdit('e1');
    t.f._icSet('nextTime', 'newer');
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.puts).toHaveLength(1); // the new editor waits for the old PUT of the same entry
    t.puts[0]!.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(t.store.get('ysc.ic.u1.e1')!).content.nextTime).toBe('newer'); // not removed by the old success
    expect(t.puts.map(contentOf)).toEqual(['old', 'newer']);
    t.puts[1]!.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.store.has('ysc.ic.u1.e1')).toBe(false);
  });
  it('a leave-the-app flush during the Finish PUT waits for it and sends nothing', async () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icSet('nextTime', 'x');
    const ed = t.f._IC.ed;
    const fin = t.f._icFinish();
    await vi.advanceTimersByTimeAsync(0);
    t.puts[0]!.resolve(ok);
    await vi.advanceTimersByTimeAsync(0); // the Finish PUT is out
    t.f._icSet('nextTime', 'typed during finish');
    const leave = t.f._icFlush(ed, true);
    t.puts[1]!.resolve({ ...ok, finished: true });
    await fin;
    expect(await leave).toBe(true);
    expect(t.puts.map((p) => p.body.finished)).toEqual([false, true]);
  });
  });

describe('editor page', () => {
  const st = (o: Record<string, any> = {}) => ({ id: 'cur', kind: 'check', heldOn: '2026-10-30', isNew: true, status: '', leaderName: 'Sample Dummyton', questions: BANK, entries: [], content: { answers: {}, nextTime: '' }, ...o });
  it('shows "Last time (date): note" for a question noted in an earlier check, "Asked" for a bare tick', () => {
    const t = setup();
    const prev = entry({ id: 'p1', heldOn: '2026-09-01', finished: true, content: { answers: { faith01: { asked: true, note: 'prev note' } }, nextTime: '' } });
    expect(t.f._icEditHtml(st({ entries: [prev] }))).toContain('Last time (D:2026-09-01): prev note');
    const tick = entry({ id: 'p2', heldOn: '2026-09-02', content: { answers: { faith01: { asked: true, note: '' } }, nextTime: '' } });
    expect(t.f._icEditHtml(st({ entries: [tick] }))).toContain('Last time (D:2026-09-02): Asked');
    expect(t.f._icEditHtml(st())).not.toContain('Last time');
  });
  it('a retired question is hidden on a new check and shown on an old check that answered it', () => {
    const t = setup();
    expect(t.f._icEditHtml(st())).not.toContain('Old question');
    expect(t.f._icEditHtml(st({ isNew: false }))).not.toContain('Old question');
    expect(t.f._icEditHtml(st({ isNew: false, content: { answers: { faith02: { asked: true, note: '' } }, nextTime: '' } }))).toContain('Old question');
  });
  it('date, section title, compact Asked tick under a column heading, next-time box and both end buttons; note mode has one box and Done', () => {
    const t = setup();
    const h = t.f._icEditHtml(st());
    expect(h).toMatch(/type="date"[^>]*value="2026-10-30"/);
    expect(h).toContain('FAITH – their walk with God');
    expect(h).toContain('<div class="ic-hd">Asked</div>');
    expect(h).toMatch(/<label class="ic-tick"><input type="checkbox" id="ic-a-faith01" aria-label="Asked: How is it going\?"[^>]*><\/label>/);
    expect(h).toContain('Notes for next time');
    expect(h).toContain('>Finish check<');
    expect(h).toContain('>Save and close<');
    const n = t.f._icEditHtml(st({ kind: 'note', content: { text: '' } }));
    expect(n).toContain('>Done<');
    expect(n).not.toContain('Finish check');
    expect(n.match(/<textarea/g)).toHaveLength(1);
  });
  it('Finish is disabled until something is asked or noted, and gone on a finished check', () => {
    const t = setup();
    expect(t.f._icEditHtml(st())).toMatch(/id="ic-finish"[^>]*disabled>Finish check</);
    expect(t.f._icEditHtml(st({ content: { answers: { faith01: { asked: true, note: '' } }, nextTime: '' } }))).toContain('onclick="_icFinish(this)">Finish check<');
    const fin = t.f._icEditHtml(st({ isNew: false, finished: true, content: { answers: { faith01: { asked: true, note: '' } }, nextTime: '' } }));
    expect(fin).not.toContain('Finish check');
    expect(fin).toContain('>Save and close<');
  });
  it('a question with an earlier answer shows a Last time marker and every question row a chevron', () => {
    const t = setup();
    const prev = entry({ id: 'p1', heldOn: '2026-09-01', finished: true, content: { answers: { faith01: { asked: true, note: 'prev note' } }, nextTime: '' } });
    expect(t.f._icEditHtml(st({ entries: [prev] }))).toContain('<span class="pill neutral">Last time</span>');
    expect(t.f._icEditHtml(st())).not.toContain('pill neutral');
  });
  it('escapes the leader name and typed text', () => {
    const t = setup();
    const h = t.f._icEditHtml(st({ leaderName: '<b>x</b>', content: { answers: { faith01: { asked: true, note: '<b>x</b>' } }, nextTime: '<b>x</b>' } }));
    expect(h).not.toContain('<b>x</b>');
    expect(h).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
});

describe('Sign out sends unsent ID checks for up to 5 s (S-B1)', () => {
  const d2 = (o: any = {}) => JSON.stringify({ uid: 'u1', leaderId: 'l2', kind: 'note', at: '2026-10-30T00:00:00Z', heldOn: '2026-10-29', content: { text: 'kept' }, tok: 't:1', ...o });
  const icKeys = (store: Map<string, string>) => [...store.keys()].filter((k) => k.startsWith('ysc.ic.u1.'));
  it('1. the open editor is sent before the debounce; resolves 0 and leaves no draft', async () => {
    const t = setup();
    t.f._icNew('check'); t.f._icSet('nextTime', 'x');
    const p = t.f._icLogout(5000);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.puts).toHaveLength(1);
    t.puts[0]!.resolve(ok);
    expect(await p).toBe(0);
    expect(icKeys(t.store)).toEqual([]);
    expect(t.toasts).toEqual([]);
  });
  it('2. a PUT that never settles: resolves 1 after 5 s, and no PUT in the next 60 s (IA-5)', async () => {
    const t = setup();
    t.f._icNew('check'); t.f._icSet('nextTime', 'x');
    let v: any = 'pending';
    t.f._icLogout(5000).then((n: number) => { v = n; });
    await vi.advanceTimersByTimeAsync(4999);
    expect(v).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(v).toBe(1);
    await vi.advanceTimersByTimeAsync(60000);
    expect(t.puts).toHaveLength(1);
  });
  it('3. a closed-editor draft the server already covers is not sent (IA-1, fetch first)', async () => {
    const t = setup('u1', new Map([['ysc.ic.u1.e9', d2()]]));
    const gets: string[] = [];
    t.env._icGet = (p: string) => { gets.push(p); return Promise.resolve({ entries: [entry({ id: 'e9', leaderId: 'l2', updatedAt: '2026-10-31T00:00:00Z' })] }); };
    expect(await t.f._icLogout(5000)).toBe(0);
    expect(gets).toEqual(['/id-checks/leaders/l2']);
    expect(t.puts).toHaveLength(0);
  });
  it('4. a closed-editor draft newer than the server: one PUT; a 4xx removes it, 0, no toast', async () => {
    const t = setup('u1', new Map([['ysc.ic.u1.e9', d2()]]));
    t.env._icGet = () => Promise.resolve({ entries: [entry({ id: 'e9', leaderId: 'l2', updatedAt: '2026-10-29T00:00:00Z' })] });
    const p = t.f._icLogout(5000);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.puts.map((x) => x.path)).toEqual(['/id-checks/entries/e9']);
    t.puts[0]!.reject(Object.assign(new Error('bad'), { status: 400 }));
    expect(await p).toBe(0);
    expect(icKeys(t.store)).toEqual([]);
    expect(t.toasts).toEqual([]);
  });
  it('5. one combined toast text (IA-2, IA-3)', () => {
    const raw = setup().f._logoutLostText;
    expect(raw(2, 1)).toContain('2\u00a0intake saves, 1\u00a0ID check'); // nbsp: number and noun never wrap apart
    const f = { _logoutLostText: (a: number, b: number) => raw(a, b).replace(/\u00a0/g, ' ') };
    expect(f._logoutLostText(2, 1)).toBe('Signed out. Not sent and deleted: 2 intake saves, 1 ID check.');
    expect(f._logoutLostText(0, 1)).toBe('Signed out. Not sent and deleted: 1 ID check.');
    expect(f._logoutLostText(1, 3)).toBe('Signed out. Not sent and deleted: 1 intake save, 3 ID checks.');
    expect(f._logoutLostText(0, 0)).toBe('');
  });
  it('6. doLogout: _lkKey() < _icLogout( < _icClearLocal() < S.user = null, in parallel with the intake flush', () => {
    const src = extractFn(HTML, 'doLogout');
    const at = (s: string) => { const i = src.indexOf(s); expect(i, s).toBeGreaterThan(-1); return i; };
    expect(at('_lkKey()')).toBeLessThan(at('_icLogout('));
    expect(at('_icLogout(')).toBeLessThan(at('_icClearLocal()'));
    expect(at('_icLogout(')).toBeLessThan(at('S.user = null'));
    expect(src).toContain('Promise.all([_ikQLogout(');
  });
});

describe('Y1 fix round 1', () => {
  it('I2. a send waiting behind an in-flight PUT never goes out after the login changes', async () => {
    const t = setup();
    t.f._icNew('check'); t.f._icSet('nextTime', 'a');
    const ed = t.f._IC.ed;
    void t.f._icFlush(ed);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.puts).toHaveLength(1);
    t.f._icSet('nextTime', 'ab');
    const late = t.f._icFlush(ed); // waits for the first PUT
    t.env.S.user = { id: 'u2', role: 'oversight' }; // another login while it waits
    t.puts[0]!.resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.puts).toHaveLength(1); // the bug: a second PUT under login u2's token
    expect(await late).toBe(false);
  });
  it('I1. doLogout closes the "Sign in again" sheet a 401 during the sends opened', async () => {
    const sheet = { removed: false, remove() { this.removed = true; } };
    const noop: any = () => {};
    const known: Record<string, any> = {
      S: { user: { id: 'u1' }, reauth: false },
      _lkLogoutGuard: () => Promise.resolve(true), _lkQGet: () => [], _lkAsk: () => Promise.resolve(true), _logoutBusy: false, _ikQLogout: () => Promise.resolve(0),
      _icLogout: () => { known.S.reauth = true; return Promise.resolve(1); }, // a 401 opened the sheet (_reauthOpen)
      _logoutLostText: () => '', toast: noop,
      API: { token: null, post: () => Promise.resolve(), setToken: noop },
      document: { getElementById: (id: string) => (id === 'reauth' && !sheet.removed ? sheet : null) },
      localStorage: { removeItem: noop }, sessionStorage: { removeItem: noop },
    };
    const env = new Proxy(known, {
      has: (_t, k) => typeof k === 'string',
      get: (t, k) => (typeof k !== 'string' ? undefined : k in t ? t[k] : k in globalThis ? (globalThis as any)[k] : () => {}),
      set: (t, k, v) => { t[k as string] = v; return true; },
    });
    const doLogout = new Function('__env', `with (__env) { ${extractFn(HTML, 'doLogout')}\n return doLogout; }`)(env);
    await doLogout();
    expect(sheet.removed).toBe(true);
    expect(known.S.reauth).toBe(false);
  });
});

// ── Leaders Discipleship A7: the gift picker in the editor ──
const GQ = ID_CHECK_SECTIONS.find((x) => x.key === 'gifts')!;
const [G1, G2, G3] = GIFTS.map((g) => g.key) as [string, string, string];
const gname = (k: string) => GIFTS.find((g) => g.key === k)!.name;
const gst = (over: Record<string, any> = {}) => ({ id: 'e1', kind: 'check', heldOn: '2026-10-30', finished: false, isNew: true, leaderName: 'Sample Dummyton', entries: [], questions: [...BANK, GQ], content: { answers: {}, nextTime: '' }, ...over });

describe('gift picker (A7)', () => {
  it('a question with a hint prints it as a lk-d line, escaped; one without prints none', () => {
    const t = setup();
    const h = t.f._icEditHtml(gst());
    expect(h).toContain(`<div class="lk-d">${GQ.questions[0]!.hint!.replace("'", "&#39;")}</div>`);
    expect(h).toContain('<div class="lk-d">Weaker, still more, specific season.</div>');
    expect(t.f._icEditHtml(gst({ questions: BANK }))).not.toContain('class="lk-d">How');
    const bad = t.f._icEditHtml(gst({ questions: [{ key: 'faith', title: 'F', subtitle: '', questions: [{ key: 'faith01', text: 'Q', hint: '<b>x</b>' }] }] }));
    expect(bad).not.toContain('<b>x</b>');
    expect(bad).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
  it('only picks questions get a picker; the closed field says Pick gifts, or shows coloured tags', () => {
    const t = setup();
    const h = t.f._icEditHtml(gst());
    expect((h.match(/class="ic-gp"/g) || []).length).toBe(3);
    expect(h).toContain('id="ic-gp-gifts01"');
    expect(h).toContain('Pick gifts');
    expect(h).toContain('onclick="_icGiftOpen(&quot;gifts01&quot;)">Done</button>'); // a Done button closes the open panel
    expect(t.f._icEditHtml(gst({ questions: BANK }))).not.toContain('ic-gp');
    const picked = t.f._icEditHtml(gst({ content: { answers: { gifts01: { asked: true, note: '', picks: [G1, 'oldretired'] } }, nextTime: '' } }));
    expect(picked).toContain(`<span class="ic-gp-t ic-t-love">${gname(G1)}</span>`);
    expect(picked).toContain('<span class="ic-gp-t ic-t-other">oldretired</span>'); // an unknown key prints raw
  });
  it('the panel lists chips under LOVE / WORD / POWER / OTHER, keys through _icJs, hidden until opened', () => {
    const t = setup();
    const closed = t.f._icGiftInner('gifts01', {}, false, null);
    expect(closed).toContain('class="ic-gp-panel" hidden');
    for (const g of ['LOVE', 'WORD', 'POWER', 'OTHER']) expect(closed).toContain(`>${g}</div>`);
    expect(closed).toContain(`onclick="_icPick(&quot;gifts01&quot;, &quot;${G1}&quot;)"`);
    expect((closed.match(/<button type="button" class="ic-gp-c/g) || []).length).toBe(GIFTS.length);
    expect(t.f._icGiftInner('gifts01', {}, true, null)).not.toContain('class="ic-gp-panel" hidden');
    expect(t.f._icGiftInner('gifts01', { gifts01: { picks: [G1] } }, false, null)).toContain('aria-pressed="true"');
  });
  it('markup in a gift name is escaped', () => {
    const t = setup();
    t.f._IC.data.gifts = [{ key: 'a', name: 'Alpha', group: 'love' }, { key: 'b', name: '<b>Beta</b>', group: 'word' }, { key: 'c', name: 'Gamma', group: 'power' }];
    const p = t.f._icGiftInner('gifts03', { gifts03: { picks: ['b'] } }, true, null);
    expect(p).toContain('&lt;b&gt;Beta&lt;/b&gt;');
    expect(p).not.toContain('<b>Beta</b>');
  });
  it('picking toggles, ticks Asked once, and goes through the autosave PUT', async () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icPick('gifts01', G1);
    expect(t.f._IC.ed.content.answers.gifts01).toEqual({ asked: true, note: '', picks: [G1] });
    t.f._icPick('gifts01', G2);
    t.f._icPick('gifts01', G1);
    expect(t.f._IC.ed.content.answers.gifts01.picks).toEqual([G2]);
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.puts).toHaveLength(1);
    expect(t.puts[0]!.body.content.answers.gifts01).toEqual({ asked: true, note: '', picks: [G2] });
    expect(JSON.parse(t.store.get('ysc.ic.u1.e1')!).content.answers.gifts01.picks).toEqual([G2]);
  });
  it('unticking Asked never clears picks, and a note typed after keeps them', () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icPick('gifts03', G1);
    t.f._icAsk('gifts03', false);
    expect(t.f._IC.ed.content.answers.gifts03).toEqual({ asked: false, note: '', picks: [G1] });
    t.f._icPick('gifts03', G2); // picking again ticks Asked
    expect(t.f._IC.ed.content.answers.gifts03.asked).toBe(true);
    t.f._icNote('gifts03', 'Prefers not to say');
    expect(t.f._IC.ed.content.answers.gifts03.picks).toEqual([G1, G2]);
  });
  it('primary and secondary disable each other with the fixed labels; seeking never disables', () => {
    const t = setup();
    const ans = { gifts01: { picks: [G1] }, gifts02: { picks: [G2] }, gifts03: { picks: [G1, G2] } };
    const p2 = t.f._icGiftInner('gifts02', ans, true, null), p1 = t.f._icGiftInner('gifts01', ans, true, null), p3 = t.f._icGiftInner('gifts03', ans, true, null);
    expect(p2).toMatch(new RegExp(`<button type="button" class="ic-gp-c[^>]*\\bdisabled\\b[^>]*onclick="_icPick\\(&quot;gifts02&quot;, &quot;${G1}&quot;\\)">${gname(G1)}`));
    expect(p2).toContain('Already primary');
    expect(p1).toContain('Already secondary');
    expect(p3).not.toContain('disabled');
    expect(p3).not.toContain('Already');
  });
  it('a stale tap on a gift held in the other list changes nothing', () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icPick('gifts01', G1);
    t.f._icPick('gifts02', G1);
    expect(t.f._IC.ed.content.answers.gifts02).toBeUndefined();
    t.f._icPick('gifts03', G1);
    expect(t.f._IC.ed.content.answers.gifts03.picks).toEqual([G1]);
  });
  it('one panel open at a time', () => {
    const t = setup();
    t.f._icNew('check');
    t.f._icGiftOpen('gifts01');
    expect(t.f._IC.ed.gpOpen).toBe('gifts01');
    t.f._icGiftOpen('gifts02');
    expect(t.f._IC.ed.gpOpen).toBe('gifts02');
    t.f._icGiftOpen('gifts02');
    expect(t.f._IC.ed.gpOpen).toBeNull();
    const h = t.f._icEditHtml(gst({ gpOpen: 'gifts02' }));
    expect((h.match(/class="ic-gp-panel"(?! hidden)/g) || []).length).toBe(1);
  });
  it('a draft saved before picks existed reads as an empty list, no throw', () => {
    const t = setup();
    const h = t.f._icEditHtml(gst({ content: { answers: { gifts01: { asked: true, note: 'old note' } }, nextTime: '' } }));
    expect(h).toContain('Pick gifts');
    expect(h).not.toContain('undefined');
  });
  it('Answered counts picks only; Finish unlocks on picks alone', () => {
    const t = setup();
    expect(t.f._icAnswered({ asked: false, note: '', picks: [G1] })).toBe(true);
    expect(t.f._icAnswered({ asked: false, note: '  ', picks: [] })).toBe(false);
    expect(t.f._icAnswered({ asked: false, note: '' })).toBe(false);
  });
  it('Last time prints the picks by name, then the note; a picks-only answer counts', () => {
    const t = setup();
    const prev = { id: 'p', kind: 'check', heldOn: '2026-09-01', updatedAt: '2026-09-01T00:00:00Z', content: { answers: { gifts01: { asked: false, note: '', picks: [G1, G2] } } } };
    const h = t.f._icEditHtml(gst({ entries: [prev] }));
    expect(h).toContain(`Last time (D:2026-09-01): ${gname(G1)}, ${gname(G2)}`);
    const withNote = { ...prev, content: { answers: { gifts01: { asked: true, note: 'Mostly serving', picks: [G1] } } } };
    expect(t.f._icEditHtml(gst({ entries: [withNote] }))).toContain(`Last time (D:2026-09-01): ${gname(G1)}\nMostly serving`);
  });
});

describe('ticking Asked only ticks (15 Dec)', () => {
  it('never opens or focuses the note box', () => {
    const t = setup();
    t.f._icNew('check');
    let focused = 0;
    const box: any = { hidden: true, querySelector: () => ({ focus: () => { focused++; } }) };
    t.env.document.getElementById = (id: string) => (id === 'ic-q-faith01' ? box : null);
    t.f._icAsk('faith01', true);
    expect([box.hidden, focused]).toEqual([true, 0]);
    expect(t.f._IC.ed.content.answers.faith01.asked).toBe(true);
  });
});

// 10 Dec (Thomas): a general comment per section, and a gift update (note + picks) from the Gifts tab.
describe('section comments and gift updates', () => {
  it('every section starts with an open "<Category> comments" box; typing saves it under content.sections and enables Finish', async () => {
    const t = setup();
    t.f._icNew('check'); t.f.renderIdCheckEdit();
    expect(t.html()).toContain('>Faith comments</label>');
    expect(t.html().indexOf('id="ic-sn-faith"')).toBeLessThan(t.html().indexOf('id="ic-a-faith01"'));
    expect(t.f._icHasContent(t.f._IC.ed.content)).toBe(false);
    t.f._icSecNote('faith', 'All good overall');
    expect(t.f._icHasContent(t.f._IC.ed.content)).toBe(true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.puts[0]!.body.content).toMatchObject({ answers: {}, sections: { faith: 'All good overall' } });
  });
  it('shows the previous check\'s category comment above the box, never the open entry\'s own', () => {
    const t = setup();
    const c = (id: string, heldOn: string, faith: string) => ({ id, kind: 'check', heldOn, finished: true, updatedAt: heldOn, content: { answers: {}, nextTime: '', sections: { faith } } });
    t.f._IC.leader.entries = [c('old', '2026-08-01', 'older words'), c('prev', '2026-09-01', 'prev <words>'), c('blank', '2026-10-01', '  ')];
    t.f._icNew('check'); t.f.renderIdCheckEdit();
    expect(t.html()).toContain('Last time (D:2026-09-01): prev &lt;words&gt;');
    expect(t.html()).not.toContain('older words');
    t.f._icEdit('prev'); t.f.renderIdCheckEdit();
    expect(t.html()).toContain('Last time (D:2026-08-01): older words');
  });
  it('a section with only a comment opens folded open on resume', () => {
    const t = setup();
    t.f._icNew('check'); t.f._IC.ed.content.sections = { faith: 'x' };
    t.f.renderIdCheckEdit();
    expect(t.html()).toContain('class="card drop open" id="ic-s-faith"');
  });
  it('Add / edit gifts: refused when not ticked; ticked opens a gift-update note prefilled with the current picks', async () => {
    const t = setup();
    t.f._IC.ov = { leaders: [{ id: 'l2', name: 'Gina Sample', ticked: false }, { id: 'l3', name: 'Rae Codeman', ticked: true }] };
    const gfd = { leaders: [{ leaderId: 'l3', primary: [GIFTS[0]!.key], secondary: [], seeking: [GIFTS[2]!.key] }] };
    t.env._icGet = (p: string) => Promise.resolve(p === '/id-checks/gifts' ? gfd : { questions: ID_CHECK_SECTIONS, gifts: GIFTS }); // prefill reads fresh picks
    await t.f._icGiftUpdate('l2');
    expect(t.toasts).toHaveLength(1); expect(t.pages).toEqual([]);
    await t.f._icGiftUpdate('l3');
    expect(t.pages).toEqual(['idcheck-edit']);
    expect(t.f._IC.leaderId).toBe('l3');
    expect(t.f._IC.ed).toMatchObject({ kind: 'note', leaderName: 'Rae Codeman', content: { text: '', answers: { gifts01: { picks: [GIFTS[0]!.key] }, gifts03: { picks: [GIFTS[2]!.key] } } } });
    t.f._IC.data = { questions: ID_CHECK_SECTIONS, gifts: GIFTS };
    t.f.renderIdCheckEdit();
    expect(t.html()).toContain('Gift update');
    expect(t.html()).toContain('Rae Codeman');
    expect(t.html()).toContain('data-q="gifts02"');
    expect(t.html()).not.toContain('ic-sn-');
  });
  it('Edit keeps section comments on a check and gift picks on a gift update (no wipe on the next save)', async () => {
    const t = setup();
    const P = { gifts01: { asked: true, note: '', picks: [GIFTS[0]!.key] } };
    t.f._IC.leader.entries = [
      { id: 'c1', kind: 'check', heldOn: '2026-10-20', finished: false, updatedAt: '2026-10-20T00:00:00Z', content: { answers: {}, nextTime: '', sections: { faith: 'kept' } } },
      { id: 'n1', kind: 'note', heldOn: '2026-10-21', finished: false, updatedAt: '2026-10-21T00:00:00Z', content: { text: 'a', answers: P } }];
    t.f._icEdit('c1'); t.f._icSet('nextTime', 'x');
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.puts[0]!.body.content.sections).toEqual({ faith: 'kept' });
    t.f._icEdit('n1'); t.f._icSet('text', 'ab');
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.puts.at(-1)!.body.content).toEqual({ text: 'ab', answers: P });
  });
});
