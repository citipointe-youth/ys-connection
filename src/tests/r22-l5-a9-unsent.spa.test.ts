// Round 2026-10-22 admin lane L5, A9: Unsent new people copy safety, and its own heading (Problems tab).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadFns } from './helpers/extract-fn';

// sheet = #unsent-list sits in the Is it working? sheet (.mo); else it is the intake page's copy.
function env(rows: unknown[], sheet = true) {
  return loadFns(['_usRowHtml', '_usPaint', 'usDelete'], `
    const el = { innerHTML: '', closest: (q) => (${JSON.stringify(sheet)} && q === '.mo' ? {} : null) }, btn = { dataset: {}, textContent: 'Delete' };
    const document = { getElementById: (id) => id === 'unsent-list' ? el : id.indexOf('us-del-') === 0 ? btn : null };
    function esc(s) { return String(s); }
    const _laFmtBrisbane = (s) => s, _laRelTime = (s) => s;
    const US_REASON = { 'form-changed': 'The Elvanto form had changed' };
    const _usBusy = new Set();
    function _awPaint() {}
    let _usRows = ${JSON.stringify(rows)};
    const API = { del: async () => {} };
    function toast() {}
    function __o() { return { el, btn }; }`, ['_usRowHtml', '_usPaint', 'usDelete', '__o']);
}
const ROW = { id: 'u1', name: 'Zed Testperson', grade: '9', reason: 'form-changed', forms: ['student'], host: 'Pat Example', createdAt: 'x', updatedAt: 'x' };

describe('A9 Unsent copy', () => {
  it('says "added by", not "host"', () => {
    const h = env([])._usRowHtml(ROW);
    expect(h).toContain('added by Pat Example');
    expect(h).not.toContain('host ');
  });
  it('a form-changed row tells the admin the way out; other reasons do not', () => {
    expect(env([])._usRowHtml(ROW)).toContain('Retry works after the form fix. Ask Pat Example for their details, or enter them in Elvanto by hand.');
    expect(env([])._usRowHtml({ ...ROW, reason: 'failed' })).not.toContain('Retry works after the form fix');
  });
  it('a form-changed row with no adder still reads plainly', () => {
    expect(env([])._usRowHtml({ ...ROW, host: '' })).toContain('Ask the leader who added them for their details');
  });
  it('L3-5 (C9): a failed row shows "Elvanto said: {detail}" through esc(); the help line says to check the parent', () => {
    const e = env([]);
    const h = e._usRowHtml({ ...ROW, reason: 'failed', detail: 'Sample Dummyton already exists' });
    expect(h).toContain('Elvanto said: Sample Dummyton already exists');
    expect(h).toContain('Check the parent in Elvanto, then Retry.');
    expect(e._usRowHtml({ ...ROW, reason: 'failed', detail: null })).not.toContain('Elvanto said');
    expect(e._usRowHtml({ ...ROW, reason: 'failed', detail: null })).toContain('Check the parent in Elvanto, then Retry.');
    expect(e._usRowHtml({ ...ROW, reason: 'unconfirmed' })).not.toContain('Check the parent');
    expect(readFileSync(join(__dirname, '../../public/index.html'), 'utf8')).toContain('Elvanto said: ${esc(r.detail)}'); // the real source escapes it
  });
  it('the help line warns that deleting loses the details; the heading only outside the sheet (the sheet has its title)', () => {
    const f = env([ROW]);
    f._usPaint();
    const h = f.__o().el.innerHTML;
    expect(h).not.toContain('<div class="lk-sec">Unsent new people</div>');
    expect(h).toContain('Deleting loses their details.');
    const g = env([ROW], false);
    g._usPaint();
    expect(g.__o().el.innerHTML).toContain('<div class="lk-sec">Unsent new people</div>');
  });
  it('empty: the sheet says so; the intake page paints nothing', () => {
    const f = env([]);
    f._usPaint();
    expect(f.__o().el.innerHTML).toContain('Nothing waiting to resend.');
    const g = env([], false);
    g._usPaint();
    expect(g.__o().el.innerHTML).toBe('');
  });
  it('the second Delete tap asks "Delete for good?"', async () => {
    const f = env([ROW]);
    await f.usDelete('u1');
    expect(f.__o().btn.textContent).toBe('Delete for good?');
  });
});
