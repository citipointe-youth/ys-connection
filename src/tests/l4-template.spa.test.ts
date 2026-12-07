// L4 T6 (Y table "Message template popup", Y-?8 A, DS-Q20): one template popup; Save shows a confirmed tick only.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
function load(patch: () => Promise<any>) {
  const f = loadFns(['openSmsTemplate', '_smsTplSave', '_saveSmsTemplate', '_smsTplBtn', 'busy'], `
    var __m = { html: '', closed: 0 };
    var _smsTplThen = null;
    function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function icS(k) { return '<svg data-ic="' + k + '"></svg>'; } function icN(k) { return icS(k); }
    function modal(h) { __m.html = h; } function closeModal() { __m.closed++; }
    function getMyLeaderId() { return __m.me === undefined ? 'L1' : __m.me; } function _myCustomSmsTemplate() { return 'Hi <first name>'; }
    var API = { patch: () => __m.patch(), get: async () => [] };
    var Cache = { del() {} };
    var __ta = { value: ' Hey <first name> ' };
    var document = { getElementById: (id) => (id === 'sms-tpl-ta' ? __ta : null), createElement: () => ({ setAttribute() {}, className: '', textContent: '' }) };
    function toast() {} function toastErr() {}
  `, ['openSmsTemplate', '_smsTplSave', '_smsTplBtn', '__m']);
  f.__m.patch = patch;
  return f;
}
function btn() {
  const b: any = { innerHTML: 'Save', after: [] as any[], nextElementSibling: null, setAttribute() {}, removeAttribute() {},
    insertAdjacentElement(_w: string, el: any) { b.after.push(el); } };
  return b;
}

describe('L4 T6 template popup', () => {
  it('popup copy', () => {
    const f = load(async () => ({}));
    f.openSmsTemplate();
    expect(f.__m.html).toContain('<div class="mo-title">Message template</div>');
    expect(f.__m.html).toContain('placeholder="Type the text you send most. &lt;first name&gt; = who you message, &lt;student name&gt;, &lt;parent name&gt;."');
    expect(f.__m.html).toContain('rows="4"');
    expect(f.__m.html).toContain('>Hi &lt;first name&gt;</textarea>');
    expect(f.__m.html).toMatch(/btn-primary[^>]*>Save</);
    expect(f.__m.html).toContain('>Cancel<');
  });
  it('save rejects -> no tick, error line', async () => {
    const f = load(async () => { throw new Error('Could not save'); });
    f.openSmsTemplate();
    const b = btn();
    await f._smsTplSave(b).catch(() => {});
    expect(b.after.length).toBe(1);
    expect(b.after[0].className).toBe('btn-err');
    expect(b.innerHTML).not.toContain('Saved');
    expect(f.__m.closed).toBe(0);
  });
  it('save ok -> then runs once', async () => {
    const f = load(async () => ({}));
    let n = 0;
    f.openSmsTemplate(() => { n++; });
    await f._smsTplSave(btn());
    expect(n).toBe(1);
    expect(f.__m.closed).toBe(1);
  });
  it('the icon button', () => {
    expect(load(async () => ({}))._smsTplBtn()).toMatch(/aria-label="Message template"[^>]*onclick="openSmsTemplate\(\)"/);
  });
  it('inline card gone', () => {
    expect(extractFn(html, 'renderHomeFollowup')).not.toContain('_smsTemplateBoxHtml');
    expect(html).not.toContain('ms-tpl-drop');
    expect(html).not.toContain('function _smsTemplateBoxHtml');
  });
});
describe('L4 template popup without an I am (review-L4 #10)', () => {
  it('says to pick a name before the textarea; nothing when an I am is set', () => {
    const f = load(async () => ({}));
    f.openSmsTemplate();
    expect(f.__m.html).not.toContain('Pick your name on Home first.');
    f.__m.me = null;
    f.openSmsTemplate();
    expect(f.__m.html.indexOf('Pick your name on Home first.')).toBeGreaterThan(-1);
    expect(f.__m.html.indexOf('Pick your name on Home first.')).toBeLessThan(f.__m.html.indexOf('<textarea'));
  });
});
