// L6 T10 (AD-?5 UI): one Junior/Senior passwords sheet for admin and oversight.
import { describe, expect, it } from 'vitest';
import { extractFn, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const USERS = [
  { id: 'q1', role: 'quad', status: 'active', displayName: 'Junior Girls' }, { id: 'q2', role: 'quad', status: 'active', displayName: 'Junior Boys' },
  { id: 'q3', role: 'quad', status: 'active', displayName: 'Senior Girls' }, { id: 'q4', role: 'quad', status: 'active', displayName: 'Senior Boys' },
  { id: 'q5', role: 'quad', status: 'inactive', displayName: 'Old' }, { id: 'l1', role: 'leader', status: 'active', displayName: 'Sample Dummyton' },
];

function harness(fail: string | null = null) {
  const posts: unknown[] = [], els: Record<string, any> = {};
  let sheet = '', thenRan = false;
  const t = new Function('posts', 'els', 'fail', 'USERS', 'out', `
    var S = { user: { role: 'admin' } };
    const esc = (s) => String(s), toast = () => {}, closeModal = () => {};
    const busy = (btn, work) => work();
    const _sheetLoad = async (head, load) => out.sheet(head + await load());
    const API = { get: async () => USERS, post: async (p, b) => { posts.push([p, b]); if (b.id === fail) { const e = new Error('Ask the admin.'); throw e; } return {}; } };
    const document = { getElementById: (id) => els[id] || (els[id] = { value: '', innerHTML: '', disabled: false }) };
    ${['showQuadPasswords', '_quadPwHtml', 'submitQuadPasswords', '_sharedPwWarn'].map((n) => extractFn(HTML, n)).join('\n')}
    let _qpIds = [], _qpThen = null;
    return { showQuadPasswords, submitQuadPasswords };`)(posts, els, fail, USERS, { sheet: (h: string) => { sheet = h; } });
  return { ...t, posts, els, sheet: () => sheet, then: () => { thenRan = true; }, ran: () => thenRan };
}

describe('L6 Junior/Senior passwords', () => {
  it('four active quad logins give four fields; onlyIds narrows it', async () => {
    const h = harness();
    await h.showQuadPasswords();
    expect(h.sheet().match(/type="password"/g)).toHaveLength(4);
    expect(h.sheet()).toContain('Everyone using this login is signed out. They need the new password.'); // L3-7: the one shared helper
    expect(h.sheet().match(/signed out/g)).toHaveLength(1);
    expect(h.sheet()).toContain('Junior Girls');
    await h.showQuadPasswords(['q2']);
    expect(h.sheet().match(/type="password"/g)).toHaveLength(1);
  });
  it('Save posts each filled field in order, then runs then()', async () => {
    const h = harness();
    await h.showQuadPasswords(undefined, h.then);
    h.els['qp-q1'] = { value: 'aaaaaaaa1', innerHTML: '' }; h.els['qp-q3'] = { value: 'bbbbbbbb2', innerHTML: '' };
    await h.submitQuadPasswords();
    expect(h.posts).toEqual([['/accounts/users/password', { id: 'q1', password: 'aaaaaaaa1' }], ['/accounts/users/password', { id: 'q3', password: 'bbbbbbbb2' }]]);
    expect(h.ran()).toBe(true);
  });
  it('a failure stops there, shows under that field, leaves the sent one Changed', async () => {
    const h = harness('q2');
    await h.showQuadPasswords(undefined, h.then);
    for (const id of ['q1', 'q2', 'q3']) h.els['qp-' + id] = { value: 'pppppppp' + id, innerHTML: '' };
    await h.submitQuadPasswords();
    expect(h.posts).toHaveLength(2);
    expect(h.els['qp-e-q2'].innerHTML).toContain('Ask the admin.');
    expect(h.els['qp-e-q1'].innerHTML).toContain('Changed');
    expect(h.ran()).toBe(false);
  });
  it('Connect: quad logins get no Change Password; oversight gets the passwords sheet', () => {
    const c = extractFn(HTML, 'renderConnectView');
    expect(c).toContain("S.user.role !== 'quad' ? `<button class=\"btn btn-secondary btn-sm\" onclick=\"showChangeOwnPassword()\"");
    expect(c).toContain("S.user.role === 'oversight' && _cohortModel() === 'grades-quads'");
    expect(c).toContain('onclick="showQuadPasswords()"');
  });
});
